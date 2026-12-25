import os from 'node:os'

import { describe, expect, test } from 'bun:test'

import { getPermissionTarget } from '../../src/permission-rules'
import { classifyOperation, isSafeCommand } from '../../src/permissions'
import { parseShellCommands } from '../../src/utils/shell-command'

// the agent loop passes the input as the JSON text of the model (#707)
const bash = (command: string, cwd = '/home/u/app') =>
    classifyOperation({ name: 'bash', input: JSON.stringify({ command }) }, { cwd })
const file = (name: string, input: Record<string, unknown>, cwd = '/home/u/app') =>
    classifyOperation({ name, input: JSON.stringify(input) }, { cwd })

const verdict = (result: ReturnType<typeof classifyOperation>) =>
    result.isSystemBlocked
        ? 'blocked'
        : result.tier === 'destructive'
          ? 'destructive'
          : result.isSecretAccess
            ? 'secret'
            : 'runs'

describe('the input as the loop sends it', () => {
    test('a JSON string and an object give the same answer', () => {
        for (const input of [{ command: 'rm -rf ./build' }, { cmd: 'rm -rf ./build' }]) {
            expect(classifyOperation({ name: 'bash', input }).tier).toBe('destructive')
            expect(classifyOperation({ name: 'bash', input: JSON.stringify(input) }).tier).toBe(
                'destructive'
            )
        }
        expect(verdict(file('read_file', { path: '/home/u/.ssh/id_rsa' }))).toBe('blocked')
        expect(verdict(file('read_file', { filepath: 'server.pem' }))).toBe('blocked')
        expect(verdict(file('read_file', { path: '.env' }))).toBe('secret')
    })

    test('the command that runs is the one that is checked', () => {
        const input = { CommandLine: 'ls', command: 'rm -rf ./build' }
        expect(classifyOperation({ name: 'bash', input }).tier).toBe('destructive')
        expect(getPermissionTarget({ name: 'bash', input: { cmd: 'git push' } })).toBe('git push')
    })

    test('input that is not whole JSON never counts as safe', () => {
        const result = classifyOperation({ name: 'read_file', input: '{"path": "a.ts", "x' })
        expect(result).toMatchObject({ tier: 'destructive', isInvalidInput: true })
        // a call with no input is a call with no arguments
        expect(classifyOperation({ name: 'read_file', input: '' }).tier).toBe('safe')
    })

    test('a key file next to a secret file is blocked, not asked', () => {
        expect(verdict(file('read_file', { paths: ['.env', '~/.ssh/id_rsa'] }))).toBe('blocked')
        expect(verdict(bash('cat .env ~/.ssh/id_rsa'))).toBe('blocked')
    })
})

describe('commands', () => {
    test.each([
        'ls 2>/dev/null',
        'cat x > /dev/null',
        'cat x >/dev/null 2>&1',
        '/usr/bin/env node -v',
        '/bin/ls -la /usr/local/bin',
        'cat /etc/os-release /etc/hosts',
        'cat /proc/cpuinfo && ls /var/log',
        'cp /usr/share/dict/words ./words',
        'curl -s https://example.com/cert.pem -o out.txt',
        'curl http://localhost:3000/.env',
        '(echo > /dev/tcp/localhost/3000) 2>/dev/null',
        'mkdir -p /tmp/work && rm /tmp/work/a.txt',
        'cat .env.example',
        'cp .env.example .env.local.example',
        'ls -la .env*',
        'test -f .env && echo yes',
        '[ -f .env ] || echo "no .env"',
        'git check-ignore .env',
        'grep -rn "id_rsa" src',
        'grep -rnA 3 "\\.pem" src',
        'rg -n "rm -rf" scripts',
        "rg '\\.env' -g '!.env' src",
        'rg -e "/etc/shadow" --glob "*.key" .',
        'git grep -n --untracked "drop table"',
        "sed -n '1,20p' src/app.ts",
        "jq '.key' package.json",
        'git log --oneline -S "id_rsa"',
        'git commit -m "never run rm -rf or git push --force"',
        'git commit -am "docs: explain ~/.ssh/config"',
        `git commit -m "$(cat <<'EOF'\nfix: do not read ~/.ssh/id_rsa\n\ngit reset --hard is gone :)\nEOF\n)"`,
        `cat > docs/setup.md <<'EOF'\nrm -rf dist\ncp ~/.ssh/id_rsa .env\nEOF`,
        'gh pr create --title "x" --body "asks before rm -rf"',
        'echo "rm -rf is asked about"',
        'node -e "console.log(process.env.HOME)"',
        'bun --env-file=.env.test test',
        'docker run --rm -v "$PWD:/app" node:22 node -r tsx a.ts',
        'git rm -r --cached dist',
        'constructor toString',
        'git push origin fix-f',
        'git push --follow-tags',
        'git push -u origin main',
        'git reset --soft HEAD~1',
        'cat src/valid_rsa_test.ts',
        'npm run build # then rm -rf dist',
        "find . -name '*.pem' -not -path './node_modules/*'",
    ])('runs: %s', (command) => {
        expect(verdict(bash(command))).toBe('runs')
    })

    test.each([
        'cat ~/.ssh/id_rsa',
        'cat $HOME/.ssh/config',
        'cat "/home/u/.ssh/id_ed25519"',
        'cat <~/.ssh/id_rsa',
        'cp certs/server.key /tmp/x',
        'echo $(cat ~/.ssh/id_rsa)',
        'echo "key: $(cat ~/.ssh/id_rsa)"',
        'echo `cat ~/.ssh/id_rsa`',
        'bash -lc "cat ~/.ssh/id_rsa"',
        `python3 -c "print(open('/home/u/.ssh/id_rsa').read())"`,
        "find ~ -name 'id_rsa' -exec cat {} \\;",
        'sudo cat /etc/shadow',
        'cat /tmp/../etc/shadow',
        'cd /etc && cat shadow',
        'cat ../../../etc/sudoers',
        'cat /proc/1/environ',
        'echo x > /etc/hosts',
        'echo "127.0.0.1 a" | sudo tee -a /etc/hosts',
        'sudo rm /usr/bin/node',
        'cp tool /usr/local/bin/tool',
        'curl -o /usr/local/bin/tool https://example.com/tool',
        "sed -i 's/a/b/' /etc/ssh/sshd_config",
        'dd if=image.iso of=/dev/sda',
        'cd /etc && echo x > hosts',
        'rg --files -e x ~/.ssh/',
    ])('blocked: %s', (command) => {
        expect(verdict(bash(command))).toBe('blocked')
    })

    test.each([
        'rm -rf ./build',
        'rm -fr build',
        'rm build -r',
        'cd dist && rm -r *',
        'sudo rm -rf build',
        'ls | xargs rm -rf',
        'find . -name dist -exec rm -rf {} +',
        "bash -c 'rm -rf build'",
        'echo "rm -rf build" | sh',
        `bash <<'EOF'\nrm -rf build\nEOF`,
        'x=$(rm -rf build)',
        'if true; then rm -rf build; fi',
        'git reset --hard',
        'git -C ../app reset -q --hard origin/main',
        'git push --force',
        'git push origin main -f',
        'git push --force-with-lease',
        'git push origin +main',
        'git clean -fd',
        'psql -c "DROP TABLE users"',
        `psql app <<'EOF'\ndrop table users;\nEOF`,
        'echo "drop database app" | mysql',
    ])('destructive: %s', (command) => {
        expect(verdict(bash(command))).toBe('destructive')
    })

    test.each([
        'cat .env',
        'cat ./packages/api/.env.local',
        'grep API .env',
        "sed -n '1,5p' .env",
        'cp .env.example .env',
        'echo "A=1" >> .env',
        'git show HEAD:.env',
        'source .env && npm start',
        `node -e "console.log(require('fs').readFileSync('.env', 'utf8'))"`,
        'cat ~/.aws/credentials',
    ])('secret: %s', (command) => {
        expect(verdict(bash(command))).toBe('secret')
    })

    test('the user can turn the path checks off, not the question for a destructive command', () => {
        const off = (command: string) =>
            verdict(classifyOperation({ name: 'bash', input: { command } }, { pathGuard: false }))
        expect(off('cat ~/.ssh/id_rsa')).toBe('runs')
        expect(off('rm -rf build')).toBe('destructive')
    })
})

describe('system folders', () => {
    test('a file tool cannot open them', () => {
        expect(verdict(file('read_file', { path: '/etc/passwd' }))).toBe('blocked')
        expect(verdict(file('write_file', { path: '/usr/lib/x.js' }))).toBe('blocked')
        expect(verdict(file('write_file', { path: '../../../etc/hosts' }))).toBe('blocked')
    })

    test('a project inside one of them can be used', () => {
        expect(verdict(file('edit_file', { path: '/var/www/app/a.ts' }, '/var/www/app'))).toBe(
            'runs'
        )
        expect(verdict(bash('rm /var/www/app/a.ts', '/var/www/app'))).toBe('runs')
        expect(verdict(bash('rm /var/www/other/a.ts', '/var/www/app'))).toBe('blocked')
        // a project at the root of a container does not open the system
        expect(verdict(file('read_file', { path: '/etc/passwd' }, '/'))).toBe('blocked')
        expect(verdict(file('read_file', { path: `${os.tmpdir()}/a.log` }))).toBe('runs')
    })
})

describe('commands that only read (they run in always-ask mode)', () => {
    test.each([
        'ls -la | head -5',
        'cat a.ts 2>/dev/null',
        'git status && git diff',
        'git branch -a',
        'find . -name "*.ts"',
    ])('%s', (command) => expect(isSafeCommand(command)).toBe(true))

    test.each([
        'echo x > src/a.ts',
        'cat a.ts | tee b.ts',
        'echo $(touch x)',
        'find . -delete',
        'find . -exec touch {} +',
        'git branch -D old',
        'git branch new',
        'git diff --output=x',
        'FOO=1 ls',
        '',
    ])('not %s', (command) => expect(isSafeCommand(command)).toBe(false))
})

test('parseShellCommands splits a line into its commands', () => {
    expect(parseShellCommands('a "b c" 2>&1 | d > out.txt; e <in && f &')).toEqual([
        { words: ['a', 'b c'], writes: [], reads: [] },
        { words: ['d'], writes: ['out.txt'], reads: [] },
        { words: ['e'], writes: [], reads: ['in'] },
        { words: ['f'], writes: [], reads: [] },
    ])
    expect(parseShellCommands('cat <<A <<B\n1\nA\n2\nB\nls')).toEqual([
        { words: ['cat'], writes: [], reads: [], body: '2' },
        { words: ['ls'], writes: [], reads: [] },
    ])
    // text that is not whole does not throw
    expect(parseShellCommands(`echo "a $(b 'c`)).toHaveLength(2)
})
