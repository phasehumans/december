import { PassThrough } from 'node:stream'

import { describe, expect, it } from 'bun:test'

import { Keymap, keyNameToSequences, loadKeybindings } from '../../src/keybindings'
import {
    normalizeKittyKey,
    parseKeyboardModeReply,
    splitInputSequences,
} from '../../src/renderer/input-lexer'
import { TerminalController } from '../../src/renderer/terminal'

// #622: the kitty keyboard mode (flag 1) and the keys it sends

describe('normalizeKittyKey', () => {
    it('turns esc, ctrl+c and ctrl+letter back into legacy bytes', () => {
        expect(normalizeKittyKey('\x1b[27u')).toBe('\x1b')
        expect(normalizeKittyKey('\x1b[99;5u')).toBe('\x03')
        expect(normalizeKittyKey('\x1b[98;5u')).toBe('\x02') // ctrl+b
        expect(normalizeKittyKey('\x1b[116;5u')).toBe('\x14') // ctrl+t
        expect(normalizeKittyKey('\x1b[32;5u')).toBe('\x00') // ctrl+space
        expect(normalizeKittyKey('\x1b[47;5u')).toBe('\x1f') // ctrl+/
    })

    it('turns alt+key and ctrl+alt+key into esc-prefixed bytes', () => {
        expect(normalizeKittyKey('\x1b[102;3u')).toBe('\x1bf')
        expect(normalizeKittyKey('\x1b[100;4u')).toBe('\x1bD') // alt+shift+d
        expect(normalizeKittyKey('\x1b[107;7u')).toBe('\x1b\x0b') // ctrl+alt+k
        expect(normalizeKittyKey('\x1b[127;3u')).toBe('\x1b\x7f') // alt+backspace
    })

    it('turns shift+tab in CSI u form into the legacy back-tab', () => {
        expect(normalizeKittyKey('\x1b[9;2u')).toBe('\x1b[Z')
        expect(normalizeKittyKey('\x1b[Z')).toBe('\x1b[Z')
    })

    it('keeps modified enter in CSI u form and makes plain enter \\r', () => {
        expect(normalizeKittyKey('\x1b[13u')).toBe('\r')
        expect(normalizeKittyKey('\x1b[13;2u')).toBe('\x1b[13;2u') // shift+enter
        expect(normalizeKittyKey('\x1b[13;3u')).toBe('\x1b[13;3u') // alt+enter
        expect(normalizeKittyKey('\x1b[13;6u')).toBe('\x1b[13;6u') // ctrl+shift+enter
        expect(normalizeKittyKey('\x1b[57414;6u')).toBe('\x1b[13;6u') // keypad enter
    })

    it('ignores the caps lock and num lock bits', () => {
        expect(normalizeKittyKey('\x1b[99;69u')).toBe('\x03') // ctrl+c, caps lock
        expect(normalizeKittyKey('\x1b[13;70u')).toBe('\x1b[13;6u') // caps lock
        expect(normalizeKittyKey('\x1b[13;134u')).toBe('\x1b[13;6u') // num lock
        expect(normalizeKittyKey('\x1b[13;65u')).toBe('\r')
        expect(normalizeKittyKey('\x1b[27;129u')).toBe('\x1b')
    })

    it('leaves legacy keys and other sequences as they are', () => {
        for (const key of ['a', 'hello', '\r', '\x03', '\x1b', '\x1b[A', '\x1b[1;5C', '\x1b[3~']) {
            expect(normalizeKittyKey(key)).toBe(key)
        }
    })

    it('drops keys with no legacy form (super, private use keys)', () => {
        expect(normalizeKittyKey('\x1b[97;9u')).toBe('') // super+a
        expect(normalizeKittyKey('\x1b[57399u')).toBe('') // keypad 0
    })
})

describe('keyboard mode reply', () => {
    it('reads the flags of the query answer and nothing else', () => {
        expect(parseKeyboardModeReply('\x1b[?1u')).toBe(1)
        expect(parseKeyboardModeReply('\x1b[?0u')).toBe(0)
        expect(parseKeyboardModeReply('\x1b[1u')).toBeNull()
        expect(parseKeyboardModeReply('\x1b[?1004h')).toBeNull()
    })

    it('the lexer gives the answer and CSI u keys as one sequence each', () => {
        expect(splitInputSequences('\x1b[?1u\x1b[13;6u\x1b[99;5u')).toEqual([
            '\x1b[?1u',
            '\x1b[13;6u',
            '\x1b[99;5u',
        ])
    })
})

describe('sendNow keybinding', () => {
    it('defaults to ctrl+shift+enter in both CSI forms', () => {
        expect(keyNameToSequences('ctrl+shift+enter')).toEqual(['\x1b[13;6u', '\x1b[27;6;13~'])
        expect(new Keymap().keysFor('sendNow')).toEqual(['ctrl+shift+enter'])
    })

    it('can be rebound in keybindings.json', () => {
        const keymap = new Keymap({
            bindings: { ...loadKeybindings('/nonexistent').bindings, sendNow: ['ctrl+g'] },
            problems: [],
        })
        expect(keymap.translate('\x07', true)).toBe('\x1b[13;6u')
        // the default key no longer sends now
        expect(keymap.translate('\x1b[13;6u', true)).toBeNull()
    })
})

describe('terminal keyboard mode', () => {
    const makeTerminal = () => {
        const stdout = new PassThrough()
        let written = ''
        stdout.on('data', (d) => (written += d.toString()))
        const terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: stdout as any,
            handleSignals: false,
        })
        return { terminal, output: () => written }
    }

    it('pushes and queries the mode, and pops it once', () => {
        const { terminal, output } = makeTerminal()
        terminal.pushKeyboardMode(true)
        terminal.pushKeyboardMode(true)
        terminal.popKeyboardMode()
        terminal.popKeyboardMode()
        expect(output()).toBe('\x1b[>1u\x1b[?u\x1b[<u')
    })

    it('cleanup (exit, signal, crash) pops the mode before leaving the alternate screen', () => {
        const { terminal, output } = makeTerminal()
        terminal.enterAlternateScreen()
        terminal.pushKeyboardMode()
        terminal.cleanup()
        const out = output()
        expect(out).toContain('\x1b[<u')
        expect(out.indexOf('\x1b[<u')).toBeLessThan(out.lastIndexOf('\x1b[?1049l'))
    })

    it('cleanup pops nothing when the mode was not pushed', () => {
        const { terminal, output } = makeTerminal()
        terminal.cleanup()
        expect(output()).not.toContain('\x1b[<u')
    })
})
