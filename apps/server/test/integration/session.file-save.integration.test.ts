import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { prisma } from '@december/database'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import {
    setMockSandboxRunner,
    setMockSandboxWriter,
} from '../../src/modules/platform/platform.utils'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

import type {
    SandboxCommandOptions,
    SandboxFileWriteOptions,
} from '../../src/modules/platform/platform.utils'

// PUT /session/:id/file: the Editor tab saves a file into the session machine
describe('PUT /session/:id/file', () => {
    const stamp = Date.now()
    const SECRET = `save-secret-${stamp}`

    let ownerId: string
    let strangerId: string
    let ownerToken: string
    let runningId: string
    let pausedId: string
    let noMachineId: string
    let otherId: string

    const runningVm = `vm-save-${stamp}`
    const otherVm = `vm-save-other-${stamp}`

    // each sandbox is a folder here, and its /tmp a folder beside them
    const machinesDir = mkdtempSync(join(tmpdir(), 'december-save-machines-'))
    const machineRoot = (vmId: string) => join(machinesDir, vmId)
    const machineTmp = (path: string) => join(machinesDir, 'tmp', basename(path))
    const writeMachineFile = (vmId: string, path: string, content: string) => {
        const file = join(machineRoot(vmId), path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, content)
    }
    const readMachineFile = (vmId: string, path: string) =>
        readFileSync(join(machineRoot(vmId), path), 'utf8')

    let commands: SandboxCommandOptions[] = []
    let writes: SandboxFileWriteOptions[] = []
    let failWrite = false

    const put = (token: string, sessionId: string, body: object) =>
        request(app)
            .put(`/api/v1/session/${sessionId}/file`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body)

    const makeUser = async (label: string) => {
        const email = `session-save-${label}-${stamp}@example.com`
        const user = await prisma.user.create({
            data: { email, name: `Save ${label}`, emailVerified: true, creditBalance: 5000 },
        })
        const token = authCookieToken(await signInWithPassword(app, email))
        return { id: user.id, token }
    }

    beforeAll(async () => {
        mkdirSync(join(machinesDir, 'tmp'), { recursive: true })
        setMockSandboxWriter(async (options) => {
            writes.push(options)
            if (failWrite) throw new Error('sandbox is gone')
            writeFileSync(machineTmp(options.path), options.content)
        })
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            const { sandboxId, command, envs } = options
            const run = Bun.spawnSync(['bash', '-c', command], {
                env: {
                    PATH: process.env.PATH,
                    ...envs,
                    ROOT: machineRoot(String(sandboxId)),
                    TMP: machineTmp(String(envs?.TMP)),
                },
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

        const running = await prisma.session.create({
            data: { userId: ownerId, title: 'Save', vmId: runningVm, sandboxStatus: 'RUNNING' },
        })
        runningId = running.id
        writeMachineFile(runningVm, 'src/app.ts', 'old')

        const paused = await prisma.session.create({
            data: {
                userId: ownerId,
                title: 'Paused',
                vmId: `vm-save-paused-${stamp}`,
                sandboxStatus: 'PAUSED',
            },
        })
        pausedId = paused.id

        const none = await prisma.session.create({ data: { userId: ownerId, title: 'None' } })
        noMachineId = none.id

        const other = await prisma.session.create({
            data: { userId: strangerId, title: 'Other', vmId: otherVm, sandboxStatus: 'RUNNING' },
        })
        otherId = other.id
        writeMachineFile(otherVm, 'private.txt', SECRET)
    })

    beforeEach(() => {
        commands = []
        writes = []
        failWrite = false
    })

    afterAll(async () => {
        setMockSandboxRunner(null)
        setMockSandboxWriter(null)
        rmSync(machinesDir, { recursive: true, force: true })
        const ids = [ownerId, strangerId].filter(Boolean)
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) {
            await cleanupTestUser({ id })
        }
    })

    it('saves the text over the file (200)', async () => {
        const content = 'export const é = 1\n'
        const res = await put(ownerToken, runningId, { path: '//src/app.ts', content })
        expect(res.status).toBe(200)
        expect(res.body.message).toBe('session file saved successfully')
        expect(res.body.data).toEqual({ path: 'src/app.ts', size: Buffer.byteLength(content) })
        expect(readMachineFile(runningVm, 'src/app.ts')).toBe(content)

        expect(writes).toHaveLength(1)
        expect(writes[0].sandboxId).toBe(runningVm)
        expect(writes[0].content).toBe(content)
        expect(writes[0].path).toMatch(/^\/tmp\/december-save-[0-9a-f-]{36}$/)

        expect(commands).toHaveLength(1)
        expect(commands[0].envs).toEqual({
            ROOT: '/workspace',
            FILE_PATH: 'src/app.ts',
            TMP: writes[0].path,
        })
        expect(commands[0].command).not.toContain('src/app.ts')
        // the script removed the temp file
        expect(existsSync(machineTmp(writes[0].path))).toBe(false)
    })

    it('refuses a path the script will not write (400)', async () => {
        const res = await put(ownerToken, runningId, {
            path: `../${otherVm}/private.txt`,
            content: 'overwritten',
        })
        expect(res.status).toBe(400)
        expect(res.body.message).toBe('Could not save this path.')
        expect(readMachineFile(otherVm, 'private.txt')).toBe(SECRET)
    })

    it('makes no folder (400)', async () => {
        const res = await put(ownerToken, runningId, { path: 'new/dir/a.ts', content: 'x' })
        expect(res.status).toBe(400)
        expect(existsSync(join(machineRoot(runningVm), 'new'))).toBe(false)
    })

    it('refuses a missing or empty path (400)', async () => {
        for (const body of [{ content: 'x' }, { path: '', content: 'x' }]) {
            const res = await put(ownerToken, runningId, body)
            expect(res.status).toBe(400)
            expect(res.body.errors.path).toBeDefined()
        }
        expect(commands).toHaveLength(0)
    })

    it('refuses a missing content (400)', async () => {
        const res = await put(ownerToken, runningId, { path: 'src/app.ts' })
        expect(res.status).toBe(400)
        expect(res.body.errors.content).toBeDefined()
    })

    it('refuses text over 1 MB (413)', async () => {
        const res = await put(ownerToken, runningId, {
            path: 'src/app.ts',
            content: 'é'.repeat(500_001),
        })
        expect(res.status).toBe(413)
        expect(res.body.message).toBe('This file is too big to save here.')
        expect(writes).toHaveLength(0)
    })

    it('refuses a session with no machine (409)', async () => {
        const res = await put(ownerToken, noMachineId, { path: 'a.ts', content: 'x' })
        expect(res.status).toBe(409)
        expect(res.body.message).toBe('This session has no machine. Send a message to start one.')
    })

    it('refuses a paused computer and does not wake it (409)', async () => {
        const res = await put(ownerToken, pausedId, { path: 'a.ts', content: 'x' })
        expect(res.status).toBe(409)
        expect(res.body.message).toBe('The computer is paused. Resume it to save.')
        expect(writes).toHaveLength(0)
        expect(commands).toHaveLength(0)
    })

    it("never writes another user's session (404)", async () => {
        const res = await put(ownerToken, otherId, { path: 'private.txt', content: 'x' })
        expect(res.status).toBe(404)
        expect(res.body.data).toBeUndefined()
        expect(readMachineFile(otherVm, 'private.txt')).toBe(SECRET)
        expect(writes).toHaveLength(0)
    })

    it('answers 502 when the sandbox fails', async () => {
        failWrite = true
        const res = await put(ownerToken, runningId, { path: 'src/app.ts', content: 'x' })
        expect(res.status).toBe(502)
        expect(res.body.message).toBe('Could not save the file to the session machine.')
    })
})
