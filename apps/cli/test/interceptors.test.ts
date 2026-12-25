import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import * as configModule from '../src/config'
import { setupAgentInterceptors, globalSessionWhitelist } from '../src/store/interceptors'
import * as permissionRules from '../src/utils/permission-rules'

describe('setupAgentInterceptors', () => {
    let mockAgent: any
    let mockStoreState: any

    /** waits until the user has been asked `count` questions; a fixed wait fails on a busy machine */
    const questionAsked = async (count = 1) => {
        const end = performance.now() + 3_000
        while (mockStoreState.setPendingToolCall.mock.calls.length < count) {
            if (performance.now() > end) throw new Error('the user was not asked')
            await new Promise((r) => setTimeout(r, 5))
        }
    }

    beforeEach(() => {
        vi.restoreAllMocks()
        vi.spyOn(configModule, 'loadConfig').mockResolvedValue({} as any)
        vi.spyOn(configModule, 'saveConfig').mockResolvedValue(undefined as any)
        // rules live in files; keep tests off the disk
        vi.spyOn(permissionRules, 'readPermissionRules').mockReturnValue({
            allow: { global: [], project: [] },
            deny: { global: [], project: [] },
        })
        vi.spyOn(permissionRules, 'addPermissionRule').mockImplementation(() => {})
        vi.spyOn(permissionRules, 'cleanupLegacyAllowRules').mockReturnValue([])
        globalSessionWhitelist.clear()
        mockAgent = {
            operations: { ui: {} },
        }
        mockStoreState = {
            setAuthMode: vi.fn(),
            setPendingQuestions: vi.fn(),
            setPendingToolCall: vi.fn(),
        }
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('sets up askQuestion interceptor', async () => {
        setupAgentInterceptors(mockAgent, mockStoreState)
        expect(mockAgent.operations.ui.askQuestion).toBeDefined()

        const p = mockAgent.operations.ui.askQuestion(['q1', 'q2'])
        expect(mockStoreState.setAuthMode).toHaveBeenCalledWith('ask_question')
        expect(mockStoreState.setPendingQuestions).toHaveBeenCalledWith(
            expect.objectContaining({ questions: ['q1', 'q2'] })
        )
        const { resolve } = mockStoreState.setPendingQuestions.mock.calls[0][0]
        resolve('answer')
        await expect(p).resolves.toBe('answer')
    })

    it('delegates askQuestion directly to storeStateOrApp.askQuestion when available', async () => {
        const mockApp = {
            askQuestion: vi.fn().mockResolvedValue({ 'What is your preference?': 'Option A' }),
        }
        setupAgentInterceptors(mockAgent, mockApp)
        const result = await mockAgent.operations.ui.askQuestion([
            { question: 'What is your preference?', options: ['Option A', 'Option B'] },
        ])
        expect(mockApp.askQuestion).toHaveBeenCalledWith([
            { question: 'What is your preference?', options: ['Option A', 'Option B'] },
        ])
        expect(result).toEqual({ 'What is your preference?': 'Option A' })
    })

    describe('requestPermission', () => {
        beforeEach(() => {
            setupAgentInterceptors(mockAgent, mockStoreState)
        })

        it('allows everything if toolPermission is always-proceed', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-proceed',
            } as any)
            const result = await mockAgent.operations.ui.requestPermission({ name: 'run_command' })
            expect(result).toEqual({ block: false })
            expect(mockStoreState.setAuthMode).not.toHaveBeenCalled()
        })

        it('allows non-modifying tools', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({} as any)
            const result = await mockAgent.operations.ui.requestPermission({ name: 'read_file' })
            expect(result).toEqual({ block: false })
            expect(mockStoreState.setAuthMode).not.toHaveBeenCalled()
        })

        it('allows Tier 1 safe tools and commands autonomously without prompt even when toolPermission is always-ask', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-ask',
            } as any)

            const safeTools = [
                { name: 'read_file', input: { path: 'src/index.ts' } },
                { name: 'grep_search', input: { query: 'export' } },
                { name: 'find_files', input: { pattern: '*.ts' } },
                { name: 'find_by_name', input: { Pattern: '*.ts', SearchDirectory: '.' } },
                { name: 'list_dir', input: { dirPath: '.' } },
                { name: 'run_command', input: { CommandLine: 'git status' } },
                { name: 'run_command', input: { CommandLine: 'git diff' } },
            ]

            for (const tc of safeTools) {
                const result = await mockAgent.operations.ui.requestPermission(tc)
                expect(result).toEqual({ block: false })
            }
            expect(mockStoreState.setAuthMode).not.toHaveBeenCalled()
        })

        it('allows approved commands', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                approvedTools: ['npm install'],
            } as any)
            const result = await mockAgent.operations.ui.requestPermission({
                name: 'run_command',
                input: { CommandLine: 'npm install' },
            })
            expect(result).toEqual({ block: false })
            expect(mockStoreState.setAuthMode).not.toHaveBeenCalled()
        })

        it('defaults toolPermission to always-proceed for modifying tools when unset', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({} as any)
            const result = await mockAgent.operations.ui.requestPermission({
                name: 'replace_file_content',
                input: { TargetFile: 'a.txt' },
            })
            expect(result).toEqual({ block: false })
            expect(mockStoreState.setAuthMode).not.toHaveBeenCalled()
        })

        it('blocks and requests permission for unknown modifying tools when toolPermission is always-ask', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-ask',
            } as any)
            const tc = { name: 'replace_file_content', input: { TargetFile: 'a.txt' } }
            const p = mockAgent.operations.ui.requestPermission(tc)

            await questionAsked()

            expect(mockStoreState.setAuthMode).toHaveBeenCalledWith('tool_permission')
            expect(mockStoreState.setPendingToolCall).toHaveBeenCalledWith(
                expect.objectContaining({ toolCall: tc })
            )

            const { resolve } = mockStoreState.setPendingToolCall.mock.calls[0][0]
            resolve({ block: false })
            await expect(p).resolves.toEqual({ block: false })
        })

        it('persists session approval when allowAlways is selected and toolPermission is always-ask', async () => {
            const configObj: any = { toolPermission: 'always-ask', approvedTools: [] }
            ;(configModule.loadConfig as any).mockResolvedValue(configObj)
            const tc = { name: 'write_to_file', input: { TargetFile: 'new.ts' } }
            const p = mockAgent.operations.ui.requestPermission(tc)

            await questionAsked()

            const { resolve } = mockStoreState.setPendingToolCall.mock.calls[0][0]
            resolve({ block: false, allowAlways: true })
            await expect(p).resolves.toEqual({ block: false })

            // only the exact `<tool>: <path>` is saved, for this project; never the bare tool name
            expect(permissionRules.addPermissionRule).toHaveBeenCalledTimes(1)
            expect(permissionRules.addPermissionRule).toHaveBeenCalledWith(
                'allow',
                'project',
                'write_to_file: new.ts',
                process.cwd()
            )
        })

        it('blocks a call that matches a deny rule, even in always-proceed mode', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-proceed',
            })
            ;(permissionRules.readPermissionRules as any).mockReturnValue({
                allow: { global: [], project: [] },
                deny: { global: ['git push*'], project: [] },
            })
            const result = await mockAgent.operations.ui.requestPermission({
                name: 'bash',
                input: { command: 'git push origin main' },
            })
            expect(result.block).toBe(true)
            expect(result.error).toContain('git push*')
        })

        it('approves an always-ask call that matches a saved allow rule', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({ toolPermission: 'always-ask' })
            ;(permissionRules.readPermissionRules as any).mockReturnValue({
                allow: { global: [], project: ['bun test*'] },
                deny: { global: [], project: [] },
            })
            const result = await mockAgent.operations.ui.requestPermission({
                name: 'bash',
                input: { command: 'bun test packages/agent' },
            })
            expect(result).toEqual({ block: false })
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()
        })

        it('does not treat a bare "bash" allow rule as approval for every command', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({ toolPermission: 'always-ask' })
            ;(permissionRules.readPermissionRules as any).mockReturnValue({
                allow: { global: ['bash'], project: [] },
                deny: { global: [], project: [] },
            })
            mockAgent.operations.ui.requestPermission({
                name: 'bash',
                input: { command: 'npm publish' },
            })
            await questionAsked()
            expect(mockStoreState.setPendingToolCall).toHaveBeenCalled()
        })

        it('returns block=true when user denies permission', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({} as any)
            const tc = { name: 'run_command', input: { CommandLine: 'rm -rf /' } }
            const p = mockAgent.operations.ui.requestPermission(tc)

            await questionAsked()

            const { resolve } = mockStoreState.setPendingToolCall.mock.calls[0][0]
            resolve({ block: true, error: 'User denied permission' })
            await expect(p).resolves.toEqual({ block: true, error: 'User denied permission' })
        })

        it('blocks file operations outside process.cwd() when nonWorkspaceAccess is false', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({ nonWorkspaceAccess: false })
            const toolCall = {
                name: 'view_file',
                input: { AbsolutePath: '/tmp/external/file.ts' },
            }
            const result = await mockAgent.operations.ui.requestPermission(toolCall)
            expect(result).toEqual({
                block: true,
                error: 'Access denied: Non-workspace access is disabled in settings',
            })
        })

        it('allows file operations outside process.cwd() when nonWorkspaceAccess is true', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                nonWorkspaceAccess: true,
                toolPermission: 'always-proceed',
            })
            const toolCall = {
                name: 'view_file',
                input: { AbsolutePath: '/tmp/external/file.ts' },
            }
            const result = await mockAgent.operations.ui.requestPermission(toolCall)
            expect(result).toEqual({ block: false })
        })

        it('blocks system root paths and private keys unconditionally via PathGuard', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                nonWorkspaceAccess: true,
                toolPermission: 'always-proceed',
            })
            const sysResult = await mockAgent.operations.ui.requestPermission({
                name: 'view_file',
                input: { AbsolutePath: '/etc/passwd' },
            })
            expect(sysResult.block).toBe(true)
            expect(sysResult.error).toContain('PathGuard restricted system or credential path')

            const keyResult = await mockAgent.operations.ui.requestPermission({
                name: 'view_file',
                input: { AbsolutePath: '~/.ssh/id_rsa' },
            })
            expect(keyResult.block).toBe(true)
            expect(keyResult.error).toContain('PathGuard restricted system or credential path')
        })

        it('triggers confirmation dialogue for workspace .env secrets even under always-proceed', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-proceed',
            })
            const toolCall = {
                name: 'view_file',
                input: { AbsolutePath: '.env' },
            }
            const p = mockAgent.operations.ui.requestPermission(toolCall)
            await questionAsked()

            expect(mockStoreState.setAuthMode).toHaveBeenCalledWith('tool_permission')
            const { resolve } = mockStoreState.setPendingToolCall.mock.calls[0][0]
            resolve({ block: false })
            await expect(p).resolves.toEqual({ block: false })
        })

        it('mandates manual confirmation for destructive commands like rm -rf and git reset --hard', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-proceed',
                approvedTools: ['rm -rf *', 'git reset --hard'],
            })
            const toolCall = {
                name: 'run_command',
                input: { CommandLine: 'rm -rf ./build' },
            }
            const p = mockAgent.operations.ui.requestPermission(toolCall)
            await questionAsked()

            expect(mockStoreState.setAuthMode).toHaveBeenCalledWith('tool_permission')
            const { resolve } = mockStoreState.setPendingToolCall.mock.calls[0][0]
            resolve({ block: false })
            await expect(p).resolves.toEqual({ block: false })
        })

        it('allows file operations inside process.cwd() when nonWorkspaceAccess is false', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                nonWorkspaceAccess: false,
                toolPermission: 'always-proceed',
            })
            const toolCall = {
                name: 'view_file',
                input: { AbsolutePath: `${process.cwd()}/src/index.ts` },
            }
            const result = await mockAgent.operations.ui.requestPermission(toolCall)
            expect(result).toEqual({ block: false })
        })

        it('validates git ls-files when git_tracked or git-tracked permission is selected', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-ask',
            })
            const trackedCall = {
                name: 'write_to_file',
                input: { TargetFile: 'package.json' },
            }
            const trackedPromise = mockAgent.operations.ui.requestPermission(trackedCall)
            await questionAsked()
            const firstCall = mockStoreState.setPendingToolCall.mock.calls[0][0]
            firstCall.resolve({ gitTrackedOnly: true })
            const trackedRes = await trackedPromise
            expect(trackedRes).toEqual({ block: false })

            const untrackedCall = {
                name: 'write_to_file',
                input: { TargetFile: 'definitely-untracked-file-12345.xyz' },
            }
            const untrackedPromise = mockAgent.operations.ui.requestPermission(untrackedCall)
            await questionAsked(2)
            const secondCall = mockStoreState.setPendingToolCall.mock.calls[1][0]
            secondCall.resolve({ gitTrackedOnly: true })
            const untrackedRes = await untrackedPromise
            expect(untrackedRes.block).toBe(true)
            expect(untrackedRes.error).toContain('is not a git-tracked file')
        })

        /** the call as the agent loop sends it: the input is the JSON text of the model (#707) */
        const ask = (name: string, input: Record<string, unknown>) =>
            mockAgent.operations.ui.requestPermission({ name, input: JSON.stringify(input) })
        const answer = async (value: Record<string, unknown>) => {
            await questionAsked()
            const { toolCall, resolve } = mockStoreState.setPendingToolCall.mock.calls.at(-1)[0]
            mockStoreState.setPendingToolCall.mockClear()
            resolve(value)
            return toolCall
        }

        it('runs normal commands with no question', async () => {
            for (const command of [
                'ls 2>/dev/null',
                'cat x > /dev/null',
                '/usr/bin/env node -v',
                'bun test',
            ]) {
                expect(await ask('bash', { command })).toEqual({ block: false })
            }
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()
        })

        it('blocks key files, files outside the project, and input that is not whole', async () => {
            const blocked = [
                await ask('read_file', { path: '~/.ssh/id_rsa' }),
                await ask('bash', { command: 'cat ~/.ssh/id_rsa' }),
                await ask('read_file', { path: '/home/other/notes.md' }),
                await ask('write_file', { path: '/home/other/notes.md', content: '' }),
                await ask('read_file', { paths: ['package.json', '../../../notes.md'] }),
                await mockAgent.operations.ui.requestPermission({
                    name: 'bash',
                    input: '{"command": "rm -rf build", "x',
                }),
            ]
            for (const result of blocked) expect(result.block).toBe(true)
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()
        })

        it('lets the model read the files that December names outside the project', async () => {
            const log = path.join(os.tmpdir(), 'december-output-1-ab12.log')
            expect(await ask('read_file', { path: log })).toEqual({ block: false })
            expect((await ask('write_file', { path: log, content: '' })).block).toBe(true)
            const inWorktree = path.join(os.tmpdir(), 'december-worktrees', 'sub-1', 'a.ts')
            expect(await ask('write_file', { path: inWorktree, content: '' })).toEqual({
                block: false,
            })
        })

        it('gives view_image the path rules of read_file', async () => {
            expect(await ask('view_image', { path: 'docs/shot.png' })).toEqual({ block: false })
            const blocked = [
                await ask('view_image', { path: '/home/other/shot.png' }),
                await ask('view_image', { path: '../../../shot.png' }),
                await ask('view_image', { path: '/etc/ssl/logo.png' }),
                await ask('view_image', { path: '~/.ssh/id_rsa' }),
            ]
            for (const result of blocked) expect(result.block).toBe(true)
            expect(blocked[0].error).toBe(
                'Access denied: Non-workspace access is disabled in settings'
            )
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()
        })

        it('lets the model open a browser screenshot and a pasted picture, but not other temp files', async () => {
            const shot = path.join(os.tmpdir(), 'december-screenshot-1766650000000-ab12.png')
            expect(await ask('view_image', { path: shot })).toEqual({ block: false })
            const pasted = path.join(os.tmpdir(), `december-pictures-${process.pid}`, '1.png')
            expect(await ask('view_image', { path: pasted })).toEqual({ block: false })
            expect((await ask('write_file', { path: pasted, content: '' })).block).toBe(true)
            const other = path.join(os.tmpdir(), 'december-pictures-1', '1.png')
            expect((await ask('view_image', { path: other })).block).toBe(true)
            expect((await ask('view_image', { path: path.join(os.tmpdir(), 'x.png') })).block).toBe(
                true
            )
        })

        it('asks before a destructive command and a secret file in the default mode', async () => {
            for (const [name, input] of [
                ['bash', { command: 'rm -rf ./build' }],
                ['bash', { command: 'git reset --hard' }],
                ['bash', { command: 'git push --force' }],
                ['read_file', { path: '.env' }],
            ] as const) {
                const result = ask(name, input)
                await answer({ block: true })
                expect(await result).toEqual({ block: true, error: 'User denied permission' })
            }
        })

        it('"always" on a secret file covers the same call only', async () => {
            const allow = { global: [], project: ['read_file: .env', 'read_file*'] }
            ;(permissionRules.readPermissionRules as any).mockReturnValue({
                allow,
                deny: { global: [], project: [] },
            })
            expect(await ask('read_file', { path: '.env' })).toEqual({ block: false })
            const other = ask('read_file', { path: '.env.local' })
            await answer({ block: true })
            expect((await other).block).toBe(true)
        })

        it('asks before the browser types a $NAME, in every mode (#706)', async () => {
            const { browserRunner } = await import('../src/utils/browser/browser-runner')
            vi.spyOn(browserRunner, 'pageLabel').mockReturnValue('http://localhost:3000')
            const expectPage = vi.spyOn(browserRunner, 'expectSecretPage')
            ;(configModule.loadConfig as any).mockResolvedValue({
                toolPermission: 'always-proceed',
                pathGuard: false,
            })
            const typed = { action: 'type', selector: '#password', text: '$TEST_LOGIN_PASSWORD' }

            const denied = ask('browser_action', typed)
            const shown = await answer({ block: true })
            expect(await denied).toEqual({ block: true, error: 'User denied permission' })
            expect(permissionRules.getPermissionTarget(shown)).toBe(
                'browser_action: type $TEST_LOGIN_PASSWORD into #password on http://localhost:3000'
            )
            // the value goes only to the site that the question named
            expect(expectPage).toHaveBeenLastCalledWith('http://localhost:3000')

            const allowed = ask('browser_action', typed)
            await answer({ block: false })
            expect(await allowed).toEqual({ block: false })

            // normal typing and a price have no question
            for (const text of ['hello', '$5']) {
                expect(await ask('browser_action', { ...typed, text })).toEqual({ block: false })
            }
            // a key never goes into a page, and nobody is asked
            const key = await ask('browser_action', { ...typed, text: '$ANTHROPIC_API_KEY' })
            expect(key.block).toBe(true)
            expect(key.error).toContain(
                '$ANTHROPIC_API_KEY is a key, a token or a secret by its name'
            )
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()
        })

        it('"always" on a typed $NAME covers the same name, field and site only (#706)', async () => {
            const { browserRunner } = await import('../src/utils/browser/browser-runner')
            const page = vi.spyOn(browserRunner, 'pageLabel')
            page.mockReturnValue('http://localhost:3000')
            ;(permissionRules.readPermissionRules as any).mockReturnValue({
                allow: {
                    global: [],
                    project: [
                        'browser_action',
                        'browser_action*',
                        'browser_action: type $TEST_LOGIN_PASSWORD into #password on http://localhost:3000',
                    ],
                },
                deny: { global: [], project: [] },
            })
            const typed = { action: 'type', selector: '#password', text: '$TEST_LOGIN_PASSWORD' }
            expect(await ask('browser_action', typed)).toEqual({ block: false })
            expect(mockStoreState.setPendingToolCall).not.toHaveBeenCalled()

            // another site, another field or another name asks again
            page.mockReturnValue('https://other.example')
            const calls = [typed, { ...typed, selector: '#search' }, { ...typed, text: '$APP_PW' }]
            for (const input of calls) {
                const result = ask('browser_action', input)
                await answer({ block: true })
                expect((await result).block).toBe(true)
                page.mockReturnValue('http://localhost:3000')
            }
        })

        it('shows the change of an edit in the question', async () => {
            ;(configModule.loadConfig as any).mockResolvedValue({ toolPermission: 'always-ask' })
            const dir = fs.mkdtempSync(path.join(process.cwd(), 'test-diff-'))
            const file = path.join(dir, 'a.ts')
            try {
                fs.writeFileSync(file, 'const a = 1\nconst b = 2\nconst c = 3\n')
                const edit = ask('edit_file', {
                    path: file,
                    edits: [
                        { oldText: 'const a = 1', newText: 'const a = 10' },
                        { oldText: 'const c = 3', newText: '' },
                    ],
                })
                const editCall = await answer({ block: true })
                expect(editCall.diff).toContain('-const a = 1\n+const a = 10')
                expect(editCall.diff).toContain('-const c = 3')
                await edit

                const write = ask('write_file', { path: file, content: 'const b = 2\n' })
                const writeCall = await answer({ block: true })
                expect(writeCall.diff).toContain('-const a = 1')
                expect(writeCall.diff).not.toContain('-const b')
                await write

                // an edit that will not match has no preview
                const wrong = ask('edit_file', { path: file, oldText: 'nope', newText: 'x' })
                expect((await answer({ block: true })).diff).toBeUndefined()
                await wrong
            } finally {
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
    })
})
