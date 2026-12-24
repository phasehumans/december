import { PassThrough } from 'node:stream'

import { describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'

function makeApp(onResumeTurn?: () => void) {
    const terminal = new TerminalController({
        stdin: new PassThrough() as any,
        stdout: new PassThrough() as any,
        handleSignals: false,
    })
    const app = new DifferentialApp({ terminal, width: 100, height: 24, onResumeTurn })
    app.start()
    return app
}

const screen = (app: DifferentialApp) => {
    app.render()
    return Array.from({ length: 24 }, (_, y) => app.screen.backBuffer.getLine(y)).join('\n')
}

const startTurn = (app: DifferentialApp) => {
    app.state.messages.push({ role: 'user', content: 'go' })
    app.state.isStreaming = true
    app.startSpinner()
    app.beginStep()
}

describe('a lost connection in the chat', () => {
    it('says what is wrong, when it tries again, and how to stop', () => {
        const app = makeApp()
        startTurn(app)
        const retry = { attempt: 4, reason: 'No internet connection', network: 'offline' as const }
        app.setRetry({ ...retry, delayMs: 8000 })
        expect(screen(app)).toContain(
            'No internet connection…  next try in 8s · attempt 4 · esc to stop'
        )
        // the wait is over: the line does not claim there is no connection
        app.setRetry({ ...retry, delayMs: 0 })
        expect(screen(app)).toContain('Trying again…  attempt 4 · esc to stop')
        app.stop()
    })

    it('takes back the half answer of a try, and keeps the text before the step', () => {
        const app = makeApp()
        startTurn(app)
        app.appendStreamDelta('First step.')
        app.beginStep()
        app.appendStreamDelta(' Half an ans')
        app.discardStepOutput()
        expect(app.state.messages.map((m) => m.content)).toEqual(['go', 'First step.'])

        app.flushStream()
        app.appendToolCall({ id: 't', name: 'bash', input: { command: 'ls' } })
        app.beginStep()
        app.appendThinkingChunk('Hmm')
        app.appendStreamDelta('Half')
        app.discardStepOutput()
        app.appendStreamDelta('Whole answer')
        expect(app.state.messages.map((m) => m.role)).toEqual([
            'user',
            'assistant',
            'tool',
            'assistant',
        ])
        expect(screen(app)).toContain('Whole answer')
        expect(screen(app)).not.toContain('Half')
        app.stop()
    })

    it('Enter continues the paused turn once, and only while its error is last', () => {
        let resumed = 0
        const app = makeApp(() => resumed++)
        const error = () => ({ role: 'error' as const, content: 'No internet connection.' })
        app.showResumableError(error())
        app.handleKey('\r')
        app.handleKey('\r')
        expect(resumed).toBe(1)

        app.showResumableError(error())
        app.state.messages.push({ role: 'user', content: 'something else' })
        app.handleKey('\r')
        expect(resumed).toBe(1)
        app.stop()
    })
})
