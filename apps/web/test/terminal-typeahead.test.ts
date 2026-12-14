import { describe, it, expect } from 'bun:test'

import { TypeAhead, type TypeAheadTerminal } from '../src/features/preview/lib/typeAhead'

/** a terminal that records writes; the test moves its cursor and sets its line */
const fakeTerm = (
    over: Partial<{ line: string; cursorX: number; type: 'normal' | 'alternate' }> = {}
) => {
    const state = {
        line: over.line ?? '$ ',
        cursorX: over.cursorX ?? 2,
        type: over.type ?? 'normal',
    }
    const writes: string[] = []
    const term: TypeAheadTerminal = {
        cols: 80,
        write: (data) => writes.push(data),
        buffer: {
            active: {
                get type() {
                    return state.type
                },
                get cursorX() {
                    return state.cursorX
                },
                cursorY: 0,
                getLine: () => ({ translateToString: () => state.line }),
            },
        },
    }
    return { term, writes, state }
}

const timers = () => {
    const list: Array<() => void> = []
    return {
        setTimer: (fn: () => void) => {
            list.push(fn)
            return list.length
        },
        clearTimer: () => {},
        fire: () => list.splice(0).forEach((fn) => fn()),
    }
}

// a clock where each reading is a second later: the prompt is always quiet again
let ticks = 0
const quiet = () => (ticks += 1000)

describe('type ahead: typed letters show before the sandbox echoes them', () => {
    it('draws a letter dimmed at once, then swaps it for the echo', () => {
        const { term, writes } = fakeTerm()
        const ahead = new TypeAhead(term, { now: quiet, ...timers() })
        ahead.onKey('l')
        ahead.onKey('s')
        expect(writes).toEqual(['\x1b[2ml\x1b[22m', '\x1b[2ms\x1b[22m'])
        expect(ahead.guesses).toBe('ls')
        // the echo of the first letter: the second stays drawn after it
        expect(ahead.onOutput('l')).toBe('\x1b[2D\x1b[Kl\x1b[2ms\x1b[22m')
        expect(ahead.onOutput('s')).toBe('\x1b[1D\x1b[Ks')
        expect(ahead.guesses).toBe('')
    })

    it('a wrong guess is taken back and guessing stops until Enter', () => {
        const { term } = fakeTerm()
        const ahead = new TypeAhead(term, { now: quiet, ...timers() })
        ahead.onKey('x')
        expect(ahead.onOutput('\x07')).toBe('\x1b[1D\x1b[K\x07')
        ahead.onKey('y')
        expect(ahead.guesses).toBe('')
        ahead.onKey('\r')
        ahead.onOutput('\r\n$ ')
        ahead.onKey('z')
        expect(ahead.guesses).toBe('z')
    })

    it('never guesses in vim, on a password line, mid-line, in a paste or right after output', () => {
        const vim = fakeTerm({ type: 'alternate' })
        new TypeAhead(vim.term, { now: quiet, ...timers() }).onKey('i')
        expect(vim.writes).toEqual([])

        const secret = fakeTerm({ line: '[sudo] password for user: ', cursorX: 26 })
        new TypeAhead(secret.term, { now: quiet, ...timers() }).onKey('h')
        expect(secret.writes).toEqual([])

        const middle = fakeTerm({ line: '$ echo hi', cursorX: 4 })
        new TypeAhead(middle.term, { now: quiet, ...timers() }).onKey('x')
        expect(middle.writes).toEqual([])

        const paste = fakeTerm()
        new TypeAhead(paste.term, { now: quiet, ...timers() }).onKey('ls -la')
        expect(paste.writes).toEqual([])

        let clock = 5000
        const busy = fakeTerm()
        const ahead = new TypeAhead(busy.term, { now: () => clock, ...timers() })
        ahead.onOutput('building...\r\n')
        clock += 20
        ahead.onKey('a')
        expect(busy.writes).toEqual([])
        clock += 500
        ahead.onKey('a')
        expect(busy.writes).toEqual(['\x1b[2ma\x1b[22m'])
    })

    it('waits for the shell after a control key, and takes back a guess not echoed in time', () => {
        const { term, writes } = fakeTerm()
        const clock = timers()
        const ahead = new TypeAhead(term, { now: quiet, ...clock })
        ahead.onKey('\x7f')
        ahead.onKey('a')
        expect(writes).toEqual([])
        ahead.onOutput('\b\x1b[K')
        ahead.onKey('a')
        expect(ahead.guesses).toBe('a')
        clock.fire()
        expect(writes.at(-1)).toBe('\x1b[1D\x1b[K')
        expect(ahead.guesses).toBe('')
        // the late echo is written as it is
        expect(ahead.onOutput('a')).toBe('a')
    })

    it('output with more than the echo drops the other guesses (they come back as output)', () => {
        const { term } = fakeTerm()
        const ahead = new TypeAhead(term, { now: quiet, ...timers() })
        ahead.onKey('a')
        ahead.onKey('b')
        expect(ahead.onOutput('a\x1b[?2004h')).toBe('\x1b[2D\x1b[Ka\x1b[?2004h')
        expect(ahead.guesses).toBe('')
    })
})
