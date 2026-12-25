import { describe, it, expect } from 'bun:test'

import { Agent } from '../../src/agent'
import {
    buildSubagentSystemPrompt,
    executeDynamicSubagent,
    resolveScopedTools,
} from '../../src/subagent/dynamic-subagent'

import type { LLMProvider } from '@december/providers'
import type { Tool } from '@december/shared'

describe('DynamicSubagent (Unit)', () => {
    const readFileTool: Tool = {
        name: 'read_file',
        description: 'Read file',
        inputSchema: {},
        execute: async () => 'file content sample',
    }

    const bashTool: Tool = {
        name: 'bash',
        description: 'Run bash',
        inputSchema: {},
        execute: async () => 'command output',
    }

    const writeFileTool: Tool = {
        name: 'write_file',
        description: 'Write file',
        inputSchema: {},
        execute: async () => 'file written',
    }

    const grepTool: Tool = {
        name: 'grep',
        description: 'Grep search',
        inputSchema: {},
        execute: async () => 'grep match',
    }

    describe('resolveScopedTools', () => {
        const allTools = [readFileTool, bashTool, writeFileTool, grepTool]

        it('should filter tools by explicit whitelist', () => {
            const scoped = resolveScopedTools(allTools, 'custom-role', ['read_file', 'grep'])
            expect(scoped.map((t) => t.name)).toEqual(['read_file', 'grep'])
        })

        it('a subagent never gets the tool that asks the user (#706)', () => {
            const ask: Tool = { ...grepTool, name: 'ask_question' }
            for (const [role, tools] of [
                ['coder', undefined],
                ['researcher', undefined],
                ['coder', ['grep', 'ask_question']],
            ] as const) {
                const scoped = resolveScopedTools([...allTools, ask], role, tools && [...tools])
                expect(scoped.map((t) => t.name)).toContain('grep')
                expect(scoped.map((t) => t.name)).not.toContain('ask_question')
            }
        })

        it('should default researcher role to read-only tools', () => {
            const scoped = resolveScopedTools(allTools, 'researcher')
            const names = scoped.map((t) => t.name)
            expect(names).toContain('read_file')
            expect(names).toContain('grep')
            expect(names).not.toContain('write_file')
            expect(names).not.toContain('bash')
        })

        it('should scope verifier and adversarial roles to read and test tools without write tools', () => {
            const scopedVerifier = resolveScopedTools(allTools, 'verifier')
            const verifierNames = scopedVerifier.map((t) => t.name)
            expect(verifierNames).toContain('read_file')
            expect(verifierNames).toContain('grep')
            expect(verifierNames).toContain('bash')
            expect(verifierNames).not.toContain('write_file')

            const scopedAdversarial = resolveScopedTools(allTools, 'adversarial-tester')
            const adversarialNames = scopedAdversarial.map((t) => t.name)
            expect(adversarialNames).toContain('read_file')
            expect(adversarialNames).toContain('grep')
            expect(adversarialNames).toContain('bash')
            expect(adversarialNames).not.toContain('write_file')
        })

        it('should exclude recursive subagent tools at maxDepth', () => {
            const recursiveTool: Tool = {
                name: 'invoke_subagent',
                description: 'Spawn subagent',
                inputSchema: {},
                execute: async () => '',
            }
            const scoped = resolveScopedTools(
                [...allTools, recursiveTool],
                'general',
                undefined,
                5,
                5
            )
            expect(scoped.map((t) => t.name)).not.toContain('invoke_subagent')
        })
    })

    describe('buildSubagentSystemPrompt (T6)', () => {
        it('keeps the prompt of the parent and adds what is different for a subagent', () => {
            const prompt = buildSubagentSystemPrompt({
                parentSystemPrompt: 'PARENT RULES',
                role: 'verifier',
                depth: 1,
                maxDepth: 5,
            })
            expect(prompt.startsWith('PARENT RULES\n\n<subagent>')).toBe(true)
            expect(prompt).toContain('role "verifier" (delegation depth 1 of 5)')
            expect(prompt).toContain('Do not ask the user questions')
            expect(prompt).toContain('End with a report for the main agent')
            expect(prompt).toContain('You may hand a self-contained part to a child subagent')
            expect(prompt.endsWith('</subagent>')).toBe(true)
        })

        it('at the deepest level it says not to start subagents', () => {
            const prompt = buildSubagentSystemPrompt({
                parentSystemPrompt: 'PARENT RULES',
                role: 'coder',
                depth: 5,
                maxDepth: 5,
            })
            expect(prompt).toContain('do the work yourself, do not start subagents')
            expect(prompt).not.toContain('You may hand a self-contained part')
        })

        it('names the worktree when the subagent has a folder of its own', () => {
            const prompt = buildSubagentSystemPrompt({
                parentSystemPrompt: 'PARENT RULES',
                role: 'coder',
                depth: 1,
                maxDepth: 5,
                workspaceDir: '/tmp/wt/feature',
                worktreeBranch: 'december/sub-1',
            })
            expect(prompt).toContain(
                'Your working directory is /tmp/wt/feature, a separate git worktree on branch december/sub-1.'
            )
        })

        it('works with no prompt from the parent', () => {
            const prompt = buildSubagentSystemPrompt({ role: 'x', depth: 1, maxDepth: 2 })
            expect(prompt.startsWith('<subagent>')).toBe(true)
        })
    })

    describe('executeDynamicSubagent', () => {
        it('should execute subagent and return structured rollup summary without polluting parent agent', async () => {
            let turn = 0
            const mockLlm: LLMProvider = {
                id: 'mock',
                stream: async function* () {
                    turn++
                    if (turn === 1) {
                        yield {
                            type: 'tool_call',
                            toolCall: {
                                id: 'call_1',
                                name: 'read_file',
                                input: JSON.stringify({ path: 'README.md' }),
                            },
                        }
                    } else {
                        yield {
                            type: 'text',
                            text: 'Found core architecture documentation: December uses modular micro-kernel design.',
                        }
                    }
                },
            }

            const parentAgent = new Agent({
                tools: [readFileTool, bashTool, writeFileTool],
                llm: mockLlm,
                operations: {} as any,
                workspaceDir: '/test/workspace',
            })

            const result = await executeDynamicSubagent({
                role: 'researcher',
                task: 'Analyze the system architecture from documentation',
                parentAgent,
            })

            expect(result.status).toBe('completed')
            expect(result.role).toBe('researcher')
            expect(result.task).toBe('Analyze the system architecture from documentation')
            expect(result.totalTurns).toBe(2)
            expect(result.toolCallsCount).toBe(1)
            expect(result.summary).toContain('Found core architecture documentation')
            expect(result.formattedReport).toContain('SubAgent: researcher')
            expect(result.formattedReport).toContain('Found core architecture documentation')

            // Crucial: Parent agent context must remain clean (isolated context)
            expect(parentAgent.messages.length).toBe(1)
        })

        it('T6: the subagent gets the full prompt of the parent, then the subagent block', async () => {
            const seen: Array<{ systemPrompt?: string; first?: string }> = []
            const mockLlm: LLMProvider = {
                id: 'mock',
                stream: async function* (messages: any[], _tools: any, systemPrompt?: string) {
                    seen.push({ systemPrompt, first: messages[0]?.content })
                    yield { type: 'text', text: 'Report: nothing to change.' }
                },
            }

            const parentPrompt =
                'You are December, a coding agent.\n<how_to_work>\n- Understand before you change.\n</how_to_work>\n<project_context>\nNever use em dashes. Use bun, not npm.\n</project_context>'
            const parentAgent = new Agent({
                tools: [readFileTool, bashTool, writeFileTool],
                llm: mockLlm,
                operations: {} as any,
                workspaceDir: '/test/workspace',
                systemPrompt: parentPrompt,
            })

            const result = await executeDynamicSubagent({
                role: 'researcher',
                task: 'Find where the router is defined',
                parentAgent,
            })

            expect(result.status).toBe('completed')
            const child = seen[0]!
            // the rules of the project reach the subagent
            expect(child.systemPrompt!.startsWith(parentPrompt)).toBe(true)
            expect(child.systemPrompt).toContain('Use bun, not npm.')
            expect(child.systemPrompt).toContain('<subagent>')
            expect(child.systemPrompt).toContain('with the role "researcher"')
            expect(child.systemPrompt!.indexOf('<subagent>')).toBeGreaterThan(parentPrompt.length)
            // the task is the first message only, not a part of the prompt
            expect(child.first).toContain('Find where the router is defined')
            expect(child.systemPrompt).not.toContain('Find where the router is defined')
        })

        it('should handle subagent execution error gracefully', async () => {
            const failingLlm: LLMProvider = {
                id: 'mock-fail',
                stream: async function* () {
                    yield { type: 'thinking_delta', text: 'starting...' }
                    throw new Error('Invalid authentication token')
                },
            }

            const parentAgent = new Agent({
                tools: [readFileTool],
                llm: failingLlm,
                operations: {} as any,
            })

            const result = await executeDynamicSubagent({
                role: 'debugger',
                task: 'Diagnose issue',
                parentAgent,
            })

            expect(result.status).toBe('failed')
            expect(result.error).toContain('Invalid authentication token')
            expect(result.formattedReport).toContain('FAILED')
        })

        it('should support abortion via AbortSignal', async () => {
            const abortController = new AbortController()

            const slowLlm: LLMProvider = {
                id: 'mock-slow',
                stream: async function* () {
                    yield { type: 'thinking_delta', text: 'starting...' }
                    abortController.abort()
                    const err = new Error('The operation was aborted')
                    err.name = 'AbortError'
                    throw err
                },
            }

            const parentAgent = new Agent({
                tools: [readFileTool],
                llm: slowLlm,
                operations: {} as any,
            })

            const result = await executeDynamicSubagent({
                role: 'tester',
                task: 'Run test suite',
                parentAgent,
                signal: abortController.signal,
            })

            expect(result.status).toBe('killed')
            expect(result.formattedReport).toContain('CANCELLED')
        })
    })
})
