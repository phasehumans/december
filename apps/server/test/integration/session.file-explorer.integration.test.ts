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

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// the Editor's Explorer: new file (PUT create), DELETE /session/:id/file and
// POST /session/:id/file/rename write into the session machine
describe('Explorer file routes', () => {
    const stamp = Date.now()
    const SECRET = `explorer-secret-${stamp}`

    let ownerId: string
    let strangerId: string
    let ownerToken: string
    let runningId: string
    let pausedId: string
    let noMachineId: string
    let otherId: string

    const runningVm = `vm-explorer-${stamp}`
    const otherVm = `vm-explorer-other-${stamp}`

    // each sandbox is a folder here, and its /tmp a folder beside them
    const machinesDir = mkdtempSync(join(tmpdir(), 'december-explorer-machines-'))
    const machineRoot = (vmId: string) => join(machinesDir, vmId)
    const machineTmp = (path: string) => join(machinesDir, 'tmp', basename(path))
    const writeMachineFile = (vmId: string, path: string, content: string) => {
        const file = join(machineRoot(vmId), path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, content)
    }
    const machineFile = (vmId: string, path: string) => join(machineRoot(vmId), path)

    let commands: SandboxCommandOptions[] = []
    let failRun = false

    const send = (method: 'put' | 'delete' | 'post', token: string, path: string) =>
        request(app)
            [method](`/api/v1/session${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    const create = (token: string, sessionId: string, path: string) =>
        send('put', token, `/${sessionId}/file`).send({ path, content: '', create: true })
    const remove = (token: string, sessionId: string, path?: string) =>
        send('delete', token, `/${sessionId}/file`).query(path === undefined ? {} : { path })
    const rename = (token: string, sessionId: string, body: object) =>
        send('post', token, `/${sessionId}/file/rename`).send(body)

    const makeUser = async (label: string) => {
        const email = `session-explorer-${label}-${stamp}@example.com`
        const user = await prisma.user.create({
            data: { email, name: `Explorer ${label}`, emailVerified: true, creditBalance: 5000 },
        })
        const token = authCookieToken(await signInWithPassword(app, email))
        return { id: user.id, token }
    }

    beforeAll(async () => {
        mkdirSync(join(machinesDir, 'tmp'), { recursive: true })
        setMockSandboxWriter(async (options) => {
            writeFileSync(machineTmp(options.path), options.content)
        })
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            if (failRun) throw new Error('sandbox is gone')
            const { sandboxId, command, envs } = options
            const run = Bun.spawnSync(['bash', '-c', command], {
                env: {
                    PATH: process.env.PATH,
                    ...envs,
                    ROOT: machineRoot(String(sandboxId)),
                    ...(envs?.TMP ? { TMP: machineTmp(String(envs.TMP)) } : {}),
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

        runningId = (
            await prisma.session.create({
                data: {
                    userId: ownerId,
                    title: 'Explorer',
                    vmId: runningVm,
                    sandboxStatus: 'RUNNING',
                },
            })
        ).id
        mkdirSync(join(machineRoot(runningVm), 'src'), { recursive: true })

        pausedId = (
            await prisma.session.create({
                data: {
                    userId: ownerId,
                    title: 'Paused',
                    vmId: `vm-explorer-paused-${stamp}`,
                    sandboxStatus: 'PAUSED',
                },
            })
        ).id
        noMachineId = (await prisma.session.create({ data: { userId: ownerId, title: 'None' } })).id
        otherId = (
            await prisma.session.create({
                data: {
                    userId: strangerId,
                    title: 'Other',
                    vmId: otherVm,
                    sandboxStatus: 'RUNNING',
                },
            })
        ).id
        writeMachineFile(otherVm, 'private.txt', SECRET)
    })

    beforeEach(() => {
        commands = []
        failRun = false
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

    describe('new file (PUT with create)', () => {
        it('makes an empty file (201)', async () => {
            const res = await create(ownerToken, runningId, 'src/new.ts')
            expect(res.status).toBe(201)
            expect(res.body.data).toEqual({ path: 'src/new.ts', size: 0 })
            expect(readFileSync(machineFile(runningVm, 'src/new.ts'), 'utf8')).toBe('')
            expect(commands[0].envs?.CREATE).toBe('1')
        })

        it('refuses a name that is taken (409) and keeps the file', async () => {
            writeMachineFile(runningVm, 'src/taken.ts', 'mine')
            const res = await create(ownerToken, runningId, 'src/taken.ts')
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('A file with this name is already there.')
            expect(readFileSync(machineFile(runningVm, 'src/taken.ts'), 'utf8')).toBe('mine')
        })

        it('a save with no create flag still writes over the file', async () => {
            writeMachineFile(runningVm, 'src/over.ts', 'old')
            const res = await send('put', ownerToken, `/${runningId}/file`).send({
                path: 'src/over.ts',
                content: 'new',
            })
            expect(res.status).toBe(200)
            expect(commands[0].envs?.CREATE).toBeUndefined()
            expect(readFileSync(machineFile(runningVm, 'src/over.ts'), 'utf8')).toBe('new')
        })

        it('refuses a bad create flag (400)', async () => {
            const res = await send('put', ownerToken, `/${runningId}/file`).send({
                path: 'src/x.ts',
                content: '',
                create: 'yes',
            })
            expect(res.status).toBe(400)
            expect(commands).toHaveLength(0)
        })
    })

    describe('DELETE /session/:id/file', () => {
        it('deletes a file (200)', async () => {
            writeMachineFile(runningVm, 'src/gone.ts', 'x')
            const res = await remove(ownerToken, runningId, '/src/gone.ts')
            expect(res.status).toBe(200)
            expect(res.body.message).toBe('session file deleted successfully')
            expect(res.body.data).toEqual({ path: 'src/gone.ts' })
            expect(existsSync(machineFile(runningVm, 'src/gone.ts'))).toBe(false)
            expect(commands[0].envs).toEqual({ ROOT: '/workspace', FILE_PATH: 'src/gone.ts' })
            expect(commands[0].command).not.toContain('src/gone.ts')
        })

        it('refuses bad paths (400)', async () => {
            for (const path of [`../${otherVm}/private.txt`, 'src', 'src/missing.ts']) {
                const res = await remove(ownerToken, runningId, path)
                expect(res.status).toBe(400)
                expect(res.body.message).toBe('Could not delete this path.')
            }
            expect(readFileSync(machineFile(otherVm, 'private.txt'), 'utf8')).toBe(SECRET)
            expect(existsSync(machineFile(runningVm, 'src'))).toBe(true)
        })

        it('refuses a missing or empty path (400) without running anything', async () => {
            for (const path of [undefined, '']) {
                const res = await remove(ownerToken, runningId, path)
                expect(res.status).toBe(400)
                expect(res.body.errors.path).toBeDefined()
            }
            expect(commands).toHaveLength(0)
        })

        it('needs a running machine (409)', async () => {
            const none = await remove(ownerToken, noMachineId, 'a.ts')
            expect(none.status).toBe(409)
            const paused = await remove(ownerToken, pausedId, 'a.ts')
            expect(paused.status).toBe(409)
            expect(paused.body.message).toBe('The computer is paused. Resume it to save.')
            expect(commands).toHaveLength(0)
        })

        it("never deletes in another user's session (404)", async () => {
            const res = await remove(ownerToken, otherId, 'private.txt')
            expect(res.status).toBe(404)
            expect(readFileSync(machineFile(otherVm, 'private.txt'), 'utf8')).toBe(SECRET)
            expect(commands).toHaveLength(0)
        })

        it('answers 502 when the sandbox fails', async () => {
            failRun = true
            const res = await remove(ownerToken, runningId, 'src/a.ts')
            expect(res.status).toBe(502)
        })
    })

    describe('POST /session/:id/file/rename', () => {
        it('renames a file (200)', async () => {
            writeMachineFile(runningVm, 'src/old.ts', 'text')
            const res = await rename(ownerToken, runningId, {
                from: 'src/old.ts',
                to: '/src/renamed.ts',
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ from: 'src/old.ts', to: 'src/renamed.ts' })
            expect(readFileSync(machineFile(runningVm, 'src/renamed.ts'), 'utf8')).toBe('text')
            expect(existsSync(machineFile(runningVm, 'src/old.ts'))).toBe(false)
            expect(commands[0].envs).toEqual({
                ROOT: '/workspace',
                FROM_PATH: 'src/old.ts',
                TO_PATH: 'src/renamed.ts',
            })
        })

        it('never writes over a file (409)', async () => {
            writeMachineFile(runningVm, 'src/one.ts', '1')
            writeMachineFile(runningVm, 'src/two.ts', '2')
            const res = await rename(ownerToken, runningId, {
                from: 'src/one.ts',
                to: 'src/two.ts',
            })
            expect(res.status).toBe(409)
            expect(readFileSync(machineFile(runningVm, 'src/two.ts'), 'utf8')).toBe('2')
        })

        it('refuses bad paths (400)', async () => {
            writeMachineFile(runningVm, 'src/stay.ts', 's')
            for (const body of [
                { from: 'src/stay.ts', to: `../${otherVm}/stolen.ts` },
                { from: `../${otherVm}/private.txt`, to: 'src/stolen.txt' },
                { from: 'src/stay.ts', to: 'new/dir/stay.ts' },
                // a folder can be renamed now (FL3), but never into itself
                { from: 'src', to: 'src/inner' },
            ]) {
                const res = await rename(ownerToken, runningId, body)
                expect(res.status).toBe(400)
                expect(res.body.message).toBe('Could not rename this path.')
            }
            expect(existsSync(machineFile(otherVm, 'stolen.ts'))).toBe(false)
            expect(existsSync(machineFile(runningVm, 'src/stolen.txt'))).toBe(false)
            expect(readFileSync(machineFile(otherVm, 'private.txt'), 'utf8')).toBe(SECRET)
        })

        it('refuses a missing from or to (400) without running anything', async () => {
            for (const body of [{ to: 'a.ts' }, { from: 'a.ts' }, { from: '', to: 'b.ts' }]) {
                const res = await rename(ownerToken, runningId, body)
                expect(res.status).toBe(400)
            }
            expect(commands).toHaveLength(0)
        })

        it('needs a running machine (409)', async () => {
            for (const id of [noMachineId, pausedId]) {
                const res = await rename(ownerToken, id, { from: 'a.ts', to: 'b.ts' })
                expect(res.status).toBe(409)
            }
            expect(commands).toHaveLength(0)
        })

        it("never renames in another user's session (404)", async () => {
            const res = await rename(ownerToken, otherId, { from: 'private.txt', to: 'x.txt' })
            expect(res.status).toBe(404)
            expect(readFileSync(machineFile(otherVm, 'private.txt'), 'utf8')).toBe(SECRET)
        })
    })
})
