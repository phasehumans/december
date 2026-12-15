import { describe, it, expect } from 'bun:test'

import {
    MEMORY_PROMPT_LIMIT,
    USER_MEMORIES_TOTAL_MAX_BYTES,
    buildMemorySection,
    utf8Bytes,
} from '../../src/agent-context'

describe('buildMemorySection', () => {
    it('puts the memories from the user first as instructions, then the notes with handles', () => {
        const text = buildMemorySection({
            userMemories: [
                'Write commit messages in lowercase.',
                '   ',
                '# Style\n- arrow functions\n',
            ],
            notes: [
                { handle: 'm1', content: 'prefers bun' },
                { handle: 'm2', content: 'two\nlines' },
            ],
        })
        expect(text.startsWith('# Memory\n\n## From the user\n')).toBe(true)
        expect(text).toContain('Follow them in every task.')
        expect(text).toContain('- Write commit messages in lowercase.')
        expect(text).toContain('# Style\n- arrow functions')
        expect(text).toContain('## Your notes')
        expect(text).toContain('- [m1] prefers bun')
        expect(text).toContain('- [m2] two lines')
        expect(text.indexOf('## From the user')).toBeLessThan(text.indexOf('## Your notes'))
        // the memories from the user have no handles
        expect(text).not.toContain('[m3]')
    })

    it('is empty with nothing to read', () => {
        expect(buildMemorySection({ userMemories: [], notes: [] })).toBe('')
        expect(buildMemorySection({ userMemories: ['  '], notes: [] })).toBe('')
    })

    it('leaves out a part with nothing in it', () => {
        const onlyUser = buildMemorySection({ userMemories: ['use bun'], notes: [] })
        expect(onlyUser).toContain('## From the user')
        expect(onlyUser).not.toContain('## Your notes')
        expect(onlyUser).not.toContain('memory tool')
        const onlyNotes = buildMemorySection({
            userMemories: [],
            notes: [{ handle: 'm1', content: 'x' }],
        })
        expect(onlyNotes).not.toContain('## From the user')
        expect(onlyNotes).toContain('## Your notes')
    })

    it('stops the memories from the user at the total limit', () => {
        const big = 'x\n'.repeat(8 * 1024)
        const text = buildMemorySection({ userMemories: [big, big, big], notes: [] })
        expect(utf8Bytes(text)).toBeLessThan(USER_MEMORIES_TOTAL_MAX_BYTES + 300)
        expect(utf8Bytes(text)).toBeGreaterThan(16 * 1024)
    })

    it('stops the notes at the limit and says how many did not fit', () => {
        const notes = Array.from({ length: 100 }, (_, i) => ({
            handle: `m${i + 1}`,
            content: 'x'.repeat(400),
        }))
        const text = buildMemorySection({ userMemories: [], notes })
        expect(text.length).toBeLessThan(MEMORY_PROMPT_LIMIT + 100)
        expect(text).toContain('- [m1] ')
        expect(text).not.toContain('- [m100] ')
        expect(text).toMatch(/\(\d+ older notes did not fit here\.\)$/)
    })
})
