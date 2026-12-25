import { afterEach, describe, expect, it } from 'bun:test'

import { DEFAULT_SETTINGS, DifferentialApp } from '../../src/renderer/app'
import {
    SESSION_COST_LIMITS,
    SETTING_DESCRIPTIONS,
    nextSessionCostLimit,
} from '../../src/renderer/views/settings-menu-view'
import {
    CONFIRM_PROMPT,
    getPermissionOptions,
} from '../../src/renderer/views/tool-permission-menu-view'

const terminal = { write: () => {}, on: () => {}, off: () => {} } as any

describe('the session cost limit in the TUI (#706)', () => {
    let app: DifferentialApp | undefined
    afterEach(() => {
        app?.stop()
        app = undefined
    })

    it('is one settings row that is off by default and has no helper text', () => {
        const row = DEFAULT_SETTINGS.find((item) => item.id === 'session_cost_limit')
        expect(row).toEqual({ id: 'session_cost_limit', title: 'Session cost limit', value: 'off' })
        expect(SETTING_DESCRIPTIONS.session_cost_limit).toBeUndefined()
    })

    it('enter goes through the amounts and back to off', () => {
        const seen: string[] = []
        let value = 'off'
        for (let i = 0; i < SESSION_COST_LIMITS.length; i++) {
            value = nextSessionCostLimit(value)
            seen.push(value)
        }
        expect(seen).toEqual(['$1', '$2', '$5', '$10', '$20', '$50', 'off'])
        // an amount that the user wrote in the config file
        expect(nextSessionCostLimit('$3')).toBe('off')

        const changes: Array<{ id: string; value: string }> = []
        app = new DifferentialApp({
            terminal,
            width: 80,
            height: 30,
            onSettingChange: (id, value) => {
                changes.push({ id, value })
            },
        })
        app.executeCommand('settings')
        const index = app.state.settings.findIndex((item) => item.id === 'session_cost_limit')
        app.state.settingsSelectedIndex = index
        app.handleKey('\r')
        app.handleKey('\r')
        // "off" is not the on/off switch of the other rows
        expect(app.state.settings[index]!.value).toBe('$2')
        expect(changes).toEqual([
            { id: 'session_cost_limit', value: '$1' },
            { id: 'session_cost_limit', value: '$2' },
        ])
    })

    it('asks a yes or no question with the keys of a tool approval', async () => {
        app = new DifferentialApp({ terminal, width: 80, height: 24 })
        expect(getPermissionOptions(CONFIRM_PROMPT).map((option) => option.keyHint)).toEqual([
            'y',
            'n',
        ])

        const yes = app.requestConfirm('Reached $5. Continue?')
        expect(app.state.activeOverlay).toBe('tool_permission')
        // another terminal (/agents) reads the question itself, not "Allow confirm?"
        expect(app.getPendingPrompt()).toMatchObject({
            kind: 'approval',
            title: 'Reached $5. Continue?',
            options: ['Yes', 'No'],
        })
        // "always" is no answer to this question
        app.handleKey('a')
        expect(app.state.activeOverlay).toBe('tool_permission')
        app.handleKey('y')
        expect(await yes).toBe(true)
        expect(app.state.activeOverlay).toBe('none')

        const no = app.requestConfirm('Reached $10. Continue?')
        app.handleKey('n')
        expect(await no).toBe(false)

        const esc = app.requestConfirm('Reached $10. Continue?')
        app.handleKey('\x1b')
        expect(await esc).toBe(false)

        const enter = app.requestConfirm('Reached $10. Continue?')
        app.handleKey('\r')
        expect(await enter).toBe(true)
    })
})
