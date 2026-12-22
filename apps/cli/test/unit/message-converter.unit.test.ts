import { describe, it, expect } from 'bun:test'

import { convertAgentMessagesToDifferentialMessages } from '../../src/utils/message-converter'

describe('convertAgentMessagesToDifferentialMessages', () => {
    it('converts user messages and strips skill invocation wrappers', () => {
        const raw = [
            { role: 'system', content: 'system prompt' },
            { role: 'user', content: '[Skill Invocation: /code-review] Please review' },
            { role: 'assistant', content: 'Looks great!' },
        ]
        const converted = convertAgentMessagesToDifferentialMessages(raw)
        expect(converted).toHaveLength(2)
        expect(converted[0]).toEqual({
            role: 'user',
            content: '/code-review',
        })
        expect(converted[1]).toEqual({
            role: 'assistant',
            content: 'Looks great!',
        })
    })

    it('shows a task note as one notice for each task, never as a user prompt', () => {
        const note = (id: string, command: string, code: number) =>
            `<task-notification>\nBackground shell ${id} (${command}) exited with code ${code} after 40s.\nLast output:\n3 pass\n</task-notification>`
        const items = convertAgentMessagesToDifferentialMessages([
            { role: 'user', content: 'run the tests' },
            { role: 'assistant', content: 'Started.' },
            // the notes of two tasks that ended close together started one turn
            {
                role: 'user',
                content: `${note('task-1', 'bun test', 0)}\n\n${note('task-2', 'bun run lint', 1)}`,
            },
            { role: 'assistant', content: 'Tests pass, lint fails.' },
        ])

        expect(items.filter((m) => m.role === 'user')).toHaveLength(1)
        const notices = items.filter((m) => m.role === 'task_notice')
        expect(notices.map((m) => m.content)).toEqual([
            'Background shell task-1 (bun test) exited with code 0 after 40s.',
            'Background shell task-2 (bun run lint) exited with code 1 after 40s.',
        ])
        expect(items.some((m) => (m.content || '').includes('<task-notification>'))).toBe(false)
    })

    it('converts thinking and tool calls with outputs into structured message items', () => {
        const raw = [
            {
                role: 'assistant',
                content: 'Running command now',
                thinking: 'Need to inspect git status',
                toolCalls: [
                    {
                        id: 'call-1',
                        name: 'bash',
                        input: { command: 'git status' },
                    },
                ],
            },
            {
                role: 'tool',
                toolCallId: 'call-1',
                content: 'On branch main\nclean',
            },
            {
                role: 'assistant',
                content: 'Everything is up to date.',
            },
        ]
        const converted = convertAgentMessagesToDifferentialMessages(raw)
        expect(converted).toHaveLength(4)
        expect(converted[0]).toEqual({
            role: 'thinking',
            content: 'Need to inspect git status',
            isStreaming: false,
        })
        expect(converted[1]).toEqual({
            role: 'tool',
            toolCall: {
                id: 'call-1',
                name: 'bash',
                input: { command: 'git status' },
                command: 'Bash(git status)',
                status: 'success',
                output: 'On branch main\nclean',
            },
        })
        expect(converted[2]).toEqual({
            role: 'assistant',
            content: 'Running command now',
        })
        expect(converted[3]).toEqual({
            role: 'assistant',
            content: 'Everything is up to date.',
        })
    })

    it('marks tool errors when tool content contains error prefix', () => {
        const raw = [
            {
                role: 'assistant',
                toolCalls: [
                    {
                        id: 'call-err',
                        name: 'read_file',
                        input: { path: 'missing.txt' },
                    },
                ],
            },
            {
                role: 'tool',
                toolCallId: 'call-err',
                content: 'Error executing tool: File not found: missing.txt',
            },
        ]
        const converted = convertAgentMessagesToDifferentialMessages(raw)
        expect(converted).toHaveLength(1)
        expect(converted[0].role).toBe('tool')
        expect(converted[0].toolCall?.status).toBe('error')
        expect(converted[0].toolCall?.output).toContain('File not found')
    })

    it('shows an answer cut off by send now as interrupted (#622)', () => {
        const converted = convertAgentMessagesToDifferentialMessages([
            { role: 'user', content: 'start' },
            { role: 'assistant', content: 'half an answer', interrupted: true },
            { role: 'user', content: 'use pnpm', source: 'user' },
        ])
        expect(converted[1]).toEqual({
            role: 'assistant',
            content: 'half an answer\n\nInterrupted',
        })
    })
})
