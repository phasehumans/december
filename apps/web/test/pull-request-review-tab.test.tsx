import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, screen, cleanup, fireEvent, act, waitFor, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { PullRequestsWorkspace } =
    await import('../src/features/preview/components/PullRequestsWorkspace')
const { pullRequestReviewAPI } = await import('../src/features/pullrequests/api/pullRequestReview')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { ApiError } = await import('../src/shared/api/client')
const { buildFixPrompt, pendingCommentsKey } =
    await import('../src/features/preview/lib/pullRequestReview')

import type {
    PrCheck,
    PrThread,
    PullRequestDetail,
    PullRequestFiles,
    PullRequestTimeline,
} from '../src/features/pullrequests/types'

const SESSION = 'sess-pr'
const HEAD = 'a91c2f0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b'
const bot = { login: 'december-app[bot]', isBot: true, isDecember: true }
const person = { login: 'octocat', isBot: false, isDecember: false }

const detailOf = (over: Partial<PullRequestDetail> = {}): PullRequestDetail => ({
    number: 482,
    title: 'Stop the sandbox when a session is archived',
    body: 'Archiving a session now stops its sandbox.',
    state: 'open',
    author: bot,
    htmlUrl: 'https://github.com/acme/web/pull/482',
    headRef: 'december/stop-sandbox',
    baseRef: 'main',
    headSha: HEAD,
    headRepoFullName: 'acme/web',
    headBranchExists: true,
    additions: 68,
    deletions: 7,
    changedFiles: 2,
    commits: 3,
    mergeable: true,
    mergeableState: 'clean',
    mergeMethods: ['squash', 'merge'],
    reviewDecision: null,
    checks: { total: 2, passed: 1, failed: 1, pending: 0 },
    mergedAt: null,
    mergedBy: null,
    closedAt: null,
    ...over,
    viewer: {
        actingAs: 'user',
        login: 'octocat',
        canWrite: true,
        canMerge: true,
        canApprove: true,
        canDeleteBranch: false,
        ...over.viewer,
    },
})

const thread: PrThread = {
    id: 'PRRT_1',
    isResolved: false,
    isOutdated: false,
    path: 'src/a.ts',
    line: 3,
    startLine: null,
    side: 'RIGHT',
    diffHunk: '@@ -1,2 +1,3 @@\n const a = 1\n+const b = 2\n+const c = 3',
    comments: [
        {
            id: 1,
            databaseId: 901,
            author: bot,
            body: 'Archive first, then stop.',
            createdAt: '2026-12-13T10:00:00Z',
        },
    ],
}

const timeline: PullRequestTimeline = {
    items: [
        {
            kind: 'commits',
            id: 'c1',
            createdAt: '2026-12-13T09:00:00Z',
            author: bot,
            count: 3,
            lastSha: HEAD,
        },
        {
            kind: 'review',
            id: 'r1',
            createdAt: '2026-12-13T10:00:00Z',
            author: bot,
            state: 'commented',
            body: '',
            threads: [thread],
        },
        {
            kind: 'comment',
            id: 'k1',
            createdAt: '2026-12-13T11:00:00Z',
            comment: {
                id: 5,
                author: person,
                body: 'Also stop the preview port.',
                createdAt: '2026-12-13T11:00:00Z',
            },
        },
    ],
    threads: [thread],
}

const failedCheck: PrCheck = {
    id: 'run-1',
    name: 'server integration',
    status: 'completed',
    conclusion: 'failure',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: '2026-12-13T10:03:05Z',
    detailsUrl: 'https://github.com/acme/web/runs/1',
    summary: 'FAIL test/session.archive.test.ts',
    annotations: [
        { path: 'test/session.archive.test.ts', line: 88, level: 'failure', message: 'boom' },
    ],
}
const passedCheck: PrCheck = {
    ...failedCheck,
    id: 'run-2',
    name: 'typecheck',
    conclusion: 'success',
    summary: null,
    annotations: [],
}

const filesOf = (over: Partial<PullRequestFiles> = {}): PullRequestFiles => ({
    files: [
        {
            path: 'src/a.ts',
            previousPath: null,
            status: 'modified',
            additions: 2,
            deletions: 0,
            patch: '@@ -1,2 +1,3 @@\n const a = 1\n+const b = 2\n+const c = 3',
        },
        {
            path: 'src/big.json',
            previousPath: null,
            status: 'modified',
            additions: 9000,
            deletions: 0,
            patch: null,
        },
    ],
    truncated: false,
    sha: null,
    ...over,
})

let detail: PullRequestDetail
// what the tab sent on the socket
let emitted: unknown[][] = []

const api = pullRequestReviewAPI as any

beforeEach(() => {
    // one socket for the whole test: a socket that is not connected is made again on use
    const socket = getSharedSocket()
    // connected, and nothing really sent: socket.io sets `connected` itself on a close
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    emitted = []
    socket.emit = ((event: string, ...args: unknown[]) => {
        emitted.push([event, ...args])
        return socket
    }) as any
    sessionStorage.clear()
    detail = detailOf()
    useAppStore.setState({
        pullRequest: {
            prNumber: 482,
            title: 'Stop the sandbox when a session is archived',
            state: 'open',
            headRef: 'december/stop-sandbox',
            baseRef: 'main',
            url: 'https://github.com/acme/web/pull/482',
            gitProvider: 'GITHUB',
        },
    } as any)
    sessionAPI.getSessionPullRequests = mock(async () => ({
        pullRequest: useAppStore.getState().pullRequest,
    }))
    sessionAPI.getSession = mock(async () => ({ id: SESSION, isArchived: false }) as any)
    api.getDetail = mock(async () => detail)
    api.getTimeline = mock(async () => timeline)
    api.getChecks = mock(async () => ({ headSha: HEAD, checks: [failedCheck, passedCheck] }))
    api.getCommits = mock(async () => ({
        commits: [
            {
                sha: HEAD,
                message: 'Archive the row before stopping the sandbox',
                author: bot,
                authorName: 'December',
                date: '2026-12-13T10:00:00Z',
            },
            {
                sha: 'c5e88a4aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                message: 'Stop the sandbox when a session is archived',
                author: null,
                authorName: 'Someone Else',
                date: '2026-12-13T08:00:00Z',
            },
        ],
    }))
    api.getFiles = mock(async (_id: string, sha?: string | null) => filesOf({ sha: sha ?? null }))
    for (const name of [
        'comment',
        'review',
        'merge',
        'markReady',
        'setState',
        'resolveThread',
        'deleteBranch',
    ]) {
        api[name] = mock(async () => ({ ok: true }))
    }
})

afterEach(() => {
    cleanup()
    getSharedSocket().off('pull_request_updated')
    useAppStore.setState({ pullRequest: null } as any)
})

const renderTab = (onSendToChat?: (text: string) => Promise<boolean>) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <PullRequestsWorkspace sessionId={SESSION} onSendToChat={onSendToChat} />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

const openTab = async (name: RegExp) => {
    fireEvent.click(await screen.findByRole('tab', { name }))
}

describe('PR tab: Conversation (M1)', () => {
    test('header, views, description, timeline, thread, failed check and merge box', async () => {
        renderTab(async () => true)
        expect(await screen.findByText('Archiving a session now stops its sandbox.')).not.toBeNull()
        expect(screen.getByText('Open')).not.toBeNull()
        expect(screen.getByText('#482')).not.toBeNull()
        expect(screen.getByText(/December wants to merge 3 commits into/)).not.toBeNull()
        // checks count reads "1 failed"
        expect(screen.getByRole('tab', { name: /Checks 1 failed/ })).not.toBeNull()
        expect(screen.getByRole('tab', { name: /Files changed 2/ })).not.toBeNull()
        expect(screen.getByRole('link', { name: 'Open on GitHub' }).getAttribute('href')).toBe(
            detail.htmlUrl
        )

        expect(await screen.findByText('Also stop the preview port.')).not.toBeNull()
        expect(screen.getByText('Archive first, then stop.')).not.toBeNull()
        expect(screen.getByTestId('thread-line-highlighted').textContent).toContain('const c = 3')
        expect(await screen.findByText('1 of 2 checks failed')).not.toBeNull()
        expect(screen.getByText('No conflicts with main')).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Squash and merge' })).not.toBeNull()
        // the December app gets the mark, nobody gets initials
        expect(screen.getAllByTestId('avatar-december').length).toBeGreaterThan(0)
    })

    test('merge asks once more and sends the method and the head sha', async () => {
        renderTab()
        fireEvent.click(await screen.findByRole('button', { name: 'Squash and merge' }))
        expect(api.merge).toHaveBeenCalledTimes(0)
        fireEvent.click(screen.getByRole('button', { name: 'Confirm squash and merge' }))
        await waitFor(() =>
            expect(api.merge).toHaveBeenCalledWith(SESSION, { method: 'squash', sha: HEAD })
        )
        await waitFor(() => expect(useAppStore.getState().pullRequest?.state).toBe('merged'))
    })

    test('the method menu lists what the repo allows, squash first', async () => {
        renderTab()
        fireEvent.click(await screen.findByRole('button', { name: 'Merge method' }))
        const items = screen.getAllByRole('menuitemcheckbox').map((item) => item.textContent)
        expect(items).toEqual(['Squash and merge', 'Merge pull request'])
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Merge pull request' }))
        fireEvent.click(screen.getByRole('button', { name: 'Merge pull request' }))
        fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }))
        await waitFor(() =>
            expect(api.merge).toHaveBeenCalledWith(SESSION, { method: 'merge', sha: HEAD })
        )
    })

    test('R6: the method menu closes on a click outside and on Escape, and takes the arrow keys', async () => {
        renderTab()
        const trigger = await screen.findByRole('button', { name: 'Merge method' })
        fireEvent.click(trigger)
        expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(2)
        fireEvent.mouseDown(document.body)
        expect(screen.queryByRole('menuitemcheckbox')).toBeNull()

        fireEvent.click(trigger)
        // the chosen method has the focus; the arrows move it
        const rows = screen.getAllByRole('menuitemcheckbox')
        expect(document.activeElement).toBe(rows[0]!)
        fireEvent.keyDown(document, { key: 'ArrowDown' })
        expect(document.activeElement).toBe(rows[1]!)
        fireEvent.keyDown(document, { key: 'ArrowUp' })
        expect(document.activeElement).toBe(rows[0]!)
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
        expect(document.activeElement).toBe(trigger)
    })

    test('S6: conflicts turn merge off and offer Fix with December', async () => {
        detail = detailOf({ mergeable: false, mergeableState: 'dirty' })
        const onSend = mock(async (_text: string) => true)
        renderTab(onSend)
        expect(await screen.findByText('Conflicts with main')).not.toBeNull()
        const merge = screen.getByRole('button', { name: 'Squash and merge' }) as HTMLButtonElement
        expect(merge.disabled).toBe(true)
        const row = screen.getByText('Conflicts with main').parentElement!
        fireEvent.click(within(row).getByRole('button', { name: 'Fix with December' }))
        expect(onSend).toHaveBeenCalledWith(
            buildFixPrompt({
                number: 482,
                headRef: 'december/stop-sandbox',
                request: { kind: 'conflicts', baseRef: 'main' },
            })
        )
        expect(await within(row).findByRole('button', { name: 'Sent to chat' })).not.toBeNull()
    })

    test('out of credits: Fix with December sends nothing and never says sent', async () => {
        detail = detailOf({ mergeable: false, mergeableState: 'dirty' })
        const onSend = mock(async (_text: string) => false)
        renderTab(onSend)
        const row = (await screen.findByText('Conflicts with main')).parentElement!
        fireEvent.click(within(row).getByRole('button', { name: 'Fix with December' }))
        await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
        expect(within(row).queryByRole('button', { name: 'Sent to chat' })).toBeNull()
        expect(within(row).getByRole('button', { name: 'Fix with December' })).not.toBeNull()
    })

    test('R4: two fast clicks on Fix with December send one message', async () => {
        detail = detailOf({ mergeable: false, mergeableState: 'dirty' })
        let done: (sent: boolean) => void = () => {}
        const onSend = mock(
            (_text: string) => new Promise<boolean>((resolve) => void (done = resolve))
        )
        renderTab(onSend)
        const row = (await screen.findByText('Conflicts with main')).parentElement!
        const button = within(row).getByRole('button', {
            name: 'Fix with December',
        }) as HTMLButtonElement
        // the two clicks come before the page draws again
        act(() => {
            button.click()
            button.click()
        })
        expect(onSend).toHaveBeenCalledTimes(1)
        // off while it sends
        expect(button.disabled).toBe(true)
        await act(async () => done(true))
        expect(await within(row).findByRole('button', { name: 'Sent to chat' })).not.toBeNull()
        expect(onSend).toHaveBeenCalledTimes(1)
    })

    test('R4: a send that fails shows a red line and the button works again', async () => {
        detail = detailOf({ mergeable: false, mergeableState: 'dirty' })
        let fail = true
        const onSend = mock(async (_text: string) => {
            if (fail) throw new Error('socket down')
            return true
        })
        renderTab(onSend)
        const row = (await screen.findByText('Conflicts with main')).parentElement!
        fireEvent.click(within(row).getByRole('button', { name: 'Fix with December' }))
        expect((await within(row).findByRole('alert')).textContent).toBe(
            'Could not send to the chat. Try again.'
        )
        const button = within(row).getByRole('button', {
            name: 'Fix with December',
        }) as HTMLButtonElement
        expect(button.disabled).toBe(false)
        fail = false
        fireEvent.click(button)
        expect(await within(row).findByRole('button', { name: 'Sent to chat' })).not.toBeNull()
        expect(within(row).queryByRole('alert')).toBeNull()
    })

    test('S8: read only, the actions are off with one line', async () => {
        detail = detailOf({ viewer: { canWrite: false, canMerge: false } as any })
        renderTab()
        expect(
            await screen.findByText('You can read this pull request but not change it.')
        ).not.toBeNull()
        expect(
            (screen.getByRole('button', { name: 'Squash and merge' }) as HTMLButtonElement).disabled
        ).toBe(true)
        expect(
            (screen.getByRole('button', { name: 'Comment' }) as HTMLButtonElement).disabled
        ).toBe(true)
        expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull()
    })

    test('S3: a draft offers Ready for review', async () => {
        detail = detailOf({ state: 'draft' })
        renderTab()
        fireEvent.click(await screen.findByRole('button', { name: 'Ready for review' }))
        await waitFor(() => expect(api.markReady).toHaveBeenCalledWith(SESSION))
    })

    test('S4: merged shows who merged, Delete branch and Archive session', async () => {
        detail = detailOf({
            state: 'merged',
            mergedAt: '2026-12-13T11:00:00Z',
            mergedBy: person,
            viewer: { canDeleteBranch: true } as any,
        })
        renderTab()
        expect(await screen.findByText(/Merged by octocat/)).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }))
        await waitFor(() => expect(api.deleteBranch).toHaveBeenCalledWith(SESSION))
        expect(await screen.findByRole('button', { name: 'Archive session' })).not.toBeNull()
    })

    test('an older merged pull request does not offer Archive session (M1-A)', async () => {
        // the session's newest pull request is #490, still open; this one (#482) merged before
        useAppStore.setState({ pullRequest: { prNumber: 490, state: 'open' } })
        detail = detailOf({ state: 'merged', mergedAt: '2026-12-13T11:00:00Z', mergedBy: person })
        renderTab()
        expect(await screen.findByText(/Merged by octocat/)).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Archive session' })).toBeNull()
    })

    test('S5: closed offers Reopen', async () => {
        detail = detailOf({ state: 'closed', closedAt: '2026-12-13T11:00:00Z' })
        renderTab()
        fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }))
        await waitFor(() => expect(api.setState).toHaveBeenCalledWith(SESSION, 'open'))
    })

    test('a comment, Close pull request, a thread reply and Resolve', async () => {
        renderTab()
        const box = await screen.findByLabelText('Leave a comment')
        fireEvent.change(box, { target: { value: 'Looks good' } })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        await waitFor(() =>
            expect(api.comment).toHaveBeenCalledWith(SESSION, { body: 'Looks good' })
        )

        fireEvent.click(screen.getByRole('button', { name: 'Close pull request' }))
        await waitFor(() => expect(api.setState).toHaveBeenCalledWith(SESSION, 'closed'))

        fireEvent.change(await screen.findByLabelText('Reply'), { target: { value: 'Done' } })
        fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
        await waitFor(() =>
            expect(api.comment).toHaveBeenCalledWith(SESSION, { body: 'Done', replyTo: 901 })
        )
        fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))
        await waitFor(() => expect(api.resolveThread).toHaveBeenCalledWith(SESSION, 'PRRT_1', true))
    })

    test('Fix with December on a thread sends the thread to the chat', async () => {
        const onSend = mock(async (_text: string) => true)
        renderTab(onSend)
        const threadBox = await screen.findByTestId('review-thread')
        fireEvent.click(within(threadBox).getByRole('button', { name: 'Fix with December' }))
        expect(onSend).toHaveBeenCalledWith(
            buildFixPrompt({
                number: 482,
                headRef: 'december/stop-sandbox',
                request: { kind: 'thread', thread },
            })
        )
    })

    test('no chat to send to: no Fix with December', async () => {
        renderTab()
        await screen.findByTestId('review-thread')
        expect(screen.queryByRole('button', { name: 'Fix with December' })).toBeNull()
    })
})

describe('PR tab: Commits, Checks, Files changed', () => {
    test('M2: a commit row opens that commit in Files changed, the chip goes back', async () => {
        renderTab()
        await openTab(/^Commits/)
        expect(
            await screen.findByText('Archive the row before stopping the sandbox')
        ).not.toBeNull()
        expect(screen.getByText(/Someone Else/)).not.toBeNull()
        fireEvent.click(
            screen.getByText('Stop the sandbox when a session is archived', { selector: 'span' })
        )
        await waitFor(() =>
            expect(api.getFiles).toHaveBeenCalledWith(
                SESSION,
                'c5e88a4aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
            )
        )
        expect(await screen.findByText('c5e88a4')).not.toBeNull()
        // one commit: no line comments
        expect(screen.queryByRole('button', { name: /Comment on line/ })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Show all commits' }))
        await waitFor(() => expect(api.getFiles).toHaveBeenCalledWith(SESSION, null))
    })

    test('M3: failed first with its log lines, Fix with December, running and passed', async () => {
        const onSend = mock(async (_text: string) => true)
        api.getChecks = mock(async () => ({
            headSha: HEAD,
            checks: [
                failedCheck,
                {
                    ...passedCheck,
                    id: 'run-3',
                    name: 'web tests',
                    status: 'in_progress',
                    conclusion: null,
                },
                passedCheck,
            ],
        }))
        renderTab(onSend)
        await openTab(/^Checks/)
        expect(await screen.findByTestId('check-failed')).not.toBeNull()
        expect(screen.getByTestId('check-log').textContent).toContain(
            'test/session.archive.test.ts:88 boom'
        )
        expect(within(screen.getByTestId('check-failed')).getByText('3m 05s')).not.toBeNull()
        expect(within(screen.getByTestId('check-running')).getByText('Running')).not.toBeNull()
        fireEvent.click(
            within(screen.getByTestId('check-failed')).getByRole('button', {
                name: 'Fix with December',
            })
        )
        expect(onSend.mock.calls[0]![0]).toContain('has a failed check: server integration.')
        expect(screen.getByTestId('check-passed')).not.toBeNull()
    })

    test('M4: files start open with no Viewed box (#656); a big file says so', async () => {
        renderTab()
        await openTab(/^Files changed/)
        const big = await screen.findByTestId('pr-file-src/big.json')
        expect(within(big).getByText('Too large to show here')).not.toBeNull()
        fireEvent.click(within(big).getByRole('button', { expanded: true }))
        expect(within(big).queryByText('Too large to show here')).toBeNull()

        expect(screen.queryByRole('checkbox', { name: 'Viewed' })).toBeNull()
        expect(screen.queryByText(/viewed/i)).toBeNull()
    })

    test('an existing thread shows under its line', async () => {
        renderTab()
        await openTab(/^Files changed/)
        const file = await screen.findByTestId('pr-file-src/a.ts')
        expect(await within(file).findByText('Archive first, then stop.')).not.toBeNull()
    })

    test('pending comments survive, list as pending and go as one review', async () => {
        renderTab()
        await openTab(/^Files changed/)
        const file = await screen.findByTestId('pr-file-src/a.ts')
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 2' }))
        fireEvent.change(screen.getByLabelText('Line comment'), {
            target: { value: 'Rename b' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Add to review' }))
        expect(screen.getByTestId('pending-comment').textContent).toContain('Rename b')
        // kept for a reload
        expect(sessionStorage.getItem(pendingCommentsKey(SESSION, 482))).toContain('Rename b')

        fireEvent.click(screen.getByRole('button', { name: /^Review ?1$/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Submit review' }))
        await waitFor(() =>
            expect(api.review).toHaveBeenCalledWith(SESSION, {
                event: 'COMMENT',
                commitId: HEAD,
                comments: [{ path: 'src/a.ts', line: 2, side: 'RIGHT', body: 'Rename b' }],
            })
        )
        await waitFor(() => expect(screen.queryByTestId('pending-comment')).toBeNull())
        expect(sessionStorage.getItem(pendingCommentsKey(SESSION, 482))).toBeNull()
    })

    test('R11: a zero count of a file is not shown, as in Changes', async () => {
        renderTab()
        await openTab(/^Files changed/)
        // src/a.ts: 2 lines added, none removed
        const file = await screen.findByTestId('pr-file-src/a.ts')
        expect(within(file).getByText('+2')).not.toBeNull()
        expect(within(file).queryByText('-0')).toBeNull()
    })

    test('R3: the line comment box has the keys and the question of the Changes box', async () => {
        renderTab()
        await openTab(/^Files changed/)
        const file = await screen.findByTestId('pr-file-src/a.ts')
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 2' }))
        const box = () => screen.getByLabelText('Line comment') as HTMLTextAreaElement

        // Cancel with typed text asks first, and Keep goes back to the text
        fireEvent.change(box(), { target: { value: 'Rename b' } })
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(screen.getByText('Discard this comment?')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
        expect(box().value).toBe('Rename b')
        expect(screen.queryByText('Discard this comment?')).toBeNull()

        // Esc asks too; a second Esc keeps; Discard closes the box
        fireEvent.keyDown(box(), { key: 'Escape' })
        expect(screen.getByText('Discard this comment?')).not.toBeNull()
        fireEvent.keyDown(box(), { key: 'Escape' })
        expect(screen.queryByText('Discard this comment?')).toBeNull()
        fireEvent.keyDown(box(), { key: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
        expect(screen.queryByLabelText('Line comment')).toBeNull()

        // an empty box closes with no question
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 2' }))
        fireEvent.keyDown(box(), { key: 'Escape' })
        expect(screen.queryByLabelText('Line comment')).toBeNull()

        // Shift+Enter is a new line; Enter adds the comment to the review
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 2' }))
        fireEvent.change(box(), { target: { value: 'Rename b' } })
        fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
        expect(screen.queryByTestId('pending-comment')).toBeNull()
        fireEvent.keyDown(box(), { key: 'Enter' })
        expect(screen.getByTestId('pending-comment').textContent).toContain('Rename b')
        expect(screen.queryByLabelText('Line comment')).toBeNull()
    })

    test('shift-click a second + makes a range; Comment now posts one comment', async () => {
        renderTab()
        await openTab(/^Files changed/)
        const file = await screen.findByTestId('pr-file-src/a.ts')
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 2' }))
        fireEvent.click(within(file).getByRole('button', { name: 'Comment on line 3' }), {
            shiftKey: true,
        })
        fireEvent.change(screen.getByLabelText('Line comment'), { target: { value: 'Both' } })
        fireEvent.click(screen.getByRole('button', { name: 'Comment now' }))
        await waitFor(() =>
            expect(api.review).toHaveBeenCalledWith(SESSION, {
                event: 'COMMENT',
                commitId: HEAD,
                comments: [
                    { path: 'src/a.ts', line: 3, startLine: 2, side: 'RIGHT', body: 'Both' },
                ],
            })
        )
    })

    test('M5: Approve is off on your own pull request, with the reason', async () => {
        detail = detailOf({ viewer: { canApprove: false } as any })
        renderTab()
        await openTab(/^Files changed/)
        fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
        expect((screen.getByRole('radio', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(
            true
        )
        expect(
            (screen.getByRole('radio', { name: 'Request changes' }) as HTMLButtonElement).disabled
        ).toBe(true)
        expect(
            screen.getByText('GitHub does not let the author approve or request changes.')
        ).not.toBeNull()
    })

    test('Approve sends the head sha', async () => {
        renderTab()
        await openTab(/^Files changed/)
        fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
        fireEvent.click(screen.getByRole('radio', { name: 'Approve' }))
        fireEvent.click(screen.getByRole('button', { name: 'Submit review' }))
        await waitFor(() =>
            expect(api.review).toHaveBeenCalledWith(SESSION, {
                event: 'APPROVE',
                commitId: HEAD,
                comments: [],
            })
        )
    })

    test('a review is anchored to the head the shown diff was read at', async () => {
        const shown = 'f'.repeat(40)
        api.getFiles = mock(async () => filesOf({ headSha: shown }))
        renderTab()
        await openTab(/^Files changed/)
        fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
        fireEvent.click(screen.getByRole('radio', { name: 'Approve' }))
        fireEvent.click(screen.getByRole('button', { name: 'Submit review' }))
        await waitFor(() =>
            expect(api.review).toHaveBeenCalledWith(SESSION, {
                event: 'APPROVE',
                commitId: shown,
                comments: [],
            })
        )
    })

    test('Send to December puts the pending comments in the chat and clears them', async () => {
        const onSend = mock(async (_text: string) => true)
        sessionStorage.setItem(
            pendingCommentsKey(SESSION, 482),
            JSON.stringify([
                { id: 'p1', path: 'src/a.ts', line: 3, side: 'RIGHT', body: 'Use a const' },
            ])
        )
        renderTab(onSend)
        await openTab(/^Files changed/)
        expect(await screen.findByTestId('pending-comment')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /^Review ?1$/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        expect(onSend).toHaveBeenCalledWith(
            buildFixPrompt({
                number: 482,
                headRef: 'december/stop-sandbox',
                request: {
                    kind: 'pending',
                    comments: [
                        { id: 'p1', path: 'src/a.ts', line: 3, side: 'RIGHT', body: 'Use a const' },
                    ],
                    body: '',
                },
            })
        )
        expect(api.review).toHaveBeenCalledTimes(0)
        await waitFor(() => expect(screen.queryByTestId('pending-comment')).toBeNull())
    })

    test('Send to December that sends nothing (out of credits) keeps the pending comments', async () => {
        const onSend = mock(async (_text: string) => false)
        sessionStorage.setItem(
            pendingCommentsKey(SESSION, 482),
            JSON.stringify([
                { id: 'p1', path: 'src/a.ts', line: 3, side: 'RIGHT', body: 'Use a const' },
            ])
        )
        renderTab(onSend)
        await openTab(/^Files changed/)
        expect(await screen.findByTestId('pending-comment')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /^Review ?1$/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
        await act(async () => {})
        expect(screen.getByTestId('pending-comment')).not.toBeNull()
        expect(sessionStorage.getItem(pendingCommentsKey(SESSION, 482))).toContain('Use a const')
    })
})

describe('PR tab: live, states, GitLab', () => {
    test('C11-A: a pull_request_updated event for this session reads again', async () => {
        renderTab()
        await screen.findByText('Archiving a session now stops its sandbox.')
        const calls = api.getDetail.mock.calls.length
        const fire = (payload: unknown) => {
            for (const listener of getSharedSocket().listeners('pull_request_updated')) {
                ;(listener as (value: unknown) => void)(payload)
            }
        }
        await act(async () => {
            fire({ sessionId: 'another-session', number: 1, event: 'pull_request' })
        })
        expect(api.getDetail.mock.calls.length).toBe(calls)
        detail = detailOf({ title: 'Renamed on GitHub' })
        await act(async () => {
            fire({ sessionId: SESSION, number: 482, event: 'pull_request_review' })
        })
        // one read after the burst of events (2.5 s), not one per event
        expect(
            await screen.findByText('Renamed on GitHub', undefined, { timeout: 4000 })
        ).not.toBeNull()
    })

    test('C11-A: the tab joins the session room, so an idle session gets the event', async () => {
        renderTab()
        await screen.findByText('Archiving a session now stops its sandbox.')
        expect(emitted).toContainEqual(['join_session', SESSION])
    })

    test('the listener goes away on unmount', async () => {
        const view = renderTab()
        await screen.findByText('Archiving a session now stops its sandbox.')
        expect(getSharedSocket().listeners('pull_request_updated').length).toBe(1)
        view.unmount()
        expect(getSharedSocket().listeners('pull_request_updated').length).toBe(0)
    })

    test('S9: a rate limit says when, and Retry reads again', async () => {
        let calls = 0
        api.getDetail = mock(async () => {
            calls += 1
            if (calls === 1) {
                throw new ApiError('GitHub rate limit reached. Try again at 14:05.', 429)
            }
            return detail
        })
        renderTab()
        expect(
            await screen.findByText('GitHub rate limit reached. Try again at 14:05.')
        ).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('Archiving a session now stops its sandbox.')).not.toBeNull()
    })

    test('S9: any other failure shows the drawing and Retry', async () => {
        api.getDetail = mock(async () => {
            throw new ApiError('GitHub did not answer. Try again.', 502)
        })
        renderTab()
        expect(await screen.findByText('Could not load the pull request')).not.toBeNull()
        expect(screen.getByTestId('workspace-empty-state')).not.toBeNull()
    })

    test('no GitHub access: the summary, one line and Connect GitHub', async () => {
        api.getDetail = mock(async () => {
            throw new ApiError('Connect GitHub to see this pull request.', 403)
        })
        renderTab()
        expect(await screen.findByTestId('pr-connect-github')).not.toBeNull()
        expect(screen.getByText('Connect GitHub to see this pull request.')).not.toBeNull()
        expect(screen.getByRole('link', { name: 'Connect GitHub' })).not.toBeNull()
        expect(screen.getByTestId('pull-request-view')).not.toBeNull()
    })

    test('Q1: GitLab keeps the summary and never asks the review routes', async () => {
        useAppStore.setState({
            pullRequest: {
                prNumber: 9,
                gitProvider: 'GITLAB',
                title: 'Fix login',
                url: 'https://gitlab.com/acme/web/-/merge_requests/9',
                state: 'open',
                headRef: 'feat/login',
            },
        } as any)
        renderTab()
        expect(await screen.findByRole('link', { name: /open on gitlab/i })).not.toBeNull()
        expect(api.getDetail).toHaveBeenCalledTimes(0)
        expect(screen.queryByRole('tab')).toBeNull()
    })

    test('S1: the stored summary shows at once while GitHub answers', async () => {
        api.getDetail = mock(() => new Promise<PullRequestDetail>(() => {}))
        renderTab()
        expect(screen.getByText('Stop the sandbox when a session is archived')).not.toBeNull()
        expect(screen.getByText('Open')).not.toBeNull()
        expect(screen.queryByTestId('pr-skeleton')).toBeNull()
        expect(await screen.findByTestId('pr-skeleton')).not.toBeNull()
    })
})

describe('PR tab on a phone (P1, P2)', () => {
    const originalMatchMedia = window.matchMedia
    beforeEach(() => {
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width'),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as never
    })
    afterEach(() => {
        window.matchMedia = originalMatchMedia
    })

    test('the bottom bar has Comment and Merge; Merge opens the merge box in a sheet', async () => {
        renderTab()
        const bar = await screen.findByTestId('pr-bottom-bar')
        expect(within(bar).getByRole('button', { name: 'Comment' })).not.toBeNull()
        expect(screen.queryByTestId('merge-box')).toBeNull()
        fireEvent.click(within(bar).getByRole('button', { name: 'Merge' }))
        expect(await screen.findByTestId('merge-box')).not.toBeNull()
        expect(screen.getByRole('tab', { name: /^Files/ })).not.toBeNull()
    })

    test('Files shows Review n in the bar, and the review in a sheet', async () => {
        sessionStorage.setItem(
            pendingCommentsKey(SESSION, 482),
            JSON.stringify([{ id: 'p1', path: 'src/a.ts', line: 3, side: 'RIGHT', body: 'x' }])
        )
        renderTab()
        await openTab(/^Files/)
        const bar = await screen.findByTestId('pr-bottom-bar')
        fireEvent.click(within(bar).getByRole('button', { name: /^Review ?1$/ }))
        expect(await screen.findByTestId('review-panel')).not.toBeNull()
    })
})
