import { PassThrough } from 'node:stream'

import { beforeEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'

// #622: send a steered prompt now with ctrl+shift+enter (or enter on an empty input)

describe('send now in the tui (#622)', () => {
    let terminal: TerminalController
    let steered: string[]
    let submitted: string[]
    let sendNow: number
    let aborts: number

    const makeApp = (streaming = true) => {
        const app = new DifferentialApp({
            terminal,
            width: 100,
            height: 24,
            onSteer: (prompt) => steered.push(prompt),
            onSubmit: (prompt) => submitted.push(prompt),
            onSendNow: () => sendNow++,
            onAbort: () => aborts++,
        })
        app.start()
        app.state.isStreaming = streaming
        return app
    }

    const screenText = (app: DifferentialApp) => {
        const lines: string[] = []
        for (let y = 0; y < 24; y++) lines.push(app.screen.backBuffer.getLine(y))
        return lines.join('\n')
    }

    beforeEach(() => {
        terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: new PassThrough() as any,
            handleSignals: false,
        })
        steered = []
        submitted = []
        sendNow = 0
        aborts = 0
    })

    it('ctrl+shift+enter with text steers it and sends it now', () => {
        const app = makeApp()
        app.state.input = 'stop, use pnpm'
        app.handleKey('\x1b[13;6u')
        expect(steered).toEqual(['stop, use pnpm'])
        expect(app.state.steerQueue).toEqual(['stop, use pnpm'])
        expect(sendNow).toBe(1)
        expect(app.state.input).toBe('')
        app.stop()
    })

    it('ctrl+shift+enter on an empty input sends the waiting prompts', () => {
        const app = makeApp()
        app.state.input = 'first'
        app.handleKey('\r')
        expect(sendNow).toBe(0)
        app.handleKey('\x1b[27;6;13~')
        expect(sendNow).toBe(1)
        expect(steered).toEqual(['first'])
        app.stop()
    })

    it('ctrl+shift+enter with caps lock (kitty lock bit) is still send now', () => {
        const app = makeApp()
        app.state.input = 'now'
        app.handleKey('\x1b[13;70u')
        expect(sendNow).toBe(1)
        app.stop()
    })

    it('enter on an empty input sends now only while a steered prompt waits', () => {
        const app = makeApp()
        app.handleKey('\r')
        expect(sendNow).toBe(0)
        expect(submitted).toEqual([])

        app.state.input = 'waiting'
        app.handleKey('\r')
        expect(sendNow).toBe(0)
        app.handleKey('\r')
        expect(sendNow).toBe(1)
        app.stop()
    })

    it('with no turn running, ctrl+shift+enter is enter', () => {
        const app = makeApp(false)
        app.state.input = 'hello'
        app.handleKey('\x1b[13;6u')
        expect(submitted).toEqual(['hello'])
        expect(steered).toEqual([])
        expect(sendNow).toBe(0)
        app.stop()
    })

    it('a slash command with ctrl+shift+enter is not steered', () => {
        const app = makeApp()
        app.state.input = '!git status'
        app.handleKey('\x1b[13;6u')
        expect(steered).toEqual([])
        expect(sendNow).toBe(0)
        expect(app.state.promptQueue).toEqual(['!git status'])
        app.stop()
    })

    it('the hint names enter until the terminal confirms the kitty mode', () => {
        const app = makeApp()
        app.state.input = 'waiting'
        app.handleKey('\r')
        app.render()
        expect(screenText(app)).toContain('adds to this turn at the next step · enter to send now')

        app.handleKey('\x1b[?1u')
        expect(app.state.input).toBe('')
        expect(screenText(app)).toContain(
            'adds to this turn at the next step · ctrl+shift+enter to send now'
        )
        app.stop()
    })

    it('esc and ctrl+c in kitty CSI u form still stop the turn', () => {
        const app = makeApp()
        app.handleKey('\x1b[27u')
        expect(aborts).toBe(1)

        app.state.isStreaming = true
        app.handleKey('\x1b[99;5u')
        expect(aborts).toBe(2)
        app.stop()
    })

    it('shift+enter and alt+enter in kitty form insert a newline; shift+tab toggles plan mode', () => {
        const app = makeApp(false)
        app.state.input = 'a'
        app.state.cursorPos = 1
        app.handleKey('\x1b[13;2u')
        app.handleKey('\x1b[13;3u')
        expect(app.state.input).toBe('a\n\n')

        const before = app.state.planMode
        app.handleKey('\x1b[9;2u')
        expect(app.state.planMode).toBe(!before)
        app.stop()
    })

    it('marks a cut-off answer as interrupted and keeps it', () => {
        const app = makeApp()
        app.appendStreamDelta('half an ans')
        app.markStepInterrupted()
        const last = app.state.messages[app.state.messages.length - 1]!
        expect(last.role).toBe('assistant')
        expect(last.content).toBe('half an ans\n\nInterrupted')
        expect(last.isStreaming).toBe(false)
        app.stop()
    })
})
