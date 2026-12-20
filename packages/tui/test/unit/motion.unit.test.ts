import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { ScreenBuffer } from '../../src/renderer/buffer'
import {
    MOTION_FRAME_MS,
    SETTLE_TO_DIM,
    beginMotionFrame,
    flashOnChange,
    loadingSegments,
    setMotionReduced,
    settle,
    shimmer,
    softEdge,
    takeMotionRequest,
} from '../../src/renderer/motion'
import { ActivityTracker, type ActivityInput } from '../../src/renderer/views/activity-line-view'
import { InputBarView, contextBand } from '../../src/renderer/views/input-bar-view'
import { MessageLineCache } from '../../src/renderer/views/message-line-cache'
import { SettingsMenuView } from '../../src/renderer/views/settings-menu-view'
import { THEME } from '../../src/theme'

import type { FormattedLine } from '../../src/renderer/views/markdown'
import type { MessageItem } from '../../src/renderer/views/message-list-view'

const T0 = 1_000_000
const F = MOTION_FRAME_MS
const { highlight, text, muted, dim, brand, error, warning } = THEME.colors
const plain = (line?: FormattedLine) => (line ?? []).map((s) => s.text).join('')
const findLine = (lines: FormattedLine[], part: string) =>
    lines.find((line) => plain(line).includes(part))!

function findText(buffer: ScreenBuffer, value: string): { x: number; y: number } {
    for (let y = 0; y < buffer.height; y++) {
        const x = buffer.getLine(y).indexOf(value)
        if (x >= 0) return { x, y }
    }
    throw new Error(`"${value}" is not on screen`)
}

describe('one-shot motion', () => {
    beforeEach(() => {
        setMotionReduced(false)
        takeMotionRequest()
    })
    afterEach(() => setMotionReduced(false))

    describe('settle()', () => {
        it('gives one step per frame, then the rest color', () => {
            expect(settle(T0, T0, SETTLE_TO_DIM, dim)).toBe(highlight)
            expect(settle(T0, T0 + F, SETTLE_TO_DIM, dim)).toBe(text)
            expect(settle(T0, T0 + 2 * F, SETTLE_TO_DIM, dim)).toBe(muted)
            expect(settle(T0, T0 + 3 * F, SETTLE_TO_DIM, dim)).toBe(dim)
            expect(settle(undefined, T0, SETTLE_TO_DIM, dim)).toBe(dim)
        })

        it('asks for another frame only while it runs', () => {
            settle(T0, T0 + F, SETTLE_TO_DIM, dim)
            expect(takeMotionRequest()).toBe(true)
            expect(takeMotionRequest()).toBe(false)
            settle(T0, T0 + 3 * F, SETTLE_TO_DIM, dim)
            expect(takeMotionRequest()).toBe(false)
        })

        it('is the rest color at once with reduced motion', () => {
            setMotionReduced(true)
            expect(settle(T0, T0, SETTLE_TO_DIM, dim)).toBe(dim)
            expect(takeMotionRequest()).toBe(false)
        })
    })

    describe('S1: a step settles when it ends', () => {
        const turn = (status: 'success' | 'error'): MessageItem[] => [
            { role: 'user', content: 'go' },
            {
                role: 'tool',
                toolCall: {
                    id: 'a',
                    name: 'bash',
                    input: { command: 'bun run build' },
                    status,
                    endedAt: T0,
                },
            },
        ]
        const dotColor = (messages: MessageItem[], now: number) => {
            const lines = new MessageLineCache().getLines(messages, 80, { now })
            return findLine(lines, 'bun run build')[0]!.style?.fg
        }

        it('is white, then steps down to grey', () => {
            const messages = turn('success')
            expect(dotColor(messages, T0)).toBe(highlight)
            expect(dotColor(messages, T0 + F)).toBe(text)
            expect(dotColor(messages, T0 + 2 * F)).toBe(muted)
            expect(dotColor(messages, T0 + 3 * F)).toBe(dim)
        })

        it('is white for two frames, then red, when the step failed', () => {
            const messages = turn('error')
            expect(dotColor(messages, T0 + F)).toBe(highlight)
            expect(dotColor(messages, T0 + 2 * F)).toBe(error)
        })

        it('does not keep a settling color in the cache', () => {
            const cache = new MessageLineCache()
            const messages = turn('success')
            const at = (now: number) =>
                findLine(cache.getLines(messages, 80, { now }), 'bun run build')[0]!.style?.fg
            expect(at(T0)).toBe(highlight)
            expect(at(T0 + 3 * F)).toBe(dim)
            expect(at(T0 + 9 * F)).toBe(dim)
        })
    })

    describe('S2: the summary settles from text color to grey', () => {
        it('starts in text color and ends grey', () => {
            const cache = new MessageLineCache()
            const messages: MessageItem[] = [
                { role: 'user', content: 'go' },
                { role: 'assistant', content: 'Done.' },
                {
                    role: 'turn_summary',
                    shownAt: T0,
                    summary: { durationMs: 48_000, outputTokens: 3100, files: [] },
                },
            ]
            const at = (now: number) =>
                findLine(cache.getLines(messages, 80, { now }), 'Worked for')[0]!.style?.fg
            expect(at(T0)).toBe(text)
            expect(at(T0 + 2 * F)).toBe(muted)
            expect(at(T0 + 3 * F)).toBe(dim)
            expect(at(T0 + 20 * F)).toBe(dim)
        })
    })

    describe('S3: the shimmer starts at the first letter', () => {
        it('puts the band left of the text at the start', () => {
            const start = shimmer('Editing files…', 0, muted)
            expect(start.every((s) => s.style?.fg !== highlight)).toBe(true)
            const later = shimmer('Editing files…', 180, muted)
            expect(later[0]!.style?.fg).toBe(highlight)
            expect(later[0]!.text).toBe('E')
        })

        it('restarts the sweep when the sentence changes', () => {
            const tracker = new ActivityTracker()
            const base: ActivityInput = {
                messages: [{ role: 'user', content: 'go' }],
                isStreaming: true,
                waitingForUser: false,
                now: T0,
                turnStartedAt: T0 - 5000,
                pausedMs: 0,
                lastActivityAt: T0,
                firstTokenAt: T0 - 4000,
                isColdStart: false,
            }
            tracker.getLines(base, 100)
            const edit: MessageItem = {
                role: 'tool',
                toolCall: {
                    id: 'e',
                    name: 'edit_file',
                    input: { path: 'a.ts' },
                    status: 'running',
                },
            }
            // 7 s later the band of the old sentence is somewhere in the text
            const now = T0 + 7000
            const line = tracker.getLines(
                { ...base, now, lastActivityAt: now, messages: [...base.messages, edit] },
                100
            )[0]!
            expect(line.slice(1).every((s) => s.style?.fg !== highlight)).toBe(true)
        })
    })

    describe('S4: soft edge on a streaming reply', () => {
        it('colors the newest letters and leaves the given line as it was', () => {
            const line: FormattedLine = [
                { text: 'The test ', style: { fg: text } },
                { text: 'failed now', style: { fg: text, bold: true } },
            ]
            const out = softEdge(line, 4, dim, muted)
            expect(out.map((s) => s.text)).toEqual(['The test ', 'fa', 'iled', ' now'])
            expect(out.map((s) => s.style?.fg)).toEqual([text, text, muted, dim])
            expect(out[3]!.style?.bold).toBe(true)
            expect(line).toHaveLength(2)
        })

        it('shows on the last line while the reply streams and goes when it stops', () => {
            const cache = new MessageLineCache()
            const reply: MessageItem = {
                role: 'assistant',
                content: 'The session is ready first.',
                isStreaming: true,
            }
            const messages: MessageItem[] = [{ role: 'user', content: 'go' }, reply]
            const tail = (now: number) => {
                const lines = cache.getLines(messages, 80, { now, liveTurn: true })
                const line = findLine(lines, 'ready first.')
                return line[line.length - 1]!.style?.fg
            }
            expect(tail(T0)).toBe(dim)
            expect(tail(T0 + F)).toBe(muted)
            expect(tail(T0 + 2 * F)).not.toBe(muted)
            reply.content += ' More.'
            expect(tail(T0 + 3 * F)).toBe(dim)
            reply.isStreaming = false
            const done = findLine(cache.getLines(messages, 80, { now: T0 + 3 * F }), 'More.')
            expect(done.every((s) => s.style?.fg !== dim && s.style?.fg !== muted)).toBe(true)
        })
    })

    describe('S5: a ticked plan step settles to grey', () => {
        const plan = (first: 'in_progress' | 'completed'): MessageItem[] => [
            { role: 'user', content: 'go' },
            {
                role: 'tool',
                toolCall: {
                    id: 'p',
                    name: 'update_plan',
                    status: 'success',
                    input: {
                        plan: [
                            { text: 'Read the route', status: first },
                            {
                                text: 'Run the tests',
                                status: first === 'completed' ? 'in_progress' : 'pending',
                            },
                        ],
                    },
                },
            },
        ]
        const input = (messages: MessageItem[], now: number): ActivityInput => ({
            messages,
            isStreaming: true,
            waitingForUser: false,
            now,
            turnStartedAt: T0 - 5000,
            pausedMs: 0,
            lastActivityAt: now,
            firstTokenAt: T0 - 4000,
            isColdStart: false,
        })

        it('marks the step in progress with ◐ and fades a new tick', () => {
            const tracker = new ActivityTracker()
            const before = tracker.getLines(input(plan('in_progress'), T0), 100)
            expect(plain(findLine(before, 'Read the route'))).toBe('    ◐ Read the route')

            const ticked = plan('completed')
            const at = (now: number) => {
                const lines = tracker.getLines(input(ticked, now), 100)
                return findLine(lines, '✓ Read the route')[0]!.style?.fg
            }
            expect(at(T0 + 1000)).toBe(text)
            expect(at(T0 + 1000 + F)).toBe(muted)
            expect(at(T0 + 1000 + 2 * F)).toBe(dim)
            expect(plain(findLine(tracker.getLines(input(ticked, T0 + 2000), 100), 'Run'))).toBe(
                '    ◐ Run the tests'
            )
        })

        it('does not fade a step that was done when it first showed', () => {
            const lines = new ActivityTracker().getLines(input(plan('completed'), T0), 100)
            expect(findLine(lines, '✓ Read the route')[0]!.style?.fg).toBe(dim)
        })
    })

    describe('prompt box', () => {
        const render = (over: Partial<Parameters<typeof InputBarView.render>[1]>) => {
            const buffer = new ScreenBuffer(60, 4)
            InputBarView.render(buffer, { x: 0, y: 0, width: 60, input: '', now: T0, ...over })
            return buffer
        }

        it('P1: the prompt mark is white for two frames after a turn, then blue', () => {
            const glyph = (now: number) => {
                const buffer = render({ turnEndedAt: T0, now })
                const at = findText(buffer, '❭')
                return buffer.get(at.x, at.y)?.fg
            }
            expect(glyph(T0)).toBe(highlight)
            expect(glyph(T0 + F)).toBe(highlight)
            expect(glyph(T0 + 2 * F)).toBe(brand)
            const busy = render({ turnEndedAt: T0, isStreaming: true })
            const at = findText(busy, '❭')
            expect(busy.get(at.x, at.y)?.fg).toBe(muted)
        })

        it('P3: the exit hint loses one dot each second', () => {
            const hint = (now: number) =>
                render({ showExitConfirm: true, exitConfirmAt: T0, now }).getLine(3).trimEnd()
            expect(hint(T0)).toBe('  · Press Ctrl+C again to exit ···')
            expect(hint(T0 + 1000)).toBe('  · Press Ctrl+C again to exit ··')
            expect(hint(T0 + 2000)).toBe('  · Press Ctrl+C again to exit ·')
            expect(hint(T0 + 3000)).toBe('  · Press Ctrl+C again to exit')
        })

        it('P8: the token count blinks white two times when it crosses a limit', () => {
            expect(contextBand(138_000, 200_000)).toBe(0)
            expect(contextBand(141_000, 200_000)).toBe(1)
            expect(contextBand(181_000, 200_000)).toBe(2)
            const color = (now: number) => {
                const buffer = render({
                    contextTokens: 141_000,
                    maxContextTokens: 200_000,
                    contextCrossedAt: T0,
                    now,
                })
                const at = findText(buffer, '141k / 200k')
                return buffer.get(at.x, at.y)?.fg
            }
            expect(color(T0)).toBe(highlight)
            expect(color(T0 + F)).toBe(warning)
            expect(color(T0 + 2 * F)).toBe(highlight)
            expect(color(T0 + 3 * F)).toBe(warning)
        })
    })

    describe('N1: a changed value flashes', () => {
        it('is white for two frames after a change on screen, and still when a menu opens', () => {
            expect(flashOnChange('test:row', 'on', T0, brand)).toBe(brand)
            beginMotionFrame()
            expect(flashOnChange('test:row', 'off', T0 + 10, brand)).toBe(highlight)
            beginMotionFrame()
            expect(flashOnChange('test:row', 'off', T0 + 10 + F, brand)).toBe(highlight)
            beginMotionFrame()
            expect(flashOnChange('test:row', 'off', T0 + 10 + 2 * F, brand)).toBe(brand)
            // the menu was closed for some frames: a new value does not flash
            beginMotionFrame()
            beginMotionFrame()
            expect(flashOnChange('test:row', 'on', T0 + 5000, brand)).toBe(brand)
        })

        it('flashes the value of a settings row', () => {
            const draw = (value: string, now: number) => {
                const buffer = new ScreenBuffer(80, 12)
                beginMotionFrame()
                SettingsMenuView.render(buffer, {
                    x: 0,
                    y: 0,
                    width: 80,
                    height: SettingsMenuView.getHeight(1),
                    selectedIndex: 0,
                    settings: [{ id: 'motion_test', title: 'Path guard', value }],
                    now,
                })
                const at = findText(buffer, value)
                return buffer.get(at.x, at.y)?.fg
            }
            expect(draw('on', T0)).toBe(brand)
            expect(draw('off', T0 + 50)).toBe(highlight)
            expect(draw('off', T0 + 50 + 2 * F)).toBe(brand)
        })
    })

    describe('N4: loading lines', () => {
        it('are still for 400 ms, then shimmer, and ask for frames', () => {
            const still = loadingSegments('test:load', 'Loading changes…', T0)
            expect(still).toEqual([{ text: 'Loading changes…', style: { fg: dim } }])
            expect(takeMotionRequest()).toBe(true)
            const moving = loadingSegments('test:load', 'Loading changes…', T0 + 400 + 300)
            expect(moving.some((s) => s.style?.fg === highlight)).toBe(true)
            expect(moving.map((s) => s.text).join('')).toBe('Loading changes…')
        })

        it('are plain text with reduced motion', () => {
            setMotionReduced(true)
            const segments = loadingSegments('test:load2', 'Loading…', T0 + 5000)
            expect(segments).toEqual([{ text: 'Loading…', style: { fg: dim } }])
            expect(takeMotionRequest()).toBe(false)
        })
    })
})
