import { PassThrough, Writable } from 'node:stream'

import { afterEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'

/**
 * Replays a turn on a full screen and follows the row of its prompt. New rows push it up.
 * It must never come back down: that is the jump the user sees on each tool call (G).
 */
class NullStdout extends Writable {
    columns = 100
    rows = 40
    isTTY = true
    override _write(_chunk: unknown, _enc: BufferEncoding, cb: () => void): void {
        cb()
    }
}

const PROMPT = 'fix the flaky login test'
const realNow = Date.now

describe('a steady chat (G)', () => {
    afterEach(() => {
        Date.now = realNow
    })

    function start() {
        let clock = 1_000_000
        Date.now = () => clock
        const app = new DifferentialApp({
            terminal: new TerminalController({
                stdin: new PassThrough() as any,
                stdout: new NullStdout() as any,
                handleSignals: false,
            }),
            width: 100,
            height: 40,
            scheduleFrame: (cb) => cb(),
            onSubmit: () => {},
        })
        app.start()
        for (let i = 0; i < 20; i++) {
            app.state.messages.push({ role: 'user', content: `old question ${i}` })
            app.state.messages.push({ role: 'assistant', content: `old answer ${i}` })
        }
        app.state.input = PROMPT
        app.submitPrompt()
        app.state.isStreaming = true
        app.startSpinner()

        const promptRow = () => {
            const buffer = app.screen.frontBuffer
            for (let y = 0; y < buffer.height; y++) {
                if (buffer.getLine(y).includes(PROMPT)) return y
            }
            return -1
        }
        const rows: { step: string; y: number }[] = []
        const draw = (step: string, ms = 120) => {
            clock += ms
            ;(app as any).nextPaintAt = 0
            app.requestRender()
            rows.push({ step, y: promptRow() })
        }
        const call = (
            id: string,
            name: string,
            input: Record<string, unknown>,
            output: string,
            isError = false
        ) => {
            app.appendToolCall({ id, name, input })
            draw(`${id} starts`)
            if (name === 'bash') {
                for (let k = 0; k < 5; k++) {
                    app.updateToolExecution(id, `line ${k}\n`)
                    draw(`${id} prints`)
                }
            }
            app.updateToolResult(id, { output, isError })
            draw(`${id} ends`)
            draw(`${id} settles`, 600)
        }
        const movedDown = () =>
            rows.flatMap((row, i) =>
                i > 0 && row.y >= 0 && rows[i - 1]!.y >= 0 && row.y > rows[i - 1]!.y
                    ? [`${row.step}: ${rows[i - 1]!.y} -> ${row.y}`]
                    : []
            )
        return { app, draw, call, movedDown, rows }
    }

    it('never moves a row back down while thoughts, tools and diffs come in', () => {
        const { app, draw, call, movedDown, rows } = start()
        draw('start')
        for (const chunk of [
            '**Reading the test**\n\n',
            'The token is read ',
            'too early. '.repeat(20),
        ]) {
            app.appendThinkingChunk(chunk)
            draw('thinks')
        }
        call('read1', 'read_file', { path: 'src/auth/session.ts' }, 'x')
        call('status', 'bash', { command: 'git status' }, 'nothing to commit')
        call('read2', 'read_file', { path: 'src/auth/login.ts' }, 'x')
        app.appendThinkingChunk('Await the refresh first.')
        draw('thinks')
        app.setToolInput({ name: 'edit_file', target: 'src/auth/session.ts' })
        draw('writes the edit')
        const edit = {
            path: 'nope/session.ts',
            targetContent: 'a\nb',
            replacementContent: 'a\nc\nd',
        }
        call('edit1', 'edit_file', edit, 'ok')
        call('edit2', 'edit_file', edit, 'ok')
        call('mkdir', 'bash', { command: 'mkdir a' }, '')
        call('touch', 'bash', { command: 'touch a/b' }, '')
        call(
            'test',
            'bash',
            { command: 'bun test' },
            'Command failed with exit code 1\nerror',
            true
        )
        expect(rows[0]!.y).toBeGreaterThan(0)
        expect(movedDown()).toEqual([])
        app.stopSpinner()
        app.stop()
    })

    it('keeps its place when a long plan folds its done steps', () => {
        const { app, draw, call, movedDown } = start()
        const plan = (done: number, count: number) => ({
            items: Array.from({ length: count }, (_, i) => ({
                text: `step ${i}`,
                status: i < done ? 'done' : i === done ? 'in_progress' : 'pending',
            })),
        })
        draw('start')
        call('p1', 'update_plan', plan(1, 5), 'ok')
        call('p2', 'update_plan', plan(4, 6), 'ok')
        call('p3', 'update_plan', plan(5, 6), 'ok')
        expect(movedDown()).toEqual([])
        app.stopSpinner()
        app.stop()
    })

    it('counts a tool input that streams as activity, so nothing reads as quiet (W1-A)', () => {
        const { app, draw } = start()
        app.appendThinkingChunk('Now I write the file.')
        for (let k = 1; k <= 40; k++) {
            app.setToolInput({ name: 'write_file', target: 'src/big.ts', lines: k * 10 })
            draw('writes', 2000)
        }
        const screen = Array.from({ length: 40 }, (_, y) => app.screen.frontBuffer.getLine(y))
        expect(screen.some((l) => l.includes('Writing src/big.ts…  1m 20s · 400 lines'))).toBe(true)
        expect(screen.some((l) => l.includes('no reply'))).toBe(false)
        app.stopSpinner()
        app.stop()
    })

    it('does not call a model quiet that says it works (#705)', () => {
        const { app, draw } = start()
        const quiet = () =>
            Array.from({ length: 40 }, (_, y) => app.screen.frontBuffer.getLine(y)).some((l) =>
                l.includes('no reply for')
            )
        app.appendThinkingChunk('Let me think about this.')
        for (let k = 0; k < 12; k++) {
            draw('silent thought', 10_000)
            app.markModelAlive()
        }
        expect(quiet()).toBe(false)
        draw('really quiet', 50_000)
        expect(quiet()).toBe(true)
        app.stopSpinner()
        app.stop()
    })
})
