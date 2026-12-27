import { describe, expect, it } from 'bun:test'

import { stringWidth } from '../../src/renderer/cell'
import {
    ActivityTracker,
    activitySentence,
    detectPhase,
    parseRetryStatus,
    thoughtTopic,
    type ActivityInput,
} from '../../src/renderer/views/activity-line-view'
import { THEME } from '../../src/theme'
import { thoughtParagraphs } from '../../src/utils/thought'

import type { FormattedLine } from '../../src/renderer/views/markdown'
import type { MessageItem } from '../../src/renderer/views/message-list-view'

const T0 = 1_000_000
const text = (line?: FormattedLine) => (line ?? []).map((s) => s.text).join('')

function input(over: Partial<ActivityInput> = {}): ActivityInput {
    return {
        messages: [{ role: 'user', content: 'go' }],
        isStreaming: true,
        waitingForUser: false,
        now: T0 + 1000,
        turnStartedAt: T0,
        pausedMs: 0,
        lastActivityAt: T0 + 900,
        firstTokenAt: T0 + 500,
        isColdStart: false,
        reduceMotion: true,
        ...over,
    }
}

const running = (name: string, toolInput: Record<string, unknown>): MessageItem => ({
    role: 'tool',
    toolCall: { id: name, name, input: toolInput, status: 'running' },
})

describe('activity line (L0)', () => {
    it('draws nothing when no turn runs', () => {
        expect(new ActivityTracker().getLines(input({ isStreaming: false }), 100)).toEqual([])
    })

    it('reads only the steps of a turn that a task notice started (T2)', () => {
        // the turn before still has a running step in its history: it is not this turn's
        const earlier = running('bash', { command: 'bun test' })
        const notice: MessageItem = { role: 'task_notice', content: 'Task task-1 finished' }
        const withEarlier = detectPhase(
            input({ messages: [{ role: 'user', content: 'go' }, earlier, notice] })
        )
        expect(withEarlier?.phase).toBe('running')

        const ownTurn = detectPhase(
            input({
                messages: [
                    { role: 'user', content: 'go' },
                    earlier,
                    { ...notice, startsTurn: true },
                ],
            })
        )
        expect(ownTurn?.phase).not.toBe('running')
    })

    it('uses plain sentences for each phase (W1-D)', () => {
        expect(activitySentence('thinking', 'session TTL source')).toBe(
            'Thinking about session TTL source'
        )
        expect(activitySentence('writing')).toBe('Writing the reply')
        expect(activitySentence('exploring', 'src/auth')).toBe('Looking through src/auth')
        expect(activitySentence('editing', 'env.ts')).toBe('Editing env.ts')
        expect(activitySentence('running', 'bun test')).toBe('Running bun test')
        expect(activitySentence('delegating', '2 agents')).toBe('Working with 2 agents')
        expect(activitySentence('compacting')).toBe('Compacting the conversation')
        // L21: no topic gives a plain "Thinking"; a verb-led topic is the sentence itself
        expect(activitySentence('thinking')).toBe('Thinking')
        expect(activitySentence('thinking', 'checking the session config')).toBe(
            'Checking the session config'
        )
    })

    it('takes the thought topic from the newest bold header only (L21)', () => {
        expect(thoughtTopic('**Locating the TTL source**\nsome text')).toBe(
            'locating the TTL source'
        )
        expect(thoughtTopic('**Check the session config**')).toBe('checking the session config')
        expect(thoughtTopic('**TTL handling**')).toBe('TTL handling')
        // A raw sentence does not make a topic
        expect(thoughtTopic('Let me check where the session TTL is set.')).toBe('')
    })

    it('reads the phase from the live messages', () => {
        const thinking = detectPhase(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    { role: 'thinking', content: '**Session TTL source**', isStreaming: true },
                ],
            })
        )
        expect(thinking).toEqual({
            phase: 'thinking',
            detail: 'session TTL source',
        })

        const writing = detectPhase(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    { role: 'assistant', content: 'The TTL', isStreaming: true },
                ],
            })
        )
        expect(writing?.phase).toBe('writing')

        expect(
            detectPhase(
                input({
                    messages: [
                        { role: 'user', content: 'x' },
                        running('bash', { command: 'bun test' }),
                    ],
                })
            )
        ).toEqual({ phase: 'running', detail: 'bun test' })
        expect(
            detectPhase(
                input({
                    messages: [
                        { role: 'user', content: 'x' },
                        running('edit_file', { path: 'src/env.ts' }),
                    ],
                })
            )
        ).toEqual({ phase: 'editing', detail: 'src/env.ts' })
        expect(
            detectPhase(
                input({
                    messages: [
                        { role: 'user', content: 'x' },
                        running('invoke_subagent', { role: 'explorer' }),
                        running('spawn_subagent', { role: 'reviewer' }),
                    ],
                })
            )
        ).toEqual({ phase: 'delegating', detail: '2 agents' })
        expect(detectPhase(input({ waitingForUser: true }))?.phase).toBe('waiting')
        expect(detectPhase(input({ statusMessage: 'Compacting conversation...' }))?.phase).toBe(
            'compacting'
        )
    })

    it('shows the sentence and the elapsed time after 3s, with no token count or Esc hint', () => {
        const tracker = new ActivityTracker()
        const lines = tracker.getLines(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    running('bash', { command: 'bun test' }),
                ],
                now: T0 + 14_000,
                lastActivityAt: T0 + 13_000,
            }),
            100
        )
        expect(text(lines[0])).toBe('✱ Running bun test…  14s')
        expect(text(lines[0])).not.toContain('tokens')
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.brand)

        const early = new ActivityTracker().getLines(input({ now: T0 + 1500 }), 100)
        expect(text(early[0])).toBe('✱ Thinking…')

        // No hint or tip while it works (T1-B)
        const later = tracker.getLines(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    running('bash', { command: 'bun test' }),
                ],
                now: T0 + 20_000,
                lastActivityAt: T0 + 19_000,
            }),
            100
        )
        expect(text(later[0])).toBe('✱ Running bun test…  20s')
    })

    it('adds the newest output line of a running command, cut to the width (TX8)', () => {
        const at = (output: string, width: number) => {
            const m = running('bash', { command: 'bun test' })
            m.toolCall!.output = output
            return text(
                new ActivityTracker().getLines(
                    input({ messages: [{ role: 'user', content: 'x' }, m], now: T0 + 14_000 }),
                    width
                )[0]
            )
        }
        expect(at('✓ one\n✓ two\n\n', 100)).toBe('✱ Running bun test…  14s · ✓ two')
        expect(at('10%\r55%', 100)).toBe('✱ Running bun test…  14s · 55%')
        const cut = at(`${'long output '.repeat(20)}`, 60)
        expect(cut.length).toBe(60)
        expect(cut.endsWith('…')).toBe(true)
        expect(at('✓ two', 28)).toBe('✱ Running bun test…  14s')
    })

    it('says which file the model writes, with its lines (W1-A, M2-A)', () => {
        const at = (toolInput: ActivityInput['toolInput']) =>
            text(
                new ActivityTracker().getLines(
                    input({ toolInput, now: T0 + 60_000, lastActivityAt: T0 + 59_000 }),
                    100
                )[0]
            )
        expect(at({ name: 'write_file', target: 'src/big.ts', lines: 120 })).toBe(
            '✱ Writing src/big.ts…  1m 00s · 120 lines'
        )
        expect(at({ name: 'edit_file', target: 'src/a.ts' })).toBe('✱ Editing src/a.ts…  1m 00s')
        expect(at({ name: 'bash' })).toBe('✱ Writing a command…  1m 00s')
    })

    it('says that a steered prompt was added (M4-A)', () => {
        const { queued } = new ActivityTracker().getBlock(
            input({ steerAdded: 'also update the docs' }),
            100
        )
        expect(queued.map(text)).toEqual(['    ❭ also update the docs', '      added'])
    })

    it('breathes the ✱ glyph and keeps it to one cell (L1-A)', () => {
        const tracker = new ActivityTracker()
        const glyphs = new Set<string>()
        for (let t = 0; t < 1040; t += 130) {
            const line = tracker.getLines(input({ reduceMotion: false, now: T0 + t }), 100)[0]!
            glyphs.add(line[0]!.text)
        }
        expect([...glyphs].every((g) => g.length === 2)).toBe(true)
        expect(glyphs.size).toBeGreaterThan(3)
        const narrow = new ActivityTracker().getLines(
            input({ reduceMotion: false, wideAmbiguous: true, now: T0 }),
            100
        )[0]!
        expect(['. ', '* ', '✱ ', '✲ ']).toContain(narrow[0]!.text)
    })

    it('names a quiet provider only after 45 seconds, in grey (W2-A)', () => {
        const tracker = new ActivityTracker()
        const at = (over: Partial<ActivityInput>) => tracker.getLines(input(over), 100)[0]!
        // T2-A: the time of "Thinking" comes after 10 seconds
        at({ now: T0, firstTokenAt: 0, lastActivityAt: 0 })
        expect(text(at({ now: T0 + 9000, firstTokenAt: 0, lastActivityAt: 0 }))).toBe('✱ Thinking…')
        expect(text(at({ now: T0 + 10_000, firstTokenAt: 0, lastActivityAt: 0 }))).toBe(
            '✱ Thinking…  10s'
        )
        expect(text(at({ now: T0 + 64_000, lastActivityAt: T0 + 40_000 }))).toBe(
            '✱ Thinking…  1m 04s'
        )
        const quiet = at({ now: T0 + 90_000, lastActivityAt: T0 + 40_000 })
        expect(text(quiet)).toBe('✱ Thinking…  1m 30s · no reply for 50s')
        expect(quiet.some((s) => s.style?.fg === THEME.colors.warning)).toBe(false)
    })

    it('warms up on the first turn of a session (W5.5)', () => {
        const lines = new ActivityTracker().getLines(
            input({ firstTokenAt: 0, isColdStart: true }),
            100
        )
        expect(text(lines[0])).toContain('Warming up…')
    })

    it('shows retries with a countdown (L11)', () => {
        const status = 'Opus 5.5 rate limit hit. Retrying in 4s... (attempt 2/5)'
        expect(parseRetryStatus(status, T0)).toEqual({
            reason: 'Opus 5.5 rate limit',
            attempt: 2,
            max: 5,
            nextAt: T0 + 4000,
        })
        const lines = new ActivityTracker().getLines(
            input({ statusMessage: status, statusSetAt: T0, now: T0 + 1000 }),
            120
        )
        expect(text(lines[0])).toBe(
            '✱ Retrying the request… · Opus 5.5 rate limit  next try in 3s · attempt 2 of 5'
        )
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.warning)
    })

    it('names the context size while compacting (L13)', () => {
        const lines = new ActivityTracker().getLines(
            input({ statusMessage: 'Compacting conversation...', contextTokens: 182_400 }),
            100
        )
        expect(text(lines[0])).toContain('Compacting 182k tokens…')
    })

    it('pauses the timer while waiting for the user (L10)', () => {
        const lines = new ActivityTracker().getLines(
            input({ waitingForUser: true, now: T0 + 100_000, pauseStartedAt: T0 + 72_000 }),
            100
        )
        expect(text(lines[0])).toBe('✱ Waiting for you  paused at 1m 12s')
        expect(lines[0]![0]!.style?.fg).toBe(THEME.colors.warning)
    })

    describe('the thought in the loader (L1-B)', () => {
        const FIRST = 'The token is read too early.'
        const SECOND = 'Await the refresh first.'
        const thinking = (content: string): MessageItem => ({
            role: 'thinking',
            content,
            isStreaming: true,
        })
        /** Draws one tracker again and again, as the app does */
        const live = (width = 100) => {
            const tracker = new ActivityTracker()
            return (at: number, messages: MessageItem[], over: Partial<ActivityInput> = {}) => {
                const now = T0 + at
                const all = [{ role: 'user', content: 'x' }, ...messages]
                return tracker
                    .getLines(input({ messages: all, now, lastActivityAt: now, ...over }), width)
                    .map(text)
            }
        }

        it('shows each complete sentence for 2.5 seconds, with no time', () => {
            const draw = live()
            const msg = thinking('The token')
            expect(draw(4000, [msg])).toEqual(['✱ Thinking…'])
            msg.content = `${FIRST} Await`
            expect(draw(5000, [msg])).toEqual(['✱ The token is read too early…'])
            msg.content = `${FIRST} ${SECOND} Then`
            expect(draw(6000, [msg])).toEqual(['✱ The token is read too early…'])
            expect(draw(7500, [msg])).toEqual(['✱ Await the refresh first…'])
            // two minutes in one thought: still no time and no "still on it"
            expect(draw(150_000, [msg])).toEqual(['✱ Await the refresh first…'])
        })

        it('shows the last sentence when the thought has stopped', () => {
            const draw = live()
            const msg = thinking(FIRST)
            expect(draw(1000, [msg])).toEqual(['✱ Thinking…'])
            expect(draw(1500, [msg])).toEqual(['✱ The token is read too early…'])
        })

        it('gives its place to the words of a step, and does not come back after it (K1-B)', () => {
            const draw = live()
            const msg = thinking(`${FIRST} `)
            draw(4000, [msg])
            const step = running('edit_file', { path: 'src/a.ts' })
            expect(draw(5000, [msg, step])).toEqual(['✱ Editing src/a.ts…  5s'])
            step.toolCall!.status = 'success'
            expect(draw(6000, [msg, step])).toEqual(['✱ Thinking…'])
        })

        it('is cut at the edge of the window, by columns (C2-B)', () => {
            const long = `${'The token is read too early '.repeat(6).trim()}. `
            const line = live(40)(4000, [thinking(long)])[0]!
            expect(line).toHaveLength(40)
            expect(line.endsWith('…')).toBe(true)
            const wide = live(20)(4000, [thinking('令牌读取得太早了所以测试失败。')])[0]!
            expect(stringWidth(wide)).toBeLessThanOrEqual(20)
        })

        it('has no step of the plan beside it: the plan is under it', () => {
            const items = [
                { text: 'one', status: 'in_progress' as const },
                { text: 'two', status: 'pending' as const },
            ]
            const lines = live()(4000, [thinking(`${FIRST} `)], { seededPlan: items })
            expect(lines[0]).toBe('✱ The token is read too early…')
            expect(lines).toHaveLength(3)
        })

        it('says only "Thinking" when the thoughts show in the chat or nowhere (V1-A)', () => {
            const draw = live()
            const over = { hideThought: true }
            expect(draw(4000, [thinking(`${FIRST} `)], over)).toEqual(['✱ Thinking…'])
            expect(draw(14_000, [thinking(`${FIRST} `)], over)).toEqual(['✱ Thinking…  14s'])
        })

        it('names a quiet provider in place of an old thought', () => {
            const draw = live()
            const msg = thinking(`${FIRST} `)
            draw(4000, [msg])
            expect(draw(60_000, [msg], { lastActivityAt: T0 + 4000 })).toEqual([
                '✱ Thinking…  1m 00s · no reply for 56s',
            ])
        })
    })

    it('adds "still on it" after 2 minutes in one phase (W5.4)', () => {
        const tracker = new ActivityTracker()
        tracker.getLines(input({ now: T0 }), 100)
        const later = tracker.getLines(
            input({ now: T0 + 125_000, lastActivityAt: T0 + 124_000 }),
            100
        )
        expect(text(later[0])).toContain('2m 05s · still on it')
    })

    it('lists the plan and queued messages under the line (L19, L14)', () => {
        const lines = new ActivityTracker().getLines(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    {
                        role: 'tool',
                        toolCall: {
                            id: 'p',
                            name: 'update_plan',
                            status: 'success',
                            input: {
                                items: [
                                    { text: 'Find where the TTL is set', status: 'done' },
                                    { text: 'Move TTL to env', status: 'in_progress' },
                                    { text: 'Update tests', status: 'pending' },
                                ],
                            },
                        },
                    },
                ],
                queued: ['also update the docs'],
            }),
            100
        )
        expect(lines.slice(1).map(text)).toEqual([
            '    ✓ Find where the TTL is set',
            '    ◐ Move TTL to env',
            '    ○ Update tests',
            '    ❭ also update the docs',
            '      queued · sends when this turn ends · ↑ to edit',
        ])
    })

    it('folds done plan items when the list is long', () => {
        const items = Array.from({ length: 8 }, (_, i) => ({
            text: `step ${i}`,
            status: i < 4 ? 'done' : i === 4 ? 'in_progress' : 'pending',
        }))
        const lines = new ActivityTracker().getLines(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    {
                        role: 'tool',
                        toolCall: {
                            id: 'p',
                            name: 'update_plan',
                            status: 'success',
                            input: { items },
                        },
                    },
                ],
            }),
            100
        )
        expect(text(lines[1])).toBe('    ✓ 4 done')
        expect(lines.length).toBe(6)
    })

    const planInput = (items: { text: string; status: string }[]) =>
        input({
            messages: [
                { role: 'user', content: 'x' },
                {
                    role: 'tool',
                    toolCall: {
                        id: 'p',
                        name: 'update_plan',
                        status: 'success',
                        input: { items },
                    },
                },
            ],
        })

    it('says how many steps are hidden when a long plan has nothing done', () => {
        const items = Array.from({ length: 8 }, (_, i) => ({
            text: `step ${i}`,
            status: i === 0 ? 'in_progress' : 'pending',
        }))
        const lines = new ActivityTracker().getLines(planInput(items), 100)
        expect(lines.slice(1).map(text)).toEqual([
            '    ◐ step 0',
            '    ○ step 1',
            '    ○ step 2',
            '    ○ step 3',
            '    ○ … 4 more',
        ])
    })

    it('says how many steps are hidden after folding done items', () => {
        const items = Array.from({ length: 10 }, (_, i) => ({
            text: `step ${i}`,
            status: i < 2 ? 'done' : i === 2 ? 'in_progress' : 'pending',
        }))
        const lines = new ActivityTracker().getLines(planInput(items), 100)
        expect(lines.slice(1).map(text)).toEqual([
            '    ✓ 2 done',
            '    ◐ step 2',
            '    ○ step 3',
            '    ○ step 4',
            '    ○ … 5 more',
        ])
    })

    it('shortens the sentence on narrow terminals (S24)', () => {
        const lines = new ActivityTracker().getLines(
            input({
                messages: [
                    { role: 'user', content: 'x' },
                    running('bash', { command: 'bun test --coverage packages/tui/test/unit' }),
                ],
                now: T0 + 14_000,
                lastActivityAt: T0 + 13_000,
            }),
            50
        )
        const row = text(lines[0])
        expect(row.length).toBeLessThanOrEqual(50)
        expect(row).not.toContain('esc')
        expect(row).toContain('…')
    })

    it('counts the plan steps on the line (M3-A)', () => {
        const at = (statuses: string[]) =>
            text(
                new ActivityTracker().getLines(
                    {
                        ...planInput(statuses.map((status, i) => ({ text: `s${i}`, status }))),
                        now: T0 + 12_000,
                        lastActivityAt: T0 + 11_000,
                    },
                    100
                )[0]
            )
        expect(at(['done', 'in_progress', 'pending', 'pending'])).toBe('✱ Thinking…  step 2 of 4')
        expect(at(['done', 'done'])).toBe('✱ Thinking…')
        expect(at(['in_progress'])).toBe('✱ Thinking…')
    })

    it('keeps the words of a thought and removes only markdown marks (TX6)', () => {
        expect(
            thoughtParagraphs(
                '**Checking the order**\n\nNow I need to look at session.ts.\n- then env'
            )
        ).toEqual(['Checking the order: Now I need to look at session.ts.', '- then env'])
        expect(thoughtParagraphs('**Header only**')).toEqual(['Header only'])
        expect(thoughtParagraphs(' \n\n')).toEqual([])
    })
})
