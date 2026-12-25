import { ScreenBuffer } from './buffer'
import { setWidthProfile } from './cell'
import { computeDiff } from './diff'
import { findScrollMove, hashRows, scrollMoveSequence } from './scroll'
import { TerminalController } from './terminal'
import {
    profileFromColumns,
    takeCursorReports,
    WIDTH_PROBE_REPLIES,
    widthProbeSequence,
} from './width-probe'

import type { CellStyle, CursorPosition, DiffOptions, DifferentialScreenOptions } from './types'

/**
 * Mouse reports (wheel, buttons, and motion while a button is down), bracketed paste, focus
 * reports on; wrap at the right edge off
 */
const SCREEN_MODES_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[?1004h\x1b[?7l'
const SCREEN_MODES_OFF =
    '\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?1007l\x1b[?2004l\x1b[?1004l\x1b[?7h'
const WIDTH_PROBE_TIMEOUT_MS = 2000

export class DifferentialScreen {
    readonly terminal: TerminalController
    frontBuffer: ScreenBuffer
    backBuffer: ScreenBuffer
    private _width: number
    private _height: number
    private readonly synchronized: boolean
    private readonly scrollRegions: boolean
    /** Row hashes of the front buffer, kept from the last frame's back buffer */
    private frontHashes: Int32Array | null = null
    private cursor?: CursorPosition
    private forceFullRedraw = false
    /** The next frame erases the terminal first: its content is not what the front buffer says */
    private eraseOnNextFrame = false
    private isRunning = false
    /** The kitty keyboard mode is pushed while the screen runs (#622) */
    private keyboardModeWanted = false
    /** Cursor reports still expected from the width probe; null when no probe is waiting */
    private probeColumns: number[] | null = null
    private probeCarry = ''
    private probeTimer: ReturnType<typeof setTimeout> | null = null
    private readonly widthProfileListeners = new Set<() => void>()
    private unsubscribeResize?: () => void
    private readonly resizeListeners = new Set<(cols: number, rows: number) => void>()

    constructor(options?: DifferentialScreenOptions) {
        this.terminal = options?.terminal ?? new TerminalController()
        this._width = options?.width ?? this.terminal.columns
        this._height = options?.height ?? this.terminal.rows
        this.synchronized = options?.synchronized ?? true
        this.scrollRegions =
            (options?.scrollRegions ?? true) && process.env.DECEMBER_NO_SCROLL_REGIONS !== '1'

        this.frontBuffer = new ScreenBuffer(this._width, this._height)
        this.backBuffer = new ScreenBuffer(this._width, this._height)
    }

    get columns(): number {
        return this._width
    }

    get rows(): number {
        return this._height
    }

    get width(): number {
        return this._width
    }

    get height(): number {
        return this._height
    }

    start(): void {
        if (this.isRunning) return
        this.isRunning = true

        this.terminal.enterAlternateScreen()
        this.terminal.hideCursor()
        this.terminal.enableRawMode()
        // 1000 + 1006: report wheel ticks as SGR mouse events so they never reach the
        // arrow-key handler (prompt history). The terminal then selects text only with
        // Shift+drag, so 1002 adds the motion of a drag and December selects the text itself.
        // A terminal that knows only 1000 keeps the wheel.
        // 1004: focus in/out reports, so notifications stay quiet while the user looks (#617)
        // ?7l: no wrap at the right edge, so a row the terminal draws wider than December
        // counts is cut there and cannot spill into the next row
        this.terminal.write(SCREEN_MODES_ON)
        this.startKeyboardMode()
        this.startWidthProbe()

        this.unsubscribeResize = this.terminal.onResize((cols, rws) => {
            this.handleResize(cols, rws)
        })

        // Initial clear and full draw
        this.forceFullRedraw = true
        this.eraseOnNextFrame = true
        this.backBuffer.clear()
        this.render()
    }

    stop(): void {
        if (!this.isRunning) return
        this.isRunning = false

        if (this.unsubscribeResize) {
            this.unsubscribeResize()
            this.unsubscribeResize = undefined
        }

        this.endWidthProbe()
        this.terminal.write(SCREEN_MODES_OFF)
        this.terminal.cleanup()
    }

    /** Temporarily leaves alt-screen & raw mode so an interactive child command can use the TTY */
    suspend(): void {
        if (!this.isRunning) return
        this.endWidthProbe()
        this.terminal.write(SCREEN_MODES_OFF)
        this.terminal.popKeyboardMode()
        this.terminal.disableRawMode()
        this.terminal.showCursor()
        this.terminal.exitAlternateScreen()
    }

    /** Restores alt-screen & raw mode after an interactive child command finishes */
    resume(): void {
        if (!this.isRunning) return
        this.terminal.enterAlternateScreen()
        this.terminal.hideCursor()
        this.terminal.enableRawMode()
        this.terminal.write(SCREEN_MODES_ON)
        if (this.keyboardModeWanted) this.terminal.pushKeyboardMode()
        this.forceFullRedraw = true
        this.eraseOnNextFrame = true
        this.backBuffer.clear()
        this.render()
    }

    /**
     * Makes the next frame erase the terminal and draw every cell. For when the terminal may
     * show something the front buffer does not know about: stray output from another program,
     * text the terminal drew wider than counted, or a whole new screen (another session).
     */
    invalidate(): void {
        this.forceFullRedraw = true
        this.eraseOnNextFrame = true
        this.frontHashes = null
    }

    /** Calls `listener` when the measured column rules of the terminal change */
    onWidthProfileChange(listener: () => void): () => void {
        this.widthProfileListeners.add(listener)
        return () => {
            this.widthProfileListeners.delete(listener)
        }
    }

    /**
     * #622: the kitty keyboard mode, so ctrl+shift+enter (send now) reaches the app. The
     * terminal's answer to the query comes in as input; the app reads it. Off in tests, when
     * stdin or stdout is not a terminal, and with DECEMBER_KEYBOARD=legacy.
     */
    private startKeyboardMode(): void {
        if (
            process.env.DECEMBER_KEYBOARD === 'legacy' ||
            process.env.NODE_ENV === 'test' ||
            !this.terminal.stdout?.isTTY ||
            !this.terminal.stdin?.isTTY
        ) {
            return
        }
        this.keyboardModeWanted = true
        this.terminal.pushKeyboardMode(true)
    }

    /**
     * Asks the terminal how many columns it gives to joined emoji, combining marks and Indic
     * text (see width-probe.ts). The answers come in as input: the owner of stdin passes
     * each chunk through takeProbeReplies().
     */
    private startWidthProbe(): void {
        const forced = process.env.DECEMBER_WIDTHS
        if (forced === 'codepoint' || forced === 'cluster') {
            setWidthProfile({ perCodePoint: forced === 'codepoint' })
            return
        }
        if (
            forced === 'off' ||
            process.env.NODE_ENV === 'test' ||
            !this.terminal.stdout?.isTTY ||
            !this.terminal.stdin?.isTTY
        ) {
            return
        }
        this.probeColumns = []
        this.probeCarry = ''
        this.terminal.write(widthProbeSequence())
        // A terminal that does not answer must not make later key input look like a reply
        this.probeTimer = setTimeout(() => this.endWidthProbe(), WIDTH_PROBE_TIMEOUT_MS)
        this.probeTimer.unref?.()
    }

    private endWidthProbe(): void {
        this.probeColumns = null
        this.probeCarry = ''
        if (this.probeTimer) {
            clearTimeout(this.probeTimer)
            this.probeTimer = null
        }
    }

    /**
     * Removes the width probe's cursor reports from an input chunk and returns the rest.
     * With all reports in, the column rules are set and the listeners are told.
     */
    takeProbeReplies(data: string): string {
        if (!this.probeColumns) return data
        const wanted = WIDTH_PROBE_REPLIES - this.probeColumns.length
        const { columns, rest, carry } = takeCursorReports(this.probeCarry + data, wanted)
        this.probeCarry = carry
        this.probeColumns.push(...columns)
        if (this.probeColumns.length < WIDTH_PROBE_REPLIES) return rest

        const profile = profileFromColumns(this.probeColumns)
        this.endWidthProbe()
        if (profile && setWidthProfile(profile)) {
            this.invalidate()
            for (const listener of this.widthProfileListeners) listener()
        }
        return rest
    }

    onResize(listener: (cols: number, rows: number) => void): () => void {
        this.resizeListeners.add(listener)
        return () => {
            this.resizeListeners.delete(listener)
        }
    }

    handleResize(newWidth: number, newHeight: number): void {
        const clampedWidth = Math.max(1, Math.floor(newWidth))
        const clampedHeight = Math.max(1, Math.floor(newHeight))

        if (clampedWidth === this._width && clampedHeight === this._height) {
            return
        }

        this._width = clampedWidth
        this._height = clampedHeight

        // Dynamically resize buffers
        this.backBuffer = this.backBuffer.resize(clampedWidth, clampedHeight)
        this.frontBuffer = new ScreenBuffer(clampedWidth, clampedHeight)

        // Window dimension change necessitates a full frame redraw to eliminate visual corruption
        this.forceFullRedraw = true
        this.eraseOnNextFrame = true
        this.frontHashes = null

        for (const listener of this.resizeListeners) {
            listener(this.width, this.height)
        }
    }

    setCursor(x: number, y: number, visible = false): void {
        this.cursor = { x, y, visible }
    }

    get cursorPosition(): CursorPosition | undefined {
        return this.cursor
    }

    clear(style?: CellStyle): void {
        this.backBuffer.clear(style)
    }

    write(x: number, y: number, text: string, style?: CellStyle): { x: number; y: number } {
        return this.backBuffer.write(x, y, text, style)
    }

    render(options?: DiffOptions): string {
        const forceFullRedraw = options?.forceFullRedraw ?? this.forceFullRedraw

        // A band that scrolled (chat output while following the bottom) moves with one
        // terminal scroll; the cell diff then only draws the rows that are new
        let prefix = options?.prefix ?? ''
        let backHashes: Int32Array | null = null
        if (this.scrollRegions) {
            backHashes = hashRows(this.backBuffer)
            if (!forceFullRedraw && this.frontHashes) {
                const move = findScrollMove(
                    this.frontBuffer,
                    this.backBuffer,
                    this.frontHashes,
                    backHashes
                )
                if (move) {
                    prefix += scrollMoveSequence(move)
                    this.frontBuffer.scrollRegionUp(move.top, move.bottom, move.shift)
                }
            }
        }

        const diffOptions: DiffOptions = {
            forceFullRedraw,
            eraseFirst: forceFullRedraw && (options?.eraseFirst ?? this.eraseOnNextFrame),
            synchronized: options?.synchronized ?? this.synchronized,
            cursor: options?.cursor ?? this.cursor,
            prefix,
        }

        const delta = computeDiff(this.frontBuffer, this.backBuffer, diffOptions)
        this.frontHashes = backHashes

        if (delta.length > 0) {
            this.terminal.write(delta)
        }

        // Synchronize front buffer to back buffer
        this.frontBuffer.copyFrom(this.backBuffer)
        this.forceFullRedraw = false
        this.eraseOnNextFrame = false

        return delta
    }
}
