import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { FileGuard, readFileCommands } from '../../src/utils/file-guard'

describe('FileGuard (#700)', () => {
    let dir: string
    let guard: FileGuard
    let turn = { id: 1, text: 'refactor the parser' }
    let calls = 0

    const file = (name: string) => path.join(dir, name)
    const write = (name: string, text: string) => fs.writeFileSync(file(name), text)
    /** a call of December: `change` is what the tool does when it runs */
    const call = (name: string, input: object, change?: () => void) => {
        const toolCall = { id: `c${++calls}`, name, input: JSON.stringify(input) }
        const reason = guard.before(toolCall, turn)
        if (reason) return reason
        change?.()
        guard.after(toolCall)
        return undefined
    }
    const bash = (command: string, change?: () => void) => call('bash', { command }, change)

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-guard-')))
        fs.mkdirSync(file('src'))
        write('src/a.ts', 'one')
        write('b.ts', 'one')
        guard = new FileGuard(() => dir)
        turn = { id: 1, text: 'refactor the parser' }
        call('read_file', { paths: ['src/a.ts', 'b.ts'] })
    })
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

    test('its own edits, and its own commands that change files, are fine', () => {
        expect(call('edit_file', { path: 'src/a.ts' }, () => write('src/a.ts', 'two'))).toBe(
            undefined
        )
        expect(bash('bun run format', () => write('src/a.ts', 'two!'))).toBe(undefined)
        expect(call('edit_file', { path: 'src/a.ts' })).toBe(undefined)
        expect(bash('rm b.ts', () => fs.rmSync(file('b.ts')))).toBe(undefined)
        expect(bash('git checkout HEAD -- b.ts', () => write('b.ts', 'one'))).toBe(undefined)
    })

    test('an edit of a file someone else changed waits for a new read', () => {
        write('src/a.ts', 'theirs')
        const reason = call('edit_file', { path: 'src/a.ts' })
        expect(reason).toContain(path.join('src', 'a.ts'))
        expect(reason).toContain('Read it again')
        expect(call('write_file', { path: 'src/a.ts' })).toBeDefined()
        call('read_file', { path: 'src/a.ts' })
        expect(call('edit_file', { path: 'src/a.ts' })).toBe(undefined)
    })

    test('a file someone else moved away is not brought back, on each try', () => {
        fs.renameSync(file('src/a.ts'), file('src/moved.ts'))
        for (const command of [
            'git checkout HEAD -- src/a.ts',
            'git restore src',
            'cd src && git checkout -- a.ts',
            'git reset --hard',
            'bun test; git checkout .',
        ]) {
            expect(bash(command)).toContain('Do not bring it back')
        }
        expect(call('write_file', { path: 'src/a.ts' })).toContain('Do not bring it back')
        // other work goes on, and does not hide their change
        expect(bash('bun test')).toBe(undefined)
        expect(bash('git checkout HEAD -- src/a.ts')).toBeDefined()
        expect(bash('git checkout HEAD -- b.ts')).toBe(undefined)
    })

    test('the user can want it: a file they name, or an answer after the stop', () => {
        fs.rmSync(file('b.ts'))
        fs.rmSync(file('src/a.ts'))
        turn = { id: 2, text: 'bring back b.ts please' }
        expect(bash('git checkout HEAD -- b.ts', () => write('b.ts', 'one'))).toBe(undefined)
        expect(call('edit_file', { path: 'b.ts' })).toBe(undefined)
        expect(bash('git checkout HEAD -- src/a.ts')).toBeDefined()
        turn = { id: 3, text: 'yes, restore it' }
        expect(bash('git checkout HEAD -- src/a.ts')).toBe(undefined)
    })

    test('deletes only when the file is as December knows it', () => {
        expect(bash('rm -f b.ts', () => {})).toBe(undefined)
        write('b.ts', 'theirs')
        expect(bash('rm b.ts')).toContain('b.ts changed')
        fs.rmSync(file('b.ts'))
        expect(bash('rm -f b.ts')).toBe(undefined)
    })

    test('reset forgets everything (/rewind)', () => {
        write('b.ts', 'rewound')
        guard.reset()
        expect(call('edit_file', { path: 'b.ts' })).toBe(undefined)
    })

    test('readFileCommands finds the paths', () => {
        const at = (command: string) =>
            readFileCommands(command, dir).map(({ kind, targets }) => [
                kind,
                ...targets.map((target) => path.relative(dir, target)),
            ])
        expect(at('git -C src restore --source HEAD~1 "a b.ts"')).toEqual([
            ['restore', path.join('src', 'HEAD~1'), path.join('src', 'a b.ts')],
        ])
        expect(at('git restore --staged b.ts && git status && echo rm')).toEqual([])
        expect(at('rm -rf src/*.ts')).toEqual([['delete', 'src']])
        expect(at('git rm b.ts')).toEqual([['delete', 'b.ts']])
    })
})
