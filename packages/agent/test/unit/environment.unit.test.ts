import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
    ENVIRONMENT_STATUS_MAX_LINES,
    ENVIRONMENT_TREE_MAX_ENTRIES,
    collectLocalEnvironment,
    findTools,
    formatEnvironmentBlock,
    readTopOfTree,
    searchCommandFor,
} from '../../src/prompts/environment'

const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
        cwd,
        stdio: 'pipe',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
        },
    })

describe('environment block (P3)', () => {
    let dir: string

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-env-')))
    })

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    test('searchCommandFor picks rg, then git grep, then grep', () => {
        expect(searchCommandFor({ tools: ['git', 'rg'], isGitRepo: true })).toBe('rg')
        expect(searchCommandFor({ tools: ['git'], isGitRepo: true })).toBe(
            'git grep -nE --untracked'
        )
        // git is installed but the folder is no repository: git grep would fail
        expect(searchCommandFor({ tools: ['git'], isGitRepo: false })).toBe('grep -rnE')
        expect(searchCommandFor({ tools: [] })).toBe('grep -rnE')
        expect(searchCommandFor({ tools: ['git'], shell: 'powershell' })).toBe('Select-String')
        // nothing known about the tools: say nothing
        expect(searchCommandFor({})).toBeUndefined()
    })

    test('Windows: the block says which shell runs, and how to write paths', () => {
        const gitBash = formatEnvironmentBlock('C:\\app', {
            platform: 'Windows (10.0)',
            shell: 'bash',
        })
        expect(gitBash).toContain('give the file tools C:/folder')
        const powershell = formatEnvironmentBlock('C:\\app', {
            platform: 'Windows (10.0)',
            shell: 'powershell',
        })
        expect(powershell).toContain('write PowerShell, not bash')
        expect(formatEnvironmentBlock('/app', { platform: 'linux', shell: 'bash' })).not.toContain(
            'Git Bash'
        )
    })

    test('findTools reads PATH and finds only what is there', () => {
        const ext = process.platform === 'win32' ? '.exe' : ''
        const bin = path.join(dir, 'bin')
        fs.mkdirSync(bin)
        fs.writeFileSync(path.join(bin, `rg${ext}`), '#!/bin/sh\n', { mode: 0o755 })
        fs.writeFileSync(path.join(bin, `jq${ext}`), '#!/bin/sh\n', { mode: 0o755 })
        const saved = process.env.PATH
        try {
            process.env.PATH = bin
            expect(findTools()).toEqual(['rg', 'jq'])
            expect(findTools(['git', 'rg'])).toEqual(['rg'])
            process.env.PATH = path.join(dir, 'no-such-folder')
            expect(findTools()).toEqual([])
        } finally {
            process.env.PATH = saved
        }
    })

    test('readTopOfTree lists two levels, folders first, and skips dependency folders', () => {
        fs.mkdirSync(path.join(dir, 'src', 'deep', 'deeper'), { recursive: true })
        fs.mkdirSync(path.join(dir, 'node_modules', 'left-pad'), { recursive: true })
        fs.mkdirSync(path.join(dir, '.git'))
        fs.writeFileSync(path.join(dir, 'src', 'index.ts'), '')
        fs.writeFileSync(path.join(dir, 'src', 'deep', 'deeper', 'third-level.ts'), '')
        fs.writeFileSync(path.join(dir, 'package.json'), '{}')
        fs.writeFileSync(path.join(dir, 'node_modules', 'left-pad', 'index.js'), '')

        const tree = readTopOfTree(dir)
        expect(tree).toEqual(['src/', '  deep/', '  index.ts', 'package.json'])
        expect(tree.join('\n')).not.toContain('node_modules')
        expect(tree.join('\n')).not.toContain('.git')
        expect(tree.join('\n')).not.toContain('third-level')
        expect(tree.join('\n')).not.toContain('deeper')
    })

    test('readTopOfTree stops at the limit and says that there is more', () => {
        for (let i = 0; i < ENVIRONMENT_TREE_MAX_ENTRIES + 50; i++) {
            fs.writeFileSync(path.join(dir, `file-${String(i).padStart(4, '0')}.txt`), '')
        }
        const tree = readTopOfTree(dir)
        expect(tree.length).toBe(ENVIRONMENT_TREE_MAX_ENTRIES + 1)
        expect(tree[tree.length - 1]).toContain('more')
    })

    test('a folder that is no git repository says so and has no branch or status', () => {
        fs.writeFileSync(path.join(dir, 'a.txt'), 'x')
        const info = collectLocalEnvironment(dir, { shell: 'bash' })
        expect(info.isGitRepo).toBe(false)
        expect(info.branch).toBeUndefined()
        expect(info.gitStatus).toBeUndefined()
        expect(info.shell).toBe('bash')
        expect(info.platform).toContain(process.platform === 'win32' ? 'Windows' : process.platform)
        expect(info.tree).toEqual(['a.txt'])

        const block = formatEnvironmentBlock(dir, info)
        expect(block.startsWith(`<environment>\nWorking directory: ${dir}\n`)).toBe(true)
        expect(block).toContain('Git repository: no')
        expect(block).toContain('Top of the file tree (2 levels):\na.txt')
        expect(block.endsWith('</environment>')).toBe(true)
    })

    test('a git repository gives its branch and the changes of the working tree', () => {
        git(dir, 'init', '-q', '-b', 'feat/login')
        fs.writeFileSync(path.join(dir, 'kept.ts'), 'one\n')
        git(dir, 'add', '.')
        git(dir, 'commit', '-q', '-m', 'first')
        fs.writeFileSync(path.join(dir, 'kept.ts'), 'two\n')
        fs.writeFileSync(path.join(dir, 'new.ts'), 'x\n')

        const info = collectLocalEnvironment(dir)
        expect(info.isGitRepo).toBe(true)
        expect(info.branch).toBe('feat/login')
        expect(info.gitStatus).toContain(' M kept.ts')
        expect(info.gitStatus).toContain('?? new.ts')

        const block = formatEnvironmentBlock(dir, info)
        expect(block).toContain('Git repository: yes, branch feat/login')
        // the status column of the first line is kept
        expect(block).toContain('(it does not update):\n M kept.ts\n?? new.ts')
    })

    test('a repository with many changed files counts all the lines it leaves out', () => {
        git(dir, 'init', '-q', '-b', 'main')
        for (let i = 0; i < ENVIRONMENT_STATUS_MAX_LINES + 7; i++) {
            fs.writeFileSync(path.join(dir, `n${String(i).padStart(3, '0')}.ts`), 'x\n')
        }
        const block = formatEnvironmentBlock(dir, collectLocalEnvironment(dir))
        expect(block).toContain('?? n039.ts\n... 7 more')
        expect(block).not.toContain('?? n040.ts')
    })

    test('a clean repository says that the working tree is clean', () => {
        git(dir, 'init', '-q', '-b', 'main')
        fs.writeFileSync(path.join(dir, 'a.ts'), 'one\n')
        git(dir, 'add', '.')
        git(dir, 'commit', '-q', '-m', 'first')

        const block = formatEnvironmentBlock(dir, collectLocalEnvironment(dir))
        expect(block).toContain('Git status at the start of the session: clean')
    })

    test('a long status is cut and says how many lines were left out', () => {
        const status = Array.from(
            { length: ENVIRONMENT_STATUS_MAX_LINES + 25 },
            (_, i) => `?? f${i}`
        )
        const block = formatEnvironmentBlock('/repo', {
            isGitRepo: true,
            gitStatus: status.join('\n'),
        })
        expect(block).toContain(`?? f${ENVIRONMENT_STATUS_MAX_LINES - 1}\n`)
        expect(block).not.toContain(`?? f${ENVIRONMENT_STATUS_MAX_LINES}\n`)
        expect(block).toContain('... 25 more')
    })

    test('a tree longer than the limit is cut in the block too', () => {
        const tree = Array.from(
            { length: ENVIRONMENT_TREE_MAX_ENTRIES + 300 },
            (_, i) => `f${i}.ts`
        )
        const block = formatEnvironmentBlock('/repo', { tree })
        expect(block).toContain(`f${ENVIRONMENT_TREE_MAX_ENTRIES - 1}.ts\n... 300 more`)
        expect(block).not.toContain(`f${ENVIRONMENT_TREE_MAX_ENTRIES}.ts`)
    })

    test('the home folder gets no tree and no status: it is too large to be useful', () => {
        const info = collectLocalEnvironment(os.homedir())
        expect(info.tree).toBeUndefined()
        expect(info.gitStatus).toBeUndefined()
    })

    test('a test sign-in of the user gives its names, never its values (#706)', () => {
        const saved = { ...process.env }
        try {
            delete process.env.TEST_LOGIN_EMAIL
            delete process.env.TEST_LOGIN_PASSWORD
            delete process.env.TEST_LOGIN_TOTP
            const none = collectLocalEnvironment(dir)
            expect(none.testLogin).toBeUndefined()
            expect(formatEnvironmentBlock(dir, none)).not.toContain('Test sign-in')

            process.env.TEST_LOGIN_EMAIL = 'qa@app.example'
            process.env.TEST_LOGIN_PASSWORD = 'value-of-the-password'
            const info = collectLocalEnvironment(dir)
            expect(info.testLogin).toEqual(['TEST_LOGIN_EMAIL', 'TEST_LOGIN_PASSWORD'])
            const block = formatEnvironmentBlock(dir, info)
            expect(block).toContain(
                'Test sign-in: the environment of the user has $TEST_LOGIN_EMAIL, $TEST_LOGIN_PASSWORD.'
            )
            expect(block).toContain('such as "$TEST_LOGIN_EMAIL"')
            expect(block).not.toContain('qa@app.example')
            expect(block).not.toContain('value-of-the-password')
        } finally {
            for (const name of ['TEST_LOGIN_EMAIL', 'TEST_LOGIN_PASSWORD', 'TEST_LOGIN_TOTP']) {
                if (saved[name] === undefined) delete process.env[name]
                else process.env[name] = saved[name]
            }
        }
    })

    test('a folder that does not exist does not throw', () => {
        const info = collectLocalEnvironment(path.join(dir, 'gone'))
        expect(info.isGitRepo).toBe(false)
        expect(info.tree ?? []).toEqual([])
    })
})
