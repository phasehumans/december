import { describe, it, expect } from 'bun:test'

import { SANDBOX_OWN_PORTS, readSavedPreviewPort } from '../../src/screen'

describe('readSavedPreviewPort', () => {
    it('reads the app port, its other ports and the link', () => {
        const raw = JSON.stringify({ port: 3000, ports: [3000, 5173], previewUrl: 'https://x/' })
        expect(readSavedPreviewPort(raw)).toEqual({
            port: 3000,
            ports: [3000, 5173],
            previewUrl: 'https://x/',
        })
    })

    it("drops a port of the sandbox itself, with its link (E2B's 49983 gave a 401 page)", () => {
        const raw = JSON.stringify({
            port: 49983,
            ports: [49983],
            previewUrl: 'https://49983-sbx.e2b.app',
        })
        expect(readSavedPreviewPort(raw)).toEqual({ port: null, ports: [], previewUrl: null })
    })

    it('keeps the app ports and drops the sandbox ports from the list', () => {
        const raw = JSON.stringify({ port: 5173, ports: [5173, 9222, 6080, 5900], previewUrl: 'u' })
        expect(readSavedPreviewPort(raw).ports).toEqual([5173])
    })

    it('treats nothing saved or a broken value as no port', () => {
        for (const raw of [null, undefined, '', '{not json', '{"port":"3000"}']) {
            expect(readSavedPreviewPort(raw)).toEqual({ port: null, ports: [], previewUrl: null })
        }
    })

    it('lists the screen, Chromium and envd ports', () => {
        expect([...SANDBOX_OWN_PORTS].sort((a, b) => a - b)).toEqual([5900, 6080, 9222, 49983])
    })
})
