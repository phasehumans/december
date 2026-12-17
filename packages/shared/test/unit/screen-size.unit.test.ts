import { describe, expect, it } from 'bun:test'

import {
    agentScreenSize,
    isAllowedScreenSize,
    parseOsRelease,
    parseScreenMachineState,
    SCREEN_SIZE_LIMITS,
    parseScreenSize,
    parseScreenSizeLine,
    parseScreenSizeState,
    toRealScreenPoint,
    toShownScreenPoint,
} from '../../src/screen'

// SZ1-C: any screen size, saved with who set it
describe('screen sizes', () => {
    it('allows multiples of 8 within 800-1600 x 500-1200 (ZM1-C)', () => {
        expect(SCREEN_SIZE_LIMITS).toEqual({
            minWidth: 800,
            maxWidth: 1600,
            minHeight: 500,
            maxHeight: 1200,
            step: 8,
        })
        // the smallest size; 500 is not a multiple of 8, so the first height is 504
        expect(isAllowedScreenSize(800, 504)).toBe(true)
        expect(isAllowedScreenSize(800, 500)).toBe(false)
        expect(isAllowedScreenSize(824, 648)).toBe(true)
        expect(isAllowedScreenSize(792, 600)).toBe(false)
        expect(isAllowedScreenSize(800, 496)).toBe(false)
        expect(isAllowedScreenSize(1024, 640)).toBe(true)
        expect(isAllowedScreenSize(1600, 1200)).toBe(true)
        expect(isAllowedScreenSize(1280, 880)).toBe(true)
        expect(isAllowedScreenSize(1016, 768)).toBe(true)
        expect(isAllowedScreenSize(1608, 768)).toBe(false)
        expect(isAllowedScreenSize(1280, 632)).toBe(true)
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

// LB1-E: the name of the system comes from the computer's own /etc/os-release
describe('machine facts', () => {
    it('reads PRETTY_NAME and ID of an Ubuntu and a Debian os-release', () => {
        const ubuntu = [
            'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
            'NAME="Ubuntu"',
            'VERSION_ID="24.04"',
            'VERSION="24.04.1 LTS (Noble Numbat)"',
            'VERSION_CODENAME=noble',
            'ID=ubuntu',
            'ID_LIKE=debian',
        ].join('\n')
        expect(parseOsRelease(ubuntu)).toEqual({ os: 'Ubuntu 24.04.1 LTS', osId: 'ubuntu' })
        const debian = [
            'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"',
            'NAME="Debian GNU/Linux"',
            'VERSION_ID="12"',
            'ID=debian',
        ].join('\r\n')
        expect(parseOsRelease(debian)).toEqual({
            os: 'Debian GNU/Linux 12 (bookworm)',
            osId: 'debian',
        })
    })

    it('ID is the ID line, never ID_LIKE or VERSION_ID; quotes come off', () => {
        expect(
            parseOsRelease("VERSION_ID=12\nID_LIKE=debian\nID='alpine'\nPRETTY_NAME='Alpine v3'")
        ).toEqual({ os: 'Alpine v3', osId: 'alpine' })
        expect(parseOsRelease('PRETTY_NAME="A \\"quoted\\" name"')).toEqual({
            os: 'A "quoted" name',
            osId: null,
        })
    })

    it('what is not there is null: no guess', () => {
        expect(parseOsRelease('')).toEqual({ os: null, osId: null })
        expect(parseOsRelease(null)).toEqual({ os: null, osId: null })
        expect(parseOsRelease('NAME="Ubuntu"\nVERSION_ID="24.04"')).toEqual({
            os: null,
            osId: null,
        })
        expect(parseOsRelease('PRETTY_NAME=""\nID=')).toEqual({ os: null, osId: null })
        // an ID that is not a plain lower-case word is not shown
        expect(parseOsRelease('ID="Not An Id"').osId).toBeNull()
        expect(parseOsRelease(`PRETTY_NAME="${'x'.repeat(200)}"`).os).toBeNull()
    })

    it('reads the saved facts; a broken part is null, a broken value is no facts', () => {
        expect(
            parseScreenMachineState(
                JSON.stringify({
                    sandboxId: 'sbx',
                    os: 'Ubuntu 24.04.1 LTS',
                    osId: 'ubuntu',
                    cpuCount: 2,
                    memoryMb: 981,
                    at: 7,
                })
            )
        ).toEqual({
            sandboxId: 'sbx',
            os: 'Ubuntu 24.04.1 LTS',
            osId: 'ubuntu',
            cpuCount: 2,
            memoryMb: 981,
            at: 7,
        })
        expect(
            parseScreenMachineState(
                JSON.stringify({ sandboxId: 'sbx', os: 5, cpuCount: 0, memoryMb: 1.5 })
            )
        ).toEqual({ sandboxId: 'sbx', os: null, osId: null, cpuCount: null, memoryMb: null, at: 0 })
        expect(parseScreenMachineState(JSON.stringify({ os: 'Ubuntu' }))).toBeNull()
        expect(parseScreenMachineState('{')).toBeNull()
        expect(parseScreenMachineState(null)).toBeNull()
    })
})
