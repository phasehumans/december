import { describe, expect, test } from 'bun:test'

import { ActivityTracker, formatElapsed, parseRetryStatus } from '../src/features/chat/lib/activity'

import type { MessageBlock } from '../src/features/chat/types'

const T0 = 1_000_000

const times = (offsetMs: number, extra: Partial<Record<string, number>> = {}) => ({
    now: T0 + offsetMs,
    turnStartedAt: T0,
    lastActivityAt: extra.lastActivityAt ?? T0 + offsetMs,
    firstTokenAt: extra.firstTokenAt ?? T0 + 100,
})

const running = (toolName: string, toolInput: Record<string, unknown>): MessageBlock => ({
    type: 'command',
    toolCallId: `${toolName}-1`,
    toolName,
    toolInput,
    status: 'running',
})

describe('the live line words, as the CLI says them', () => {
    test('retry status messages give the reason, the countdown and the attempt', () => {
        expect(
            parseRetryStatus('Opus rate limit hit. Retrying in 4s... (attempt 2/5)\n', T0)
        ).toEqual({ reason: 'Opus rate limit', attempt: 2, max: 5, nextAt: T0 + 4000 })
        expect(parseRetryStatus('Reading file...', T0)).toBeNull()
    })

    test('elapsed time reads like the CLI', () => {
        expect(formatElapsed(48_000)).toBe('48s')
        expect(formatElapsed(66_000)).toBe('1m 06s')
        // review C9: from one hour, hours and minutes
        expect(formatElapsed(3_599_000)).toBe('59m 59s')
        expect(formatElapsed(3_600_000)).toBe('1h 00m')
        expect(formatElapsed(7_503_000)).toBe('2h 05m')
    })
})

describe('the live line states', () => {
    test('the time shows only after 3s, from the turn start', () => {
        const tracker = new ActivityTracker()
        const input = { blocks: [running('bash', { command: 'bun test auth' })] }
        expect(tracker.view(input, times(2000)).meta).toBe('')
        const view = tracker.view(input, times(41_000))
        expect(view.sentence).toBe('Running bun test auth')
        expect(view.meta).toBe('41s')
        expect(view.warn).toBe(false)
    })

    test('no first token after 8s says it waits on the provider', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view({ blocks: [] }, times(9000, { firstTokenAt: 0 }))
        expect(view.sentence).toBe('Thinking')
        expect(view.meta).toBe('9s · waiting on provider')
    })

    // #677: the provider is named only when a model request can be out
    test('while the computer starts, the line names its step, never the provider', () => {
        const tracker = new ActivityTracker()
        const start = (startStep?: string) => ({ blocks: [], awaitsAgent: true, startStep })
        const quiet = { firstTokenAt: 0, lastActivityAt: T0 }
        const computer = tracker.view(start('Starting computer'), times(112_000, quiet))
        expect(computer.sentence).toBe('Starting computer')
        expect(computer.meta).toBe('1m 52s')
        expect(computer.warn).toBe(false)
        // the next step shows at once
        const clone = tracker.view(start('Cloning acme/web on main'), times(113_000, quiet))
        expect(clone.sentence).toBe('Cloning acme/web on main')
        expect(clone.meta).toBe('1m 53s')
    })

    test('a start with no known step says no reason', () => {
        const tracker = new ActivityTracker()
        const input = { blocks: [], awaitsAgent: true }
        const quiet = { firstTokenAt: 0, lastActivityAt: T0 }
        expect(tracker.view(input, times(2000, quiet)).sentence).toBe('Thinking')
        const view = tracker.view(input, times(30_000, quiet))
        expect(view.sentence).toBe('Working')
        expect(view.meta).toBe('30s')
        expect(view.warn).toBe(false)
    })

    test('the wait for the provider counts from the start of the agent', () => {
        const tracker = new ActivityTracker()
        const input = { blocks: [] }
        const since = (offset: number) => ({
            ...times(offset, { firstTokenAt: 0, lastActivityAt: T0 }),
            agentStartedAt: T0 + 112_000,
        })
        expect(tracker.view(input, since(113_000)).meta).toBe('1m 53s')
        expect(tracker.view(input, since(121_000)).meta).toBe('2m 01s · waiting on provider')
        const stalled = tracker.view(input, since(134_000))
        expect(stalled.sentence).toBe('Still waiting on the provider')
        expect(stalled.meta).toBe('2m 14s · no response for 22s')
    })

    test('nothing for 20s is a stall, in the warning colour', () => {
        const tracker = new ActivityTracker()
        const blocks: MessageBlock[] = [{ type: 'text', content: 'Looking at it' }]
        const view = tracker.view({ blocks }, times(30_000, { lastActivityAt: T0 + 6000 }))
        expect(view.sentence).toBe('Still waiting on the provider')
        expect(view.meta).toBe('30s · no response for 24s')
        expect(view.warn).toBe(true)
        expect(view.slow).toBe(true)
    })

    // #677: a long thought with nothing to show is not a silent provider
    test('a model that says it works is not called silent', () => {
        const tracker = new ActivityTracker()
        const blocks: MessageBlock[] = [
            { type: 'thinking', content: 'Let me think.', isStreaming: true },
        ]
        const at = (offset: number) => ({
            ...times(offset, { lastActivityAt: T0 + 6000 }),
            modelAliveAt: T0 + 62_000,
        })
        // nothing to show for 60s, but the model said 4s ago that it works
        const thinking = tracker.view({ blocks }, at(66_000))
        expect(thinking.sentence).toBe('Thinking')
        expect(thinking.meta).toBe('1m 06s')
        expect(thinking.warn).toBe(false)
        expect(thinking.slow).toBe(false)
        // the model itself went silent: now the provider gives no response
        const silent = tracker.view({ blocks }, at(90_000))
        expect(silent.sentence).toBe('Still waiting on the provider')
        expect(silent.meta).toBe('1m 30s · no response for 28s')
        expect(silent.warn).toBe(true)
    })

    test('before the first token, a model that says it works is not waited for', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            { blocks: [] },
            { ...times(30_000, { firstTokenAt: 0, lastActivityAt: T0 }), modelAliveAt: T0 + 27_000 }
        )
        expect(view.sentence).toBe('Thinking')
        expect(view.meta).toBe('30s')
        expect(view.warn).toBe(false)
    })

    test('a model that said it works before the agent started again is still waited for', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            { blocks: [] },
            {
                ...times(121_000, { firstTokenAt: 0, lastActivityAt: T0 }),
                agentStartedAt: T0 + 112_000,
                modelAliveAt: T0 + 50_000,
            }
        )
        expect(view.meta).toBe('2m 01s · waiting on provider')
    })

    test('a retry status names the reason, the next try and the attempt', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            {
                blocks: [],
                statusMessage: 'Opus rate limit hit. Retrying in 4s... (attempt 2/5)',
                statusSetAt: T0 + 10_000,
            },
            times(11_000)
        )
        expect(view.sentence).toBe('Retrying the request')
        expect(view.reason).toBe('Opus rate limit')
        expect(view.meta).toBe('next try in 3s · attempt 2 of 5')
        expect(view.warn).toBe(true)
    })

    test('an open question waits for the user with a still star', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            { blocks: [running('ask_question', { questions: [] })] },
            times(5000)
        )
        expect(view.sentence).toBe('Waiting for you')
        expect(view.still).toBe(true)
        expect(view.meta).toBe('')
    })

    test('compaction has its own sentence', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            {
                blocks: [],
                statusMessage:
                    'The conversation is longer than Opus allows. Compacting and retrying...',
            },
            times(1000)
        )
        expect(view.sentence).toBe('Compacting the conversation')
    })

    const thought = (content: string): MessageBlock[] => [
        { type: 'thinking', content, isStreaming: true },
    ]

    test('while thinking, the newest complete sentence is the line, with no time (T1-B)', () => {
        const tracker = new ActivityTracker()
        const start = '**The env value**\nwindowMs comes from env as a string. '
        const first = tracker.view({ blocks: thought(start) }, times(4000))
        expect(first.sentence).toBe('windowMs comes from env as a string')
        expect(first.isThought).toBe(true)
        expect(first.meta).toBe('')
        // a newer sentence waits 2.5s before it replaces the shown one
        const blocks = thought(`${start}Number() fixes it. `)
        expect(tracker.view({ blocks }, times(5000)).sentence).toBe(
            'windowMs comes from env as a string'
        )
        expect(tracker.view({ blocks }, times(7000)).sentence).toBe('Number() fixes it')
        // a step takes the line back, with its time
        const step = tracker.view(
            { blocks: [running('write_file', { path: 'src/env.ts' })] },
            times(8000)
        )
        expect(step.sentence).toBe('Editing src/env.ts')
        expect(step.isThought).toBe(false)
        expect(step.meta).toBe('8s')
    })

    test('a file name does not cut a thought in half', () => {
        const tracker = new ActivityTracker()
        const text = 'I will pass them to column() in board.ts and filter before the sort.'
        // the last dot can still be the middle of a file name
        const open = tracker.view({ blocks: thought(text) }, times(4000))
        expect(open.sentence).toBe('Thinking')
        expect(open.meta).toBe('4s')
        // the text has stopped: the sentence is complete
        expect(tracker.view({ blocks: thought(text) }, times(5000)).sentence).toBe(
            'I will pass them to column() in board.ts and filter before the sort'
        )
    })

    test('a silent provider goes before an old thought', () => {
        const tracker = new ActivityTracker()
        const blocks = thought('The token is read too early. ')
        expect(tracker.view({ blocks }, times(4000)).isThought).toBe(true)
        const silent = tracker.view({ blocks }, times(30_000, { lastActivityAt: T0 + 4000 }))
        expect(silent.sentence).toBe('Still waiting on the provider')
        expect(silent.isThought).toBe(false)
        expect(silent.meta).toBe('30s · no response for 26s')
    })

    test('a run this tab does not stream shows a plain working line without slow states', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            { blocks: null },
            times(60_000, { firstTokenAt: 0, lastActivityAt: T0 })
        )
        expect(view.sentence).toBe('Working')
        expect(view.meta).toBe('1m 00s')
        expect(view.warn).toBe(false)
    })
})

describe('the live line while the model writes a tool call', () => {
    test('a tool status names the work and never reads as a stall', () => {
        const tracker = new ActivityTracker()
        const blocks: MessageBlock[] = [{ type: 'text', content: 'Writing the file now.' }]
        const view = tracker.view(
            { blocks, statusMessage: 'Writing...', statusSetAt: T0 + 1000 },
            times(40_000, { lastActivityAt: T0 + 1000 })
        )
        expect(view.sentence).toBe('Editing files')
        expect(view.warn).toBe(false)
        expect(view.meta).toBe('40s')
        expect(
            new ActivityTracker().view({ blocks: [], statusMessage: 'Executing...' }, times(5000))
                .sentence
        ).toBe('Running a command')
    })

    test('a thought in an open <think> tag is thinking, not writing', () => {
        const tracker = new ActivityTracker()
        const view = tracker.view(
            {
                blocks: [
                    {
                        type: 'text',
                        content: '<think>**Check the env value**\nwindowMs is a string. It',
                    },
                ],
            },
            times(4000)
        )
        expect(view.sentence).toBe('windowMs is a string')
        expect(view.isThought).toBe(true)
    })
})
