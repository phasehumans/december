import { afterEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'

const terminal = { write: () => {}, on: () => {}, off: () => {} } as any
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('/cloud in the TUI', () => {
    let app: DifferentialApp | undefined
    afterEach(() => {
        app?.stop()
        app = undefined
    })

    const start = (
        answerLine = 'Started a cloud session on acme/shop (main). See it in /agents.'
    ) => {
        const tasks: string[] = []
        app = new DifferentialApp({
            terminal,
            width: 100,
            height: 24,
            onStartCloud: async (task, confirm) => {
                tasks.push(task)
                const yes = await confirm('Start a cloud session on acme/shop, branch main?')
                return yes
                    ? { ok: true, message: answerLine }
                    : { ok: false, cancelled: true, message: 'No cloud session was started.' }
            },
        })
        return { app, tasks }
    }

    it('asks with y and n in the place of the prompt box, and y starts it', async () => {
        const { app, tasks } = start()
        app.executeCommand('cloud fix the cart total')
        await settle()
        expect(tasks).toEqual(['fix the cart total'])
        expect(app.state.activeOverlay).toBe('tool_permission')
        expect(app.state.pendingToolCall?.commandOrTarget).toBe(
            'Start a cloud session on acme/shop, branch main?'
        )
        app.handleKey('y')
        await settle()
        expect(app.state.activeOverlay).toBe('none')
        expect(app.state.toast).toEqual({
            message: 'Started a cloud session on acme/shop (main). See it in /agents.',
            variant: 'success',
        })
    })

    it('n starts nothing', async () => {
        const { app } = start()
        app.executeCommand('cloud fix the cart total')
        await settle()
        app.handleKey('n')
        await settle()
        expect(app.state.toast).toEqual({
            message: 'No cloud session was started.',
            variant: 'info',
        })
    })

    it('needs a task, and waits for a turn to end', async () => {
        const { app, tasks } = start()
        app.executeCommand('cloud')
        expect(app.state.toast?.message).toBe('Usage: /cloud <task>')
        app.state.isStreaming = true
        app.executeCommand('cloud fix it')
        await settle()
        expect(app.state.toast?.message).toBe(
            'Wait for the current turn to finish, then run /cloud.'
        )
        expect(tasks).toEqual([])
    })
})
