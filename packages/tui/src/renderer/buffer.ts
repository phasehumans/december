import {
    copyCell,
    getClusterWidth,
    getWidthProfile,
    graphemeClusters,
    perCodePointChar,
    resetCell,
} from './cell'

/** Format characters that draw nothing and that terminals give different widths */
function isInvisibleFormat(code: number): boolean {
    return (
        code === 0xad ||
        code === 0x200b ||
        code === 0x200e ||
        code === 0x200f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2060 && code <= 0x2069) ||
        code === 0xfeff
    )
}

import type { Cell, CellStyle } from './types'

export class ScreenBuffer {
    readonly width: number
    readonly height: number
    private cells: Cell[]

    constructor(width: number, height: number) {
        this.width = Math.max(1, Math.floor(width))
        this.height = Math.max(1, Math.floor(height))
        const total = this.width * this.height
        this.cells = new Array<Cell>(total)
        for (let i = 0; i < total; i++) {
            this.cells[i] = { char: ' ', width: 1 }
        }
    }

    private getIndex(x: number, y: number): number {
        return y * this.width + x
    }

    isInBounds(x: number, y: number): boolean {
        return x >= 0 && x < this.width && y >= 0 && y < this.height
    }

    get(x: number, y: number): Cell | undefined {
        if (!this.isInBounds(x, y)) {
            return undefined
        }
        return this.cells[this.getIndex(x, y)]
    }

    set(x: number, y: number, cell: Cell): void {
        if (!this.isInBounds(x, y)) {
            return
        }
        copyCell(this.cells[this.getIndex(x, y)]!, cell)
    }

    setChar(x: number, y: number, char: string, style?: CellStyle): void {
        if (!this.isInBounds(x, y)) {
            return
        }
        resetCell(this.cells[this.getIndex(x, y)]!, char, style)
    }

    write(
        startX: number,
        startY: number,
        text: string,
        style?: CellStyle
    ): { x: number; y: number } {
        let x = startX
        let y = startY
        const perCodePoint = getWidthProfile().perCodePoint

        // One cell per grapheme cluster, so ZWJ emoji and flags take the columns the terminal draws
        for (let char of graphemeClusters(text)) {
            if (char === '\r') {
                continue
            }
            if (char === '\n' || char === '\r\n') {
                y += 1
                x = startX
                continue
            }

            if (y >= this.height) {
                break
            }

            const first = char.charCodeAt(0)
            // A raw control character would move the terminal's cursor or change its state, so
            // none is ever stored in a cell. A tab that was not expanded is one space.
            if (first === 0x09) char = ' '
            else if (first < 0x20 || (first >= 0x7f && first < 0xa0)) continue
            else if (isInvisibleFormat(first)) continue

            const w = getClusterWidth(char)
            if (perCodePoint && first >= 0x200c) {
                // Emoji selectors and joiners are left out; half of a flag is its letter
                char = perCodePointChar(char)
                if (!char) continue
            }
            if (w === 0) {
                // Zero-width combining mark: attach to the character before it, if there is one
                let px = x - 1
                while (
                    px > 0 &&
                    this.isInBounds(px, y) &&
                    this.cells[this.getIndex(px, y)]!.width === 0
                ) {
                    px -= 1
                }
                if (px >= 0 && this.isInBounds(px, y)) {
                    const prev = this.cells[this.getIndex(px, y)]!
                    if (prev.char && prev.char !== ' ') prev.char += char
                }
                continue
            }

            if (w >= 2) {
                // If the wide character cannot fit in the current line, wrap or stop
                if (x + w > this.width) {
                    y += 1
                    x = startX
                    if (y >= this.height) break
                }
                if (this.isInBounds(x, y)) {
                    const cell = this.cells[this.getIndex(x, y)]!
                    cell.char = char
                    cell.width = w
                    cell.fg = style?.fg
                    cell.bg = style?.bg
                    cell.bold = style?.bold
                    cell.dim = style?.dim
                    cell.italic = style?.italic
                    cell.underline = style?.underline
                    cell.inverse = style?.inverse
                    cell.strikethrough = style?.strikethrough

                    for (let k = 1; k < w; k++) {
                        if (!this.isInBounds(x + k, y)) break
                        const contCell = this.cells[this.getIndex(x + k, y)]!
                        contCell.char = ''
                        contCell.width = 0
                        contCell.fg = style?.fg
                        contCell.bg = style?.bg
                        contCell.bold = undefined
                        contCell.dim = undefined
                        contCell.italic = undefined
                        contCell.underline = undefined
                        contCell.inverse = undefined
                        contCell.strikethrough = undefined
                    }
                }
                x += w
            } else {
                if (x >= this.width) {
                    y += 1
                    x = startX
                    if (y >= this.height) break
                }
                if (this.isInBounds(x, y)) {
                    const cell = this.cells[this.getIndex(x, y)]!
                    cell.char = char
                    cell.width = 1
                    cell.fg = style?.fg
                    cell.bg = style?.bg
                    cell.bold = style?.bold
                    cell.dim = style?.dim
                    cell.italic = style?.italic
                    cell.underline = style?.underline
                    cell.inverse = style?.inverse
                    cell.strikethrough = style?.strikethrough
                }
                x += 1
            }
        }

        return { x, y }
    }

    fill(cell?: Cell): void {
        if (cell) {
            for (let i = 0; i < this.cells.length; i++) {
                copyCell(this.cells[i]!, cell)
            }
        } else {
            this.clear()
        }
    }

    clear(style?: CellStyle): void {
        for (let i = 0; i < this.cells.length; i++) {
            resetCell(this.cells[i]!, ' ', style)
        }
    }

    clearArea(
        startX: number,
        startY: number,
        width: number,
        height: number,
        style?: CellStyle
    ): void {
        for (let row = 0; row < height; row++) {
            const y = startY + row
            if (y < 0 || y >= this.height) continue
            for (let col = 0; col < width; col++) {
                const x = startX + col
                if (x < 0 || x >= this.width) continue
                resetCell(this.cells[this.getIndex(x, y)]!, ' ', style)
            }
        }
    }

    dimRegion(startX: number, startY: number, width: number, height: number): void {
        const endX = Math.min(this.width, startX + width)
        const endY = Math.min(this.height, startY + height)
        for (let y = Math.max(0, startY); y < endY; y++) {
            for (let x = Math.max(0, startX); x < endX; x++) {
                const cell = this.cells[this.getIndex(x, y)]
                if (cell && cell.char && cell.char !== ' ') {
                    cell.dim = true
                    cell.bold = false
                }
            }
        }
    }

    /**
     * Moves rows top..bottom up by `shift` rows, as a terminal scroll inside that region
     * does. The rows uncovered at the bottom become blank.
     */
    scrollRegionUp(top: number, bottom: number, shift: number): void {
        const first = Math.max(0, top)
        const last = Math.min(this.height - 1, bottom)
        for (let y = first; y <= last; y++) {
            const from = y + shift
            for (let x = 0; x < this.width; x++) {
                const dest = this.cells[this.getIndex(x, y)]!
                if (from <= last) copyCell(dest, this.cells[this.getIndex(x, from)]!)
                else resetCell(dest, ' ')
            }
        }
    }

    clone(): ScreenBuffer {
        const copy = new ScreenBuffer(this.width, this.height)
        copy.copyFrom(this)
        return copy
    }

    copyFrom(source: ScreenBuffer): void {
        const copyWidth = Math.min(this.width, source.width)
        const copyHeight = Math.min(this.height, source.height)

        for (let y = 0; y < copyHeight; y++) {
            for (let x = 0; x < copyWidth; x++) {
                const cell = source.get(x, y)
                if (cell) {
                    copyCell(this.cells[this.getIndex(x, y)]!, cell)
                }
            }
        }
    }

    resize(newWidth: number, newHeight: number): ScreenBuffer {
        const target = new ScreenBuffer(newWidth, newHeight)
        target.copyFrom(this)
        return target
    }

    getLine(y: number): string {
        if (y < 0 || y >= this.height) return ''
        let line = ''
        for (let x = 0; x < this.width; x++) {
            const cell = this.get(x, y)
            if (cell) {
                line += cell.char
            }
        }
        return line
    }
}
