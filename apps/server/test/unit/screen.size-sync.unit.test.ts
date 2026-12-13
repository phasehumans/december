import { describe, expect, it } from 'bun:test'

import {
    READ_SCREEN_SIZE_SCRIPT,
    parseScreenSizeOutput,
} from '../../src/modules/screen/screen.utils'

// SZ1-C: the give back reads the real size of the screen (L's reset to 1024x768 is gone)
describe('parseScreenSizeOutput', () => {
    it('reads the size and who set it', () => {
        expect(parseScreenSizeOutput('DECEMBER_SCREEN_SIZE:1280x880 tab 1765630000000\n')).toEqual({
            width: 1280,
            height: 880,
            source: 'tab',
        })
        expect(parseScreenSizeOutput('noise\nDECEMBER_SCREEN_SIZE:1600x1000 user\n')).toEqual({
            width: 1600,
            height: 1000,
            source: 'user',
        })
    })

    it("a size with no source (an older desktop) is the user's", () => {
        expect(parseScreenSizeOutput('DECEMBER_SCREEN_SIZE:1024x768\n')).toEqual({
            width: 1024,
            height: 768,
            source: 'user',
        })
    })

    it('off, nothing, or a size outside the limits is no size', () => {
        expect(parseScreenSizeOutput('DECEMBER_SCREEN_SIZE:off\n')).toBeNull()
        expect(parseScreenSizeOutput('')).toBeNull()
        expect(parseScreenSizeOutput('DECEMBER_SCREEN_SIZE:800x600 user')).toBeNull()
        expect(parseScreenSizeOutput('DECEMBER_SCREEN_SIZE:1281x800 user')).toBeNull()
        expect(parseScreenSizeOutput('mock-stdout for: december-screen')).toBeNull()
    })

    it('the script checks the screen first and never changes the size', () => {
        const lines = READ_SCREEN_SIZE_SCRIPT.split('\n')
        expect(lines[0]).toContain('december-screen status')
        expect(lines[1]).toContain('december-screen size 2>/dev/null')
        expect(lines[2]).toContain('xdotool getdisplaygeometry')
        expect(READ_SCREEN_SIZE_SCRIPT).not.toMatch(/size \d{3,4}x/)
    })
})
