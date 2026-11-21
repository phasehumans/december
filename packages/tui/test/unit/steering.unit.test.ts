import { PassThrough } from 'node:stream'

import { beforeEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'

// #621: prompts sent while a turn runs

describe('steering in the tui (#621)', () => {
    let terminal: TerminalController
    let steered: string[]
    let submitted: string[]
    let commands: string[]

    const makeApp = () => {
        const app = new DifferentialApp({
            terminal,
            width: 80,
            height: 24,
            onSteer: (prompt) => steered.push(prompt),
            onSubmit: (prompt) => submitted.push(prompt),
            onExecuteDirectCommand: (cmd) => {
                commands.push(cmd)
            },
        })
        app.start()
        app.state.isStreaming = true
        return app
    }

    const send = (app: DifferentialApp, text: string) => {
        app.state.input = text
        app.submitPrompt()
    }

    beforeEach(() => {
        terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: new PassThrough() as any,
            handleSignals: false,
        })
        steered = []
        submitted = []
        commands = []
    })

    it('steers a plain prompt and does not add it to the transcript yet', () => {
        const app = makeApp()
        send(app, 'use pnpm instead')

        expect(steered).toEqual(['use pnpm instead'])
        expect(app.state.steerQueue).toEqual(['use pnpm instead'])
        expect(app.state.promptQueue).toEqual([])
        expect(app.state.messages.some((m) => m.content === 'use pnpm instead')).toBe(false)
        expect(app.state.toast?.message).toContain('added to the current turn')
        app.stop()
    })

    it('queues slash commands, !cmd and plan mode prompts until the turn ends', () => {
        const app = makeApp()
        send(app, '!git status')
        expect(app.state.promptQueue).toEqual(['!git status'])
        expect(app.state.toast?.message).toContain('Command queued')

        app.state.planMode = true
        send(app, 'add a cache')
        expect(app.state.promptQueue).toEqual(['!git status', '/plan add a cache'])
        expect(app.state.toast?.message).toContain('Prompt queued')

        expect(steered).toEqual([])
        app.stop()
    })

    it('queues plain prompts when no steering handler is set', () => {
        const app = new DifferentialApp({ terminal, width: 80, height: 24 })
        app.start()
        app.state.isStreaming = true
        send(app, 'later')
        expect(app.state.promptQueue).toEqual(['later'])
        expect(app.state.steerQueue).toEqual([])
        app.stop()
    })

    it('adds the prompt to the transcript when the agent injects it', () => {
        const app = makeApp()
        app.appendStreamDelta('working on it')
        send(app, 'also add tests')

        app.appendSteeredPrompt('also add tests')
        app.appendStreamDelta('adding tests')

        const tail = app.state.messages.slice(-3).map((m) => [m.role, m.content])
        expect(tail).toEqual([
            ['assistant', 'working on it'],
            ['user', 'also add tests'],
            ['assistant', 'adding tests'],
        ])
        expect(app.state.steerQueue).toEqual([])
        app.stop()
    })

    it('puts prompts the agent did not add back in the input box, before typed text', () => {
        const app = makeApp()
        send(app, 'first')
        send(app, 'second')
        app.state.input = 'draft'

        app.restoreSteeredPrompts(['first', 'second'])

        expect(app.state.input).toBe('first\nsecond\ndraft')
        expect(app.state.steerQueue).toEqual([])
        app.stop()
    })

    it('sends a steered prompt as the next prompt when the turn ended first', () => {
        const app = makeApp()
        send(app, 'too late')
        app.state.isStreaming = false

        app.queueSteeredPrompt('too late')

        expect(submitted).toEqual(['too late'])
        expect(app.state.steerQueue).toEqual([])
        expect(app.state.messages.some((m) => m.role === 'user' && m.content === 'too late')).toBe(
            true
        )
        app.stop()
    })
})
