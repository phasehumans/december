import { describe, expect, test } from 'bun:test'

import { findMatchingRule, getPermissionTarget, matchesRule } from '../../src/permission-rules'
import { extractTargetPaths } from '../../src/permissions'

describe('permission rules (Unit)', () => {
    test('a typed $NAME has a target with the name, the field and the site (#706)', () => {
        const call = (input: Record<string, unknown>) => ({
            name: 'browser_action',
            input: JSON.stringify({ action: 'type', selector: '#pw', ...input }),
        })
        expect(getPermissionTarget(call({ text: '$TEST_LOGIN_PASSWORD' }))).toBe(
            'browser_action: type $TEST_LOGIN_PASSWORD into #pw'
        )
        expect(
            getPermissionTarget(call({ text: '${APP_PW}', page: 'http://localhost:3000' }))
        ).toBe('browser_action: type $APP_PW into #pw on http://localhost:3000')
        expect(getPermissionTarget(call({ text: '$5' }))).toBe('browser_action')
        // an allow rule for the tool does not cover it by its target, a deny rule still does
        const typed = call({ text: '$APP_PW' })
        expect(findMatchingRule(['browser_action'], typed)).toBe('browser_action')
        expect(matchesRule('browser_action', getPermissionTarget(typed))).toBe(false)
    })

    test('the target of a file tool is "<tool>: <path>" for every name the tools accept', () => {
        // read_file, edit_file and write_file take path, filePath, file_path and file
        for (const key of ['path', 'filePath', 'file_path', 'file', 'TargetFile', 'AbsolutePath']) {
            expect(
                getPermissionTarget({ name: 'edit_file', input: { [key]: 'src/secret.ts' } })
            ).toBe('edit_file: src/secret.ts')
        }
    })

    test('a deny rule on a file matches whichever path name the model sent', () => {
        const deny = ['edit_file: src/secret.ts', 'read_file: config/*']
        for (const key of ['path', 'filePath', 'file_path', 'file']) {
            expect(
                findMatchingRule(deny, { name: 'edit_file', input: { [key]: 'src/secret.ts' } })
            ).toBe('edit_file: src/secret.ts')
            expect(
                findMatchingRule(deny, { name: 'read_file', input: { [key]: 'config/keys.json' } })
            ).toBe('read_file: config/*')
        }
        // another file is not covered
        expect(
            findMatchingRule(deny, { name: 'edit_file', input: { file_path: 'src/open.ts' } })
        ).toBeUndefined()
    })

    test('the input is read when it is still a JSON string, as the agent loop sends it', () => {
        const call = { name: 'edit_file', input: JSON.stringify({ file_path: 'src/secret.ts' }) }
        expect(getPermissionTarget(call)).toBe('edit_file: src/secret.ts')
        expect(findMatchingRule(['edit_file: src/*'], call)).toBe('edit_file: src/*')

        const shell = { name: 'bash', input: JSON.stringify({ command: 'git push origin main' }) }
        expect(getPermissionTarget(shell)).toBe('git push origin main')
        expect(findMatchingRule(['git push*'], shell)).toBe('git push*')
    })

    test('a bare shell tool name allows nothing, but may deny everything', () => {
        const shell = { name: 'bash', input: { command: 'ls' } }
        expect(findMatchingRule(['bash'], shell)).toBeUndefined()
        expect(findMatchingRule(['bash'], shell, { allowBareShellName: true })).toBe('bash')
    })

    test('matchesRule: exact, or a prefix that ends in *', () => {
        expect(matchesRule('bun test', 'bun test')).toBe(true)
        expect(matchesRule('bun test*', 'bun test test/unit')).toBe(true)
        expect(matchesRule('bun test', 'bun test test/unit')).toBe(false)
        expect(matchesRule('', 'bun test')).toBe(false)
    })

    test('extractTargetPaths reads the file_path name too', () => {
        expect(extractTargetPaths({ name: 'read_file', input: { file_path: '.env' } })).toEqual([
            '.env',
        ])
    })
})
