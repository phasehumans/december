import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { prisma } from '@december/database'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import {
    setMockSandboxFileStreamer,
    setMockSandboxRunner,
} from '../../src/modules/platform/platform.utils'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// files out of the Computer tab's screen: RC6-A (the Downloads list and a download). The drop
// on the Desktop (RC5-A) went with take over (TK1-B)
describe('/session/:id/screen files', () => {
    const stamp = Date.now()

    let ownerId: string
    let strangerId: string
    let ownerToken: string
    let strangerToken: string
    let runningId: string
    let pausedId: string
    let noMachineId: string

    const runningVm = `vm-screen-${stamp}`

    // each sandbox is a folder here: /home/user/Downloads is <machine>/home/user/Downloads
    const machinesDir = mkdtempSync(join(tmpdir(), 'december-screen-machines-'))
    const inMachine = (vmId: string, path: string) => join(machinesDir, vmId, path)
    const downloads = (name = '') => inMachine(runningVm, join('/home/user/Downloads', name))

    let commands: SandboxCommandOptions[] = []

    const auth = (req: request.Test, token: string) =>
        req.set('x-forwarded-for', getRandomIP()).set('Authorization', `Bearer ${token}`)

    const list = (token: string, sessionId: string) =>
        auth(request(app).get(`/api/v1/session/${sessionId}/screen/downloads`), token)

    const download = (token: string, sessionId: string, encodedName: string) =>
        auth(
            request(app)
                .get(`/api/v1/session/${sessionId}/screen/downloads/${encodedName}`)
                .buffer(true)
                .parse((res, callback) => {
                    const chunks: Buffer[] = []
                    res.on('data', (chunk: Buffer) => chunks.push(chunk))
                    res.on('end', () => callback(null, Buffer.concat(chunks)))
                }),
            token
        )

    const makeUser = async (label: string) => {
        const email = `screen-files-${label}-${stamp}@example.com`
        const user = await prisma.user.create({
            data: { email, name: `Screen ${label}`, emailVerified: true, creditBalance: 5000 },
        })
        const token = authCookieToken(await signInWithPassword(app, email))
        return { id: user.id, token }
    }

    beforeAll(async () => {
        setMockSandboxFileStreamer(async (options) => {
            const file = inMachine(String(options.sandboxId), options.path)
            return new Blob([readFileSync(file)]).stream()
        })
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            const { sandboxId, command, envs = {} } = options
            const mapped: Record<string, string> = { ...envs }
            for (const key of ['DIR']) {
                if (envs[key]) mapped[key] = inMachine(String(sandboxId), envs[key])
            }
            const run = Bun.spawnSync(['bash', '-c', command], {
                env: { PATH: process.env.PATH, ...mapped },
            })
            return {
                exitCode: run.exitCode,
                stdout: run.stdout.toString(),
                stderr: run.stderr.toString(),
            }
        })

        const owner = await makeUser('owner')
        const stranger = await makeUser('stranger')
        ownerId = owner.id
        ownerToken = owner.token
        strangerId = stranger.id
        strangerToken = stranger.token

        const running = await prisma.session.create({
            data: { userId: ownerId, title: 'Screen', vmId: runningVm, sandboxStatus: 'RUNNING' },
        })
        runningId = running.id

        const paused = await prisma.session.create({
            data: {
                userId: ownerId,
                title: 'Paused',
                vmId: `vm-screen-paused-${stamp}`,
                sandboxStatus: 'PAUSED',
            },
        })
        pausedId = paused.id

        const none = await prisma.session.create({ data: { userId: ownerId, title: 'None' } })
        noMachineId = none.id
    })

    beforeEach(() => {
        commands = []
    })

    afterAll(async () => {
        setMockSandboxRunner(null)
        setMockSandboxFileStreamer(null)
        rmSync(machinesDir, { recursive: true, force: true })
        const ids = [ownerId, strangerId].filter(Boolean)
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) {
            await cleanupTestUser({ id })
        }
    })

    describe('POST /screen/files (TK1-B: no drop onto the screen)', () => {
        it('is not a route any more, and writes nothing', async () => {
            const res = await auth(
                request(app)
                    .post(`/api/v1/session/${runningId}/screen/files`)
                    .query({ name: 'notes.txt' })
                    .set('Content-Type', 'application/octet-stream')
                    .send(Buffer.from('hello')),
                ownerToken
            )
            expect(res.status).toBe(404)
            expect(commands).toEqual([])
        })
    })

    describe('GET /screen/downloads', () => {
        beforeAll(() => {
            mkdirSync(downloads('folder'), { recursive: true })
            writeFileSync(downloads('old.csv'), 'a,b')
            writeFileSync(downloads('new report.pdf'), 'pdf bytes')
            writeFileSync(downloads('.hidden'), 'x')
            writeFileSync(downloads('half.zip.crdownload'), 'x')
            symlinkSync('/etc/passwd', downloads('passwd'))
            utimesSync(downloads('old.csv'), new Date('2026-01-01'), new Date('2026-01-01'))
            utimesSync(downloads('new report.pdf'), new Date('2026-12-01'), new Date('2026-12-01'))
        })

        it('lists the regular files, newest first', async () => {
            const res = await list(ownerToken, runningId)
            expect(res.status).toBe(200)
            expect(res.body.data.files).toEqual([
                {
                    name: 'new report.pdf',
                    sizeBytes: 9,
                    modifiedAt: new Date('2026-12-01').toISOString(),
                },
                { name: 'old.csv', sizeBytes: 3, modifiedAt: new Date('2026-01-01').toISOString() },
            ])
        })

        it('is for the owner only, and needs a running machine', async () => {
            expect((await list(strangerToken, runningId)).status).toBe(404)
            expect((await list(ownerToken, pausedId)).status).toBe(409)
            expect((await list(ownerToken, noMachineId)).status).toBe(409)
        })

        it('sends a file as a download with safe headers', async () => {
            const res = await download(ownerToken, runningId, encodeURIComponent('new report.pdf'))
            expect(res.status).toBe(200)
            expect(Buffer.from(res.body).toString()).toBe('pdf bytes')
            expect(res.headers['content-type']).toBe('application/octet-stream')
            expect(res.headers['content-disposition']).toBe(
                `attachment; filename="new report.pdf"; filename*=UTF-8''new%20report.pdf`
            )
            expect(res.headers['x-content-type-options']).toBe('nosniff')
            expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
            expect(res.headers['content-length']).toBe('9')
        })

        it('refuses links, folders, missing files and names that leave the folder', async () => {
            expect((await download(ownerToken, runningId, 'passwd')).status).toBe(404)
            expect((await download(ownerToken, runningId, 'folder')).status).toBe(404)
            expect((await download(ownerToken, runningId, 'missing.txt')).status).toBe(404)
            // a bare .. (or %2E%2E) is folded away by the URL itself: it never reaches this
            // route, so no file goes out
            for (const name of ['..', '%2E%2E']) {
                const res = await download(ownerToken, runningId, name)
                expect(res.headers['content-disposition']).toBeUndefined()
            }
            expect(commands.some((command) => command.envs?.NAME?.includes('..'))).toBe(false)
            expect((await download(ownerToken, runningId, 'a..b')).status).toBe(400)
            expect((await download(ownerToken, runningId, '..%2Fx')).status).toBe(400)
            expect((await download(ownerToken, runningId, 'a%2Fb')).status).toBe(400)
            expect((await download(ownerToken, runningId, '.hidden')).status).toBe(400)
        })

        it('does not give a file to another user', async () => {
            const res = await download(strangerToken, runningId, 'old.csv')
            expect(res.status).toBe(404)
            expect((await download(ownerToken, pausedId, 'old.csv')).status).toBe(409)
        })
    })
})
