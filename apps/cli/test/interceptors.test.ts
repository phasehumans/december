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
    })
})
