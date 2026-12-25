import { PassThrough, Writable } from 'node:stream'

import { afterEach, describe, expect, it } from 'bun:test'

import { Keymap } from '../../src/keybindings'
import { DifferentialApp } from '../../src/renderer/app'
import { TerminalController } from '../../src/renderer/terminal'
import { resolveShortcuts } from '../../src/renderer/views/help-menu-view'

import type { ClipboardPicture } from '../../src/utils/clipboard-image'

class NullStdout extends Writable {
    columns = 90
    rows = 24
    isTTY = true
    override _write(_chunk: unknown, _enc: BufferEncoding, cb: () => void): void {
        cb()
    }
}

const CTRL_V = '\x16'
const ALT_V = '\x1bv'
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`
const apps: DifferentialApp[] = []

/** an app whose clipboard holds `clipboard`; `reads` counts how often it was read */
function startApp(clipboard: ClipboardPicture) {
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
    })
    app.start()
    apps.push(app)
    const state = { reads: 0 }
    app.pictureReader = async () => {
        state.reads++
        return clipboard
    }
    /** the read of the clipboard ends in a later turn of the event loop */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    return { app, state, settle }
}

afterEach(() => {
    for (const app of apps.splice(0)) app.stop()
})

const PICTURE: ClipboardPicture = { kind: 'picture', path: '/tmp/december-pictures-7/1.png' }

describe('paste a picture into the prompt box (#706)', () => {
    it.each([CTRL_V, ALT_V, paste('')])(
        'puts a mention of the saved file at the cursor',
        async (key) => {
            const { app, settle } = startApp(PICTURE)
            for (const ch of 'what is  here') app.handleKey(ch)
            app.state.cursorPos = 8
            app.handleKey(key)
            await settle()
            expect(app.state.input).toBe('what is @/tmp/december-pictures-7/1.png  here')
            expect(app.state.cursorPos).toBe(8 + '@/tmp/december-pictures-7/1.png '.length)
            expect(app.state.toast).toBe(null)
        }
    )

    it('puts a path with a space in quotes', async () => {
        const { app, settle } = startApp({
            kind: 'picture',
            path: 'C:\\Users\\Ada Byron\\Temp\\december-pictures-7\\1.png',
        })
        app.handleKey(CTRL_V)
        await settle()
        expect(app.state.input).toBe('@"C:\\Users\\Ada Byron\\Temp\\december-pictures-7\\1.png" ')
    })

    it('pastes text as before, and does not read the clipboard for it', async () => {
        const { app, state, settle } = startApp(PICTURE)
        app.handleKey(paste('hello\r\nworld'))
        await settle()
        expect(app.state.input).toBe('hello\nworld')
        expect(state.reads).toBe(0)
        app.handleKey(paste(Array.from({ length: 8 }, (_, i) => `line ${i}`).join('\n')))
        expect(app.state.input).toBe('hello\nworld[Pasted 8 lines]')
    })

    it('says so when the key finds no picture, and stays silent for an empty paste', async () => {
        const byKey = startApp({ kind: 'none' })
        byKey.app.handleKey(CTRL_V)
        await byKey.settle()
        expect(byKey.app.state.input).toBe('')
        expect(byKey.app.state.toast).toEqual({
            message: 'No picture on the clipboard.',
            variant: 'info',
        })

        const byPaste = startApp({ kind: 'none' })
        byPaste.app.handleKey(paste(''))
        await byPaste.settle()
        expect(byPaste.state.reads).toBe(1)
        expect(byPaste.app.state.input).toBe('')
        expect(byPaste.app.state.toast).toBe(null)
    })

    it.each([
        { kind: 'no-tool', message: 'Install xclip to paste a picture.' },
        { kind: 'timeout', message: 'The clipboard did not answer in time.' },
    ] as ClipboardPicture[])('shows one line when the clipboard cannot be read', async (result) => {
        for (const key of [CTRL_V, paste('')]) {
            const { app, settle } = startApp(result)
            app.handleKey(key)
            await settle()
            expect(app.state.input).toBe('')
            expect(app.state.toast).toEqual({ message: (result as any).message, variant: 'info' })
        }
    })

    it('does not read the clipboard a second time while a read runs', async () => {
        const { app, state, settle } = startApp(PICTURE)
        app.handleKey(CTRL_V)
        app.handleKey(CTRL_V)
        await settle()
        expect(state.reads).toBe(1)
        expect(app.state.input).toBe('@/tmp/december-pictures-7/1.png ')
    })

    it('tells the user when the read is slow, and takes the line away when the picture is there', async () => {
        const { app } = startApp(PICTURE)
        app.pictureReadNoticeMs = 5
        let finish: (result: ClipboardPicture) => void = () => {}
        app.pictureReader = () => new Promise((resolve) => (finish = resolve))
        app.handleKey(CTRL_V)
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(app.state.toast?.message).toBe('Reading the clipboard...')
        // the prompt box is not blocked while the clipboard is read
        app.handleKey('a')
        expect(app.state.input).toBe('a')
        finish(PICTURE)
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(app.state.toast).toBe(null)
        // the mention starts after a space, so the agent reads it as one
        expect(app.state.input).toBe('a @/tmp/december-pictures-7/1.png ')
    })

    it('leaves a menu alone: no read for an empty paste, and no text in a menu that opened', async () => {
        const { app, state, settle } = startApp(PICTURE)
        app.state.activeOverlay = 'help'
        app.handleKey(paste(''))
        await settle()
        expect(state.reads).toBe(0)

        app.state.activeOverlay = 'none'
        app.handleKey(CTRL_V)
        app.state.activeOverlay = 'help'
        await settle()
        expect(app.state.input).toBe('')
    })

    it('has a key that the user can change, and shows it in the help', () => {
        const row = resolveShortcuts(new Keymap()).find(
            (item) => item.desc === 'Paste a picture from the clipboard'
        )
        expect(row?.key).toBe('ctrl+v / alt+v')
        const keymap = new Keymap({
            bindings: { ...new Keymap().bindings, pastePicture: ['alt+p'] },
            problems: [],
        })
        expect(keymap.translate('\x1bp', true)).toBe(CTRL_V)
        expect(keymap.translate(ALT_V, true)).toBe(null)
    })
})
