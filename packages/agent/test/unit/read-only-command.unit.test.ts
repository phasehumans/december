import { describe, expect, it } from 'bun:test'

import { isReadOnlyBashCall, isReadOnlyCommand } from '../../src/utils/read-only-command'

describe('isReadOnlyCommand (F6)', () => {
    it.each([
        'rg -n "useState" src',
        "rg 'a > b' src | head -20",
        'cd /workspace && git log --oneline -5',
        'git status --short; ls -la',
        'ls missing 2>/dev/null || echo none',
        "find . -name '*.ts' | wc -l",
        'git grep -nE --untracked "a|b[0-9]" -- src',
        "grep -rnE 'a|b' src",
        "sed -n '10,40p' src/a.ts",
        'cat package.json 2>&1 | jq .scripts',
    ])('yes: %s', (command) => {
        expect(isReadOnlyCommand(command)).toBe(true)
    })

    it.each([
        '',
        'npm test',
        'echo hi > a.txt',
        'echo hi >> a.txt',
        'cat $(rm a)',
        'cat `rm a`',
        'echo "$(rm a)"',
        'ls & rm a',
        'ls\nrm a',
        'ls && rm a',
        "find . -name x '-delete'",
        'find . -exec rm {} +',
        "sed -n 'w out' a",
        "sed -i 's/a/b/' a",
        'rg --pre ./run.sh x',
        'git checkout main',
        'git branch -D x',
        'git -c core.pager=x log',
        'git diff --output=a.txt',
        'git grep -Ovim x',
        // a bundle or a start of a long option that git and gnu tail accept
        'git grep -iOtouch foo',
        'git diff --outp=a.txt',
        'git log --out=x',
        'tail --fo log',
        'tail -nf log',
        'tail -f log',
        'A=1 ls',
        'xargs rm',
        'ls "unclosed',
    ])('no: %s', (command) => {
        expect(isReadOnlyCommand(command)).toBe(false)
    })

    it('reads the input as the model sent it', () => {
        expect(isReadOnlyBashCall('{"command":"ls"}')).toBe(true)
        expect(isReadOnlyBashCall({ command: 'ls', run_in_background: true })).toBe(false)
        expect(isReadOnlyBashCall('{"command":"l')).toBe(false)
    })
})
