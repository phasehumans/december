import { PassThrough } from 'node:stream'

import { afterEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'
import { formatMarkdownToLines } from '../../src/renderer/views/markdown'
import { THEME } from '../../src/theme'

const apps: DifferentialApp[] = []

function makeApp(width = 100, height = 24) {
    const terminal = new TerminalController({
        stdin: new PassThrough() as any,
        stdout: new PassThrough() as any,
        handleSignals: false,
    })
    const app = new DifferentialApp({ terminal, width, height })
    app.start()
    apps.push(app)
    return app
}

afterEach(() => {
    for (const app of apps.splice(0)) app.stop()
})

const screenText = (app: DifferentialApp, height = 24) =>
    Array.from({ length: height }, (_, y) => app.screen.backBuffer.getLine(y)).join('\n')

describe('prompt suggestions in the prompt box (A1-A6)', () => {
    it('shows the suggestion in grey in place of the placeholder (A4-B)', () => {
        const app = makeApp()
        app.setPromptSuggestion('run the full test suite')
        const text = screenText(app)
        expect(text).toContain('run the full test suite')
        expect(text).not.toContain('Ask December to build features')
        // no "tab" hint next to it
        expect(text).not.toMatch(/run the full test suite\s+tab/)
    })

    it('Tab puts the suggestion in the box; Enter alone does not send it (A3-A)', () => {
        const app = makeApp()
        app.setPromptSuggestion('run the full test suite')
        app.handleKey('\t')
        expect(app.state.input).toBe('run the full test suite')
        expect(app.state.cursorPos).toBe('run the full test suite'.length)
        expect(app.state.promptSuggestion).toBeUndefined()
    })

    it('→ also takes the suggestion', () => {
        const app = makeApp()
        app.setPromptSuggestion('fix the failing test')
        app.handleKey('\x1b[C')
        expect(app.state.input).toBe('fix the failing test')
    })

    it('typing drops the suggestion for good, even after deleting the text', () => {
        const app = makeApp()
        app.setPromptSuggestion('run the full test suite')
        app.handleKey('x')
        expect(app.state.input).toBe('x')
        app.handleKey('\x7f')
        expect(app.state.input).toBe('')
        app.render()
        expect(app.state.promptSuggestion).toBeUndefined()
        expect(screenText(app)).toContain('Ask December to build features')
    })

    it('Esc dismisses a shown suggestion', () => {
        const app = makeApp()
        app.setPromptSuggestion('run the full test suite')
        app.handleKey('\x1b')
        expect(app.state.promptSuggestion).toBeUndefined()
    })

    it('is not taken while a turn runs, and is not set over typed text', () => {
        const app = makeApp()
        app.state.input = 'hello'
        app.state.cursorPos = 5
        app.setPromptSuggestion('run the tests')
        expect(app.state.promptSuggestion).toBeUndefined()

        app.state.input = ''
        app.state.cursorPos = 0
        app.state.isStreaming = true
        app.setPromptSuggestion('run the tests')
        expect(app.state.promptSuggestion).toBeUndefined()
    })

    it('lists the setting in /settings, on by default (A6-A)', () => {
        const app = makeApp()
        const row = app.state.settings.find((s) => s.id === 'prompt_suggestions')
        expect(row?.value).toBe('on')
    })
})

describe('tables use text color, not brand blue (C3-A)', () => {
    it('draws the header row in text color and not bold', () => {
        const lines = formatMarkdownToLines('| File | Change |\n|---|---|\n| a.ts | edit |', 60)
        const header = lines.find((l) => l.some((seg) => seg.text.includes('File')))!
        const file = header.find((seg) => seg.text.includes('File'))!
        expect(file.style?.fg).toBe(THEME.colors.text)
        expect(file.style?.bold).toBeFalsy()
        const all = lines.flat()
        expect(all.some((seg) => seg.style?.fg === THEME.colors.brand)).toBe(false)
    })
})
