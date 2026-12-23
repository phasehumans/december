import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// #660: a Changes tab review also goes on the GitHub pull request

const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { useChangesState } = await import('../src/features/preview/lib/changesState')
const { toPullRequestReview, postReviewOnPullRequest, usePullRequestPost } =
    await import('../src/features/preview/lib/pullRequestPost')
const { parseDiffLines } = await import('../src/features/preview/utils/diffParser')
const { onReviewSendRequest } = await import('../src/features/chat/lib/review')
const { pullRequestReviewAPI } = await import('../src/features/pullrequests/api/pullRequestReview')
const { ApiError } = await import('../src/shared/api/client')

const SESSION = 'session-post'
const HEAD = 'a'.repeat(40)
const PATCH = `@@ -10,4 +10,5 @@ export const login
 const a = 1
-const old = 2
+const b = 2
+const c = 3
 return a
@@ -40,2 +41,2 @@
-gone
+here
 end`
const FILES = [{ path: 'src/a.ts', patch: PATCH }]

describe('the places of the comments', () => {
    const map = (comment: Record<string, unknown>, files = FILES) =>
        toPullRequestReview({ comments: [{ path: 'src/a.ts', text: 'fix', ...comment }] }, files)

    test('a new line is RIGHT, a deleted line LEFT, a range has its first line', () => {
        expect(map({ startLine: 11, side: 'new', quote: 'const b = 2' })).toEqual({
            comments: [{ path: 'src/a.ts', line: 11, side: 'RIGHT', body: 'fix' }],
        })
        expect(map({ startLine: 11, side: 'old', quote: 'const old = 2' })).toEqual({
            comments: [{ path: 'src/a.ts', line: 11, side: 'LEFT', body: 'fix' }],
        })
        expect(
            map({
                startLine: 11,
                endLine: 13,
                side: 'new',
                quote: 'const b = 2\nconst c = 3\nreturn a',
            })
        ).toEqual({
            comments: [{ path: 'src/a.ts', startLine: 11, line: 13, side: 'RIGHT', body: 'fix' }],
        })
    })

    test('deleted lines picked with the new ones do not matter', () => {
        const { comments } = map({
            startLine: 11,
            side: 'new',
            quote: 'const old = 2\nconst b = 2',
        })
        expect(comments).toHaveLength(1)
    })

    test('other code on that line (not pushed yet) goes in the text with its place', () => {
        const { comments, body } = map({ startLine: 11, side: 'new', quote: 'const b = 99' })
        expect(comments).toEqual([])
        expect(body).toBe('`src/a.ts:11`\n\n```\nconst b = 99\n```\n\nfix')
    })

    test('lines out of the diff, over two hunks or in a file with no patch go in the text', () => {
        for (const comment of [
            { startLine: 300, side: 'new', quote: 'x' },
            { startLine: 13, endLine: 41, side: 'new', quote: 'return a\nhere' },
            { path: 'src/other.ts', startLine: 11, side: 'new', quote: 'const b = 2' },
        ]) {
            expect(map(comment).comments).toEqual([])
            expect(map(comment).body).toContain('fix')
        }
        expect(map({ startLine: 11, side: 'new', quote: 'const b = 2' }, []).comments).toEqual([])
    })

    test('the note is first, then the whole-file comments', () => {
        const review = toPullRequestReview(
            { note: ' Nice ', comments: [{ path: 'src/a.ts', text: 'Split this' }] },
            FILES
        )
        expect(review).toEqual({ body: 'Nice\n\n`src/a.ts`\n\nSplit this', comments: [] })
    })

    test('code with backticks cannot close its own block', () => {
        expect(map({ startLine: 300, quote: '```js' }).body).toContain('````\n```js\n````')
    })

    test('a deleted SQL comment keeps its line: "--- x" in a hunk is no header', () => {
        const rows = parseDiffLines(
            '--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1 @@\n--- old note\n-select 1\n+select 2'
        )
        expect(rows.filter((row) => row.type === 'deleted')).toEqual([
            { type: 'deleted', content: '-- old note', oldLine: 1 },
            { type: 'deleted', content: 'select 1', oldLine: 2 },
        ])
    })
})

describe('posting', () => {
    const real = { getFiles: pullRequestReviewAPI.getFiles, review: pullRequestReviewAPI.review }
    const review = {
        comments: [
            {
                path: 'src/a.ts',
                startLine: 11,
                side: 'new' as const,
                quote: 'const b = 2',
                text: 'fix',
            },
        ],
    }
    const DIFF = `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n${PATCH}\n`

    beforeEach(() => {
        window.localStorage.clear()
        usePullRequestPost.setState({ failed: {} })
        useChangesState.setState({ sessions: {} })
        useAppStore.setState({
            messages: [],
            gitDiff: DIFF,
            gitStatus: null,
            activeProjectId: SESSION,
            isGenerating: false,
            pullRequest: null,
        })
        pullRequestReviewAPI.getFiles = mock(async () => ({
            files: FILES,
            truncated: false,
            sha: null,
            headSha: HEAD,
        })) as never
        pullRequestReviewAPI.review = mock(async () => ({ ok: true })) as never
    })
    afterEach(() => {
        cleanup()
        Object.assign(pullRequestReviewAPI, real)
    })
    const posts = () => (pullRequestReviewAPI.review as any).mock.calls

    const openPanel = (session: Record<string, unknown>) => {
        const client = new QueryClient()
        client.setQueryData(['session', SESSION], { id: SESSION, ...session })
        render(
            <QueryClientProvider client={client}>
                <ChangesWorkspace />
            </QueryClientProvider>
        )
        useChangesState.getState().addDraft(SESSION, review.comments[0]!)
        return screen.findByRole('button', { name: /^Review/ }).then((button) => {
            fireEvent.click(button)
        })
    }
    const openPr = { prNumber: 7, prState: 'open', repoUrl: 'https://github.com/acme/app' }
    const theSwitch = () => screen.queryByRole('switch', { name: 'Post on the pull request too' })

    test('a refused line: the same review goes once more, all in its text', async () => {
        let first = true
        pullRequestReviewAPI.review = mock(async () => {
            if (first) {
                first = false
                throw new ApiError('Line could not be resolved', 422)
            }
            return { ok: true }
        }) as never
        await postReviewOnPullRequest({ target: SESSION, review })
        expect(posts()).toHaveLength(2)
        expect(posts()[1][1]).toMatchObject({ event: 'COMMENT', commitId: HEAD, comments: [] })
        expect(posts()[1][1].body).toContain('`src/a.ts:11`')
    })

    test('the switch shows only with an open pull request on GitHub', async () => {
        for (const [session, shown] of [
            [openPr, true],
            [{ ...openPr, prState: 'draft' }, true],
            [{ ...openPr, prState: 'merged' }, false],
            [{ repoUrl: openPr.repoUrl }, false],
            [{ ...openPr, gitProvider: 'GITLAB' }, false],
        ] as const) {
            await openPanel(session)
            expect(Boolean(theSwitch())).toBe(shown)
            cleanup()
            useChangesState.setState({ sessions: {} })
            window.localStorage.clear()
        }
    })

    test('off by default: the review goes to December only', async () => {
        const stop = onReviewSendRequest(SESSION, () => {})
        await openPanel(openPr)
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        stop()
        expect(pullRequestReviewAPI.getFiles).not.toHaveBeenCalled()
    })

    test('on: December gets the review and so does pull request 7', async () => {
        const sent: unknown[] = []
        const stop = onReviewSendRequest(SESSION, (value) => sent.push(value))
        await openPanel(openPr)
        fireEvent.click(theSwitch()!)
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        stop()
        expect(sent).toHaveLength(1)
        await waitFor(() => expect(posts()).toHaveLength(1))
        expect(posts()[0]).toEqual([
            { sessionId: SESSION, number: 7 },
            {
                event: 'COMMENT',
                commitId: HEAD,
                comments: [{ path: 'src/a.ts', line: 11, side: 'RIGHT', body: 'fix' }],
            },
        ])
    })

    test('a failed post: December still has the review, one grey line and Try again', async () => {
        pullRequestReviewAPI.review = mock(async () => {
            throw new ApiError('no', 403)
        }) as never
        const sent: unknown[] = []
        const stop = onReviewSendRequest(SESSION, (value) => sent.push(value))
        await openPanel(openPr)
        fireEvent.click(theSwitch()!)
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        stop()
        expect(sent).toHaveLength(1)
        expect(await screen.findByText('Could not post on the pull request.')).not.toBeNull()
        expect(screen.queryByTestId('review-draft')).toBeNull()

        pullRequestReviewAPI.review = mock(async () => ({ ok: true })) as never
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(posts()).toHaveLength(1))
        await waitFor(() =>
            expect(screen.queryByText('Could not post on the pull request.')).toBeNull()
        )
    })
})
