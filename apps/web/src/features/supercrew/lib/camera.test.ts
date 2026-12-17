import { describe, expect, it } from 'bun:test'

import { tourOffset } from './camera'

describe('office tour', () => {
    it('starts on the desks, visits both sides and comes back', () => {
        expect(tourOffset(0)).toBe(0)
        expect(tourOffset(7.9)).toBe(0)
        expect(tourOffset(15)).toBe(108)
        expect(tourOffset(28)).toBe(-115)
        expect(tourOffset(38)).toBe(0)
        expect(tourOffset(55)).toBe(108)
    })
})
