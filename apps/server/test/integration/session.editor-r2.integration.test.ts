import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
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
import { MAX_PICTURE_BYTES } from '../../src/modules/session/session.utils'
import { CHECK_SCRIPT } from '../../src/modules/sessioncommand/sessioncommand.utils'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// Editor round 1.1: pictures, branch, search options, replace all, folders, check, format
describe('Editor round 1.1 routes', () => {
    const stamp = Date.now()
    const SECRET = `editor-r2-secret-${stamp}`

    let ownerToken: string
    let limitToken: string
    const userIds: string[] = []
    let runningId: string
    let pausedId: string
    let noMachineId: string
    let otherId: string
    let limitId: string

    const runningVm = `vm-editor-r2-${stamp}`
    const otherVm = `vm-editor-r2-other-${stamp}`

    // each sandbox is a folder here (its /workspace), its /tmp a folder beside them, and
    // the tools of the machine (npm, prettier stand-ins) a bin folder first in PATH
    const machinesDir = mkdtempSync(join(tmpdir(), 'december-editor-r2-machines-'))
    const fakeBin = join(machinesDir, 'bin')
    const machineRoot = (vmId: string) => join(machinesDir, vmId)
    const machineTmp = (path: string) => join(machinesDir, 'tmp', basename(path))
    const machineFile = (path: string) => join(machineRoot(runningVm), path)
    const writeMachineFile = (path: string, content: string | Buffer, vmId = runningVm) => {
        const file = join(machineRoot(vmId), path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, content)
    }
    const tool = (path: string, body: string) => {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, `#!/bin/bash\n${body}\n`)
        chmodSync(path, 0o755)
    }

    let commands: SandboxCommandOptions[] = []
    // a check waits on this while it is set, so a second one can be sent meanwhile
    let holdCheck: Promise<void> | null = null
    let checkStarted: (() => void) | null = null
    // a machine with no node: PATH has the shell tools only
    let noNode = false
    const noNodeBin = join(machinesDir, 'no-node-bin')

    const as = (token: string) => {
        const send = (method: 'get' | 'post' | 'delete', path: string) =>
            request(app)
                [method](`/api/v1/session${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)
        return {
            get: (path: string) => send('get', path),
            post: (path: string, body: object = {}) => send('post', path).send(body),
            delete: (path: string) => send('delete', path),
        }
    }

    const makeUser = async (label: string) => {
        const email = `session-editor-r2-${label}-${stamp}@example.com`
        const user = await prisma.user.create({
            data: { email, name: `Editor ${label}`, emailVerified: true, creditBalance: 5000 },
        })
        userIds.push(user.id)
        const token = authCookieToken(await signInWithPassword(app, email))
        return { id: user.id, token }
    }

    const makeSession = async (userId: string, data: Record<string, unknown> = {}) =>
        (await prisma.session.create({ data: { userId, title: 'Editor r2', ...data } })).id

    beforeAll(async () => {
        mkdirSync(join(machinesDir, 'tmp'), { recursive: true })
        mkdirSync(noNodeBin, { recursive: true })
        for (const name of ['git', 'find', 'head', 'cut', 'grep', 'cat']) {
            const found = Bun.which(name)
            if (found) symlinkSync(found, join(noNodeBin, name))
        }
        mkdirSync(machineRoot(runningVm), { recursive: true })
        setMockSandboxWriter(async (options) => {
            writeFileSync(machineTmp(options.path), options.content)
        })
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            const { sandboxId, command, envs } = options
            if (command === CHECK_SCRIPT && holdCheck) {
                checkStarted?.()
                await holdCheck
            }
            const root = machineRoot(String(sandboxId))
            const run = Bun.spawnSync(['/bin/bash', '-c', command], {
                cwd: existsSync(root) ? root : machinesDir,
                env: {
                    PATH: noNode ? noNodeBin : `${fakeBin}:${process.env.PATH}`,
                    HOME: machinesDir,
                    ...envs,
                    ...(envs?.ROOT ? { ROOT: root } : {}),
                    ...(envs?.TMP ? { TMP: machineTmp(envs.TMP) } : {}),
                    ...(envs?.LIST ? { LIST: machineTmp(envs.LIST) } : {}),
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
        const limited = await makeUser('limit')
        ownerToken = owner.token
        limitToken = limited.token

        runningId = await makeSession(owner.id, { vmId: runningVm, sandboxStatus: 'RUNNING' })
        pausedId = await makeSession(owner.id, {
            vmId: `vm-editor-r2-paused-${stamp}`,
            sandboxStatus: 'PAUSED',
        })
        noMachineId = await makeSession(owner.id)
        otherId = await makeSession(stranger.id, { vmId: otherVm, sandboxStatus: 'RUNNING' })
        limitId = await makeSession(limited.id)
        writeMachineFile('private.png', SECRET, otherVm)
        writeMachineFile('private.txt', SECRET, otherVm)
        // three sign-ins: slower than the default 5 s when the test database is busy
    }, 30_000)

    beforeEach(() => {
        commands = []
        holdCheck = null
        checkStarted = null
        noNode = false
    })

    afterAll(async () => {
        setMockSandboxRunner(null)
        setMockSandboxWriter(null)
        rmSync(machinesDir, { recursive: true, force: true })
        await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
        for (const id of userIds) {
            await cleanupTestUser({ id })
        }
    })

    describe('GET /session/:id/file?raw=1 (FL1)', () => {
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 9])

        it('sends a picture in base64 with its type and size', async () => {
            writeMachineFile('img/logo.png', png)
            const res = await as(ownerToken).get(`/${runningId}/file?path=/img/logo.png&raw=1`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                path: 'img/logo.png',
                size: png.length,
                mime: 'image/png',
                base64: png.toString('base64'),
            })
            expect(commands[0]?.envs).toEqual({ ROOT: '/workspace', FILE_PATH: 'img/logo.png' })
        })

        it('svg has its own type; raw=0 is the text read', async () => {
            writeMachineFile('img/icon.svg', '<svg/>')
            const svg = await as(ownerToken).get(`/${runningId}/file?path=img/icon.svg&raw=1`)
            expect(svg.body.data.mime).toBe('image/svg+xml')
            const text = await as(ownerToken).get(`/${runningId}/file?path=img/icon.svg&raw=0`)
            expect(text.body.data.content).toBe('<svg/>')
        })

        it('a text read of a file that is not there is a 404, never an empty file', async () => {
            const res = await as(ownerToken).get(`/${runningId}/file?path=src/gone.ts&raw=0`)
            expect(res.status).toBe(404)
            expect(res.body.message).toBe(
                'This file is not there. It was deleted, or it links outside the project.'
            )
        })

        it('refuses a file that is not a picture (400) without running anything', async () => {
            const res = await as(ownerToken).get(`/${runningId}/file?path=a.txt&raw=1`)
            expect(res.status).toBe(400)
            expect(res.body.message).toBe('This file is not a picture')
            expect(commands).toHaveLength(0)
            const bad = await as(ownerToken).get(`/${runningId}/file?path=a.png&raw=2`)
            expect(bad.status).toBe(400)
        })

        it('refuses a picture over 5 MB (413)', async () => {
            writeMachineFile('img/big.png', Buffer.alloc(MAX_PICTURE_BYTES + 1))
            const res = await as(ownerToken).get(`/${runningId}/file?path=img/big.png&raw=1`)
            expect(res.status).toBe(413)
            expect(res.body.message).toBe('The picture is over 5 MB')
        })

        it('404 for a missing picture, one outside and another user', async () => {
            for (const path of ['img/none.png', `../${otherVm}/private.png`]) {
                const res = await as(ownerToken).get(`/${runningId}/file?path=${path}&raw=1`)
                expect(res.status).toBe(404)
            }
            const other = await as(ownerToken).get(`/${otherId}/file?path=private.png&raw=1`)
            expect(other.status).toBe(404)
            expect(JSON.stringify(other.body)).not.toContain(Buffer.from(SECRET).toString('base64'))
        })

        it('needs a machine (409)', async () => {
            const res = await as(ownerToken).get(`/${noMachineId}/file?path=a.png&raw=1`)
            expect(res.status).toBe(409)
        })
    })

    describe('GET /session/:id/files branch (LY5)', () => {
        it('has the branch of a git folder, and null when there is none', async () => {
            const plain = await as(ownerToken).get(`/${runningId}/files`)
            expect(plain.status).toBe(200)
            expect(plain.body.data.branch).toBeNull()

            Bun.spawnSync(['git', 'init', '-q', '-b', 'editor/r2'], {
                cwd: machineRoot(runningVm),
            })
            const repo = await as(ownerToken).get(`/${runningId}/files`)
            expect(repo.body.data.branch).toBe('editor/r2')
            expect(repo.body.data.files).toContain('img/logo.png')
            expect(repo.body.data.files).not.toContain('__DECEMBER_BRANCH__ editor/r2')
        })
    })

    describe('GET /session/:id/files/search options (FL5)', () => {
        beforeAll(() => {
            writeMachineFile('search/src/a.ts', 'const fooBar = foo(1)\nlet food = 2\n')
            writeMachineFile('search/src/gen/g.ts', 'foo generated\n')
            writeMachineFile('search/lib/b.js', 'FOO in js\n')
        })

        const search = (query: Record<string, string | string[]>) =>
            as(ownerToken).get(`/${runningId}/files/search`).query(query)
        const where = (res: { body: { data: { matches: { path: string; line: number }[] } } }) =>
            res.body.data.matches.map((m) => `${m.path}:${m.line}`).sort()

        it('regex, whole word and globs; the same answer shape', async () => {
            const regex = await search({ q: 'fo+\\(', regex: '1' })
            expect(regex.status).toBe(200)
            expect(Object.keys(regex.body.data).sort()).toEqual(['matches', 'truncated'])
            expect(where(regex)).toEqual(['search/src/a.ts:1'])

            const word = await search({ q: 'foo', word: '1', case: '1' })
            expect(where(word)).toEqual(['search/src/a.ts:1', 'search/src/gen/g.ts:1'])

            const globs = await search({ q: 'foo', include: 'search/src, *.js', exclude: 'gen' })
            expect(where(globs)).toEqual([
                'search/lib/b.js:1',
                'search/src/a.ts:1',
                'search/src/a.ts:2',
            ])
            const command = commands.at(-1)?.command ?? ''
            expect(command).toContain(`':(glob)search/src'`)
            expect(command).toContain(`':(exclude,glob)**/gen/**'`)
        })

        it('a pattern JS can not read (400); the machine never runs grep -E', async () => {
            for (const q of ['foo(', '[z-a]']) {
                const res = await search({ q, regex: '1' })
                expect(res.status).toBe(400)
                expect(res.body.message).toBe('The pattern is not valid')
            }
            expect(commands).toHaveLength(0)
            const fixed = await search({ q: 'foo(' })
            expect(fixed.status).toBe(200)
            // `\d` and `\s` are JS classes; the regex goes to node, never to grep -E
            const js = await search({ q: 'foo\\(\\d\\)', regex: '1' })
            expect(where(js)).toEqual(['search/src/a.ts:1'])
            expect(commands.at(-1)?.command).not.toContain('grep -E')
            expect(commands.at(-1)?.envs?.MODE).toBe('search')
        })

        it('422 when the machine has no node and the search needs it', async () => {
            noNode = true
            const res = await search({ q: 'foo', regex: '1' })
            expect(res.status).toBe(422)
            expect(res.body.message).toBe('Search needs Node.js on the computer.')
            // fixed text in a git folder is git grep: no node needed
            const fixed = await search({ q: 'foo' })
            expect(fixed.status).toBe(200)
            const replaced = await as(ownerToken).post(`/${runningId}/files/replace`, {
                query: 'foo',
                replacement: 'bar',
                regex: true,
            })
            expect(replaced.status).toBe(422)
            expect(replaced.body.message).toBe('Replace needs Node.js on the computer.')
        })

        it('refuses bad globs and flags (400) without running anything', async () => {
            for (const query of [
                { q: 'x', include: Array.from({ length: 11 }, (_, i) => `g${i}`).join(',') },
                { q: 'x', exclude: 'a'.repeat(101) },
                { q: 'x', include: 'a\nb' },
                { q: 'x', regex: 'yes' },
                { q: 'x', word: '2' },
            ]) {
                const res = await search(query)
                expect(res.status).toBe(400)
            }
            const glob = await search({ q: 'x', include: '[z-a]' })
            expect(glob.status).toBe(400)
            expect(glob.body.message).toBe('A file pattern is not valid')
            expect(commands).toHaveLength(0)
        })
    })

    describe('POST /session/:id/files/replace (FL5)', () => {
        const replace = (body: object, token = ownerToken, id = runningId) =>
            as(token).post(`/${id}/files/replace`, body)

        it('replaces every match in the matching files and says where', async () => {
            writeMachineFile('rep/a.ts', 'const foo = foo(1)\nlet food = 2\n')
            writeMachineFile('rep/b.ts', 'Foo here\n')
            writeMachineFile('rep/gen/c.ts', 'foo\n')
            const res = await replace({
                query: 'foo',
                replacement: 'bar',
                matchCase: true,
                regex: false,
                word: true,
                include: 'rep',
                exclude: 'gen',
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ files: 1, replacements: 2, paths: ['rep/a.ts'] })
            expect(readFileSync(machineFile('rep/a.ts'), 'utf8')).toBe(
                'const bar = bar(1)\nlet food = 2\n'
            )
            expect(readFileSync(machineFile('rep/b.ts'), 'utf8')).toBe('Foo here\n')
            expect(readFileSync(machineFile('rep/gen/c.ts'), 'utf8')).toBe('foo\n')
            const sent = commands[0]
            expect(sent?.envs?.REPLACEMENT).toBe('bar')
            expect(sent?.command).not.toContain('bar')
        })

        it('regex groups in the replacement; a list of globs works too', async () => {
            writeMachineFile('rep2/x.ts', 'call(a, b)\n')
            const res = await replace({
                query: 'call\\((\\w), (\\w)\\)',
                replacement: 'call($2, $1)',
                matchCase: false,
                regex: true,
                word: false,
                include: ['rep2'],
            })
            expect(res.status).toBe(200)
            expect(res.body.data.replacements).toBe(1)
            expect(readFileSync(machineFile('rep2/x.ts'), 'utf8')).toBe('call(b, a)\n')
        })

        it('changes at most 200 files', async () => {
            for (let i = 0; i < 205; i++) writeMachineFile(`many/f${i}.txt`, 'needle\n')
            const res = await replace({
                query: 'needle',
                replacement: 'pin',
                matchCase: true,
                regex: false,
                word: false,
                include: 'many',
            })
            expect(res.status).toBe(200)
            expect(res.body.data.files).toBe(200)
            expect(res.body.data.paths).toHaveLength(200)
        }, 30_000)

        it('refuses bad bodies and patterns (400)', async () => {
            const base = {
                query: 'x',
                replacement: 'y',
                matchCase: false,
                regex: false,
                word: false,
            }
            for (const body of [
                { ...base, query: '' },
                { ...base, query: 'a'.repeat(201) },
                { ...base, query: 'a\nb' },
                { ...base, replacement: 'r'.repeat(1001) },
                { ...base, replacement: undefined },
                { ...base, regex: 'yes' },
                { ...base, include: 'a,'.repeat(11) + 'b' },
            ]) {
                const res = await replace(body)
                expect(res.status).toBe(400)
            }
            expect(commands).toHaveLength(0)
            const bad = await replace({ ...base, query: 'x(', regex: true })
            expect(bad.body.message).toBe('The pattern is not valid')
            const empty = await replace({ ...base, query: 'x*', regex: true })
            expect(empty.status).toBe(400)
            expect(empty.body.message).toBe('The pattern matches empty text')
            const range = await replace({ ...base, query: '[z-a]', regex: true })
            expect(range.status).toBe(400)
            expect(range.body.message).toBe('The pattern is not valid')
        })

        it('needs the owner and a running machine', async () => {
            const body = { query: 'x', replacement: 'y' }
            expect((await replace(body, ownerToken, otherId)).status).toBe(404)
            expect((await replace(body, ownerToken, noMachineId)).status).toBe(409)
            const paused = await replace(body, ownerToken, pausedId)
            expect(paused.status).toBe(409)
            expect(paused.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(commands).toHaveLength(0)
            expect(readFileSync(join(machineRoot(otherVm), 'private.txt'), 'utf8')).toBe(SECRET)
        })
    })

    describe('folders (FL3)', () => {
        it('POST /folder makes a folder and its parents (201)', async () => {
            const res = await as(ownerToken).post(`/${runningId}/folder`, { path: '/fold/a/b/' })
            expect(res.status).toBe(201)
            expect(res.body.data).toEqual({ path: 'fold/a/b' })
            expect(existsSync(machineFile('fold/a/b'))).toBe(true)
            expect(commands[0]?.envs).toEqual({ ROOT: '/workspace', FILE_PATH: 'fold/a/b' })
        })

        it('409 when the name is taken, by a folder or a file', async () => {
            writeMachineFile('fold/file.txt', 'f')
            for (const path of ['fold/a', 'fold/file.txt']) {
                const res = await as(ownerToken).post(`/${runningId}/folder`, { path })
                expect(res.status).toBe(409)
                expect(res.body.message).toBe('That name is taken')
            }
        })

        it('refuses bad paths (400)', async () => {
            for (const path of ['', '/', '.', '../x', 'a/../../x', '.git', '.git/hooks']) {
                const res = await as(ownerToken).post(`/${runningId}/folder`, { path })
                expect(res.status).toBe(400)
            }
            const under = await as(ownerToken).post(`/${runningId}/folder`, {
                path: 'fold/file.txt/x',
            })
            expect(under.status).toBe(400)
        })

        it('DELETE /folder deletes a folder and everything in it', async () => {
            writeMachineFile('gone/deep/x.ts', 'x')
            const res = await as(ownerToken).delete(`/${runningId}/folder?path=gone`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ path: 'gone' })
            expect(existsSync(machineFile('gone'))).toBe(false)
        })

        it('DELETE /folder: 404 missing, 400 for the workspace, .git and a file', async () => {
            const missing = await as(ownerToken).delete(`/${runningId}/folder?path=nope`)
            expect(missing.status).toBe(404)
            for (const path of ['.', '/', '.git', '.git/refs', '../x']) {
                const res = await as(ownerToken).delete(`/${runningId}/folder`).query({ path })
                expect(res.status).toBe(400)
            }
            const file = await as(ownerToken).delete(`/${runningId}/folder?path=fold/file.txt`)
            expect(file.status).toBe(400)
            expect(file.body.message).toBe('This is not a folder.')
            expect(existsSync(machineFile('.git'))).toBe(true)
            expect(existsSync(machineFile('fold/file.txt'))).toBe(true)
        })

        it('rename moves a folder, never over a name (409)', async () => {
            writeMachineFile('ren/old/a.ts', 'a')
            writeMachineFile('ren/taken/b.ts', 'b')
            const ok = await as(ownerToken).post(`/${runningId}/file/rename`, {
                from: 'ren/old',
                to: 'ren/new',
            })
            expect(ok.status).toBe(200)
            expect(readFileSync(machineFile('ren/new/a.ts'), 'utf8')).toBe('a')
            const taken = await as(ownerToken).post(`/${runningId}/file/rename`, {
                from: 'ren/new',
                to: 'ren/taken',
            })
            expect(taken.status).toBe(409)
            expect(readFileSync(machineFile('ren/taken/b.ts'), 'utf8')).toBe('b')
        })

        it('needs the owner and a running machine', async () => {
            const other = await as(ownerToken).delete(`/${otherId}/folder?path=x`)
            expect(other.status).toBe(404)
            expect((await as(ownerToken).post(`/${otherId}/folder`, { path: 'x' })).status).toBe(
                404
            )
            for (const id of [pausedId, noMachineId]) {
                expect((await as(ownerToken).post(`/${id}/folder`, { path: 'x' })).status).toBe(409)
                expect((await as(ownerToken).delete(`/${id}/folder?path=x`)).status).toBe(409)
            }
            expect(commands).toHaveLength(0)
        })
    })

    describe('POST /session/:id/file/format (LS4)', () => {
        beforeAll(() => {
            // a prettier that upper-cases, and fails on SYNTAX
            tool(
                machineFile('node_modules/.bin/prettier'),
                [
                    'text=$(cat)',
                    'if [[ "$text" == *SYNTAX* ]]; then echo "[error] $2: SyntaxError: Unexpected token (1:1)" >&2; exit 2; fi',
                    'printf "%s\\n" "${text^^}"',
                ].join('\n')
            )
            writeMachineFile('fmt/a.ts', 'on disk')
        })

        const format = (body: object, id = runningId) =>
            as(ownerToken).post(`/${id}/file/format`, body)

        it('formats the text with the project prettier and does not write the file', async () => {
            const res = await format({ path: 'fmt/a.ts', content: 'const a = 1' })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                path: 'fmt/a.ts',
                content: 'CONST A = 1\n',
                formatter: 'prettier',
            })
            expect(readFileSync(machineFile('fmt/a.ts'), 'utf8')).toBe('on disk')
            expect(commands[0]?.command).not.toContain('const a = 1')
        })

        it('422 when no formatter fits, or with the error line when it fails', async () => {
            const none = await format({ path: 'notes.txt', content: 'x' })
            expect(none.status).toBe(422)
            expect(none.body.message).toBe('No formatter for this file')
            const failed = await format({ path: 'fmt/a.ts', content: 'SYNTAX' })
            expect(failed.status).toBe(422)
            expect(failed.body.message).toBe(
                '[error] fmt/a.ts: SyntaxError: Unexpected token (1:1)'
            )
        })

        it('413 over 1 MB; 400 for a bad body or path', async () => {
            const big = await format({ path: 'a.ts', content: 'x'.repeat(1_000_001) })
            expect(big.status).toBe(413)
            for (const body of [
                { path: 'a.ts' },
                { content: 'x' },
                { path: '../a.ts', content: '' },
            ]) {
                expect((await format(body)).status).toBe(400)
            }
        })

        it('needs the owner and a running machine', async () => {
            expect((await format({ path: 'a.ts', content: '' }, otherId)).status).toBe(404)
            expect((await format({ path: 'a.ts', content: '' }, noMachineId)).status).toBe(409)
            const paused = await format({ path: 'a.ts', content: '' }, pausedId)
            expect(paused.status).toBe(409)
            expect(paused.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(commands).toHaveLength(0)
        })
    })

    describe('POST /session/:id/check (LS2)', () => {
        const check = (id = runningId, token = ownerToken) => as(token).post(`/${id}/check`, {})

        it('nothing to run: ran is empty', async () => {
            const res = await check()
            expect(res.status).toBe(200)
            expect(res.body.data).toMatchObject({ problems: [], ran: [], truncated: false })
            expect(typeof res.body.data.durationMs).toBe('number')
        })

        it('runs the typecheck script and keeps the problems whose file is there', async () => {
            writeMachineFile(
                'package.json',
                JSON.stringify({ scripts: { typecheck: 'turbo typecheck' } })
            )
            writeMachineFile('apps/web/src/page.tsx', 'x')
            tool(
                join(fakeBin, 'npm'),
                [
                    'echo "> $2"',
                    `echo "web:typecheck: src/page.tsx(3,5): error TS2322: Type 'string' is not assignable."`,
                    'echo "web:typecheck: src/gone.tsx(1,1): error TS2304: Cannot find name."',
                    'echo "web:typecheck: /etc/passwd(1,1): error TS1: outside"',
                    'exit 2',
                ].join('\n')
            )
            const res = await check()
            expect(res.status).toBe(200)
            expect(res.body.data.ran).toEqual(['npm run typecheck'])
            expect(res.body.data.problems).toEqual([
                {
                    path: 'apps/web/src/page.tsx',
                    line: 3,
                    column: 5,
                    severity: 'error',
                    message: "Type 'string' is not assignable.",
                    source: 'tsc',
                    code: 'TS2322',
                },
            ])
            expect(res.body.data.truncated).toBe(false)
            // the second command finds the files: the list went through a file, not the text
            expect(commands).toHaveLength(2)
            expect(commands[1]?.command).not.toContain('page.tsx')
            expect(existsSync(machineTmp(String(commands[1]?.envs?.LIST)))).toBe(false)
        })

        it('one check at a time per session (409)', async () => {
            let release: () => void = () => undefined
            holdCheck = new Promise<void>((resolve) => {
                release = resolve
            })
            const started = new Promise<void>((resolve) => {
                checkStarted = resolve
            })
            const first = check().then((res) => res)
            await started
            const second = await check()
            expect(second.status).toBe(409)
            expect(second.body.message).toBe('A check is already running')
            release()
            expect((await first).status).toBe(200)
            holdCheck = null
            expect((await check()).status).toBe(200)
        })

        it('needs the owner and a running machine', async () => {
            expect((await check(otherId)).status).toBe(404)
            expect((await check(noMachineId)).status).toBe(409)
            const paused = await check(pausedId)
            expect(paused.status).toBe(409)
            expect(paused.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(commands).toHaveLength(0)
        })

        it('at most 30 checks a minute per user (429)', async () => {
            const statuses: number[] = []
            for (let i = 0; i < 31; i++) {
                statuses.push((await check(limitId, limitToken)).status)
            }
            expect(statuses.slice(0, 30).every((status) => status === 409)).toBe(true)
            expect(statuses[30]).toBe(429)
        }, 30_000)
    })
})
