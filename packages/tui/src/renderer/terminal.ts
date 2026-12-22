import { KITTY_KEYBOARD_POP, KITTY_KEYBOARD_PUSH, KITTY_KEYBOARD_QUERY } from './input-lexer'

import type { TerminalOptions } from './types'

export class TerminalController {
    readonly stdin: NodeJS.ReadStream
    readonly stdout: NodeJS.WriteStream
    private readonly handleSignals: boolean
    private inAlternateScreen = false
    private rawModeEnabled = false
    private cursorHidden = false
    /** The kitty keyboard mode was pushed onto the terminal's stack (#622) */
    private keyboardModePushed = false
    private isCleanedUp = false
    private readonly resizeListeners = new Set<(cols: number, rows: number) => void>()

    // Bound listeners for clean removal
    private readonly onSigwinchBound: () => void
    private readonly onExitBound: () => void
    private readonly onSigintBound: () => void
    private readonly onSigtermBound: () => void
    private readonly onSighupBound: () => void
    private readonly onUncaughtExceptionBound: (err: Error) => void

    constructor(options?: TerminalOptions & { handleSignals?: boolean }) {
        this.stdin = options?.stdin ?? process.stdin
        this.stdout = options?.stdout ?? process.stdout
        this.handleSignals = options?.handleSignals ?? process.env.NODE_ENV !== 'test'

        this.onSigwinchBound = this.handleSigwinch.bind(this)
        this.onExitBound = this.cleanup.bind(this)
        this.onSigintBound = () => {
            this.cleanup()
            process.exit(130)
        }
        this.onSigtermBound = () => {
            this.cleanup()
            process.exit(143)
        }
        this.onSighupBound = () => {
            this.cleanup()
            process.exit(129)
        }
        this.onUncaughtExceptionBound = (err: Error) => {
            this.cleanup()
            // Re-throw so standard exception reporting can proceed
            throw err
        }

        if (this.handleSignals && typeof process.on === 'function') {
            process.on('SIGWINCH', this.onSigwinchBound)
            process.on('exit', this.onExitBound)
            process.on('SIGINT', this.onSigintBound)
            process.on('SIGTERM', this.onSigtermBound)
            process.on('SIGHUP', this.onSighupBound)
            process.on('uncaughtException', this.onUncaughtExceptionBound)
        }
    }

    get columns(): number {
        return this.stdout.columns && this.stdout.columns > 0 ? this.stdout.columns : 80
    }

    get rows(): number {
        return this.stdout.rows && this.stdout.rows > 0 ? this.stdout.rows : 24
    }

    /** Time the last write() spent inside stdout.write. TTY writes are synchronous on Linux and macOS. */
    lastWriteMs = 0
    /** Total bytes written, for the performance overlay */
    bytesWritten = 0
    private blocked = false
    private readonly drainListeners = new Set<() => void>()

    /**
     * True while the terminal has not taken the last write (stdout.write returned false).
     * Only tracked for TTYs: a test PassThrough with no reader would never drain.
     */
    get isBlocked(): boolean {
        return this.blocked
    }

    write(data: string): void {
        if (!data || this.isCleanedUp) return
        const startedAt = performance.now()
        const accepted = this.stdout.write(data)
        this.lastWriteMs = performance.now() - startedAt
        this.bytesWritten += data.length
        if (!accepted && this.stdout.isTTY && !this.blocked) {
            this.blocked = true
            this.stdout.once('drain', () => {
                this.blocked = false
                for (const listener of [...this.drainListeners]) listener()
            })
        }
    }

    /** Calls `listener` each time a blocked terminal takes its pending output */
    onDrain(listener: () => void): () => void {
        this.drainListeners.add(listener)
        return () => {
            this.drainListeners.delete(listener)
        }
    }

    /** sets the terminal window or tab title (OSC 0). control characters are removed. */
    setWindowTitle(title: string): void {
        if (this.isCleanedUp || !this.stdout.isTTY) return
        let safe = ''
        for (const ch of title) {
            const code = ch.charCodeAt(0)
            safe += code < 32 || code === 127 ? ' ' : ch
        }
        safe = safe.trim()
        this.write(`\x1b]0;${safe}\x07`)
    }

    enterAlternateScreen(): void {
        if (this.inAlternateScreen || this.isCleanedUp) return
        this.write('\x1b[?1049h')
        this.inAlternateScreen = true
    }

    exitAlternateScreen(): void {
        if (!this.inAlternateScreen) return
        this.write('\x1b[?1049l')
        this.inAlternateScreen = false
    }

    hideCursor(): void {
        if (this.cursorHidden || this.isCleanedUp) return
        this.write('\x1b[?25l')
        this.cursorHidden = true
    }

    showCursor(): void {
        if (!this.cursorHidden) return
        this.write('\x1b[?25h')
        this.cursorHidden = false
    }

    /**
     * Pushes the kitty keyboard mode with flag 1 (#622), so the terminal tells keys like
     * ctrl+shift+enter apart. A terminal without the protocol ignores it. With `query`, it
     * also asks for the mode; a terminal that has it answers `\x1b[?<flags>u` as input.
     * Kitty keeps one stack for each screen: push after entering the alternate screen.
     */
    pushKeyboardMode(query = false): void {
        if (this.keyboardModePushed || this.isCleanedUp) return
        this.write(KITTY_KEYBOARD_PUSH + (query ? KITTY_KEYBOARD_QUERY : ''))
        this.keyboardModePushed = true
    }

    /** Pops the kitty keyboard mode: keys come as legacy bytes again. Before leaving the alternate screen */
    popKeyboardMode(): void {
        if (!this.keyboardModePushed) return
        this.write(KITTY_KEYBOARD_POP)
        this.keyboardModePushed = false
    }

    enableBracketedPaste(): void {
        if (this.isCleanedUp) return
        this.write('\x1b[?2004h')
    }

    disableBracketedPaste(): void {
        if (this.isCleanedUp) return
        this.write('\x1b[?2004l')
    }

    enableRawMode(): void {
        if (this.rawModeEnabled || this.isCleanedUp) return
        try {
            if (typeof this.stdin.setRawMode === 'function') {
                this.stdin.setRawMode(true)
            }
            if (typeof this.stdin.resume === 'function') {
                this.stdin.resume()
            }
            this.rawModeEnabled = true
        } catch {
            // Intentionally swallowed: stdin might not be an interactive TTY in synthetic tests or daemon pipes
        }
    }

    disableRawMode(): void {
        if (!this.rawModeEnabled) return
        try {
            if (typeof this.stdin.setRawMode === 'function') {
                this.stdin.setRawMode(false)
            }
            if (typeof this.stdin.pause === 'function') {
                this.stdin.pause()
            }
        } catch {
            // Intentionally swallowed: stdin stream might already be closed or detached
        }
        this.rawModeEnabled = false
    }

    onResize(listener: (cols: number, rows: number) => void): () => void {
        this.resizeListeners.add(listener)
        return () => {
            this.resizeListeners.delete(listener)
        }
    }

    private handleSigwinch(): void {
        const cols = this.columns
        const rws = this.rows
        for (const listener of this.resizeListeners) {
            listener(cols, rws)
        }
    }

    cleanup(): void {
        if (this.isCleanedUp) return
        this.isCleanedUp = true

        // 0. Disable mouse tracking, bracketed paste and focus reporting modes; wrap back on
        try {
            this.stdout.write(
                '\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?1007l\x1b[?2004l\x1b[?1004l\x1b[?7h'
            )
        } catch {
            // Intentionally swallowed: stdout may be closed on sudden termination
        }

        // 0b. Keys back to legacy bytes for the shell, before leaving the alternate screen
        if (this.keyboardModePushed) {
            try {
                this.stdout.write(KITTY_KEYBOARD_POP)
                this.keyboardModePushed = false
            } catch {
                // Intentionally swallowed: stdout may be closed on sudden termination
            }
        }

        // 1. Reset text styles
        try {
            this.stdout.write('\x1b[0m')
        } catch {
            // Intentionally swallowed: stdout may be closed on sudden termination
        }

        // 2. Show hardware cursor
        if (this.cursorHidden) {
            try {
                this.stdout.write('\x1b[?25h')
                this.cursorHidden = false
            } catch {
                // Intentionally swallowed: stdout may be closed on sudden termination
            }
        }

        // 3. Return from alternate screen buffer to normal scrollback buffer
        if (this.inAlternateScreen) {
            try {
                this.stdout.write('\x1b[?1049l')
                this.inAlternateScreen = false
            } catch {
                // Intentionally swallowed: stdout may be closed on sudden termination
            }
        }

        // 4. Restore terminal input raw mode
        this.disableRawMode()

        // 5. Unregister process signal handlers
        if (this.handleSignals && typeof process.removeListener === 'function') {
            process.removeListener('SIGWINCH', this.onSigwinchBound)
            process.removeListener('exit', this.onExitBound)
            process.removeListener('SIGINT', this.onSigintBound)
            process.removeListener('SIGTERM', this.onSigtermBound)
            process.removeListener('SIGHUP', this.onSighupBound)
            process.removeListener('uncaughtException', this.onUncaughtExceptionBound)
        }

        this.resizeListeners.clear()
        this.drainListeners.clear()
    }
}
