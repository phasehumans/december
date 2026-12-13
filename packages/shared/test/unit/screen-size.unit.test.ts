import { describe, expect, it } from 'bun:test'

import {
    agentScreenSize,
    isAllowedScreenSize,
    parseScreenSize,
    parseScreenSizeLine,
    parseScreenSizeState,
    toRealScreenPoint,
    toShownScreenPoint,
} from '../../src/screen'

// SZ1-C: any screen size, saved with who set it
describe('screen sizes', () => {
    it('allows multiples of 8 within 1024-1600 x 640-1200', () => {
        expect(isAllowedScreenSize(1024, 640)).toBe(true)
        expect(isAllowedScreenSize(1600, 1200)).toBe(true)
        expect(isAllowedScreenSize(1280, 880)).toBe(true)
        expect(isAllowedScreenSize(1016, 768)).toBe(false)
        expect(isAllowedScreenSize(1608, 768)).toBe(false)
        expect(isAllowedScreenSize(1280, 632)).toBe(false)
        expect(isAllowedScreenSize(1280, 1208)).toBe(false)
        expect(isAllowedScreenSize(1284, 800)).toBe(false)
        expect(isAllowedScreenSize('1280', 800)).toBe(false)
    })

    it('reads the saved size, and the older { size } as a pick', () => {
        expect(
            parseScreenSizeState(JSON.stringify({ width: 1280, height: 880, source: 'tab', at: 5 }))
        ).toEqual({ width: 1280, height: 880, source: 'tab', at: 5 })
        expect(parseScreenSizeState(JSON.stringify({ size: '1280x800', at: 2 }))).toEqual({
            width: 1280,
            height: 800,
            source: 'user',
            at: 2,
        })
        expect(parseScreenSizeState(JSON.stringify({ width: 4000, height: 800 }))).toBeNull()
        expect(parseScreenSizeState('{')).toBeNull()
        expect(parseScreenSize(null)).toEqual({ width: 1024, height: 768 })
    })

    it('reads the size file line', () => {
        expect(parseScreenSizeLine('1600x1000 tab 1765630000000')).toEqual({
            width: 1600,
            height: 1000,
            source: 'tab',
        })
        expect(parseScreenSizeLine('1600x1000')).toEqual({
            width: 1600,
            height: 1000,
            source: 'user',
        })
        expect(parseScreenSizeLine('off')).toBeNull()
    })

    it('maps points between the agent picture and the screen', () => {
        const real = { width: 1280, height: 880 }
        const shown = agentScreenSize(real)
        expect(shown).toEqual({ width: 1164, height: 800 })
        expect(toRealScreenPoint({ x: 582, y: 400 }, real, shown)).toEqual({ x: 640, y: 440 })
        expect(toRealScreenPoint({ x: 1163, y: 799 }, real, shown)).toEqual({ x: 1279, y: 879 })
        expect(toShownScreenPoint({ x: 640, y: 440 }, real, shown)).toEqual({ x: 582, y: 400 })
    })
})
