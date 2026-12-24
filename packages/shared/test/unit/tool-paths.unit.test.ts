import { describe, expect, test } from 'bun:test'

import { findMatchingRule } from '../../src/permission-rules'
import { checkPathGuard, extractTargetPaths } from '../../src/permissions'
import { pathsLabel, readToolPaths } from '../../src/utils/tool-paths'

const read = (input: unknown) => ({ name: 'read_file', input })

describe('the files a tool call names (#698)', () => {
    test('one path, several, or both, in each shape a model sends', () => {
        expect(readToolPaths({ path: 'a' })).toEqual(['a'])
        expect(readToolPaths('{"file_path":"a"}')).toEqual(['a'])
        expect(readToolPaths({ paths: ['a', ' b ', 'a', 3] })).toEqual(['a', 'b'])
        expect(readToolPaths({ path: 'x', paths: ['a'] })).toEqual(['x', 'a'])
        expect(readToolPaths({ paths: '["a","b"]' })).toEqual(['a', 'b'])
        expect(readToolPaths({ paths: 'a' })).toEqual(['a'])
        expect(readToolPaths('not json')).toEqual([])
        expect(readToolPaths(undefined)).toEqual([])
    })

    test('a deny rule on one of the files blocks the call', () => {
        const rules = ['read_file: .env*']
        for (const input of [
            { paths: ['a.ts', '.env.local'] },
            JSON.stringify({ paths: ['a.ts', '.env.local'] }),
            { paths: '["a.ts",".env.local"]' },
            { path: '.env', paths: ['a.ts'] },
            { path: 'a.ts', paths: ['.env'] },
        ]) {
            expect(findMatchingRule(rules, read(input))).toBe(rules[0]!)
        }
        expect(findMatchingRule(rules, read({ paths: ['a.ts', 'b.ts'] }))).toBeUndefined()
    })

    test('an allow rule must cover every file', () => {
        const rules = ['read_file: src/*']
        const every = { everyTarget: true }
        expect(findMatchingRule(rules, read({ paths: ['src/a', 'src/b'] }), every)).toBe(rules[0]!)
        expect(findMatchingRule(rules, read({ paths: ['src/a', '.env'] }), every)).toBeUndefined()
        expect(findMatchingRule(['read_file'], read({ paths: ['a', 'b'] }), every)).toBe(
            'read_file'
        )
    })

    test('the path guard sees each file', () => {
        const paths = extractTargetPaths(read({ paths: ['a.ts', '/home/u/.ssh/id_rsa'] }))
        expect(paths.some((file) => checkPathGuard(file).isSystemBlocked)).toBe(true)
    })

    test('the label names the first file and how many more', () => {
        expect(pathsLabel(['a.ts', 'b.ts', 'c.ts'])).toBe('a.ts +2')
        expect(pathsLabel(['a.ts'])).toBe('a.ts')
        expect(pathsLabel([])).toBe('')
    })
})
