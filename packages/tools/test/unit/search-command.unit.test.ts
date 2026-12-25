import { describe, expect, test } from 'bun:test'

import { BashTool } from '../../src/bash'
import { isSearchWithNoMatch } from '../../src/search-command'
import { createMockContext } from '../mock-context'

describe('a search with no match (#697)', () => {
    test.each([
        'rg foo',
        'git grep -n --untracked "foo\\.bar" -- src',
        'git grep -nE --untracked "truncate|BASH_[0-9]+" -- packages/tools',
        "grep -rnE '(foo|bar)[0-9]+' src",
        'git -C packages --no-pager grep foo',
        'grep -rn "a|b" src | head -5',
        'cat a.txt | grep foo',
        'cd packages && rg "price: \\$5"',
        "rg 'foo(' src 2>/dev/null",
        'find . -name x 2>/dev/null | grep y',
        '/usr/bin/grep -q foo a.txt',
        'rg foo\nrg bar',
    ])('%s', (command) => {
        expect(isSearchWithNoMatch(command, 1, '')).toBe(true)
    })

    test.each([
        'bun test',
        'false',
        'git diff --quiet',
        'rg foo && bun test',
        'test -f x && rg foo',
        // cd failed and its error is hidden
        'cd missing 2>/dev/null && rg foo',
        'rg "$(cat pattern)"',
        'rg foo > out.txt',
        'rg "foo',
    ])('still a failure: %s', (command) => {
        expect(isSearchWithNoMatch(command, 1, '')).toBe(false)
    })

    test('exit code 2, or any output, is still a failure', () => {
        expect(isSearchWithNoMatch('rg foo', 2, '')).toBe(false)
        expect(isSearchWithNoMatch('rg foo', 1, 'rg: bad option')).toBe(false)
        expect(isSearchWithNoMatch('rg foo', null, '')).toBe(false)
    })

    test('the bash tool says it in words', async () => {
        const context = createMockContext()
        context.operations.bash.exec = async () => ({ exitCode: 1, output: '' })
        expect(await BashTool.execute({ command: 'rg foo' }, context)).toBe('No matches found.')
    })
})
