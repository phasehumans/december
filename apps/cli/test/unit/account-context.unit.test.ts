import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { formatEnvironmentBlock } from '@december/agent'
import { SkillDiscoveryEngine } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { buildSettingsFromConfig } from '../../src/settings-menu'
import {
    accountOwnerOf,
    harnessAccountOptions,
    loadAccountStart,
} from '../../src/utils/account-context'

import type { ToolExecuteContext } from '@december/shared'

// a signed-in terminal session and the December account: memory, skills, saved commands

const jwt = (userId: string) =>
    `h.${Buffer.from(JSON.stringify({ userId, sessionId: 's' })).toString('base64url')}.sig`
const TOKEN = jwt('user-1')
const ctx = {} as ToolExecuteContext

type Call = { method: string; path: string; body: any; auth: string | null }

/** a server in memory, at the boundary of fetch */
const fakeServer = (state: {
    enabled?: boolean
    memories?: Array<{ id: string; content: string; source: string; enabled?: boolean }>
    skills?: Array<Record<string, unknown>>
    setup?: Record<string, unknown>
    fail?: 'network' | 'error' | 'hang' | 'unauthorized' | null
}) => {
    const calls: Call[] = []
    const json = (status: number, data: unknown, message = 'ok') =>
        new Response(JSON.stringify({ success: status < 400, message, data }), { status })
    const fetchImpl = (async (input: any, init: any = {}) => {
        const url = new URL(String(input))
        const call: Call = {
            method: init.method ?? 'GET',
            path: url.pathname.replace('/api/v1', '') + url.search,
            body: init.body ? JSON.parse(init.body) : undefined,
            auth: init.headers?.Authorization ?? null,
        }
        calls.push(call)
        if (state.fail === 'network') throw new TypeError('fetch failed')
        if (state.fail === 'error') return json(500, null, 'boom')
        if (state.fail === 'unauthorized') return json(401, null, 'Session expired')
        if (state.fail === 'hang') {
            return new Promise<Response>((_resolve, reject) => {
                // a real request holds a connection open. with nothing open, bun on windows
                // sleeps and AbortSignal.timeout never fires
                const open = setInterval(() => undefined, 20)
                init.signal?.addEventListener('abort', () => {
                    clearInterval(open)
                    reject(init.signal.reason)
                })
            })
        }
        const memories = (state.memories ??= [])
        if (call.path === '/connections/memory') {
            return json(200, { enabled: state.enabled !== false, memories })
        }
        if (call.path === '/connections/skills') return json(200, { skills: state.skills ?? [] })
        if (call.path.startsWith('/repository-setup?')) {
            return json(200, state.setup ?? { commands: [], testCommand: null })
        }
        if (call.path === '/connections/memory/notes' && call.method === 'POST') {
            if (state.enabled === false) return json(403, null, 'Saving memories is off.')
            const memory = {
                id: `note-${memories.length + 1}`,
                content: call.body.content,
                source: 'agent',
            }
            memories.unshift(memory)
            return json(201, { memory })
        }
        const id = call.path.match(/^\/connections\/memory\/notes\/(.+)$/)?.[1]
        const index = memories.findIndex((row) => row.id === id && row.source === 'agent')
        if (id && index < 0) return json(404, null, 'Memory not found')
        if (id && call.method === 'PATCH') {
            memories[index]!.content = call.body.content
            return json(200, { updated: true })
        }
        if (id && call.method === 'DELETE') {
            memories.splice(index, 1)
            return json(200, { deleted: true })
        }
        return json(404, null, 'not found')
    }) as unknown as typeof fetch
    return { calls, fetchImpl, state }
}

describe('loadAccountStart', () => {
    let decemberDir: string
    let workspaceDir: string

    beforeEach(() => {
        decemberDir = fs.mkdtempSync(path.join(os.tmpdir(), 'account-context-home-'))
        workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'account-context-ws-'))
    })

    afterEach(() => {
        fs.rmSync(decemberDir, { recursive: true, force: true })
        fs.rmSync(workspaceDir, { recursive: true, force: true })
    })

    const copyFile = (name: string) => path.join(decemberDir, 'account', name)
    const start = (
        server: ReturnType<typeof fakeServer>,
        fields: Partial<Parameters<typeof loadAccountStart>[0]> = {}
    ) =>
        loadAccountStart({
            config: { providers: { openai: 'sk-provider-key-123' }, decemberToken: TOKEN },
            workspaceDir,
            fetchImpl: server.fetchImpl,
            decemberDir,
            timeoutMs: 60,
            readRepository: () => undefined,
            ...fields,
        })

    const allMemories = () => [
        { id: 'u1', content: 'use tabs', source: 'user' },
        { id: 'a1', content: 'prefers bun', source: 'agent' },
        { id: 'a2', content: 'turned off', source: 'agent', enabled: false },
    ]

    it('makes no call and changes nothing when nobody is signed in', async () => {
        const server = fakeServer({ memories: allMemories() })
        const result = await start(server, {
            config: { providers: {} },
            readRepository: () => 'acme/app',
        })
        expect(result).toEqual({})
        expect(server.calls).toEqual([])
        expect(fs.existsSync(path.join(decemberDir, 'account'))).toBe(false)
        expect(harnessAccountOptions({ account: result, workspaceDir })).toEqual({})
        const rows = buildSettingsFromConfig({ providers: {} }).map((row) => row.id)
        expect(rows).not.toContain('account_memory')
        expect(rows).not.toContain('account_skills')
    })

    it('removes the copy of an account after a sign-out', async () => {
        const server = fakeServer({
            memories: allMemories(),
            skills: [{ name: 'deploy', description: 'd', body: 'b', runs: 'agent', enabled: true }],
        })
        await start(server)
        expect(fs.existsSync(copyFile('memory.json'))).toBe(true)
        expect(fs.existsSync(copyFile('skills.json'))).toBe(true)
        await start(server, { config: { providers: {} } })
        expect(fs.existsSync(copyFile('memory.json'))).toBe(false)
        expect(fs.existsSync(copyFile('skills.json'))).toBe(false)
    })

    it('reads the memory and gives the memory tool when memory is on', async () => {
        const server = fakeServer({ memories: allMemories() })
        const result = await start(server)
        expect(result.notice).toBeUndefined()
        expect(result.userRules).toContain('- use tabs')
        expect(result.userRules).toContain('- [m1] prefers bun')
        expect(result.userRules).not.toContain('turned off')
        expect(result.memoryTool?.name).toBe('memory')
        expect(server.calls.every((call) => call.auth === `Bearer ${TOKEN}`)).toBe(true)

        const saved = await result.memoryTool!.execute(
            { action: 'save', content: 'works on the api' },
            ctx
        )
        expect(saved).toBe('Saved as m2.')
        expect(server.calls.find((call) => call.method === 'POST')).toMatchObject({
            path: '/connections/memory/notes',
            body: { content: 'works on the api' },
        })
        expect(
            await result.memoryTool!.execute(
                { action: 'update', id: 'm1', content: 'prefers pnpm' },
                ctx
            )
        ).toBe('Updated m1.')
        expect(server.state.memories!.find((row) => row.id === 'a1')?.content).toBe('prefers pnpm')
        expect(await result.memoryTool!.execute({ action: 'delete', id: 'm1' }, ctx)).toBe(
            'Deleted m1.'
        )
        // the memory from the user has no handle: the tool cannot reach it
        expect(server.state.memories!.find((row) => row.id === 'u1')?.content).toBe('use tabs')
    })

    it('sends the title of the session with a new note', async () => {
        const server = fakeServer({ memories: [] })
        const result = await start(server, { sessionTitle: () => 'fix the tests' })
        await result.memoryTool!.execute({ action: 'save', content: 'likes short answers' }, ctx)
        expect(server.calls.find((call) => call.method === 'POST')?.body).toEqual({
            content: 'likes short answers',
            sessionTitle: 'fix the tests',
        })
    })

    it('follows the memory switch of the account: no notes and no tool', async () => {
        const server = fakeServer({ enabled: false, memories: allMemories() })
        const result = await start(server)
        expect(result.userRules).toContain('- use tabs')
        expect(result.userRules).not.toContain('prefers bun')
        expect(result.memoryTool).toBeUndefined()
    })

    it('reads the memories but gives no tool to a session that only reads', async () => {
        const server = fakeServer({ memories: allMemories() })
        const result = await start(server, { readOnly: true })
        expect(result.userRules).toContain('- [m1] prefers bun')
        expect(result.memoryTool).toBeUndefined()
    })

    it('makes no memory call and keeps no copy when the row in /settings is off', async () => {
        const server = fakeServer({ memories: allMemories() })
        await start(server)
        expect(fs.existsSync(copyFile('memory.json'))).toBe(true)
        server.calls.length = 0
        const result = await start(server, {
            config: { providers: {}, decemberToken: TOKEN, accountMemory: false },
        })
        expect(result.userRules).toBeUndefined()
        expect(result.memoryTool).toBeUndefined()
        expect(server.calls.map((call) => call.path)).toEqual(['/connections/skills'])
        expect(fs.existsSync(copyFile('memory.json'))).toBe(false)
    })

    it('makes no skills call and keeps no copy when the row in /settings is off', async () => {
        const server = fakeServer({
            skills: [{ name: 'deploy', description: 'd', body: 'b', runs: 'agent', enabled: true }],
        })
        await start(server)
        expect(fs.existsSync(copyFile('skills.json'))).toBe(true)
        server.calls.length = 0
        await start(server, {
            config: { providers: {}, decemberToken: TOKEN, accountSkills: false },
        })
        expect(server.calls.map((call) => call.path)).toEqual(['/connections/memory'])
        expect(fs.existsSync(copyFile('skills.json'))).toBe(false)
    })

    for (const fail of ['network', 'error', 'hang'] as const) {
        it(`starts with the last copy and says so (${fail})`, async () => {
            const server = fakeServer({
                memories: allMemories(),
                skills: [
                    { name: 'deploy', description: 'd', body: 'b', runs: 'agent', enabled: true },
                ],
                setup: { commands: [], testCommand: 'bun test' },
            })
            await start(server, { readRepository: () => 'Acme/App' })
            server.state.fail = fail
            const before = Date.now()
            const result = await start(server, { readRepository: () => 'Acme/App' })
            expect(Date.now() - before).toBeLessThan(1500)
            expect(result.userRules).toContain('- use tabs')
            expect(result.userRules).toContain('- [m1] prefers bun')
            expect(result.memoryTool?.name).toBe('memory')
            expect(result.commands).toEqual({ test: 'bun test' })
            expect(result.notice).toBe(
                'December is not reachable: account memory and skills and commands from the last copy.'
            )
            expect(result.notice).not.toContain('\n')
            expect(
                JSON.parse(fs.readFileSync(copyFile('skills.json'), 'utf8')).skills
            ).toHaveLength(1)

            // a write with no server gives an error to the model and does not throw
            const answer = await result.memoryTool!.execute(
                { action: 'save', content: 'x y z' },
                ctx
            )
            expect(String(answer)).toStartWith('Error: the memory is not changed.')
            expect(String(answer)).not.toContain(TOKEN)
        })
    }

    it('starts with nothing and says so when there is no copy', async () => {
        const server = fakeServer({ fail: 'network' })
        const result = await start(server, { readRepository: () => 'acme/app' })
        expect(result.userRules).toBeUndefined()
        expect(result.memoryTool).toBeUndefined()
        expect(result.commands).toBeUndefined()
        expect(result.notice).toBe(
            'December is not reachable: no account memory or skills in this session.'
        )
    })

    it('says that the sign-in ended, and still uses the copy', async () => {
        const server = fakeServer({ memories: allMemories() })
        await start(server)
        server.state.fail = 'unauthorized'
        const result = await start(server)
        expect(result.userRules).toContain('- use tabs')
        expect(result.notice).toStartWith('The December sign-in ended: account memory')
    })

    it('never uses the copy of another account', async () => {
        const server = fakeServer({
            memories: allMemories(),
            skills: [{ name: 'deploy', description: 'd', body: 'b', runs: 'agent', enabled: true }],
        })
        await start(server)
        server.state.fail = 'network'
        const result = await start(server, {
            config: { providers: {}, decemberToken: jwt('user-2') },
        })
        expect(result.userRules).toBeUndefined()
        expect(fs.existsSync(copyFile('skills.json'))).toBe(false)
        expect(accountOwnerOf(jwt('user-2'))).not.toBe(accountOwnerOf(TOKEN))
    })

    it('keeps the copy for the user only, with no token and no key in it', async () => {
        const server = fakeServer({
            memories: allMemories(),
            skills: [{ name: 'deploy', description: 'd', body: 'b', runs: 'agent', enabled: true }],
            setup: { commands: [], lintCommand: 'bun run lint' },
        })
        await start(server, { readRepository: () => 'acme/app' })
        for (const name of ['memory.json', 'skills.json', 'commands.json']) {
            const text = fs.readFileSync(copyFile(name), 'utf8')
            expect(text).not.toContain(TOKEN)
            expect(text).not.toContain('user-1')
            expect(text).not.toContain('sk-provider-key-123')
            if (process.platform !== 'win32') {
                expect(fs.statSync(copyFile(name)).mode & 0o777).toBe(0o600)
            }
        }
        if (process.platform !== 'win32') {
            expect(fs.statSync(path.join(decemberDir, 'account')).mode & 0o777).toBe(0o700)
        }
    })

    it('refuses to save a key of this machine in a memory', async () => {
        const server = fakeServer({ memories: [] })
        const result = await start(server)
        const answer = await result.memoryTool!.execute(
            { action: 'save', content: 'the key is sk-provider-key-123' },
            ctx
        )
        expect(answer).toBe('Error: a memory must not hold a secret value.')
        expect(server.calls.some((call) => call.method === 'POST')).toBe(false)
    })

    it('gives the account skills to the skill discovery, and a local skill wins', async () => {
        const server = fakeServer({
            skills: [
                {
                    name: 'deploy',
                    description: 'account deploy',
                    body: 'Account steps.',
                    runs: 'agent',
                    enabled: true,
                },
                {
                    name: 'notes',
                    description: 'account notes',
                    body: 'Write notes.',
                    runs: 'user',
                    enabled: true,
                },
                { name: 'off', description: 'off', body: 'x', runs: 'agent', enabled: false },
            ],
        })
        // the December folder of this test is <home>/.december
        const home = decemberDir
        const dir = path.join(home, '.december')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ decemberToken: TOKEN }))
        await start(server, { decemberDir: dir })

        const local = path.join(workspaceDir, '.december', 'skills', 'deploy')
        fs.mkdirSync(local, { recursive: true })
        fs.writeFileSync(
            path.join(local, 'SKILL.md'),
            '---\nname: deploy\ndescription: local deploy\n---\n\nLocal steps.'
        )
        const skills = new SkillDiscoveryEngine({ workspaceDir, homeDir: home }).discoverAllSkills()
        // the built-in skills are listed too when the home folder does not look like a test's,
        // as the temp folder of windows
        const found = skills.filter((skill) => skill.origin !== 'builtin')
        expect(
            found.map((skill) => [skill.name, skill.origin, skill.metadata.description])
        ).toEqual([
            ['deploy', 'workspace', 'local deploy'],
            ['notes', 'account', 'account notes'],
        ])
    })

    describe('saved commands of the repository', () => {
        const setup = {
            commands: ['bun install'],
            testCommand: 'bun test',
            lintCommand: 'bun run lint',
            typecheckCommand: 'bun run typecheck',
            devCommand: null,
        }

        it('shows the saved commands of the matching remote in the environment block', async () => {
            const server = fakeServer({ setup })
            const result = await start(server, { readRepository: () => 'Acme/App' })
            expect(server.calls.map((call) => call.path)).toContain(
                '/repository-setup?provider=GITHUB&repoFullName=acme%2Fapp'
            )
            // the setup commands are for a cloud computer: they are not shown here
            expect(result.commands).toEqual({
                test: 'bun test',
                lint: 'bun run lint',
                'type check': 'bun run typecheck',
            })
            const options = harnessAccountOptions({ account: result, workspaceDir })
            const block = formatEnvironmentBlock(workspaceDir, options.environment)
            expect(block).toContain(
                'Commands of this project, saved by the user:\ntest: bun test\nlint: bun run lint\ntype check: bun run typecheck'
            )
            expect(block).not.toContain('bun install')
            expect(options.environment?.platform).toBeTruthy()
        })

        it('shows nothing for a remote with no saved commands', async () => {
            const server = fakeServer({})
            const result = await start(server, { readRepository: () => 'other/repo' })
            expect(result.commands).toBeUndefined()
            expect(
                harnessAccountOptions({ account: result, workspaceDir }).environment
            ).toBeUndefined()
        })

        it('keeps the copy of one repository away from another', async () => {
            const server = fakeServer({ setup })
            await start(server, { readRepository: () => 'acme/app' })
            server.state.fail = 'network'
            expect(
                (await start(server, { readRepository: () => 'other/repo' })).commands
            ).toBeUndefined()
            expect((await start(server, { readRepository: () => 'acme/app' })).commands).toEqual({
                test: 'bun test',
                lint: 'bun run lint',
                'type check': 'bun run typecheck',
            })
        })

        it('makes no call for a folder that is no GitHub repository', async () => {
            const server = fakeServer({ setup })
            const result = await start(server, { readRepository: () => undefined })
            expect(result.commands).toBeUndefined()
            expect(server.calls.some((call) => call.path.startsWith('/repository-setup'))).toBe(
                false
            )
        })
    })
})

describe('the account rows of /settings', () => {
    const valueOf = (rows: ReturnType<typeof buildSettingsFromConfig>, id: string) =>
        rows.find((row) => row.id === id)?.value

    it('shows both rows as on for a signed-in user', () => {
        const rows = buildSettingsFromConfig({ providers: {}, decemberToken: TOKEN })
        expect(valueOf(rows, 'account_memory')).toBe('on')
        expect(valueOf(rows, 'account_skills')).toBe('on')
        expect(rows.find((row) => row.id === 'account_memory')?.title).toBe('Account memory')
        expect(rows.find((row) => row.id === 'account_skills')?.title).toBe('Account skills')
    })

    it('shows a row as off when the user turned it off', () => {
        const rows = buildSettingsFromConfig({
            providers: {},
            decemberToken: TOKEN,
            accountMemory: false,
            accountSkills: false,
        })
        expect(valueOf(rows, 'account_memory')).toBe('off')
        expect(valueOf(rows, 'account_skills')).toBe('off')
    })
})
