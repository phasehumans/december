/**
 * Typed letters show at once, dimmed, before the sandbox echoes them back (one trip to the
 * sandbox is about 270 ms). The shell's own echo then takes their place. Like VS Code's
 * local echo for remote terminals, it only guesses where a guess is safe:
 *
 * - one printable letter at a time (no pastes, no control keys), at the end of the line
 * - in the normal screen only (not vim, less or htop), and not on a password line
 * - not while a command still prints (some quiet time after the last output)
 * - after one wrong guess it stops until Enter; a guess not echoed in 1.5 s is taken back
 */

/** the part of an xterm Terminal the guesses use */
export interface TypeAheadTerminal {
    cols: number
    write: (data: string) => void
    buffer: {
        active: {
            type: 'normal' | 'alternate'
            cursorX: number
            cursorY: number
            getLine: (
                y: number
            ) => { translateToString: (trimRight?: boolean) => string } | undefined
        }
    }
}

export interface TypeAheadOptions {
    now?: () => number
    setTimer?: (fn: () => void, ms: number) => unknown
    clearTimer?: (timer: unknown) => void
}

// the shell is quiet this long after its last output: a prompt waits for keys
const QUIET_MS = 120
// a guess the shell has not echoed in this long is taken back (a line that does not echo)
const GIVE_UP_MS = 1500
// a line asking for something secret: nothing typed there is drawn early
const SECRET_LINE = /pass(word|phrase|code)?\b|\bpin\b|token|secret|otp/i

const DIM = '\x1b[2m'
const UNDIM = '\x1b[22m'

const isPrintable = (data: string): boolean => {
    if (data.length !== 1) return false
    const code = data.charCodeAt(0)
    return code >= 0x20 && code !== 0x7f
}

export class TypeAhead {
    private pending = ''
    // off after a wrong guess, until Enter
    private isOff = false
    // a control key was sent: no guesses until the shell has answered it
    private waitsForShell = false
    private lastOutputAt = 0
    private timer: unknown = null
    private readonly now: () => number
    private readonly setTimer: (fn: () => void, ms: number) => unknown
    private readonly clearTimer: (timer: unknown) => void

    constructor(
        private readonly term: TypeAheadTerminal,
        options: TypeAheadOptions = {}
    ) {
        this.now = options.now ?? (() => Date.now())
        this.setTimer = options.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms))
        this.clearTimer =
            options.clearTimer ?? ((timer) => window.clearTimeout(timer as number | undefined))
    }

    /** the letters drawn early and not echoed yet */
    get guesses(): string {
        return this.pending
    }

    /** a key the user typed, before it is sent: a safe printable letter is drawn now */
    onKey(data: string): void {
        if (data === '\r') this.isOff = false
        if (!isPrintable(data)) {
            this.waitsForShell = true
            return
        }
        if (!this.canGuess()) return
        this.pending += data
        this.term.write(`${DIM}${data}${UNDIM}`)
        this.armGiveUp()
    }

    /** output from the shell: what to write, with the guesses it echoed swapped for it */
    onOutput(data: string): string {
        this.lastOutputAt = this.now()
        if (!this.pending) {
            this.waitsForShell = false
            return data
        }
        const guesses = this.pending
        let echoed = 0
        while (
            echoed < guesses.length &&
            echoed < data.length &&
            data[echoed] === guesses[echoed]
        ) {
            echoed += 1
        }
        const erase = `\x1b[${guesses.length}D\x1b[K`
        if (echoed === 0) {
            // a wrong guess (a line that does not echo, a completion): stop until Enter
            this.pending = ''
            this.isOff = true
            this.stopGiveUp()
            return erase + data
        }
        // the output was only the echo of some guesses: the rest stay drawn after it
        const rest = echoed === data.length ? guesses.slice(echoed) : ''
        this.pending = rest
        if (!rest) this.stopGiveUp()
        return erase + data + (rest ? `${DIM}${rest}${UNDIM}` : '')
    }

    /** the screen started over (a replay, Clear): no guesses on it */
    reset(): void {
        this.pending = ''
        this.isOff = false
        this.waitsForShell = false
        this.stopGiveUp()
    }

    private canGuess(): boolean {
        if (this.isOff || this.waitsForShell) return false
        const buffer = this.term.buffer.active
        if (buffer.type !== 'normal') return false
        // the guess must stay on this line (a move back cannot cross a wrap)
        if (buffer.cursorX >= this.term.cols - 1) return false
        if (!this.pending) {
            // a command still printing: its output would land among the guesses
            if (this.now() - this.lastOutputAt < QUIET_MS) return false
            const line = buffer.getLine(buffer.cursorY)?.translateToString(true) ?? ''
            // typing in the middle of a line moves the text after it: only the end is safe
            if (line.length > buffer.cursorX) return false
            if (SECRET_LINE.test(line)) return false
        }
        return true
    }

    private armGiveUp(): void {
        this.stopGiveUp()
        this.timer = this.setTimer(() => {
            this.timer = null
            if (!this.pending) return
            this.term.write(`\x1b[${this.pending.length}D\x1b[K`)
            this.pending = ''
            this.isOff = true
        }, GIVE_UP_MS)
    }

    private stopGiveUp(): void {
        if (this.timer !== null) this.clearTimer(this.timer)
        this.timer = null
    }
}
