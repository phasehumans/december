import { describe, expect, test } from 'bun:test'

import {
    buildFixPrompt,
    checkOutcome,
    formatDuration,
    hunkTail,
    lineLabel,
} from '../src/features/preview/lib/pullRequestReview'

import type { PrCheck, PrThread } from '../src/features/pullrequests/types'

const bot = { login: 'december-app[bot]', isBot: true, isDecember: true }
const person = { login: 'octocat', isBot: false, isDecember: false }

const thread: PrThread = {
    id: 'PRRT_1',
    isResolved: false,
    isOutdated: false,
    path: 'apps/server/src/session.service.ts',
    line: 416,
    startLine: 415,
    side: 'RIGHT',
    diffHunk: '@@ -412,6 +412,14 @@\n const a = 1\n+stop()\n+archive()',
    comments: [
        { id: 1, databaseId: 11, author: bot, body: 'Archive first, then stop.', createdAt: '' },
        { id: 2, databaseId: 12, author: person, body: 'Agreed.\n', createdAt: '' },
    ],
}

const check = (over: Partial<PrCheck> = {}): PrCheck => ({
    id: '1',
    name: 'server integration',
    status: 'completed',
    conclusion: 'failure',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: '2026-12-13T10:03:05Z',
    detailsUrl: null,
    summary: 'FAIL test/session.archive.test.ts',
    annotations: [
        {
            path: 'test/session.archive.test.ts',
            line: 88,
            level: 'failure',
            message: 'expected ARCHIVED',
        },
    ],
    ...over,
})

describe('buildFixPrompt', () => {
    test('a thread names the pull request, the file and lines, every comment and the branch', () => {
        const text = buildFixPrompt({
            number: 482,
            headRef: 'december/stop-sandbox',
            request: { kind: 'thread', thread },
        })
        expect(text).toBe(
            [
                'Pull request #482 has a review comment on apps/server/src/session.service.ts, lines 415 to 416:',
                'December: Archive first, then stop.\n\noctocat: Agreed.',
                'Fix it and push to the branch december/stop-sandbox.',
            ].join('\n\n')
        )
    })

    test('a thread on the old side says so', () => {
        const text = buildFixPrompt({
            number: 3,
            headRef: 'b',
            request: { kind: 'thread', thread: { ...thread, side: 'LEFT', startLine: null } },
        })
        expect(text).toContain('line 416 of the old file:')
    })

    test('a failed check carries its output and annotations', () => {
        const text = buildFixPrompt({
            number: 482,
            headRef: 'feat/x',
            request: { kind: 'checks', checks: [check()] },
        })
        expect(text).toContain('Pull request #482 has a failed check: server integration.')
        expect(text).toContain('FAIL test/session.archive.test.ts')
        expect(text).toContain('test/session.archive.test.ts:88 expected ARCHIVED')
        expect(text.endsWith('Fix it and push to the branch feat/x.')).toBe(true)
    })

    test('several failed checks are named together', () => {
        const text = buildFixPrompt({
            number: 9,
            headRef: 'b',
            request: {
                kind: 'checks',
                checks: [
                    check(),
                    check({ id: '2', name: 'typecheck', summary: null, annotations: [] }),
                ],
            },
        })
        expect(text).toContain('has 2 failed checks: server integration, typecheck.')
        expect(text).toContain('typecheck: no output.')
    })

    test('conflicts name the base branch', () => {
        const text = buildFixPrompt({
            number: 7,
            headRef: 'feat/y',
            request: { kind: 'conflicts', baseRef: 'main' },
        })
        expect(text).toContain('Pull request #7 has merge conflicts with main.')
        expect(text).toContain('Fix it and push to the branch feat/y.')
    })

    test('pending comments are a numbered list, with the review text after', () => {
        const text = buildFixPrompt({
            number: 482,
            headRef: 'feat/z',
            request: {
                kind: 'pending',
                comments: [
                    { id: 'a', path: 'src/a.ts', line: 2, side: 'RIGHT', body: 'Rename this.' },
                    {
                        id: 'b',
                        path: 'src/b.ts',
                        line: 12,
                        startLine: 10,
                        side: 'RIGHT',
                        body: 'Split.',
                    },
                ],
                body: 'Two small things.',
            },
        })
        expect(text).toBe(
            [
                'Review comments on pull request #482:',
                '1. src/a.ts, line 2: Rename this.\n2. src/b.ts, lines 10 to 12: Split.',
                'Two small things.',
                'Fix it and push to the branch feat/z.',
            ].join('\n\n')
        )
    })
})

describe('review helpers', () => {
    test('check outcomes', () => {
        expect(checkOutcome(check())).toBe('failed')
        expect(checkOutcome(check({ conclusion: 'timed_out' }))).toBe('failed')
        expect(checkOutcome(check({ conclusion: 'success' }))).toBe('passed')
        expect(checkOutcome(check({ conclusion: 'skipped' }))).toBe('skipped')
        expect(checkOutcome(check({ status: 'in_progress', conclusion: null }))).toBe('running')
    })

    test('durations', () => {
        expect(formatDuration('2026-12-13T10:00:00Z', '2026-12-13T10:03:05Z')).toBe('3m 05s')
        expect(formatDuration('2026-12-13T10:00:00Z', '2026-12-13T10:00:12Z')).toBe('12s')
        expect(formatDuration('2026-12-13T10:00:00Z', '2026-12-13T11:02:00Z')).toBe('1h 02m')
        expect(formatDuration(null, '2026-12-13T10:00:12Z')).toBeNull()
    })

    test('the hunk tail keeps the header and the last lines', () => {
        const tail = hunkTail('@@ -1,6 +1,6 @@ fn\n a\n b\n c\n-d\n+e\n f', 4)
        expect(tail.header?.content).toBe('@@ -1,6 +1,6 @@')
        expect(tail.lines.map((line) => line.content)).toEqual(['c', 'd', 'e', 'f'])
    })

    test('line labels', () => {
        expect(lineLabel(4)).toBe('line 4')
        expect(lineLabel(4, 2)).toBe('lines 2 to 4')
        expect(lineLabel(4, 4)).toBe('line 4')
        expect(lineLabel(null)).toBeNull()
    })
})
