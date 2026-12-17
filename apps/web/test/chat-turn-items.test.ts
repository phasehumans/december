import { describe, expect, test, beforeEach } from 'bun:test'

import { useAppStore } from '../src/app/store'
import {
    commandTextOf,
    fileChangeOf,
    humanizeToolName,
    stepFailed,
    summarizeFileChanges,
} from '../src/features/chat/lib/toolSteps'
import {
    buildTurnItems,
    groupChatRows,
    layoutFinishedTurn,
    turnDurationMs,
    workSummary,
} from '../src/features/chat/lib/turnItems'

import type { Message, MessageBlock } from '../src/features/chat/types'

const cmd = (
    id: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    status: 'running' | 'success' | 'error' = 'success',
    output = ''
): Extract<MessageBlock, { type: 'command' }> => ({
    type: 'command',
    toolCallId: id,
    toolName,
    toolInput,
    status,
    output,
})

const assistant = (id: string, blocks: MessageBlock[], extra: Partial<Message> = {}): Message => ({
    id,
    role: 'assistant',
    content: '',
    blocks,
    status: 'done',
    ...extra,
})

describe('the rows of a chat', () => {
    test('assistant messages between two prompts read as one turn', () => {
        const rows = groupChatRows([
            { id: 'u1', role: 'user', content: 'add a limit' },
            assistant('a1', []),
            assistant('a2', []),
            { id: 'u2', role: 'user', content: 'also types' },
            assistant('a3', []),
        ])
        expect(rows.map((row) => row.type)).toEqual(['user', 'turn', 'user', 'turn'])
        const first = rows[1]!
        expect(first.type === 'turn' && first.messages.map((m) => m.id)).toEqual(['a1', 'a2'])
        expect(first.type === 'turn' && first.startIndex).toBe(1)
    })

    test('back-to-back reads and searches fold into one Explored item; edits never fold', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd('1', 'read_file', { path: '/workspace/src/a.ts' }),
                    cmd('2', 'grep_search', { query: 'rateLimit' }),
                    cmd('3', 'edit_file', {
                        path: 'src/a.ts',
                        oldText: 'a\nb',
                        newText: 'a\nc\nd',
                    }),
                    cmd('4', 'edit_file', { path: 'src/b.ts', oldText: 'x', newText: 'y' }),
                    cmd('5', 'list_dir', { path: 'src' }),
                ]),
            ],
            false
        )
        expect(items.map((item) => item.kind)).toEqual(['explore', 'file', 'file', 'explore'])
        const explore = items[0]!
        expect(explore.kind === 'explore' && explore.blocks).toHaveLength(2)
        const edit = items[1]!
        expect(edit.kind === 'file' && edit.change).toEqual({
            path: 'src/a.ts',
            verb: 'Edited',
            added: 2,
            removed: 1,
        })
    })

    test('the first plan call is "Planned", later ones update it, a new plan after a done one is planned again', () => {
        const plan = (statuses: string[]) => ({
            items: statuses.map((status, i) => ({ text: `step ${i}`, status })),
        })
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd('1', 'update_plan', plan(['in_progress', 'pending'])),
                    cmd('2', 'update_plan', plan(['done', 'done'])),
                    cmd('3', 'update_plan', plan(['in_progress'])),
                ]),
            ],
            false
        )
        expect(items.map((item) => item.kind === 'plan' && item.first)).toEqual([true, false, true])
        const open = buildTurnItems(
            [assistant('b', [cmd('1', 'update_plan', plan(['done', 'pending']))])],
            true
        )
        expect(open[0]!.kind === 'plan' && open[0]!.first).toBe(false)
    })

    test('a finished turn folds its steps; the text after the last step is the reply', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    { type: 'thinking', content: 'look first', durationMs: 4000 },
                    { type: 'text', content: 'Checking the routes.' },
                    cmd('1', 'read_file', { path: 'a.ts' }),
                    cmd('2', 'read_file', { path: 'b.ts' }),
                    cmd('3', 'bash', { command: 'bun test' }),
                    { type: 'text', content: 'Added the limit.' },
                    { type: 'error', error: 'The provider stopped the request.' },
                ]),
            ],
            false
        )
        const layout = layoutFinishedTurn(items)
        expect(layout.stepCount).toBe(3)
        expect(layout.steps.map((item) => item.kind)).toEqual([
            'thought',
            'text',
            'explore',
            'tool',
        ])
        expect(layout.reply.map((item) => item.kind === 'text' && item.content)).toEqual([
            'Added the limit.',
        ])
        expect(layout.tail.map((item) => item.kind)).toEqual(['error'])
    })

    test('T2-B: a turn that ended on a step shows its last text under the closed row too', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    { type: 'text', content: 'Checking the routes.' },
                    cmd('1', 'bash', { command: 'bun test' }),
                    { type: 'text', content: 'Added the limit. Tests pass.' },
                    cmd('2', 'read_file', { path: 'c.ts' }),
                ]),
            ],
            false
        )
        const layout = layoutFinishedTurn(items)
        expect(layout.reply.map((item) => item.kind === 'text' && item.content)).toEqual([
            'Added the limit. Tests pass.',
        ])
        // it stays in the fold too
        expect(layout.steps.filter((item) => item.kind === 'text')).toHaveLength(2)
        // a turn with no text at all keeps no reply
        const silent = layoutFinishedTurn(
            buildTurnItems([assistant('b', [cmd('3', 'bash', { command: 'ls' })])], false)
        )
        expect(silent.reply).toEqual([])
    })

    test('a turn takes its time from the prompt to the last save of the reply', () => {
        expect(
            turnDurationMs('2026-12-05T10:00:00.000Z', [
                assistant('a', [], { updatedAt: '2026-12-05T10:01:00.000Z' }),
                assistant('b', [], { updatedAt: '2026-12-05T10:02:14.000Z' }),
            ])
        ).toBe(134_000)
        expect(turnDurationMs(undefined, [assistant('a', [])])).toBeNull()
    })
})

describe('step words and file counts', () => {
    test('commands show without a leading cd and quiet redirects', () => {
        expect(commandTextOf({ command: 'cd /workspace && bun test auth 2>&1' })).toBe(
            'bun test auth'
        )
        expect(humanizeToolName('manage_task')).toBe('Manage task')
        expect(humanizeToolName('mcp__github__create_issue')).toBe('Github create issue')
    })

    test('a write counts its lines, a patch its +/- lines, a file change its diff', () => {
        expect(
            fileChangeOf(cmd('1', 'write_file', { path: 'n.ts', content: 'a\nb\nc\n' }))
        ).toEqual({ path: 'n.ts', verb: 'Created', added: 3, removed: 0 })
        expect(
            fileChangeOf(
                cmd('2', 'edit_diff', {
                    path: 'p.ts',
                    diff: '--- a/p.ts\n+++ b/p.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n+more\n',
                })
            )
        ).toEqual({ path: 'p.ts', verb: 'Edited', added: 2, removed: 1 })
        expect(
            fileChangeOf({
                type: 'file_change',
                filePath: 'gone.ts',
                action: 'deleted',
                diff: '-a\n-b',
            })
        ).toEqual({ path: 'gone.ts', verb: 'Deleted', added: 0, removed: 2 })
    })

    test('the turn summary counts each file once and leaves failed calls out', () => {
        const summary = summarizeFileChanges([
            cmd('1', 'edit_file', { path: 'a.ts', oldText: 'x', newText: 'y' }),
            cmd('2', 'edit_file', { path: 'a.ts', oldText: 'p', newText: 'q\nr' }),
            cmd('3', 'write_file', { path: 'b.ts', content: 'one\ntwo' }),
            cmd('4', 'edit_file', { path: 'c.ts', oldText: 'x', newText: 'y' }, 'error'),
            cmd(
                '5',
                'edit_file',
                { path: 'd.ts', oldText: 'x', newText: 'y' },
                'success',
                'Failed to edit file: no match'
            ),
        ])
        expect(summary).toEqual({ files: 2, added: 5, removed: 2 })
    })

    test('a command that exits non-zero failed, though the call itself went through', () => {
        expect(
            stepFailed(
                cmd(
                    '1',
                    'bash',
                    { command: 'bun run typecheck' },
                    'success',
                    'Command failed with exit code 2:\nx'
                )
            )
        ).toBe(true)
        expect(stepFailed(cmd('2', 'bash', { command: 'ls' }, 'success', 'a\nb'))).toBe(false)
    })
})

describe('thought timing in the chat store', () => {
    beforeEach(() => {
        useAppStore.setState({ messages: [] })
    })

    test('a thought keeps how long it ran once the next block starts', async () => {
        useAppStore.getState().setMessages([assistant('m', [], { status: 'thinking' })])
        useAppStore.getState().appendThinkingChunk('m', 'Look at the routes.')
        useAppStore.getState().appendThinkingChunk('m', ' Then the env.')
        await new Promise((resolve) => setTimeout(resolve, 20))
        useAppStore.getState().addToolCallBlock('m', {
            toolCallId: 't1',
            toolName: 'read_file',
            toolInput: { path: 'a.ts' },
        })
        const thought = useAppStore.getState().messages[0]!.blocks![0]!
        expect(thought.type).toBe('thinking')
        if (thought.type !== 'thinking') return
        expect(thought.content).toBe('Look at the routes. Then the env.')
        expect(thought.isStreaming).toBe(false)
        expect(thought.durationMs).toBeGreaterThanOrEqual(15)
        // a later turn of the run does not open it again
        useAppStore.getState().setAssistantStatus('m', 'thinking')
        const again = useAppStore.getState().messages[0]!.blocks![0]!
        expect(again.type === 'thinking' && again.isStreaming).toBe(false)
    })

    test('the end of an answer stamps its last save, and an empty status clears the last one', () => {
        useAppStore.getState().setMessages([assistant('m', [], { status: 'thinking' })])
        useAppStore
            .getState()
            .setAssistantStatusMessage('m', 'Opus rate limit hit. Retrying in 4s... (attempt 2/5)')
        expect(useAppStore.getState().messages[0]!.statusSetAt).toBeGreaterThan(0)
        useAppStore.getState().setAssistantStatusMessage('m', '')
        expect(useAppStore.getState().messages[0]!.statusMessage).toBeUndefined()
        useAppStore.getState().setAssistantStatus('m', 'done')
        expect(useAppStore.getState().messages[0]!.updatedAt).toBeTruthy()
    })
})

describe('the chat store after review', () => {
    beforeEach(() => {
        useAppStore.setState({ messages: [] })
    })

    const RETRY = 'Opus rate limit hit. Retrying in 4s... (attempt 2/5)'
    const message = () => useAppStore.getState().messages[0]!

    test('new output clears a retry status: text, thoughts and tool calls', () => {
        const store = useAppStore.getState()
        store.setMessages([assistant('m', [], { status: 'thinking' })])

        store.setAssistantStatusMessage('m', RETRY)
        store.appendStreamChunk('m', 'Here it is')
        expect(message().statusMessage).toBeUndefined()
        expect(message().statusSetAt).toBeUndefined()

        store.setAssistantStatusMessage('m', RETRY)
        store.appendThinkingChunk('m', 'Hmm.')
        expect(message().statusMessage).toBeUndefined()

        store.setAssistantStatusMessage('m', 'Writing...')
        store.addToolCallBlock('m', { toolCallId: 't1', toolName: 'write_file', toolInput: {} })
        expect(message().statusMessage).toBeUndefined()
    })

    test('an error or a stop ends the turn time', () => {
        const store = useAppStore.getState()
        store.setMessages([
            assistant('e', [], { status: 'thinking' }),
            assistant('s', [], { status: 'thinking' }),
        ])
        store.setAssistantError('e', 'The connection was interrupted')
        store.addInterruptBlock('s')
        const [errored, stopped] = useAppStore.getState().messages
        expect(errored!.updatedAt).toBeTruthy()
        expect(stopped!.updatedAt).toBeTruthy()
    })

    test('a thought after a closed one is a new thought, not merged into the old one', () => {
        const store = useAppStore.getState()
        store.setMessages([assistant('m', [], { status: 'thinking' })])
        store.appendThinkingChunk('m', 'First thought.')
        // a new turn of the run: the thought is closed
        store.setAssistantStatus('m', 'building')
        store.setAssistantStatus('m', 'thinking')
        store.appendThinkingChunk('m', 'Second thought.')
        const blocks = message().blocks!
        expect(blocks).toHaveLength(2)
        expect(blocks.map((block) => block.type === 'thinking' && block.content)).toEqual([
            'First thought.',
            'Second thought.',
        ])
        expect(blocks[0]!.type === 'thinking' && blocks[0]!.durationMs).toBeGreaterThanOrEqual(0)
        expect(blocks[1]!.type === 'thinking' && blocks[1]!.isStreaming).toBe(true)
    })
})

test('an open <think> tag at the end of a turn is a thought still being written', () => {
    const items = buildTurnItems(
        [assistant('a', [{ type: 'text', content: 'Done.<think>check the env' }])],
        false
    )
    expect(items.map((item) => item.kind)).toEqual(['text', 'thought'])
    expect(items[1]!.kind === 'thought' && items[1]!.streaming).toBe(true)
})

describe('runs of the same command (CP2-B)', () => {
    const kinds = (blocks: MessageBlock[]) =>
        buildTurnItems([assistant('a', blocks)], false).map((item) =>
            item.kind === 'repeat' ? `repeat:${item.blocks.length}` : item.kind
        )

    test('the same command, one run after the other, is one row with its runs', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd('1', 'bash', { command: 'bun test reports' }),
                    cmd('2', 'bash', { command: 'bun test reports' }, 'error'),
                ]),
                // the next model call of the same turn joins too
                assistant('b', [cmd('3', 'bash', { command: 'bun  test   reports' })]),
            ],
            false
        )
        expect(items).toHaveLength(1)
        const repeat = items[0] as Extract<(typeof items)[number], { kind: 'repeat' }>
        expect(repeat.kind).toBe('repeat')
        expect(repeat.blocks.map((block) => block.toolCallId)).toEqual(['1', '2', '3'])
        // the row keeps the key of its first run, so it does not remount when it grows
        expect(repeat.key).toBe('a:0')
        // each run is a step of the turn
        expect(layoutFinishedTurn(items).stepCount).toBe(3)
    })

    test('only runs that touch join: a thought, a reply, a file or another command keeps them apart', () => {
        const run = (id: string) => cmd(id, 'bash', { command: 'bun test' })
        expect(kinds([run('1'), run('2'), run('3')])).toEqual(['repeat:3'])
        expect(kinds([run('1'), { type: 'thinking', content: 'why red?' }, run('2')])).toEqual([
            'tool',
            'thought',
            'tool',
        ])
        expect(kinds([run('1'), { type: 'text', content: 'Again.' }, run('2')])).toEqual([
            'tool',
            'text',
            'tool',
        ])
        expect(
            kinds([run('1'), cmd('e', 'write_file', { path: 'a.ts', content: 'x' }), run('2')])
        ).toEqual(['tool', 'file', 'tool'])
        expect(kinds([run('1'), cmd('r', 'read_file', { path: 'a.ts' }), run('2')])).toEqual([
            'tool',
            'explore',
            'tool',
        ])
        expect(kinds([run('1'), cmd('o', 'bash', { command: 'bun lint' }), run('2')])).toEqual([
            'tool',
            'tool',
            'tool',
        ])
        // two groups, each of its own command
        expect(
            kinds([
                run('1'),
                run('2'),
                cmd('3', 'bash', { command: 'bun lint' }),
                cmd('4', 'bash', { command: 'bun lint' }),
                run('5'),
            ])
        ).toEqual(['repeat:2', 'repeat:2', 'tool'])
    })

    test('tools that are not commands never join, though their input is the same', () => {
        const search = (id: string) => cmd(id, 'web_search', { query: 'bun test flags' })
        const agent = (id: string) => cmd(id, 'invoke_subagent', { role: 'reviewer', task: 't' })
        expect(kinds([search('1'), search('2')])).toEqual(['tool', 'tool'])
        expect(kinds([agent('1'), agent('2')])).toEqual(['tool', 'tool'])
        // a command with no text is not "the same command" as another one with none
        expect(kinds([cmd('1', 'bash', {}), cmd('2', 'bash', {})])).toEqual(['tool', 'tool'])
    })
})

describe('what the Worked row says (CP1-B)', () => {
    const steps = (blocks: MessageBlock[]) =>
        layoutFinishedTurn(buildTurnItems([assistant('a', blocks)], false)).steps

    test('the kinds of work, the ones that changed something first, each file once', () => {
        expect(
            workSummary(
                steps([
                    cmd('r1', 'read_file', { path: 'src/a.ts' }),
                    cmd('r2', 'read_file', { path: 'src/a.ts' }),
                    cmd('r3', 'read_file', { path: 'src/b.ts' }),
                    cmd('g1', 'grep_search', { query: 'limit' }),
                    cmd('e1', 'edit_file', { path: 'src/a.ts', oldText: 'a', newText: 'b' }),
                    cmd('e2', 'edit_file', { path: 'src/a.ts', oldText: 'b', newText: 'c' }),
                    cmd('w1', 'write_file', { path: 'src/c.ts', content: 'x' }),
                    cmd('b1', 'bash', { command: 'bun test' }),
                    cmd('b2', 'bash', { command: 'bun test' }),
                    cmd('b3', 'bash', { command: 'bun lint' }),
                    { type: 'text', content: 'Done.' },
                ])
            )
        ).toBe('edited 2 files, ran 3 commands, read 2 files')
    })

    test('one of a kind is not plural', () => {
        expect(
            workSummary(
                steps([
                    cmd('e1', 'write_file', { path: 'a.ts', content: 'x' }),
                    cmd('b1', 'bash', { command: 'ls' }),
                    cmd('r1', 'read_file', { path: 'b.ts' }),
                ])
            )
        ).toBe('edited 1 file, ran 1 command, read 1 file')
    })

    test('three kinds at most: the reads leave first', () => {
        expect(
            workSummary(
                steps([
                    cmd('r1', 'read_file', { path: 'b.ts' }),
                    cmd('c1', 'computer', { action: 'screenshot' }),
                    cmd('e1', 'write_file', { path: 'a.ts', content: 'x' }),
                    cmd('b1', 'bash', { command: 'ls' }),
                ])
            )
        ).toBe('edited 1 file, ran 1 command, used the computer')
        expect(workSummary(steps([cmd('c1', 'computer', { action: 'screenshot' })]))).toBe(
            'used the computer'
        )
    })

    test('null when the steps are of no named kind: the row then counts them', () => {
        expect(workSummary([])).toBeNull()
        expect(
            workSummary(
                steps([
                    cmd('p1', 'update_plan', { items: [{ text: 'One', status: 'in_progress' }] }),
                    cmd('s1', 'web_search', { query: 'x' }),
                    cmd('g1', 'grep_search', { query: 'limit' }),
                    cmd('l1', 'list_dir', { path: 'src' }),
                    { type: 'thinking', content: 'hm' },
                ])
            )
        ).toBeNull()
    })
})

describe('a turn the user stopped (LN1-D)', () => {
    test('with steps the Worked row carries the stop: no row of its own', () => {
        const layout = layoutFinishedTurn(
            buildTurnItems(
                [
                    assistant('a', [
                        cmd('1', 'bash', { command: 'bun test' }),
                        { type: 'text', content: 'I added the export route.' },
                        { type: 'interrupt' },
                    ]),
                ],
                false
            )
        )
        expect(layout.stopped).toBe(true)
        expect(layout.stepCount).toBe(1)
        expect(layout.tail).toEqual([])
        expect(layout.reply.map((item) => item.kind)).toEqual(['text'])
    })

    test('with no steps the stop is one row after the reply', () => {
        const layout = layoutFinishedTurn(
            buildTurnItems(
                [assistant('a', [{ type: 'text', content: 'I will' }, { type: 'interrupt' }])],
                false
            )
        )
        expect(layout.stopped).toBe(true)
        expect(layout.stepCount).toBe(0)
        expect(layout.tail.map((item) => item.kind)).toEqual(['interrupt'])
    })

    test('an error and the step limit stay after the reply, with or without a stop', () => {
        const layout = layoutFinishedTurn(
            buildTurnItems(
                [
                    assistant('a', [
                        cmd('1', 'bash', { command: 'ls' }),
                        { type: 'error', error: 'The provider stopped the request.' },
                        { type: 'step_limit', limit: 400 },
                        { type: 'interrupt' },
                    ]),
                ],
                false
            )
        )
        expect(layout.tail.map((item) => item.kind)).toEqual(['error', 'step_limit'])
        const plain = layoutFinishedTurn(
            buildTurnItems([assistant('a', [cmd('1', 'bash', { command: 'ls' })])], false)
        )
        expect(plain.stopped).toBe(false)
        expect(plain.tail).toEqual([])
    })
})
