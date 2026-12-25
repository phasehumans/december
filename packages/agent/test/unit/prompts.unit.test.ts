import { describe, test, expect } from 'bun:test'

import {
    assembleSystemPrompt,
    CLOUD_RUN_RULES,
    DEFAULT_RULES,
    getModelFamily,
    getModelTier,
    isCompactModel,
    isReasoningModel,
} from '../../src/prompts'

describe('Prompts & Model Specialization (Unit)', () => {
    describe('Model Classification', () => {
        test('identifies modern reasoning models across major providers', () => {
            const reasoningModels = [
                'o3-pro',
                'o3-mini',
                'o4-mini',
                'o1',
                'claude-opus-5',
                'claude-sonnet-5',
                'claude-fable-5-1',
                'claude-sonnet-4-6',
                'gemini-3.8-flash',
                'gemini-3.7-flash',
                'gemini-2.5-pro',
                'deepseek-v4-pro',
                'deepseek-r1',
                'glm-5.3',
            ]

            for (const model of reasoningModels) {
                expect(isReasoningModel(model)).toBe(true)
                expect(getModelTier(model)).toBe('reasoning')
            }
        })

        test('identifies compact and smaller models', () => {
            const compactModels = [
                'gemini-3.5-flash-lite',
                'gemini-2.5-flash-lite',
                'gpt-4o-mini',
                'gpt-5.4-mini',
                'gpt-5.4-nano',
                'qwen-2.5-coder-7b',
                'llama-3.1-8b',
                'ministral-3-14b',
            ]

            for (const model of compactModels) {
                expect(isCompactModel(model)).toBe(true)
            }
        })

        test('identifies model families correctly', () => {
            expect(getModelFamily('claude-sonnet-5')).toBe('anthropic')
            expect(getModelFamily('claude-opus-4-7')).toBe('anthropic')
            expect(getModelFamily('gemini-3.8-flash')).toBe('google')
            expect(getModelFamily('gemini-2.5-pro')).toBe('google')
            expect(getModelFamily('gpt-5.6-sol')).toBe('openai')
            expect(getModelFamily('o3-mini')).toBe('openai')
            expect(getModelFamily('deepseek-v4-pro')).toBe('deepseek')
            expect(getModelFamily('mistral-large')).toBe('generic')
        })
    })

    describe('System Prompt Assembly & Caching Order', () => {
        test('assembles system prompt with static-first ordering for prompt caching', () => {
            const prompt = assembleSystemPrompt({
                workspaceDir: '/test/workspace',
                rules: [{ path: '/test/workspace/AGENTS.md', content: 'Project rule text' }],
            })

            // 1. Static Identity & Rules come first
            const personaIdx = prompt.indexOf('You are December, a coding agent.')
            const rulesIdx = prompt.indexOf('<how_to_work>')
            const projectContextIdx = prompt.indexOf('<project_context>')
            const environmentIdx = prompt.indexOf('<environment>')
            const cwdIdx = prompt.indexOf('<cwd>')
            const envIdx = prompt.indexOf('Current date:')

            expect(personaIdx).toBe(0)
            expect(rulesIdx).toBeGreaterThan(personaIdx)
            expect(projectContextIdx).toBeGreaterThan(rulesIdx)
            expect(environmentIdx).toBeGreaterThan(projectContextIdx)
            expect(cwdIdx).toBeGreaterThan(environmentIdx)
            expect(envIdx).toBeGreaterThan(cwdIdx)
        })

        test('P1: the prompt has the five parts, in a size between 1,300 and 2,500 tokens', () => {
            const prompt = assembleSystemPrompt({
                workspaceDir: '/workspace/my-app',
                userRules: 'Follow repository conventions',
            })
            expect(prompt).toContain('<cwd>\n/workspace/my-app\n</cwd>')
            expect(prompt).toContain('Follow repository conventions')
            for (const part of [
                'how_to_work',
                'checks_before_done',
                'git_and_safety',
                'tool_use',
                'messages_to_the_user',
            ]) {
                expect(prompt).toContain(`<${part}>`)
                expect(prompt).toContain(`</${part}>`)
            }
            // what the old 9 rules did not say
            expect(prompt).toContain('read the files you will touch')
            expect(prompt).toContain('Keep going until the task is done')
            expect(prompt).toContain('Done means checked, not written')
            expect(prompt).toContain('Never say that something works when you did not see it work')
            expect(prompt).toContain('Do not commit, push, switch branches')
            expect(prompt).toContain('Never revert, overwrite or delete work you did not make')
            // about 4 characters a token
            const rulesTokens = DEFAULT_RULES.length / 4
            expect(rulesTokens).toBeGreaterThan(1300)
            expect(rulesTokens).toBeLessThan(2500)
            // repo rule: no em dashes
            expect(prompt).not.toContain('\u2014')
        })

        test('the rules name only tools and inputs that exist', () => {
            // the old prompt told the model to "use rg" on machines with no rg, and the tool
            // guide named tools that were never loaded
            for (const name of [
                'read_file',
                'edit_file',
                'write_file',
                'bash',
                'manage_task',
                'update_plan',
                'search_tools',
                'invoke_subagent',
            ]) {
                expect(DEFAULT_RULES).toContain(name)
            }
            expect(DEFAULT_RULES).toContain('oldText')
            expect(DEFAULT_RULES).not.toContain('grep_search')
            expect(DEFAULT_RULES).not.toContain('find_files')
            expect(DEFAULT_RULES).not.toContain('targetContent')
        })

        test('P3: the environment block names the search command and the state of the repository', () => {
            const withRg = assembleSystemPrompt({
                workspaceDir: '/repo',
                environment: {
                    platform: 'linux 6.8',
                    shell: 'bash',
                    isGitRepo: true,
                    branch: 'feat/x',
                    defaultBranch: 'main',
                    gitStatus: ' M src/a.ts\n?? notes.txt',
                    tree: ['src/', '  a.ts', 'package.json'],
                    tools: ['git', 'rg', 'node', 'bun'],
                },
            })
            expect(withRg).toContain('Working directory: /repo')
            expect(withRg).toContain('Platform: linux 6.8')
            expect(withRg).toContain('Shell of the bash tool: bash')
            expect(withRg).toContain('Git repository: yes, branch feat/x, default branch main')
            expect(withRg).toContain('Tools found: git, rg, node, bun')
            expect(withRg).toContain('Search: use rg (ripgrep).')
            // the first column of the status is kept
            expect(withRg).toContain('(it does not update):\n M src/a.ts\n?? notes.txt')
            expect(withRg).toContain('Top of the file tree (2 levels):\nsrc/\n  a.ts\npackage.json')

            // P4: no rg on the machine: the prompt names the command to use in its place
            const gitOnly = assembleSystemPrompt({
                workspaceDir: '/repo',
                environment: { isGitRepo: true, tools: ['git', 'node'] },
            })
            expect(gitOnly).toContain(
                'Search: rg is not installed. Use git grep -nE --untracked. Write [0-9], not \\d.'
            )
            const bare = assembleSystemPrompt({
                workspaceDir: '/repo',
                environment: { isGitRepo: false, tools: ['node'] },
            })
            expect(bare).toContain(
                'Search: rg is not installed. Use grep -rnE. Write [0-9], not \\d.'
            )
            const powershell = assembleSystemPrompt({
                workspaceDir: '/repo',
                environment: { shell: 'powershell', tools: ['node'] },
            })
            expect(powershell).toContain('Use Select-String.')
            expect(powershell).not.toContain('Write [0-9]')
            expect(bare).toContain('Git repository: no')

            // nothing known: only the folder
            const none = assembleSystemPrompt({ workspaceDir: '/repo' })
            expect(none).toContain('<environment>\nWorking directory: /repo\n</environment>')
        })

        test('the static part of the prompt is the same for two folders and two environments', () => {
            const a = assembleSystemPrompt({
                workspaceDir: '/a',
                environment: { tools: ['rg'], isGitRepo: true, gitStatus: ' M x' },
            })
            const b = assembleSystemPrompt({ workspaceDir: '/b', environment: { tools: [] } })
            const staticPart = (prompt: string) => prompt.slice(0, prompt.indexOf('<environment>'))
            expect(staticPart(a)).toBe(staticPart(b))
            expect(staticPart(a).length).toBeGreaterThan(5000)
        })

        test('a cloud run gets the rule to work until the task is done, after the rules', () => {
            const cloud = assembleSystemPrompt({ workspaceDir: '/workspace', runtime: 'cloud' })
            expect(cloud).toContain(
                'Work until the task is done. Do not stop to report progress. Use ask_question only when you are blocked.'
            )
            expect(cloud).toContain('Create all projects and project files inside /workspace')
            expect(cloud.indexOf(CLOUD_RUN_RULES)).toBeGreaterThan(
                cloud.indexOf('</messages_to_the_user>')
            )
            expect(cloud.indexOf(CLOUD_RUN_RULES)).toBeLessThan(cloud.indexOf('<cwd>'))

            const cli = assembleSystemPrompt({ workspaceDir: '/workspace', runtime: 'cli' })
            expect(cli).not.toContain(CLOUD_RUN_RULES)
            expect(assembleSystemPrompt({ workspaceDir: '/workspace' })).not.toContain(
                CLOUD_RUN_RULES
            )
        })
    })
})
