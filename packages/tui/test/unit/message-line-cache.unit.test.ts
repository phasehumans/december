import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'bun:test'

import { MessageLineCache } from '../../src/renderer/views/message-line-cache'
import { THEME } from '../../src/theme'

import type { FormattedLine } from '../../src/renderer/views/markdown'
import type { MessageItem } from '../../src/renderer/views/message-list-view'

const textOf = (lines: FormattedLine[]) => lines.map((l) => l.map((s) => s.text).join(''))
const joined = (lines: FormattedLine[]) => textOf(lines).join('\n')
const tool = (
    id: string,
    name: string,
    input: Record<string, unknown>,
    extra: Partial<NonNullable<MessageItem['toolCall']>> = {}
): MessageItem => ({
    role: 'tool',
    toolCall: { id, name, input, status: 'success', ...extra },
})

describe('MessageLineCache', () => {
    it('formats assistant markdown and caches the result', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { id: 'm1', role: 'assistant', content: 'Hello **world** from assistant' },
        ]
        const lines1 = cache.getLines(messages, 80)
        expect(textOf(lines1)[0]).toContain('Hello world from assistant')
        expect(cache.getLines(messages, 80)).toBe(lines1)
    })

    it('recomputes when width changes', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            {
                role: 'assistant',
                content:
                    'This is a long line that wraps differently across different terminal dimensions.',
            },
        ]
        const lines80 = cache.getLines(messages, 80)
        const lines40 = cache.getLines(messages, 40)
        expect(lines40).not.toBe(lines80)
        expect(lines40.length).toBeGreaterThan(lines80.length)
    })

    it('reuses settled turns while the last turn streams', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { role: 'user', content: 'First question' },
            { role: 'assistant', content: 'First answer' },
            { role: 'user', content: 'Second question' },
            { role: 'assistant', content: 'Chunk 1', isStreaming: true },
        ]
        const first = cache.getLineSegments(messages, 80)
        messages[3]!.content = 'Chunk 1 Chunk 2'
        const second = cache.getLineSegments(messages, 80)
        expect(second[0]).toBe(first[0])
        expect(joined(second.flat())).toContain('Chunk 1 Chunk 2')
    })

    describe('thoughts (TX)', () => {
        const long = 'The refresh token is read before the session is ready. '.repeat(12).trim()
        const turn = (content: string, isStreaming = false): MessageItem[] => [
            { role: 'user', content: 'why?' },
            { role: 'thinking', content, isStreaming },
            tool('1', 'read_file', { path: 'src/a.ts' }),
            { role: 'assistant', content: 'Because.' },
        ]
        const fullCache = () => {
            const cache = new MessageLineCache()
            cache.setThinkingDisplay('full')
            return cache
        }
        const thought = (lines: FormattedLine[]) => lines.filter((l) => l[0]?.style?.italic)

        it('shows the words of the model in italic at the left edge, with the steps under it', () => {
            const lines = fullCache().getLines(
                turn('**Session TTL source**\nLet me look at session.ts first.'),
                80
            )
            expect(textOf(lines).slice(2, 6)).toEqual([
                'Session TTL source: Let me look at session.ts first.',
                '● Read src/a.ts',
                '',
                'Because.',
            ])
            expect(lines[2]![0]!.style).toMatchObject({ italic: true, fg: THEME.colors.dim })
        })

        it('is brighter while it comes in', () => {
            const lines = fullCache().getLines(turn('Let me look.', true).slice(0, 2), 80, {
                liveTurn: true,
            })
            expect(thought(lines)[0]![0]!.style?.fg).toBe(THEME.colors.muted)
        })

        it('is in the chat only when set to full (D1-A, V1-A)', () => {
            const cache = new MessageLineCache()
            expect(textOf(cache.getLines(turn(long), 80)).slice(2, 5)).toEqual([
                '● Read src/a.ts',
                '',
                'Because.',
            ])
            cache.setThinkingDisplay('full')
            const full = textOf(thought(cache.getLines(turn(long), 80)))
            expect(full.map((l) => l.trim()).join(' ')).toBe(long)
            cache.setThinkingDisplay('off')
            expect(thought(cache.getLines(turn(long), 80))).toHaveLength(0)
        })

        it('never changes a row that is drawn while the thought grows', () => {
            const cache = fullCache()
            let before: string[] = []
            for (let n = 40; n <= long.length; n += 40) {
                const rows = textOf(
                    thought(cache.getLines(turn(long.slice(0, n), true).slice(0, 2), 80))
                )
                expect(rows.length).toBeGreaterThanOrEqual(before.length)
                expect(rows.slice(0, before.length - 1)).toEqual(before.slice(0, -1))
                before = rows
            }
        })
    })

    it('merges a run of reads, lists and searches into one Explored row (S3)', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                tool('1', 'read_file', { path: 'src/a.ts' }),
                tool('2', 'grep_search', { query: 'SESSION_TTL' }),
                tool('3', 'list_dir', { path: 'src/auth' }),
                tool('4', 'read_file', { path: 'src/b.ts' }),
                tool('5', 'code_intelligence', { query: 'createSession' }),
                { role: 'assistant', content: 'Found it.' },
            ],
            100
        )
        const rows = textOf(lines)
        expect(rows[0]).toBe('● Explored 2 files · 2 searches · 1 directory')
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.dim)
        expect(rows[1]).toBe('')
        expect(rows[2]).toContain('Found it.')
    })

    it('shows the current target while exploring, with a still dot (B1-A)', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { role: 'user', content: 'go' },
            tool('1', 'read_file', { path: 'src/a.ts' }),
            tool('2', 'read_file', { path: 'packages/shared/src/env.ts' }, { status: 'running' }),
        ]
        const at = (now: number) => cache.getLines(messages, 100, { liveTurn: true, now })
        const row = textOf(at(0)).find((l) => l.startsWith('●'))!
        expect(row).toBe('● Exploring · packages/shared/src/env.ts')
        for (const now of [0, 600, 1100]) {
            const dot = at(now).find((l) => l[0]?.text === '● ')![0]!
            expect(dot.style?.fg).toBe(THEME.colors.muted)
        }
    })

    it('counts the time of a running step from 5 seconds (M1-A)', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { role: 'user', content: 'go' },
            tool('1', 'bash', { command: 'bun test' }, { status: 'running', startTime: 1000 }),
        ]
        const row = (now: number) =>
            textOf(cache.getLines(messages, 100, { liveTurn: true, now })).find((l) =>
                l.startsWith('●')
            )
        expect(row(5000)).toBe('● Running bun test')
        expect(row(8400)).toBe('● Running bun test  7.4s')
    })

    it('stacks step rows with no blank lines and adds one before text', () => {
        const cache = new MessageLineCache()
        const rows = textOf(
            cache.getLines(
                [
                    tool(
                        '1',
                        'bash',
                        { command: 'bun test' },
                        { output: '14 pass\n', durationMs: 6100 }
                    ),
                    tool(
                        '2',
                        'bash',
                        { command: 'bun run lint' },
                        { output: 'ok\n', durationMs: 400 }
                    ),
                    { role: 'assistant', content: 'Done.' },
                ],
                100
            )
        )
        expect(rows).toEqual([
            '● Ran bun test  6.1s',
            '    └ 14 pass',
            '● Ran bun run lint',
            '    └ ok',
            '',
            'Done.',
            '',
        ])
    })

    it('keeps a running command on one row, and shows no result line for longer output (TX8, T2)', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { role: 'user', content: 'test' },
            tool(
                '1',
                'bash',
                { command: 'bun test test/session' },
                {
                    status: 'running',
                    output: 'a\n✓ one\n✓ two\n✓ three\n',
                }
            ),
        ]
        const running = textOf(cache.getLines(messages, 100, { liveTurn: true }))
        expect(running).toContain('● Running bun test test/session')
        expect(running.some((l) => l.includes('✓'))).toBe(false)

        messages[1]!.toolCall!.status = 'success'
        messages[1]!.toolCall!.output = '✓ one\n14 pass · 0 fail\n'
        messages[1]!.toolCall!.durationMs = 6100
        const done = textOf(cache.getLines(messages, 100))
        expect(done).toContain('● Ran bun test test/session  6.1s')
        expect(done.some((l) => l.includes('└'))).toBe(false)
    })

    it('marks a failed command with a red dot, the exit code and the first error (S8)', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                tool(
                    '1',
                    'bash',
                    { command: 'bun run typecheck' },
                    {
                        status: 'error',
                        durationMs: 9300,
                        output: 'Command failed with exit code 2:\n$ tsc --noEmit\nsrc/a.ts(42,7): error TS2322: bad\nsrc/a.ts(58,3): error TS2554: worse\nsrc/b.ts(1,1): error TS1: worst\n',
                    }
                ),
            ],
            100
        )
        const rows = textOf(lines)
        expect(rows[0]).toBe('● Ran bun run typecheck  exit 2 · 9.3s')
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.error)
        expect(rows[1]).toBe('    └ src/a.ts(42,7): error TS2322: bad')
        expect(rows[2]).toBe('      +2 more errors')
        expect(rows.join('\n')).not.toContain('✗')
    })

    it('shows a background command as one row (S13)', () => {
        const cache = new MessageLineCache()
        const rows = textOf(
            cache.getLines(
                [
                    tool(
                        '1',
                        'bash',
                        { command: 'bun dev' },
                        {
                            output: '[Auto-Backgrounded] Task ID: t_8f2a. Command is still running in the background.',
                        }
                    ),
                ],
                100
            )
        )
        expect(rows[0]).toBe('● Ran bun dev  in background · t_8f2a · /tasks')
        expect(rows[1]).toBe('')
    })

    it('shows subagents running and done (L9, S11)', () => {
        const cache = new MessageLineCache()
        const messages: MessageItem[] = [
            { role: 'user', content: 'go' },
            tool(
                '1',
                'invoke_subagent',
                { role: 'explorer' },
                {
                    status: 'running',
                    output: '[SubAgent:explorer] Reading src/auth/session.ts',
                }
            ),
        ]
        expect(textOf(cache.getLines(messages, 100, { liveTurn: true }))).toContain(
            '● Agent explorer · Reading src/auth/session.ts'
        )

        messages[1]!.toolCall = {
            ...messages[1]!.toolCall!,
            status: 'success',
            durationMs: 8200,
            output: '(4 turns, 12 tools)\n#### Rollup Summary & Findings:\n- TTL is set in session.service.ts',
        }
        const done = textOf(cache.getLines(messages, 100))
        expect(done).toContain('● Agent explorer  4 turns · 12 tools · 8.2s')
        expect(done).toContain('    └ TTL is set in session.service.ts')
    })

    it('counts edit changes with a real line diff, one row for each edit (S4.5, G3)', () => {
        const cache = new MessageLineCache()
        const rows = textOf(
            cache.getLines(
                [
                    tool('1', 'edit_file', {
                        path: 'src/env.ts',
                        targetContent: 'a\nb',
                        replacementContent: 'a\nB\nc',
                    }),
                    tool('2', 'edit_file', {
                        path: 'src/env.ts',
                        targetContent: 'x',
                        replacementContent: 'x\ny',
                    }),
                ],
                100
            )
        )
        expect(rows.filter((l) => l.startsWith('●'))).toEqual([
            '● Edited src/env.ts  +2 -1',
            '● Edited src/env.ts  +1',
        ])
    })

    describe('open diff (S4)', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-diff-'))
        const file = path.join(dir, 'env.ts')
        fs.writeFileSync(
            file,
            'export const env = {\n    TTL: 60,\n    IDLE: 900,\n    DB: url,\n}\n'
        )
        const edit = (id: string, extra: Partial<NonNullable<MessageItem['toolCall']>> = {}) =>
            tool(
                id,
                'edit_file',
                {
                    path: file,
                    targetContent: '    TTL: 3600,',
                    replacementContent: '    TTL: 60,\n    IDLE: 900,',
                },
                extra
            )

        it('shows the newest edit of the live turn with line numbers and context', () => {
            const cache = new MessageLineCache()
            const rows = textOf(
                cache.getLines([{ role: 'user', content: 'go' }, edit('1')], 100, {
                    liveTurn: true,
                })
            )
            const at = rows.findIndex((r) => r.startsWith('● Edited'))
            expect(rows[at + 1]).toContain('1   export const env = {')
            expect(rows[at + 2]).toContain('2 -     TTL: 3600,')
            expect(rows[at + 3]).toContain('2 +     TTL: 60,')
            expect(rows[at + 4]).toContain('3 +     IDLE: 900,')
            expect(rows[at + 5]).toContain('4       DB: url,')
        })

        it('stays open for each edit when the next tool starts and after the turn (G3)', () => {
            const messages: MessageItem[] = [
                { role: 'user', content: 'go' },
                tool('0', 'edit_file', {
                    path: 'src/other.ts',
                    targetContent: 'old',
                    replacementContent: 'new',
                }),
                edit('1'),
                tool('2', 'bash', { command: 'bun test' }, { status: 'running' }),
            ]
            for (const liveTurn of [true, false]) {
                const rows = textOf(new MessageLineCache().getLines(messages, 100, { liveTurn }))
                expect(rows.some((r) => r.includes('- old'))).toBe(true)
                expect(rows.some((r) => r.includes('TTL: 60'))).toBe(true)
            }
        })

        it('cuts a long diff at 12 rows with a pointer to /diff', () => {
            const cache = new MessageLineCache()
            const big = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
            const rows = textOf(
                cache.getLines(
                    [
                        { role: 'user', content: 'go' },
                        tool('1', 'edit_file', {
                            path: 'nope.ts',
                            targetContent: '',
                            replacementContent: big,
                        }),
                    ],
                    100,
                    { liveTurn: true }
                )
            )
            expect(rows.filter((r) => r.includes('+ line')).length).toBe(12)
            expect(rows).toContain('         … 18 more lines · /diff')
        })
    })

    it('shows a new file with its first 8 lines while open (S6)', () => {
        const cache = new MessageLineCache()
        const content = Array.from({ length: 24 }, (_, i) => `row ${i}`).join('\n')
        const rows = textOf(
            cache.getLines(
                [
                    { role: 'user', content: 'go' },
                    tool('1', 'write_file', { path: 'src/x.ts', content }),
                ],
                100,
                {
                    liveTurn: true,
                }
            )
        )
        expect(rows).toContain('● Wrote src/x.ts  24 lines')
        expect(rows.filter((r) => r.includes('+ row')).length).toBe(8)
        expect(rows).toContain('         … 16 more lines · /diff')
    })

    it('labels a failed edit with a red dot and the reason', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                tool(
                    '1',
                    'edit_file',
                    { path: 'src/auth.ts' },
                    { status: 'error', output: 'Failed to edit file: target text not found' }
                ),
            ],
            100
        )
        expect(textOf(lines).slice(0, 2)).toEqual([
            '● Edit src/auth.ts',
            '    └ target text not found',
        ])
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.error)
    })

    it('hides update_plan calls from the chat (L19)', () => {
        const cache = new MessageLineCache()
        const text = joined(
            cache.getLines(
                [
                    tool('1', 'update_plan', { items: [{ text: 'a', status: 'pending' }] }),
                    { role: 'assistant', content: 'ok' },
                ],
                100
            )
        )
        expect(text).not.toContain('update_plan')
        expect(text).toContain('ok')
    })

    it('shows every step of a long turn, during the run and after it (F1-A)', () => {
        const messages: MessageItem[] = [{ role: 'user', content: 'migrate' }]
        for (let i = 0; i < 30; i++) {
            messages.push(tool(`b${i}`, 'bash', { command: `step ${i}` }, { output: 'ok' }))
            messages.push({ role: 'assistant', content: `note ${i}` })
        }
        const live = textOf(new MessageLineCache().getLines(messages, 100, { liveTurn: true }))
        expect(live.filter((r) => r.startsWith('● Ran')).length).toBe(30)
        expect(textOf(new MessageLineCache().getLines(messages, 100))).toEqual(live)
    })

    it('shows the step an approval prompt asks about as a yellow pending row (L10)', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                { role: 'user', content: 'clean' },
                tool(
                    '1',
                    'bash',
                    { command: 'rm -rf dist && bun run build' },
                    { status: 'running' }
                ),
            ],
            100,
            { liveTurn: true, awaitingApproval: true }
        )
        const row = lines.find((l) => l[0]?.text === '● ')!
        expect(row.map((s) => s.text).join('')).toBe('● Run rm -rf dist && bun run build')
        expect(row[0]!.style?.fg).toBe(THEME.colors.warning)
    })

    it('renders a one-line compaction marker (S15)', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                {
                    role: 'compaction',
                    content: 'Conversation compacted automatically · ~182.0k → ~24.0k tokens',
                },
            ],
            100
        )
        expect(textOf(lines)).toEqual(['⟳ Context compacted · 182k → 24k tokens', ''])
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.dim)
    })

    it('attaches the interrupt notice under the last step (L15, S27)', () => {
        const cache = new MessageLineCache()
        const rows = textOf(
            cache.getLines(
                [
                    tool('1', 'read_file', { path: 'src/a.ts' }),
                    {
                        role: 'assistant',
                        content: 'Interrupted · What should December do instead?',
                    },
                ],
                100
            )
        )
        expect(rows.slice(0, 2)).toEqual([
            '● Read src/a.ts',
            '    └ Interrupted · tell December what to do instead',
        ])
    })

    it('renders the end-of-turn summary line (L16)', () => {
        const cache = new MessageLineCache()
        const lines = cache.getLines(
            [
                {
                    role: 'turn_summary',
                    summary: {
                        durationMs: 72_000,
                        outputTokens: 8400,
                        files: [
                            { path: 'a.ts', added: 2, removed: 1 },
                            { path: 'b.ts', added: 2, removed: 0 },
                        ],
                    },
                },
            ],
            100
        )
        expect(textOf(lines)[0]).toBe(
            '✱ Worked for 1m 12s · 8.4k tokens · 2 files changed +4 -1 · /diff'
        )
    })

    it('shows the time and the changes for a quick turn that edited files', () => {
        const lines = new MessageLineCache().getLines(
            [
                {
                    role: 'turn_summary',
                    summary: { durationMs: 3000, files: [{ path: 'a.ts', added: 1, removed: 0 }] },
                },
            ],
            100
        )
        expect(textOf(lines)[0]).toBe('✱ Worked for 3s · 1 file changed +1 · /diff')
    })

    it('shows an error with one left edge: what, why, what to do (S16, E1-A)', () => {
        const lines = new MessageLineCache().getLines(
            [
                {
                    role: 'error',
                    content: 'Anthropic rate limit reached.',
                    cause: 'This request would exceed your limit of 40,000 input tokens.',
                    hint: 'Wait a minute and send again, or pick another model with /model.',
                },
            ],
            46
        )
        expect(textOf(lines).map((l) => l.trimEnd())).toEqual([
            '● Anthropic rate limit reached.',
            '  This request would exceed your limit of',
            '  40,000 input tokens.',
            '  Wait a minute and send again, or pick',
            '  another model with /model.',
            '',
        ])
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.error)
        expect(lines.every((l) => l.every((s) => !s.style?.bold))).toBe(true)
    })

    it('shows web search, fetch and MCP calls as one row each (S17, S18)', () => {
        const cache = new MessageLineCache()
        const rows = textOf(
            cache.getLines(
                [
                    tool(
                        '1',
                        'search_web',
                        { query: 'bun 1.2 release notes' },
                        {
                            durationMs: 6200,
                            output: 'Search Results for "x":\n\n1. A\n   URL: a\n\n2. B\n   URL: b\n',
                        }
                    ),
                    tool(
                        '2',
                        'fetch',
                        { url: 'https://bun.sh/blog/bun-v1.2' },
                        { output: 'x'.repeat(43_000) }
                    ),
                    tool(
                        '3',
                        'github__create_issue',
                        { title: 'Session TTL ignores env' },
                        { durationMs: 900, output: 'acme/api#482 opened' }
                    ),
                ],
                100
            )
        )
        expect(rows[0]).toBe('● Searched web "bun 1.2 release notes"  2 results · 6.2s')
        expect(rows[1]).toBe('● Fetched bun.sh/blog/bun-v1.2  42 KB')
        expect(rows[2]).toBe('● github · create issue "Session TTL ignores env"')
        expect(rows[3]).toBe('    └ acme/api#482 opened')
    })

    describe('fewer step rows (T1, T2, T4, T5)', () => {
        const bash = (id: string, command: string, extra = {}) =>
            tool(id, 'bash', { command }, { output: 'a\nb\n', ...extra })

        it('joins read-only commands into the Explored row (T1)', () => {
            const rows = textOf(
                new MessageLineCache().getLines(
                    [
                        bash('1', 'ls -la'),
                        tool('2', 'read_file', { path: 'README.md' }, { output: 'x' }),
                        tool('3', 'read_file', { path: 'package.json' }, { output: 'x' }),
                        bash('4', "find . -maxdepth 2 -not -path '*/.*'"),
                        bash('5', 'ls -la server/src judge/src'),
                        tool('6', 'read_file', { path: 'docker-compose.yml' }, { output: 'x' }),
                        bash('7', 'git status --short'),
                    ],
                    100
                )
            )
            expect(rows).toEqual(['● Explored 3 files · 1 search · 2 directories · 1 command', ''])
        })

        it('keeps a failed read-only command as its own red row (T1)', () => {
            const lines = new MessageLineCache().getLines(
                [
                    tool('1', 'read_file', { path: 'a.ts' }, { output: 'x' }),
                    bash('2', 'cat missing.ts', {
                        status: 'error',
                        output: 'Command failed with exit code 1:\ncat: missing.ts: No such file',
                    }),
                ],
                100
            )
            const rows = textOf(lines)
            expect(rows[0]).toBe('● Read a.ts')
            expect(rows[1]).toBe('● Ran cat missing.ts  exit 1')
            expect(lines[1]![0]!.style?.fg).toBe(THEME.colors.error)
        })

        it('shows a lone read-only command as a Ran row with no line count (T1, T3)', () => {
            const rows = textOf(
                new MessageLineCache().getLines([bash('1', 'ls packages/tools/src')], 100)
            )
            expect(rows).toEqual(['● Ran ls packages/tools/src', ''])
        })

        it('shows no └ line for long output or the no-output notice (T2)', () => {
            const rows = textOf(
                new MessageLineCache().getLines(
                    [
                        bash('1', 'git checkout README.md', {
                            output: 'Updated 1 path from the index',
                        }),
                        tool('2', 'edit_file', { path: 'a.ts', old: 'a', new: 'b' }),
                        bash('3', 'df -h', { output: 'Filesystem Size\ntmpfs 781M\n' }),
                    ],
                    100
                )
            )
            expect(rows).toContain('    └ Updated 1 path from the index')
            expect(rows).toContain('● Ran df -h')
            expect(rows.some((l) => l.includes('tmpfs'))).toBe(false)
        })

        it('trims redirects and cd into the workspace from the shown command (T4)', () => {
            const rows = textOf(
                new MessageLineCache().getLines(
                    [
                        bash('1', `cd ${process.cwd()} && bun run build 2>&1`),
                        tool('2', 'edit_file', { path: 'a.ts', old: 'a', new: 'b' }),
                        bash('3', 'cd /tmp && bun x 2>/dev/null'),
                    ],
                    100
                )
            )
            expect(rows[0]).toBe('● Ran bun run build')
            expect(rows).toContain('● Ran cd /tmp && bun x')
        })

        it('joins back-to-back passing commands into one row (T5)', () => {
            const quiet = { output: 'Command executed successfully with no output.' }
            const two = textOf(
                new MessageLineCache().getLines([bash('1', 'df -h'), bash('2', 'free -h')], 100)
            )
            expect(two).toEqual(['● Ran df -h, free -h', ''])

            const four = textOf(
                new MessageLineCache().getLines(
                    [
                        bash('1', 'bun install', { ...quiet, durationMs: 2400 }),
                        bash('2', 'bun run build', { ...quiet, durationMs: 6100 }),
                        bash('3', 'bun run typecheck', { ...quiet, durationMs: 8300 }),
                        bash('4', 'bun run lint', { ...quiet, durationMs: 3000 }),
                    ],
                    100
                )
            )
            expect(four[0]).toBe('● Ran 4 commands · bun install, bun run build +2  19.8s')
        })

        it('does not join a command that shows a line, and joins the one that runs (T5, G4)', () => {
            const rows = textOf(
                new MessageLineCache().getLines(
                    [
                        bash('1', 'bun install'),
                        bash('2', 'git checkout a.ts', { output: 'Updated 1 path' }),
                        bash('3', 'bun run build'),
                        bash('4', 'bun test', { status: 'running', output: '' }),
                    ],
                    100,
                    { liveTurn: true }
                )
            )
            expect(rows.filter((l) => l.startsWith('●'))).toEqual([
                '● Ran bun install',
                '● Ran git checkout a.ts',
                '● Ran bun run build · running bun test',
            ])
        })
    })

    // T2: the notice of a finished background task can open a turn, as a prompt does
    describe('a turn that a task notice starts', () => {
        const steps = (prefix: string, count: number): MessageItem[] =>
            Array.from({ length: count }, (_, i) =>
                tool(`${prefix}${i}`, 'bash', { command: `echo ${prefix}${i}` })
            )

        it('lays the same lines out when a notice becomes a turn start', () => {
            const notice: MessageItem = {
                role: 'task_notice',
                content: 'Task task-1 finished',
                tone: 'success',
            }
            const messages: MessageItem[] = [
                { role: 'user', content: 'hello' },
                { role: 'assistant', content: 'Hi there.' },
                notice,
            ]
            const cache = new MessageLineCache()
            const settled = joined(cache.getLines(messages, 80))

            notice.startsTurn = true
            messages.push({ role: 'assistant', content: 'The tests pass.' })
            const after = joined(cache.getLines(messages, 80))
            expect(after.startsWith(settled)).toBe(true)
            expect(after).toContain('The tests pass.')
            // two turns now: the prompt with its answer, and the notice with its answer
            expect(cache.getLineSegments(messages, 80)).toHaveLength(2)
        })
    })
})
