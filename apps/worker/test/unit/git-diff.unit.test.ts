import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'bun:test'

import { markSessionStartCommand, readBranchDiff } from '../../src/git-diff'

// issue 654: the changes tab diffs against the base branch, so it survives the pull request commit

const roots: string[] = []
afterAll(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true })
})

// git with no user or system config, so a global setting cannot change the result
const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
}

const sh = (cwd: string, command: string): string => {
    const res = Bun.spawnSync(['sh', '-c', command], { cwd, env: gitEnv })
    if (res.exitCode !== 0) {
        throw new Error(`${command} failed: ${res.stderr.toString()}`)
    }
    return res.stdout.toString()
}

const tempRoot = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-diff-'))
    roots.push(root)
    return root
}

/** a sandbox whose /workspace is a folder here; a non-zero exit throws, like e2b */
const localSandbox = (dir: string) => {
    const commands: string[] = []
    return {
        commands,
        sandbox: {
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    const res = Bun.spawnSync(['sh', '-c', command], { cwd: dir, env: gitEnv })
                    const out = {
                        exitCode: res.exitCode ?? 1,
                        stdout: res.stdout.toString(),
                        stderr: res.stderr.toString(),
                    }
                    if (out.exitCode !== 0) {
                        throw Object.assign(new Error(`exit ${out.exitCode}`), out)
                    }
                    return out
                },
            },
        },
    }
}

/** an origin with main (two commits) and a clone of it in /workspace */
const clonedRepo = (cloneFlags = '') => {
    const root = tempRoot()
    const seed = path.join(root, 'seed')
    fs.mkdirSync(seed)
    sh(seed, 'git init -q -b main')
    fs.writeFileSync(path.join(seed, 'a.txt'), 'one\ntwo\nthree\n')
    sh(seed, 'git add -A && git commit -q -m first')
    fs.writeFileSync(path.join(seed, 'b.txt'), 'bee\n')
    sh(seed, 'git add -A && git commit -q -m second')
    sh(root, 'git clone -q --bare seed origin.git')
    sh(root, `git clone -q ${cloneFlags} file://${path.join(root, 'origin.git')} work`)
    return { root, work: path.join(root, 'work') }
}

/** two files changed: one edited, one new and untracked */
const makeChanges = (work: string) => {
    fs.writeFileSync(path.join(work, 'a.txt'), 'one\nTWO\nthree\n')
    fs.writeFileSync(path.join(work, 'new.ts'), 'export const x = 1\n')
}

const changedFiles = (diff: string) =>
    diff
        .split('\n')
        .filter((line) => line.startsWith('diff --git '))
        .map((line) => line.split(' b/')[1])
        .sort()

describe('the changes tab diff (#654)', () => {
    it('shows edited and new files before a commit', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        const { sandbox, commands } = localSandbox(work)

        const diff = await readBranchDiff({ sandbox, sessionId: 'before', baseBranch: 'main' })

        expect(changedFiles(diff)).toEqual(['a.txt', 'new.ts'])
        expect(diff).toContain('+TWO')
        expect(diff).toContain('+export const x = 1')
        expect(commands[0]).toBe('git add -N .')
        expect(commands.some((c) => /^git diff [0-9a-f]{40}$/.test(c))).toBe(true)
        expect(commands).not.toContain('git diff HEAD')
    })

    it('keeps every file after the pull request commit', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        const { sandbox } = localSandbox(work)
        const before = await readBranchDiff({
            sandbox,
            sessionId: 'after-1',
            baseBranch: 'main',
        })

        // what the pull request step does: a task branch and a commit of everything
        sh(work, 'git checkout -q -B december/s1 && git add -A && git commit -q -m "feat: task"')
        expect(sh(work, 'git diff HEAD')).toBe('')

        const after = await readBranchDiff({ sandbox, sessionId: 'after-1', baseBranch: 'main' })
        expect(changedFiles(after)).toEqual(['a.txt', 'new.ts'])
        expect(after).toBe(before)
        // the same files and line counts the host shows for the pull request
        expect(sh(work, 'git diff --numstat origin/main...HEAD')).toBe(
            sh(work, `git diff --numstat $(git merge-base HEAD origin/main)`)
        )
    })

    it('adds edits made after the commit to the committed ones', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        sh(work, 'git checkout -q -B december/s2 && git add -A && git commit -q -m "feat: task"')
        fs.writeFileSync(path.join(work, 'b.txt'), 'bee\nsting\n')
        const { sandbox } = localSandbox(work)

        const diff = await readBranchDiff({ sandbox, sessionId: 'after-2', baseBranch: 'main' })

        expect(changedFiles(diff)).toEqual(['a.txt', 'b.txt', 'new.ts'])
    })

    it('fetches a base branch the shallow clone does not have, once', async () => {
        const { root, work } = clonedRepo('--depth 1')
        // the session starts from a branch the clone never fetched
        sh(path.join(root, 'origin.git'), 'git branch release main')
        makeChanges(work)
        sh(work, 'git checkout -q -B december/s3 && git add -A && git commit -q -m "feat: task"')
        const { sandbox, commands } = localSandbox(work)

        const diff = await readBranchDiff({
            sandbox,
            sessionId: 'shallow',
            baseBranch: 'release',
        })

        expect(changedFiles(diff)).toEqual(['a.txt', 'new.ts'])
        expect(commands.filter((c) => c.includes('git fetch')).length).toBe(1)
        expect(commands.find((c) => c.includes('git fetch'))).toContain('--depth=50')
        expect(sh(work, 'git rev-parse --verify --quiet refs/remotes/origin/release')).toBeTruthy()
    })

    it('keeps every turn of a session with no repository after the end-of-turn commits', async () => {
        // what a session with no repository starts with: git init, no commit
        const root = tempRoot()
        sh(root, 'git init -q -b main')
        const { sandbox, commands } = localSandbox(root)

        // turn 1, then the end-of-turn commit
        fs.writeFileSync(path.join(root, 'a.txt'), 'one\n')
        sh(root, 'git add -A && git commit -q -m "wip: turn 1"')
        // turn 2
        fs.writeFileSync(path.join(root, 'b.txt'), 'bee\n')

        const diff = await readBranchDiff({ sandbox, sessionId: 'no-remote', baseBranch: 'main' })

        expect(changedFiles(diff)).toEqual(['a.txt', 'b.txt'])
        expect(commands).not.toContain('git diff HEAD')
        // no origin: no fetch for a base that cannot be there
        expect(commands.some((c) => c.includes('git fetch'))).toBe(false)
    })

    it('keeps every turn when the base cannot be read, from the commit the sandbox started at', async () => {
        const { work } = clonedRepo()
        sh(work, markSessionStartCommand())
        const { sandbox, commands } = localSandbox(work)
        // turn 1, then the end-of-turn commit on the task branch
        makeChanges(work)
        sh(work, 'git checkout -q -B december/s4 && git add -A && git commit -q -m "wip: 1"')
        // turn 2
        fs.writeFileSync(path.join(work, 'b.txt'), 'bee\nsting\n')

        const diff = await readBranchDiff({ sandbox, sessionId: 'start-ref', baseBranch: 'gone' })

        expect(changedFiles(diff)).toEqual(['a.txt', 'b.txt', 'new.ts'])
        expect(commands).not.toContain('git diff HEAD')
    })

    it('marks the start once: a later mark does not move it', async () => {
        const { work } = clonedRepo()
        sh(work, markSessionStartCommand())
        const start = sh(work, 'git rev-parse refs/december/start')
        makeChanges(work)
        sh(work, 'git add -A && git commit -q -m "wip: 1"')
        sh(work, markSessionStartCommand())

        expect(sh(work, 'git rev-parse refs/december/start')).toBe(start)
    })

    it('tries a failed base fetch again on a later turn, not on every call', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        const { sandbox, commands } = localSandbox(work)
        const fetches = () => commands.filter((c) => c.includes('git fetch')).length
        const realNow = Date.now
        try {
            let now = realNow()
            Date.now = () => now
            await readBranchDiff({ sandbox, sessionId: 'retry', baseBranch: 'later' })
            await readBranchDiff({ sandbox, sessionId: 'retry', baseBranch: 'later' })
            expect(fetches()).toBe(1)

            now += 6 * 60_000
            await readBranchDiff({ sandbox, sessionId: 'retry', baseBranch: 'later' })
            expect(fetches()).toBe(2)
        } finally {
            Date.now = realNow
        }
    })

    it('falls back to git diff HEAD when the base branch does not exist', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        const { sandbox, commands } = localSandbox(work)

        const diff = await readBranchDiff({
            sandbox,
            sessionId: 'missing-base',
            baseBranch: 'gone',
        })

        expect(changedFiles(diff)).toEqual(['a.txt', 'new.ts'])
        expect(commands).toContain('git diff HEAD')
    })

    it('falls back to git diff HEAD when merge-base fails', async () => {
        const commands: string[] = []
        const sandbox = {
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    if (command.startsWith('git merge-base')) {
                        throw Object.assign(new Error('exit 1'), { exitCode: 1 })
                    }
                    if (command === 'git remote get-url origin') {
                        return { stdout: 'https://example.com/repo.git\n' }
                    }
                    if (command === 'git diff HEAD') return { stdout: 'diff --git a/x b/x\n' }
                    return { stdout: '' }
                },
            },
        }

        const diff = await readBranchDiff({ sandbox, sessionId: 'mb-fails', baseBranch: 'main' })

        expect(diff).toBe('diff --git a/x b/x\n')
        expect(commands.some((c) => c.startsWith('git merge-base'))).toBe(true)
        expect(commands).toContain('git diff HEAD')
    })

    it('never puts a base branch git refuses into a command', async () => {
        const { work } = clonedRepo()
        makeChanges(work)
        const { sandbox, commands } = localSandbox(work)

        await readBranchDiff({ sandbox, sessionId: 'bad-name', baseBranch: 'main; touch pwned' })

        expect(commands.some((c) => c.includes('pwned'))).toBe(false)
        expect(fs.existsSync(path.join(work, 'pwned'))).toBe(false)
        expect(commands).toContain('git diff HEAD')
    })

    it('shows the working tree diff in a repo with no commit yet', async () => {
        const root = tempRoot()
        sh(root, 'git init -q -b main')
        fs.writeFileSync(path.join(root, 'a.txt'), 'one\n')
        const { sandbox } = localSandbox(root)

        const diff = await readBranchDiff({ sandbox, sessionId: 'no-commit', baseBranch: 'main' })

        expect(changedFiles(diff)).toEqual(['a.txt'])
    })
})
