import { describe, expect, test } from 'bun:test'

import { FACE_TILES } from '../office/crewArt'

import { faceTile } from './faceMotion'

describe('faceTile', () => {
    test('waves while the mouse is on the person', () => {
        expect(faceTile(1, true, { x: 0, y: 0 })).toMatch(/^wave-/)
        expect(faceTile(1, true, null)).not.toBe(faceTile(1.22, true, null))
    })

    test('looks at the mouse', () => {
        expect(faceTile(1, false, { x: -1, y: 0 })).toBe('look-left')
        expect(faceTile(1, false, { x: 1, y: 1 })).toBe('look-down-right')
        expect(faceTile(1, false, { x: 0, y: 0 })).toBe('rest')
    })

    test('blinks, also while it looks at the mouse', () => {
        expect(faceTile(3.75, false, null)).toBe('blink')
        expect(faceTile(3.75, false, { x: 1, y: 0 })).toBe('blink')
    })

    test('on its own it breathes, looks around and smiles, only with pictures that exist', () => {
        const seen = new Set(Array.from({ length: 600 }, (_, i) => faceTile(i / 10, false, null)))
        for (const tile of ['rest', 'bob', 'look-left', 'look-right', 'smile'] as const)
            expect(seen.has(tile)).toBe(true)
        for (const tile of seen) expect(FACE_TILES).toContain(tile)
    })
})
