import { prisma } from '@december/database'
import { browserProfileFileKey } from '@december/shared'
import { setAgentQueue } from '@december/shared/queue'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { ensureStorageBucket } from '../../src/config/s3'
import { authService } from '../../src/modules/auth/auth.service'
import {
    setMockSandboxFileStreamer,
    setMockSandboxRunner,
} from '../../src/modules/platform/platform.utils'
import { getBinaryFile, putBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

const TAR = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5, 6, 7, 8])

/** the sandbox answers the save script with this, and the tar read with TAR */
const fakeSandbox = (answer: string, bytes: Uint8Array = TAR) => {
    const commands: SandboxCommandOptions[] = []
    setMockSandboxRunner(async (options) => {
        commands.push(options)
        const isSave = options.command.includes('DECEMBER_PROFILE:')
        return { exitCode: 0, stdout: isSave ? answer : '', stderr: '' }
    })
    setMockSandboxFileStreamer(async () => new Blob([bytes]).stream())
    return commands
}

// "Keep logins" of the Computer tab (DV2-B)
describe('browser profile (keep logins)', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let running: string
    let sameRepo: string
    let otherRepo: string
    let noMachine: string

    const call = (method: 'get' | 'post' | 'delete', token: string, sessionId: string) =>
        request(app)
            [method](`/api/v1/session/${sessionId}/browser-profile`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    const repoSession = async (data: { userId: string; name: string; running?: boolean }) => {
        const { userId, name, running: isRunning = false } = data
        const session = await prisma.session.create({
            data: {
                userId,
                title: name,
                githubRepoOwner: 'Acme',
                githubRepoName: name,
                repoUrl: `https://github.com/Acme/${name}.git`,
                ...(isRunning ? { vmId: `sbx-${name}-${stamp}`, sandboxStatus: 'RUNNING' } : {}),
            },
        })
        return session.id
    }

    beforeAll(async () => {
        await ensureStorageBucket()
        owner = await createSignedInUser({ email: `profile-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `profile-other-${stamp}@example.com` })
        running = await repoSession({ userId: owner.userId, name: 'web', running: true })
        sameRepo = await repoSession({ userId: owner.userId, name: 'web' })
        otherRepo = await repoSession({ userId: owner.userId, name: 'api', running: true })
        noMachine = await repoSession({ userId: owner.userId, name: 'docs' })
    })

    afterEach(() => {
        setMockSandboxRunner(null)
        setMockSandboxFileStreamer(null)
    })

    afterAll(async () => {
        const ids = [owner.userId, stranger.userId]
        await prisma.browserProfile.deleteMany({ where: { userId: { in: ids } } })
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) await cleanupTestUser({ id })
    })

    it('says nothing is kept, with the repository', async () => {
        const res = await call('get', owner.token, running)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({
            saved: false,
            savedAt: null,
            sizeBytes: null,
            repo: 'acme/web',
        })
    })

    it('is 404 for a session of someone else', async () => {
        expect((await call('get', stranger.token, running)).status).toBe(404)
        expect((await call('post', stranger.token, running)).status).toBe(404)
        expect((await call('delete', stranger.token, running)).status).toBe(404)
    })

    it('needs a running computer to save', async () => {
        const res = await call('post', owner.token, noMachine)
        expect(res.status).toBe(409)
        expect(res.body.message).toBe('This session has no machine. Send a message to start one.')
    })

    it('says so when there is no browser profile yet', async () => {
        fakeSandbox('DECEMBER_PROFILE:none\n')
        const res = await call('post', owner.token, running)
        expect(res.status).toBe(409)
        expect(res.body.message).toBe(
            'There is no browser to save yet. Open Chromium on the computer and sign in first.'
        )
    })

    it('refuses a profile over 50 MB, before reading it', async () => {
        const commands = fakeSandbox(`DECEMBER_PROFILE:ok ${63 * 1024 * 1024}\n`)
        const res = await call('post', owner.token, running)
        expect(res.status).toBe(409)
        expect(res.body.message).toBe(
            'The browser profile is 63.0 MB. The most December can keep is 50 MB.'
        )
        // the tar is removed in the sandbox all the same
        expect(commands.at(-1)?.command).toContain('rm -f "$OUT"')
    })

    it('is 502 when the save fails in the sandbox', async () => {
        fakeSandbox('DECEMBER_PROFILE:failed\n')
        const res = await call('post', owner.token, running)
        expect(res.status).toBe(502)
        expect(res.body.message).toBe('Could not save the logins. Try again.')
    })

    it('keeps the profile for the user and repository, as a private object', async () => {
        const commands = fakeSandbox(`DECEMBER_PROFILE:ok ${TAR.byteLength}\n`)
        const res = await call('post', owner.token, running)
        expect(res.status).toBe(200)
        expect(res.body.data).toMatchObject({
            saved: true,
            sizeBytes: TAR.byteLength,
            repo: 'acme/web',
        })
        expect(typeof res.body.data.savedAt).toBe('string')

        // the tar path is in an env var, never in the command text; it goes afterwards
        const save = commands[0]!
        expect(save.envs?.OUT).toMatch(/^\/tmp\/december-profile-[0-9a-f-]+\.tar\.gz$/)
        expect(save.command).not.toContain(save.envs!.OUT!)
        expect(commands.at(-1)?.envs?.OUT).toBe(save.envs?.OUT)

        const key = browserProfileFileKey(owner.userId, 'github/acme/web')
        const stored = await getBinaryFile(key)
        expect(Buffer.from(stored!.body)).toEqual(Buffer.from(TAR))
        const row = await prisma.browserProfile.findUnique({
            where: { userId_repoKey: { userId: owner.userId, repoKey: 'github/acme/web' } },
        })
        expect(row?.fileKey).toBe(key)
    })

    it('another session of the same repository sees it; another repository does not', async () => {
        expect((await call('get', owner.token, sameRepo)).body.data.saved).toBe(true)
        expect((await call('get', owner.token, otherRepo)).body.data.saved).toBe(false)
    })

    it('a second save replaces the first', async () => {
        const bigger = new Uint8Array([...TAR, 9, 9, 9])
        fakeSandbox(`DECEMBER_PROFILE:ok ${bigger.byteLength}\n`, bigger)
        const res = await call('post', owner.token, running)
        expect(res.status).toBe(200)
        expect(res.body.data.sizeBytes).toBe(bigger.byteLength)
        expect(
            await prisma.browserProfile.count({
                where: { userId: owner.userId, repoKey: 'github/acme/web' },
            })
        ).toBe(1)
    })

    it('forgets the profile: the object and the row; twice is fine', async () => {
        const key = browserProfileFileKey(owner.userId, 'github/acme/web')
        const res = await call('delete', owner.token, sameRepo)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({ saved: false })
        expect(await getBinaryFile(key)).toBeNull()
        expect((await call('get', owner.token, running)).body.data.saved).toBe(false)
        expect((await call('delete', owner.token, sameRepo)).status).toBe(200)
    })

    describe('account delete and the 90-day purge', () => {
        const keepProfile = async (userId: string) => {
            const key = browserProfileFileKey(userId, 'github/acme/web')
            await putBinaryFile({ key, content: TAR, contentType: 'application/gzip' })
            await prisma.browserProfile.create({
                data: {
                    userId,
                    repoKey: 'github/acme/web',
                    fileKey: key,
                    sizeBytes: TAR.byteLength,
                },
            })
            return key
        }

        it('an account delete removes the kept logins at once', async () => {
            setAgentQueue({ add: async () => ({ id: 'job-1' }) } as any)
            const user = await createSignedInUser({ email: `profile-delete-${stamp}@example.com` })
            try {
                const key = await keepProfile(user.userId)
                const res = await request(app)
                    .delete('/api/v1/auth/account')
                    .set('x-forwarded-for', getRandomIP())
                    .set('Authorization', `Bearer ${user.token}`)
                expect(res.status).toBe(200)
                expect(await prisma.browserProfile.count({ where: { userId: user.userId } })).toBe(
                    0
                )
                expect(await getBinaryFile(key)).toBeNull()
            } finally {
                setAgentQueue(null)
                await cleanupTestUser({ id: user.userId })
            }
        })

        it('the purge removes kept logins left behind', async () => {
            const user = await createSignedInUser({ email: `profile-purge-${stamp}@example.com` })
            try {
                const key = await keepProfile(user.userId)
                await prisma.user.update({
                    where: { id: user.userId },
                    data: { isDeleted: true, deletedAt: new Date(Date.now() - 91 * 86_400_000) },
                })
                await authService.purgeDeletedAccounts({})
                expect(await prisma.user.findUnique({ where: { id: user.userId } })).toBeNull()
                expect(await getBinaryFile(key)).toBeNull()
            } finally {
                await cleanupTestUser({ id: user.userId })
            }
        })
    })
})
