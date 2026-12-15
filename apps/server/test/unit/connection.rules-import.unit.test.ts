import { describe, it, expect } from 'bun:test'

import { saveMcpServerSchema } from '../../src/modules/connection/connection.schema'
import { toFoundRule, toPreviewRule } from '../../src/modules/connection/connection.utils'

// a rule file of a repository becomes a memory from the user: no name of its own (M1, M10)
describe('toFoundRule', () => {
    it('imports a file with text, trimmed, shown by its path', () => {
        expect(toFoundRule('AGENTS.md', { size: 9, content: '  use bun\n' })).toEqual({
            path: 'AGENTS.md',
            name: 'AGENTS.md',
            body: 'use bun',
            importable: true,
        })
    })

    it('refuses a file that is too large, empty or unreadable', () => {
        expect(toFoundRule('AGENTS.md', { size: 99_999, content: null }).reason).toBe(
            'The file is larger than 16 KiB.'
        )
        expect(toFoundRule('AGENTS.md', { size: 3, content: 'é'.repeat(8193) }).reason).toBe(
            'The file is larger than 16 KiB.'
        )
        expect(toFoundRule('AGENTS.md', { size: 1, content: ' ' }).reason).toBe(
            'The file is empty.'
        )
        expect(toFoundRule('AGENTS.md', null).reason).toBe('The file could not be read.')
    })

    it('keeps the text out of the preview row', () => {
        const row = toPreviewRule(toFoundRule('AGENTS.md', { size: 7, content: 'use bun' }), true)
        expect(row).toEqual({
            path: 'AGENTS.md',
            name: 'AGENTS.md',
            exists: true,
            importable: true,
        })
    })
})

describe('saveMcpServerSchema headers', () => {
    const base = { name: 'x', url: 'https://mcp.example.com', auth: 'header' }
    it('refuses hop-by-hop and proxy headers', () => {
        for (const key of ['Host', 'Connection', 'Upgrade', 'Proxy-Authorization', 'TE']) {
            expect(
                saveMcpServerSchema.safeParse({ ...base, headers: [{ key, value: 'v' }] }).success
            ).toBe(false)
        }
    })

    it('takes a normal sign-in header', () => {
        expect(
            saveMcpServerSchema.safeParse({
                ...base,
                headers: [{ key: 'Authorization', value: 'Bearer abc' }],
            }).success
        ).toBe(true)
    })

    it('refuses control characters in a value', () => {
        expect(
            saveMcpServerSchema.safeParse({
                ...base,
                headers: [{ key: 'Authorization', value: 'a\nb' }],
            }).success
        ).toBe(false)
    })
})
