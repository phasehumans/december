import { describe, expect, it } from 'bun:test'

import { toolInputProgress } from '../../src/agent-loop'

describe('toolInputProgress (W1-A, M2-A)', () => {
    it('counts the lines of a file while its text comes in', () => {
        const input = '{"path":"src/a.ts","content":"one\\ntwo\\nthree'
        expect(toolInputProgress('write_file', 'src/a.ts', input)).toEqual({
            name: 'write_file',
            target: 'src/a.ts',
            lines: 3,
        })
        // an escaped backslash before an n is text, not a line break
        expect(toolInputProgress('write_file', null, '{"content":"a\\\\n b').lines).toBe(1)
    })

    it('gives no count before the content starts, or for an edit', () => {
        expect(toolInputProgress('write_file', 'src/a.ts', '{"path":"src/a.ts"')).toEqual({
            name: 'write_file',
            target: 'src/a.ts',
        })
        expect(toolInputProgress('edit_file', 'a.ts', '{"newText":"a\\nb"').lines).toBeUndefined()
    })
})
