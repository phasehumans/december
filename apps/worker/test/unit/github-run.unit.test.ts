import { describe, expect, it } from 'bun:test'

import {
    describeTests,
    describeTestsForGithub,
    parseReviewFile,
    pickTestCommand,
    syncWithRemoteBranch,
} from '../../src/github-run'

describe('github run: the test command (#568)', () => {
    const pkg = (test?: string) => JSON.stringify({ scripts: test ? { test } : {} })

    it('uses the package manager of the lock file', () => {
        const texts = { 'package.json': pkg('vitest run') }
        expect(pickTestCommand({ files: ['package.json', 'bun.lock'], texts })).toEqual({
            command: 'bun run test',
            install: 'bun install',
        })
        expect(pickTestCommand({ files: ['package.json', 'pnpm-lock.yaml'], texts })?.command).toBe(
            'pnpm test'
        )
        expect(pickTestCommand({ files: ['package.json', 'yarn.lock'], texts })?.command).toBe(
            'yarn test'
        )
        expect(pickTestCommand({ files: ['package.json'], texts })?.command).toBe('npm test')
    })

    it('treats the npm placeholder script as no tests', () => {
        const texts = { 'package.json': pkg('echo "Error: no test specified" && exit 1') }
        expect(pickTestCommand({ files: ['package.json'], texts })).toBeNull()
    })

    it('finds go, cargo, pytest and make', () => {
        expect(pickTestCommand({ files: ['go.mod'], texts: {} })?.command).toBe('go test ./...')
        expect(pickTestCommand({ files: ['Cargo.toml'], texts: {} })?.command).toBe('cargo test')
        expect(
            pickTestCommand({
                files: ['pyproject.toml'],
                texts: { 'pyproject.toml': '[tool.pytest.ini_options]' },
            })?.command
        ).toBe('python -m pytest -q')
        expect(
            pickTestCommand({
                files: ['Makefile'],
                texts: { Makefile: 'build:\n\tgo build\ntest:\n\tgo test' },
            })?.command
        ).toBe('make test')
    })

    it('says "no tests found" instead of "passed" when there is nothing to run', () => {
        expect(pickTestCommand({ files: ['README.md'], texts: {} })).toBeNull()
        expect(describeTests({ status: 'none' })).toBe('no tests found')
        expect(describeTests({ status: 'passed', command: 'npm test', output: '' })).toBe(
            'passed (`npm test`)'
        )
    })
})

describe('github run: the review file', () => {
    it('keeps valid comments, at most ten', () => {
        const comments = Array.from({ length: 12 }, (_, i) => ({
            path: './src/a.ts',
            line: i + 1,
            body: `note ${i}`,
        }))
        const review = parseReviewFile(JSON.stringify({ summary: ' Looks fine. ', comments }))
        expect(review?.summary).toBe('Looks fine.')
        expect(review?.comments.length).toBe(10)
        expect(review?.comments[0]).toEqual({ path: 'src/a.ts', line: 1, body: 'note 0' })
    })

    it('drops comments without a file, a line or a body', () => {
        const review = parseReviewFile(
            JSON.stringify({
                summary: 's',
                comments: [
                    { path: '', line: 1, body: 'x' },
                    { path: 'a.ts', line: 0, body: 'x' },
                    { path: 'a.ts', line: 2.5, body: 'x' },
                    { path: 'a.ts', line: 3, body: ' ' },
                    { path: 'a.ts', line: 4, body: 'ok' },
                ],
            })
        )
        expect(review?.comments).toEqual([{ path: 'a.ts', line: 4, body: 'ok' }])
    })

    it('returns null for a broken or empty file', () => {
        expect(parseReviewFile('{not json')).toBeNull()
        expect(parseReviewFile(JSON.stringify({ summary: '', comments: [] }))).toBeNull()
    })
})

// a sandbox that answers each command by its start, and records them
const fakeSandbox = (answers: Record<string, number>) => {
    const commands: string[] = []
    return {
        commands,
        sandbox: {
            commands: {
                run: async (cmd: string) => {
                    commands.push(cmd)
                    const key = Object.keys(answers).find((start) => cmd.startsWith(start))
                    const exitCode = key ? answers[key] : 0
                    if (exitCode !== 0) throw Object.assign(new Error('failed'), { exitCode })
                    return { exitCode: 0, stdout: '', stderr: '' }
                },
            },
        },
    }
}

describe('github run: the push (B6)', () => {
    it('a branch that is not on the remote yet is pushed as it is', async () => {
        const { sandbox, commands } = fakeSandbox({ 'git fetch': 128 })
        expect(await syncWithRemoteBranch({ sandbox, branch: 'december/issue-1' })).toBe(
            'new_branch'
        )
        expect(commands).toHaveLength(1)
    })

    it('nothing to do when the work already has the remote branch', async () => {
        const { sandbox, commands } = fakeSandbox({})
        expect(await syncWithRemoteBranch({ sandbox, branch: 'feat/a' })).toBe('up_to_date')
        expect(commands.some((c) => c.startsWith('git rebase'))).toBe(false)
    })

    it('puts the work on top of a push made while December worked', async () => {
        const { sandbox, commands } = fakeSandbox({ 'git merge-base': 1 })
        expect(await syncWithRemoteBranch({ sandbox, branch: 'feat/a' })).toBe('rebased')
        expect(commands).toContain('git rebase FETCH_HEAD')
    })

    it('undoes a rebase that conflicts', async () => {
        const { sandbox, commands } = fakeSandbox({
            'git merge-base': 1,
            'git rebase FETCH_HEAD': 1,
        })
        expect(await syncWithRemoteBranch({ sandbox, branch: 'feat/a' })).toBe('conflict')
        expect(commands.at(-1)).toBe('git rebase --abort')
    })
})

describe('github run: failing tests (B3)', () => {
    it('shows the end of the output of failing tests, folded', () => {
        const text = describeTestsForGithub({
            status: 'failed',
            command: 'bun run test',
            output: 'expected 1\n```\nreceived 2',
        })
        expect(text).toContain('**Tests:** failed (`bun run test`)')
        expect(text).toContain('<details><summary>Test output</summary>')
        // a fence in the output does not close the block early
        expect(text).toContain("'''")
    })

    it('passing tests are one line', () => {
        expect(
            describeTestsForGithub({ status: 'passed', command: 'go test ./...', output: 'ok' })
        ).toBe('**Tests:** passed (`go test ./...`)')
    })
})
