import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough, Writable } from 'node:stream'

import { afterEach, describe, expect, it } from 'bun:test'

import { DifferentialApp, type DifferentialAppOptions } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'
import { searchPrompts } from '../../src/renderer/views/prompt-search-view'
import { buildStepsPage, findStepsMatch } from '../../src/renderer/views/steps-view'
import { awayRecap } from '../../src/utils/away-recap'
import { PromptHistory } from '../../src/utils/prompt-history'

import type { MessageItem } from '../../src/renderer/views/message-list-view'

class NullStdout extends Writable {
    columns = 90
    rows = 24
    isTTY = true
    override _write(_chunk: unknown, _enc: BufferEncoding, cb: () => void): void {
        cb()
    }
}

const CTRL = { f: '\x06', g: '\x07', r: '\x12', s: '\x13' }
const realNow = Date.now
const apps: DifferentialApp[] = []

function startApp(options: Partial<DifferentialAppOptions> = {}) {
    const app = new DifferentialApp({
        terminal: new TerminalController({
            stdin: new PassThrough() as any,
            stdout: new NullStdout() as any,
            handleSignals: false,
        }),
        width: 90,
        height: 24,
        scheduleFrame: (cb) => cb(),
        onSubmit: () => {},
        ...options,
    })
    app.start()
    apps.push(app)
    const screen = () => {
        const buffer = app.screen.frontBuffer
        return Array.from({ length: buffer.height }, (_, y) => buffer.getLine(y)).join('\n')
    }
    const type = (text: string) => [...text].forEach((ch) => app.handleKey(ch))
    return { app, screen, type }
}

afterEach(() => {
    Date.now = realNow
    apps.splice(0).forEach((app) => app.stop())
})

describe('prompt search (C1)', () => {
    it('matches every word, newest first, each prompt one time', () => {
        const prompts = ['add a login limit', 'fix the LOGIN test', 'docs', 'add a login limit']
        expect(searchPrompts(prompts, 'login')).toEqual(['add a login limit', 'fix the LOGIN test'])
        expect(searchPrompts(prompts, 'login fix')).toEqual(['fix the LOGIN test'])
    })

    it('finds a prompt of an earlier session and puts it in the box', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-history-'))
        const file = path.join(dir, 'history')
        const first = new PromptHistory(file)
        first.append('fix the login test')
        first.append('write the docs\nwith an example')
        const { app, screen, type } = startApp({ promptHistory: new PromptHistory(file) })
        app.state.input = ''
        app.handleKey(CTRL.r)
        expect(screen()).toContain('fix the login test')
        type('example')
        expect(screen()).toContain('Search: example')
        expect(screen()).not.toContain('fix the login test')
        app.handleKey('\r')
        expect(app.state.input).toBe('write the docs\nwith an example')
        expect(app.state.activeOverlay).toBe('none')
        fs.rmSync(dir, { recursive: true, force: true })
    })

    it('keeps the draft on esc, and does not steal keys while it is closed', () => {
        const { app, type } = startApp()
        type('my draft')
        app.handleKey(CTRL.r)
        type('zzz')
        app.handleKey('\x1b')
        expect(app.state.input).toBe('my draft')
    })
})

describe('a draft put aside (C2)', () => {
    it('empties the box, names the key, and brings the draft back', () => {
        const { app, screen, type } = startApp()
        type('refactor the billing service')
        app.handleKey(CTRL.s)
        expect(app.state.input).toBe('')
        expect(screen()).toContain('draft kept, ctrl+s brings it back')
        type('which branch?')
        app.submitPrompt()
        app.handleKey(CTRL.s)
        expect(app.state.input).toBe('refactor the billing service')
        expect(screen()).not.toContain('draft kept')
    })

    it('swaps with the text in the box, so neither is lost', () => {
        const { app, type } = startApp()
        type('one')
        app.handleKey(CTRL.s)
        type('two')
        app.handleKey(CTRL.s)
        expect(app.state.input).toBe('one')
        app.handleKey(CTRL.s)
        expect(app.state.input).toBe('two')
    })
})

describe('the prompt in the editor (C3)', () => {
    it('gives the text to the editor and takes back what was saved', async () => {
        const seen: string[] = []
        const { app, type } = startApp({
            onEditPrompt: async (text) => {
                seen.push(text)
                return 'a longer prompt\nof two lines\n'
            },
        })
        type('short')
        app.handleKey(CTRL.g)
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(seen).toEqual(['short'])
        expect(app.state.input).toBe('a longer prompt\nof two lines')
    })

    it('keeps the prompt when the editor fails', async () => {
        const { app, screen, type } = startApp({
            onEditPrompt: () => Promise.reject(new Error('no editor')),
        })
        type('short')
        app.handleKey(CTRL.g)
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(app.state.input).toBe('short')
        expect(screen()).toContain('Could not open your editor')
    })
})

describe('the line when you come back (C4)', () => {
    const MIN = 60_000
    const turn = (over: Partial<MessageItem>[] = []): MessageItem[] => [
        { role: 'user', content: 'fix it' },
        {
            role: 'tool',
            toolCall: {
                id: '1',
                name: 'bash',
                input: { command: 'bun test' },
                status: 'success',
                output: 'ok',
            },
        },
        { role: 'assistant', content: 'It passes. Want me to commit?' },
        ...(over as MessageItem[]),
    ]
    const base = {
        messages: turn(),
        leftAt: 0,
        now: 14 * MIN,
        turnEndedAt: 5 * MIN,
        isStreaming: false,
        waiting: false,
    }

    it('says only facts of the last turn', () => {
        expect(awayRecap(base)).toBe('Away 14m · bun test passed · a question for you')
        expect(awayRecap({ ...base, messages: turn([{ role: 'error', content: 'x' }]) })).toBe(
            'Away 14m · bun test passed · stopped on an error'
        )
        expect(awayRecap({ ...base, isStreaming: true, waiting: true })).toBe(
            'Away 14m · bun test passed · waits for your answer'
        )
    })

    it('says nothing after a short time, or when nothing happened', () => {
        expect(awayRecap({ ...base, now: 2 * MIN })).toBe('')
        expect(awayRecap({ ...base, leftAt: 6 * MIN })).toBe('')
        expect(awayRecap({ ...base, isStreaming: true })).toBe('')
    })

    it('shows under the chat after the focus comes back, until the next prompt', () => {
        let clock = 1_000_000
        Date.now = () => clock
        const { app, screen, type } = startApp()
        app.state.messages = turn()
        app.handleKey('\x1b[O')
        clock += 5 * MIN
        app.startSpinner()
        clock += 1000
        app.finishStream()
        clock += 9 * MIN
        app.handleKey('\x1b[I')
        expect(screen()).toContain('Away 14m · bun test passed · a question for you')
        type('yes')
        app.submitPrompt()
        expect(screen()).not.toContain('Away 14m')
    })
})

describe('the page of all steps (C5)', () => {
    const messages: MessageItem[] = [
        { role: 'user', content: 'run the tests' },
        { role: 'thinking', content: 'A long thought. '.repeat(60).trim() },
        {
            role: 'tool',
            toolCall: {
                id: '1',
                name: 'bash',
                input: { command: 'bun test' },
                status: 'success',
                output: Array.from({ length: 50 }, (_, i) => `case ${i} passed`).join('\n'),
            },
        },
        { role: 'assistant', content: 'All pass.' },
    ]

    it('cuts nothing: the full thought, the input and every output line', () => {
        const page = buildStepsPage(messages, 80)
        expect(page.steps).toBe(1)
        expect(page.text.filter((l) => l.includes('A long thought')).length).toBeGreaterThan(5)
        expect(page.text).toContain('    $ bun test')
        expect(page.text).toContain('    case 0 passed')
        expect(page.text).toContain('    case 49 passed')
    })

    it('finds the next and the previous match, around the end', () => {
        const text = ['a', 'HIT', 'b', 'hit']
        expect(findStepsMatch(text, 'hit', 1, 1)).toBe(3)
        expect(findStepsMatch(text, 'hit', 3, 1)).toBe(1)
        expect(findStepsMatch(text, 'hit', 1, -1)).toBe(3)
        expect(findStepsMatch(text, 'none', 0, 1)).toBeUndefined()
    })

    it('opens at the end, searches and closes', () => {
        const { app, screen, type } = startApp()
        app.state.messages = messages
        app.handleKey(CTRL.f)
        expect(screen()).toContain('All steps  1 step')
        expect(screen()).toContain('All pass.')
        app.handleKey('g')
        expect(screen()).toContain('run the tests')
        app.handleKey('/')
        type('case 7 ')
        app.handleKey('\r')
        const hit = screen()
            .split('\n')
            .find((l) => l.startsWith('❭'))
        expect(hit).toContain('case 7 passed')
        app.handleKey('\x1b')
        expect(app.state.activeOverlay).toBe('none')
    })
})
