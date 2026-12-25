import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, runAgentLoop } from '@december/agent'
import { CORE_TOOLS, getCommandShellName } from '@december/tools'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { localOperations } from '../../src/local-operations'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '@december/providers'

/**
 * One whole task on real files: the real harness (prompt, tools), the real tools and the
 * real shell of this machine. Only the model is scripted. It checks what the agent quality
 * review changed, in the place where the user meets it.
 */

interface Seen {
    messages: Message[]
    tools: string[]
    systemPrompt: string
    thinkingLevel?: string
}

class ScriptedProvider implements LLMProvider {
    public id = 'scripted'
    public seen: Seen[] = []
    private steps: Array<ProviderStreamChunk[] | ((seen: Seen) => ProviderStreamChunk[])> = []

    public then(step: ProviderStreamChunk[] | ((seen: Seen) => ProviderStreamChunk[])) {
        this.steps.push(step)
        return this
    }

    async *stream(
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>
    ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
        const seen: Seen = {
            messages: JSON.parse(JSON.stringify(messages)),
            tools: (tools ?? []).map((tool) => tool.name),
            systemPrompt: systemPrompt ?? '',
            thinkingLevel: modelOptions?.thinkingLevel,
        }
        this.seen.push(seen)
        const step = this.steps.shift() ?? [{ type: 'text', text: 'done' }]
        for (const chunk of typeof step === 'function' ? step(seen) : step) yield chunk
    }
}

const call = (id: string, name: string, input: Record<string, unknown>): ProviderStreamChunk => ({
    type: 'tool_call',
    toolCall: { id, name, input: JSON.stringify(input) },
})

const toolResult = (seen: Seen, id: string) =>
    seen.messages.find((m) => m.role === 'tool' && m.toolCallId === id)

const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
        cwd,
        stdio: 'pipe',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
        },
    })

describe('agent quality: one task on real files (integration)', () => {
    let dir: string
    let savedCwd: string

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-quality-')))
        savedCwd = process.cwd()
        git(dir, 'init', '-q', '-b', 'feat/parser')
        fs.mkdirSync(path.join(dir, 'src'))
        // 615 lines, about 24 KB: the size the old code cut to 43 lines
        const big = Array.from(
            { length: 615 },
            (_, i) => `export const value${i + 1} = compute(${i + 1}) // line ${i + 1}`
        )
        big[399] = 'export function parseDate(text) {'
        big[400] = "    return new Date(text + 'Z')"
        big[401] = '}'
        fs.writeFileSync(path.join(dir, 'src', 'parser.ts'), big.join('\n') + '\n')
        fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"fixture"}\n')
        git(dir, 'add', '.')
        git(dir, 'commit', '-q', '-m', 'first')
        fs.writeFileSync(path.join(dir, 'notes.txt'), 'not tracked\n')
        process.chdir(dir)
    })

    afterEach(() => {
        process.chdir(savedCwd)
        try {
            fs.rmSync(dir, { recursive: true, force: true })
        } catch {
            // Intentionally swallowed: cleanup error
        }
    })

    const makeHarness = (provider: ScriptedProvider, model = 'claude-sonnet-5-5') =>
        new AgentHarness({
            llm: provider,
            tools: CORE_TOOLS,
            operations: localOperations,
            workspaceDir: dir,
            sessionId: 'quality-test',
            modelOptions: { model },
        })

    const run = async (harness: AgentHarness, prompt: string) => {
        for await (const _ of runAgentLoop(harness.getAgent(), prompt)) {
            // Intentionally consume generator events
        }
    }

    it('the model is told where it is: shell, branch, status, tree, search command', async () => {
        const provider = new ScriptedProvider()
        await run(makeHarness(provider), 'what is here?')

        const prompt = provider.seen[0]!.systemPrompt
        expect(prompt.startsWith('You are December, a coding agent.')).toBe(true)
        expect(prompt).toContain(`<environment>\nWorking directory: ${dir}`)
        expect(prompt).toContain(`Shell of the bash tool: ${getCommandShellName()}`)
        expect(prompt).toContain('Git repository: yes, branch feat/parser')
        expect(prompt).toContain('?? notes.txt')
        expect(prompt).toContain('src/\n  parser.ts')
        expect(prompt).toMatch(
            /Search: (use rg \(ripgrep\)|rg is not installed\. Use git grep -nE --untracked\. Write \[0-9\], not \\d)\./
        )
        // the tools that the prompt names are the tools that the model has
        expect(provider.seen[0]!.tools).toEqual(
            expect.arrayContaining([
                'read_file',
                'edit_file',
                'write_file',
                'bash',
                'manage_task',
                'web_search',
                'web_fetch',
                'update_plan',
                'search_tools',
            ])
        )
        // M1: no level set on a Claude model means medium
        expect(provider.seen[0]!.thinkingLevel).toBe('medium')
    })

    it('read, edit, check: the model sees the whole file, the edit lands, bash is bash', async () => {
        const provider = new ScriptedProvider()
        provider
            .then([call('read1', 'read_file', { path: 'src/parser.ts' })])
            .then((seen) => {
                // what the model works from: every line, each with its number
                const text = toolResult(seen, 'read1')!.content
                const rows = text.split('\n')
                expect(rows).toHaveLength(615)
                expect(rows[0]).toBe('1\texport const value1 = compute(1) // line 1')
                expect(rows[399]).toBe('400\texport function parseDate(text) {')
                expect(rows[614]).toBe('615\texport const value615 = compute(615) // line 615')
                return [
                    // edit, then read the same file in the same step: the read must see the edit
                    call('edit1', 'edit_file', {
                        path: 'src/parser.ts',
                        oldText: "    return new Date(text + 'Z')",
                        newText: "    return new Date(text.endsWith('Z') ? text : text + 'Z')",
                    }),
                    call('read2', 'read_file', {
                        path: 'src/parser.ts',
                        startLine: 400,
                        endLine: 402,
                    }),
                ]
            })
            .then((seen) => {
                expect(toolResult(seen, 'edit1')!.content).toContain(
                    'Successfully edited file: src/parser.ts (line 401)'
                )
                expect(toolResult(seen, 'read2')!.content).toBe(
                    "400\texport function parseDate(text) {\n401\t    return new Date(text.endsWith('Z') ? text : text + 'Z')\n402\t}\n[Lines 400 to 402 of 615. Use startLine=403 to read more.]"
                )
                // the first read is still there, whole, two steps later
                expect(toolResult(seen, 'read1')!.content.split('\n')).toHaveLength(615)
                return [
                    // bash syntax that sh (dash) does not have
                    call('sh1', 'bash', {
                        command:
                            'set -o pipefail; if [[ -f src/parser.ts ]]; then grep -c "endsWith" src/parser.ts | cat; fi',
                    }),
                    call('sh2', 'bash', { command: 'git status --short' }),
                    call('sh3', 'bash', { command: 'exit 3' }),
                ]
            })
            .then((seen) => {
                expect(toolResult(seen, 'sh1')!.content.trim()).toBe('1')
                expect(toolResult(seen, 'sh2')!.content).toContain(' M src/parser.ts')
                // a failed command is a fact with a flag, with no "adjust your arguments"
                const failed = toolResult(seen, 'sh3')!
                expect(failed.content).toContain('exit code 3')
                expect(failed.content).not.toContain('adjust your arguments')
                expect(failed.isError).toBe(true)
                return [{ type: 'text', text: 'Changed: src/parser.ts' }]
            })

        await run(makeHarness(provider), 'parseDate adds a second Z. Fix it.')

        expect(provider.seen).toHaveLength(4)
        const onDisk = fs.readFileSync(path.join(dir, 'src', 'parser.ts'), 'utf8').split('\n')
        expect(onDisk[400]).toBe("    return new Date(text.endsWith('Z') ? text : text + 'Z')")
        expect(onDisk).toHaveLength(616)

        // each request starts with exactly the messages of the request before it (C5)
        const stable = (messages: Message[]) =>
            messages.map((m) => JSON.stringify([m.role, m.content, m.toolCallId]))
        for (let i = 1; i < provider.seen.length; i++) {
            const before = stable(provider.seen[i - 1]!.messages)
            expect(stable(provider.seen[i]!.messages).slice(0, before.length)).toEqual(before)
        }
    })

    it('an edit from memory that does not match is refused, and says where the text is', async () => {
        const provider = new ScriptedProvider()
        provider
            .then([
                call('edit1', 'edit_file', {
                    path: 'src/parser.ts',
                    // first and last line are in the file, the middle is written from memory
                    oldText: 'export function parseDate(text) {\n    return new Date(text)\n}',
                    newText: 'export function parseDate(text) {\n    return null\n}',
                }),
            ])
            .then((seen) => {
                const result = toolResult(seen, 'edit1')!
                expect(result.content).toContain("Error: oldText not found in 'src/parser.ts'")
                expect(result.content).toContain('Its first line is at line 400')
                expect(result.isError).toBe(true)
                return [{ type: 'text', text: 'The edit did not apply.' }]
            })

        await run(makeHarness(provider), 'make parseDate return null')

        // the old tool replaced the function here. The file is as it was
        const onDisk = fs.readFileSync(path.join(dir, 'src', 'parser.ts'), 'utf8').split('\n')
        expect(onDisk[400]).toBe("    return new Date(text + 'Z')")
    })

    it('a long output keeps its start and its end, and a huge line is capped', async () => {
        const provider = new ScriptedProvider()
        provider
            .then([
                call('many', 'bash', { command: 'for i in $(seq 1 6000); do echo "row $i"; done' }),
                call('wide', 'bash', { command: 'head -c 300000 /dev/zero | tr "\\0" "x"' }),
            ])
            .then((seen) => {
                const many = toolResult(seen, 'many')!.content
                expect(many.startsWith('row 1\n')).toBe(true)
                expect(many.trimEnd().endsWith('row 6000')).toBe(true)
                expect(many).toContain('truncated')
                expect(many.split('\n').length).toBeLessThanOrEqual(2003)
                const wide = toolResult(seen, 'wide')!.content
                expect(wide.length).toBeLessThan(5000)
                return [{ type: 'text', text: 'ok' }]
            })

        await run(makeHarness(provider), 'print a lot')
        expect(provider.seen).toHaveLength(2)
    })
})
