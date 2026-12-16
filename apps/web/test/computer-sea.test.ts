import { describe, expect, it } from 'bun:test'

import { drawDots } from '../../worker/sandbox-template/files/bin/december-wallpaper.mjs'
import {
    createSea,
    SEA_COLORS,
    SEA_ROW_COUNT,
    seaRowsAt,
} from '../src/features/preview/lib/computerSea'

// the sandbox's own script: what the desktop's wallpaper is drawn with

const settled = { rows: Array(SEA_ROW_COUNT).fill(1), drift: 0, time: 12.3 }

describe('the sea of the computer start screen', () => {
    for (const [width, height] of [
        [1024, 768],
        [1280, 904],
        [1104, 640],
    ]) {
        it(`settles on the desktop's own wallpaper, dot for dot, at ${width}x${height}`, () => {
            const sea = createSea({ width, height })
            const pixels = new Uint32Array(sea.width * sea.height)
            sea.draw(pixels, settled)
            const dots: Uint8Array = drawDots(sea.width, sea.height)
            const bytes = new Uint8Array(pixels.buffer)
            let different = 0
            for (let i = 0; i < pixels.length; i++) {
                for (let part = 0; part < 3; part++) {
                    if (bytes[i * 4 + part] !== dots[i * 3 + part]) different++
                }
            }
            expect(different).toBe(0)
        })
    }

    it('is an empty sky at level 0 and rises from the front row to the back one', () => {
        const sea = createSea({ width: 1024, height: 768 })
        const pixels = new Uint32Array(sea.width * sea.height)
        const topDot = (level: number) => {
            sea.draw(pixels, { rows: seaRowsAt(level), drift: 0, time: 0 })
            return pixels.findIndex((color) => color !== SEA_COLORS.sky)
        }
        expect(topDot(0)).toBe(-1)
        const tops = [0.3, 0.6, 1].map(topDot)
        expect(tops[0]).toBeGreaterThan(tops[1])
        expect(tops[1]).toBeGreaterThan(tops[2])
        expect(seaRowsAt(0.5)[0]).toBe(0)
        expect(seaRowsAt(0.5)[SEA_ROW_COUNT - 1]).toBe(1)
        expect(seaRowsAt(1)).toEqual(Array(SEA_ROW_COUNT).fill(1))
    })
})
