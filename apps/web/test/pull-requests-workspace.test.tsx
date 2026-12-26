import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, afterEach, beforeEach, mock } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

import { useAppStore } from '../src/app/store'
import { getSharedSocket } from '../src/features/generation/api/generation'
import { PullRequestsWorkspace } from '../src/features/preview/components/PullRequestsWorkspace'
import {
    pullRequestListOf,
    useSessionPullRequests,
} from '../src/features/preview/hooks/useSessionPullRequests'
import { pullRequestReviewAPI } from '../src/features/pullrequests/api/pullRequestReview'
import { sessionAPI } from '../src/features/sessions/api/session'
import { useSessionController } from '../src/features/sessions/hooks/useSessionController'
import { ApiError } from '../src/shared/api/client'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const {
    render: renderView,
    renderHook,
    screen,
    cleanup,
    waitFor,
    act,
    fireEvent,
} = await import('@testing-library/react')

// "Create pull request" refreshes the session queries, so the view needs a query client
const render = (ui: React.ReactElement) =>
    renderView(ui, {
        wrapper: ({ children }: { children: React.ReactNode }) => (
            <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
        ),
    })

// #680: the count of the tab, after a run whose stream is closed
describe('the pull requests of a session, live', () => {
    const SESSION = 'sess-live-count'
    const pullRequest = {
        prNumber: 1,
        title: 'Add dark mode',
        state: 'open',
        headRef: 'december/x',
    }
    let saved: { pullRequest: any; pullRequests?: any[] }
    const fire = (event: unknown) =>
        act(() => {
            const socket = getSharedSocket()
            for (const listener of [...socket.listeners('agent_event')]) (listener as any)(event)
        })
    const renderCount = async () => {
        const hook = renderHook(
            () =>
                pullRequestListOf(
                    useSessionPullRequests(SESSION).data,
                    useAppStore((state) => state.pullRequest)
                ).length,
            {
                wrapper: ({ children }: { children: React.ReactNode }) => (
                    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
                ),
            }
        )
        await waitFor(() => expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledTimes(1))
        expect(hook.result.current).toBe(0)
        return hook.result
    }

    beforeEach(() => {
        saved = { pullRequest: null }
        sessionAPI.getSessionPullRequests = mock(async () => saved) as any
        useAppStore.setState({ pullRequest: null, activeProjectId: SESSION } as any)
    })

    afterEach(() => {
        cleanup()
        getSharedSocket().off('agent_event')
        useAppStore.setState({ pullRequest: null, activeProjectId: null } as any)
    })

    test('counts the pull request the worker opened at the end of the run', async () => {
        const count = await renderCount()
        saved = { pullRequest, pullRequests: [pullRequest] }
        fire({ type: 'AgentEnd', sessionId: SESSION })
        fire({ type: 'PullRequestUpdate', sessionId: SESSION, pullRequest })
        expect(count.current).toBe(1)
        // the list of the server is read again too
        await waitFor(() => expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledTimes(2))
    })

    test('counts one that came with no event, when the worker is done with the run', async () => {
        const count = await renderCount()
        saved = { pullRequest, pullRequests: [pullRequest] }
        fire({ type: 'RunClosed', sessionId: 'another-session', runFollows: false })
        expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledTimes(1)
        fire({ type: 'RunClosed', sessionId: SESSION, runFollows: false })
        await waitFor(() => expect(count.current).toBe(1))
    })
})

describe('Functional Pull Requests Workspace (Ticket #587)', () => {
    beforeEach(() => {
        useAppStore.setState({
            pullRequest: null,
        })
        // the view reads the pull request each time it opens: by default the session has none
        sessionAPI.getSessionPullRequests = mock(async () => ({ pullRequest: null }))
        // these tests are about the summary: the review routes find no GitHub pull request
        // (the review tab has its own tests in pull-request-review-tab.test.tsx)
        pullRequestReviewAPI.getDetail = mock(async () => {
            throw new ApiError('This session has no GitHub pull request.', 409)
        })
    })

    afterEach(() => {
        cleanup()
    })

    test('a pull request saved on the session shows no made-up checks or base branch', async () => {
        // the server sends only what the session row saved
        useAppStore.setState({
            pullRequest: {
                prNumber: 21,
                title: 'Add dark mode',
                url: 'https://github.com/acme/web/pull/21',
                state: 'merged',
                headRef: 'december/dark-mode',
                diffSummary: { additions: 40, deletions: 3 },
            },
        })

        render(<PullRequestsWorkspace sessionId="sess-saved-21" />)
        await screen.findByTestId('pull-request-view')

        expect(screen.getByText('Add dark mode')).not.toBeNull()
        expect(screen.getByText('+40')).not.toBeNull()
        expect(screen.getByText('-3')).not.toBeNull()
        expect(screen.queryByText('main')).toBeNull()
        expect(screen.queryByText('Continuous Integration')).toBeNull()
        expect(screen.queryByText('All checks passed')).toBeNull()
        expect(screen.queryByText(/files? changed/)).toBeNull()
        // no checks or tests the run did not do are claimed
        expect(screen.queryByText(/Verification Notes/i)).toBeNull()
        expect(screen.queryByText(/executed cleanly/i)).toBeNull()
    })

    test('renders live PR status badge, number, title, branches, diff summary, and github link', async () => {
        const mockPr = {
            prNumber: 88,
            title: 'Add search filter to dashboard',
            url: 'https://github.com/phasehumans/december/pull/88',
            state: 'open',
            headRef: 'december/sess-test-88',
            baseRef: 'main',
            diffSummary: {
                additions: 120,
                deletions: 15,
                changedFiles: 4,
            },
            ciStatus: 'passing' as const,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }

        useAppStore.setState({
            pullRequest: mockPr,
        })

        render(<PullRequestsWorkspace sessionId="sess-test-88" />)
        await screen.findByTestId('pull-request-view')

        // Status badge
        expect(screen.getByText('Open')).not.toBeNull()

        // PR title and number
        expect(screen.getByText(/#88/)).not.toBeNull()
        expect(screen.getByText('Add search filter to dashboard')).not.toBeNull()

        // Branches
        expect(screen.getAllByText('december/sess-test-88').length).toBeGreaterThan(0)
        expect(screen.getByText('main')).not.toBeNull()

        // Diff summary metrics
        expect(screen.getByText('+120')).not.toBeNull()
        expect(screen.getByText('-15')).not.toBeNull()
        expect(screen.getByText('4 files changed')).not.toBeNull()

        // GitHub external link
        const githubLink = screen.getByRole('link', { name: /open on github/i })
        expect(githubLink).not.toBeNull()
        expect(githubLink.getAttribute('href')).toBe(
            'https://github.com/phasehumans/december/pull/88'
        )
        expect(githubLink.getAttribute('target')).toBe('_blank')

        // CI status
        expect(screen.getByText('Checks')).not.toBeNull()
        expect(screen.getByText('Passed')).not.toBeNull()
    })

    test('R2: no saved title reads as the number, never a made-up title', () => {
        useAppStore.setState({ pullRequest: { prNumber: 5, state: 'open', title: '' } })
        render(<PullRequestsWorkspace sessionId="sess-test-5" />)
        expect(screen.getByText('Pull request #5')).not.toBeNull()
        expect(screen.queryByText(/Autonomous Task Changes/)).toBeNull()
        // the number is in the title, not twice
        expect(screen.queryByText('#5')).toBeNull()
    })

    test('fetches PR data on mount when pullRequest store is null', async () => {
        const mockPr = {
            prNumber: 99,
            title: 'Implement terminal bridge',
            url: 'https://github.com/phasehumans/december/pull/99',
            state: 'open',
            headRef: 'december/sess-mount-99',
            baseRef: 'main',
            diffSummary: {
                additions: 45,
                deletions: 2,
                changedFiles: 1,
            },
            ciStatus: 'pending' as const,
        }

        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: mockPr,
        }))

        render(<PullRequestsWorkspace sessionId="sess-mount-99" />)

        // Should call sessionAPI.getSessionPullRequests
        expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledWith('sess-mount-99')
    })

    test('names no branch before a pull request when the session has no saved branch', async () => {
        render(<PullRequestsWorkspace sessionId="sess-no-pr" />)

        expect(await screen.findByText(/no pull request yet/i)).not.toBeNull()
        // no promise of a pull request: opening one can be off for the session
        expect(screen.queryByText(/will be generated/i)).toBeNull()
        // the branch prefix is a setting: the name is not `december/<id>` for every user
        expect(screen.queryByText(/december\/sess-no-pr/)).toBeNull()
    })

    test('before a pull request: the drawing and one title, no branch sentence', async () => {
        render(<PullRequestsWorkspace sessionId="sess-no-pr" branch="feat/ai-sess-no-pr" />)

        expect(await screen.findByText('No pull request yet')).not.toBeNull()
        expect(screen.getByTestId('workspace-empty-state')).not.toBeNull()
        expect(screen.queryByText('feat/ai-sess-no-pr')).toBeNull()
    })

    test('a run that pushed only a branch shows no pull request and no checks', async () => {
        // what the worker sends when "open pull request" is off: no number, no checks
        useAppStore.setState({
            pullRequest: {
                title: 'Refactor the cart',
                state: 'branch',
                headRef: 'feat/cart',
                baseRef: 'main',
                diffSummary: { additions: 0, deletions: 0, changedFiles: 3 },
                ciStatus: 'pending',
            },
        })
        render(<PullRequestsWorkspace sessionId="sess-branch" />)

        expect(await screen.findByText(/no pull request yet/i)).not.toBeNull()
        expect(screen.queryByText('Open')).toBeNull()
        expect(screen.queryByText(/checks running/i)).toBeNull()
        expect(screen.queryByText('+0')).toBeNull()
    })

    test('"No pull request yet" does not show while the pull request is on the way', async () => {
        let answer: (value: { pullRequest: any }) => void = () => {}
        sessionAPI.getSessionPullRequests = mock(
            () =>
                new Promise<{ pullRequest: any }>((resolve) => {
                    answer = resolve
                })
        )
        render(<PullRequestsWorkspace sessionId="sess-slow" />)
        expect(screen.queryByText(/no pull request yet/i)).toBeNull()

        await act(async () => {
            answer({
                pullRequest: { prNumber: 3, title: 'Slow one', state: 'open', headRef: 'feat/s' },
            })
        })
        expect(await screen.findByText('Slow one')).not.toBeNull()
    })

    test('a failed read says so and Retry reads again', async () => {
        let calls = 0
        sessionAPI.getSessionPullRequests = mock(async () => {
            calls += 1
            if (calls === 1) throw new Error('offline')
            return {
                pullRequest: { prNumber: 4, title: 'Back again', state: 'open', headRef: 'f' },
            }
        })
        render(<PullRequestsWorkspace sessionId="sess-fail" />)

        expect(await screen.findByText(/could not load the pull request/i)).not.toBeNull()
        expect(screen.queryByText(/no pull request yet/i)).toBeNull()
        await act(async () => {
            screen.getByRole('button', { name: 'Try again' }).click()
        })
        expect(await screen.findByText('Back again')).not.toBeNull()
        expect(calls).toBe(2)
    })

    test('opening the view reads the pull request again, so a merge on the host shows', async () => {
        useAppStore.setState({
            pullRequest: { prNumber: 12, title: 'Ship it', state: 'open', headRef: 'feat/ship' },
        })
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: { prNumber: 12, title: 'Ship it', state: 'merged', headRef: 'feat/ship' },
        }))
        render(<PullRequestsWorkspace sessionId="sess-ship" />)

        expect(await screen.findByText('Merged')).not.toBeNull()
        expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledWith('sess-ship')
    })

    test('a new message empties the store: the pull request is read again', async () => {
        const pr = { prNumber: 14, title: 'Keep me', state: 'open', headRef: 'feat/keep' }
        useAppStore.setState({ pullRequest: pr })
        sessionAPI.getSessionPullRequests = mock(async () => ({ pullRequest: pr }))
        render(<PullRequestsWorkspace sessionId="sess-keep" />)
        await waitFor(() => expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledTimes(1))

        await act(async () => {
            useAppStore.getState().setPullRequest(null)
        })
        await waitFor(() => expect(sessionAPI.getSessionPullRequests).toHaveBeenCalledTimes(2))
        expect(await screen.findByText('Keep me')).not.toBeNull()
    })

    test('shows the real branch and no fixed commit author', () => {
        useAppStore.setState({
            pullRequest: {
                prNumber: 7,
                title: 'Rename the settings page',
                state: 'open',
                baseRef: 'main',
                diffSummary: { additions: 1, deletions: 1, changedFiles: 1 },
                ciStatus: 'passing' as const,
            } as any,
        })

        render(<PullRequestsWorkspace sessionId="sess-7" branch="feat/ai-sess-7" />)

        expect(screen.getAllByText('feat/ai-sess-7').length).toBeGreaterThan(0)
        expect(screen.queryByText(/december\/sess-7/)).toBeNull()
        // the commit author is a setting (December, or the user with December as co-author)
        expect(screen.queryByText(/December Agent/)).toBeNull()
    })

    test('a draft pull request reads Draft, not Closed', () => {
        useAppStore.setState({
            pullRequest: { prNumber: 5, title: 'Wip', state: 'draft', headRef: 'feat/wip' },
        })
        render(<PullRequestsWorkspace sessionId="sess-draft" />)

        expect(screen.getByText('Draft')).not.toBeNull()
        expect(screen.queryByText('Closed')).toBeNull()
    })

    test('a link that is not a web link is not shown', () => {
        useAppStore.setState({
            pullRequest: {
                prNumber: 6,
                title: 'Bad link',
                url: 'javascript:alert(1)',
                state: 'open',
                headRef: 'feat/x',
            },
        })
        const { container } = render(<PullRequestsWorkspace sessionId="sess-link" />)

        expect(screen.queryByRole('link')).toBeNull()
        expect(container.querySelector('a[href^="javascript"]')).toBeNull()
    })

    test('a GitLab merge request names GitLab and shows no made-up line counts', () => {
        useAppStore.setState({
            pullRequest: {
                prNumber: 9,
                gitProvider: 'GITLAB',
                title: 'Fix login',
                url: 'https://gitlab.com/acme/web/-/merge_requests/9',
                state: 'open',
                headRef: 'feat/login',
            },
        })
        render(<PullRequestsWorkspace sessionId="sess-gitlab" />)

        expect(screen.getByRole('link', { name: /open on gitlab/i })).not.toBeNull()
        expect(screen.queryByText('+0')).toBeNull()
        expect(screen.queryByText('-0')).toBeNull()
        // nothing is known about the diff: no empty Diff Summary box
        expect(screen.queryByText('Diff Summary')).toBeNull()
    })

    test('the answer of a session left before it came does not show on the next one', async () => {
        let answerFirst: (value: { pullRequest: any }) => void = () => {}
        sessionAPI.getSessionPullRequests = mock((sessionId: string) =>
            sessionId === 'sess-first'
                ? new Promise<{ pullRequest: any }>((resolve) => {
                      answerFirst = resolve
                  })
                : Promise.resolve({
                      pullRequest: { prNumber: 2, title: 'Second', state: 'open', headRef: 'b' },
                  })
        )

        const view = render(<PullRequestsWorkspace sessionId="sess-first" />)
        view.rerender(<PullRequestsWorkspace sessionId="sess-second" />)
        expect(await screen.findByText('Second')).not.toBeNull()

        await act(async () => {
            answerFirst({
                pullRequest: { prNumber: 1, title: 'First', state: 'open', headRef: 'a' },
            })
        })
        expect(screen.queryByText('First')).toBeNull()
        expect(useAppStore.getState().pullRequest?.prNumber).toBe(2)
    })

    test('opening another session drops the pull request of the one before', async () => {
        useAppStore.setState({
            pullRequest: { prNumber: 1, title: 'First', state: 'open', headRef: 'a' },
        })
        sessionAPI.getSessionDetail = mock(async () => ({
            session: { id: 'sess-second', title: 'Second' },
            chatMessages: [],
        })) as any

        const client = new QueryClient()
        const { result } = renderHook(
            () =>
                useSessionController(
                    'sessions',
                    () => {},
                    () => {},
                    { current: 'sessions' }
                ),
            {
                wrapper: ({ children }) => (
                    <QueryClientProvider client={client}>
                        <MemoryRouter>{children}</MemoryRouter>
                    </QueryClientProvider>
                ),
            }
        )

        await act(async () => {
            await result.current.openProject({ projectId: 'sess-second' })
        })
        await waitFor(() => expect(useAppStore.getState().pullRequest).toBeNull())
    })
})

describe('Create pull request on a pushed branch', () => {
    const pushed = {
        title: 'Refactor the cart',
        state: 'branch',
        headRef: 'feat/cart',
        baseRef: 'main',
        diffSummary: { additions: 0, deletions: 0, changedFiles: 3 },
    }

    beforeEach(() => {
        useAppStore.setState({ pullRequest: null })
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pushedBranch: null,
        }))
    })

    afterEach(() => {
        cleanup()
    })

    test('no button when no run pushed the branch', async () => {
        render(<PullRequestsWorkspace sessionId="sess-none" branch="feat/none" />)
        expect(await screen.findByText(/no pull request yet/i)).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
    })

    test('the pushed branch from the server read shows the button', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pushedBranch: 'feat/after-reload',
        }))
        render(<PullRequestsWorkspace sessionId="sess-reload" />)
        expect(await screen.findByRole('button', { name: 'Create pull request' })).not.toBeNull()
    })

    test('a click opens the pull request through the server and shows it', async () => {
        useAppStore.setState({ pullRequest: pushed })
        let answer: (value: { pullRequest: any; created: boolean }) => void = () => {}
        const create = mock(
            () =>
                new Promise<{ pullRequest: any; created: boolean }>((resolve) => {
                    answer = resolve
                })
        )
        sessionAPI.createSessionPullRequest = create
        render(<PullRequestsWorkspace sessionId="sess-cart" />)

        fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }))
        expect(create).toHaveBeenCalledWith('sess-cart')
        // the button waits while the host opens it
        const pending = await screen.findByRole('button', { name: 'Creating pull request…' })
        expect((pending as HTMLButtonElement).disabled).toBe(true)

        await act(async () => {
            answer({
                pullRequest: {
                    prNumber: 31,
                    title: 'feat: Refactor the cart',
                    state: 'open',
                    headRef: 'feat/cart',
                    url: 'https://github.com/acme/shop/pull/31',
                },
                created: true,
            })
        })
        expect(await screen.findByText('#31')).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
        expect(useAppStore.getState().pullRequest?.prNumber).toBe(31)
    })

    test('a refused request shows the error and keeps the button', async () => {
        useAppStore.setState({ pullRequest: pushed })
        sessionAPI.createSessionPullRequest = mock(async () => {
            throw new Error('GitHub did not open the pull request. Try again.')
        })
        render(<PullRequestsWorkspace sessionId="sess-refused" />)

        fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }))
        expect(
            (await screen.findByRole('alert')).textContent?.includes('GitHub did not open')
        ).toBe(true)
        expect(screen.getByRole('button', { name: 'Create pull request' })).not.toBeNull()
        expect(useAppStore.getState().pullRequest?.prNumber).toBeUndefined()
    })
})

describe('PR tab review round 2: empty states and the list', () => {
    const DIFF = [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1 +1 @@',
        '-old',
        '+new',
        '',
    ].join('\n')

    beforeEach(() => {
        useAppStore.setState({ pullRequest: null, gitDiff: null })
        pullRequestReviewAPI.getDetail = mock(async () => {
            throw new ApiError('This session has no GitHub pull request.', 409)
        })
    })

    afterEach(() => {
        cleanup()
        useAppStore.setState({ gitDiff: null })
    })

    test('E2-B: a session with no repository shows "No repository" and no button', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pullRequests: [],
            hasRepository: false,
        }))
        render(<PullRequestsWorkspace sessionId="sess-norepo" onSendToChat={async () => true} />)
        expect(await screen.findByText('No repository')).not.toBeNull()
        expect(screen.queryByRole('button')).toBeNull()
    })

    test('E3-B: an asked pull request shows "Opens when this run ends"', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pullRequests: [],
            hasRepository: true,
            pullRequestAsked: true,
        }))
        render(<PullRequestsWorkspace sessionId="sess-asked" />)
        expect(await screen.findByText('Opens when this run ends')).not.toBeNull()
        expect(screen.queryByText(/no pull request yet/i)).toBeNull()
    })

    test('E1-B: changes and no pushed branch: Create pull request asks in the chat', async () => {
        useAppStore.setState({ gitDiff: DIFF })
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pullRequests: [],
            hasRepository: true,
        }))
        const sent: string[] = []
        render(
            <PullRequestsWorkspace
                sessionId="sess-ask"
                onSendToChat={async (text) => {
                    sent.push(text)
                    return true
                }}
            />
        )
        fireEvent.click(await screen.findByRole('button', { name: 'Create pull request' }))
        await waitFor(() => expect(sent).toEqual(['Create a pull request']))
    })

    test('E1-B: no changes and nothing pushed: no button', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: null,
            pullRequests: [],
            hasRepository: true,
        }))
        render(<PullRequestsWorkspace sessionId="sess-nothing" onSendToChat={async () => true} />)
        expect(await screen.findByText(/no pull request yet/i)).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
    })

    const newest = {
        prNumber: 482,
        title: 'Add CSV export to reports',
        state: 'open',
        headRef: 'december/csv-export',
        diffSummary: { additions: 214, deletions: 18 },
    }
    const older = {
        prNumber: 476,
        title: 'Fix date column in CSV export',
        state: 'merged',
        headRef: 'december/csv-dates',
        diffSummary: { additions: 12, deletions: 5 },
    }

    test('M1-A: two pull requests show a list; a row opens that one and back returns', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: newest,
            pullRequests: [newest, older],
            hasRepository: true,
        }))
        const asked: unknown[] = []
        pullRequestReviewAPI.getDetail = mock(async (target: unknown) => {
            asked.push(target)
            throw new ApiError('This session has no GitHub pull request.', 409)
        })
        render(<PullRequestsWorkspace sessionId="sess-two" />)

        expect(await screen.findByTestId('pull-request-list')).not.toBeNull()
        expect(screen.getAllByTestId('pull-request-row')).toHaveLength(2)
        expect(screen.getByText('Merged')).not.toBeNull()

        fireEvent.click(screen.getByText('Fix date column in CSV export'))
        expect(await screen.findByTestId('pull-request-view')).not.toBeNull()
        // the older one is asked for by its number
        expect(asked).toContainEqual({ sessionId: 'sess-two', number: 476 })

        fireEvent.click(screen.getByRole('button', { name: 'Pull requests' }))
        expect(await screen.findByTestId('pull-request-list')).not.toBeNull()
    })

    test('M1-A: one pull request opens straight, with no list', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: newest,
            pullRequests: [newest],
            hasRepository: true,
        }))
        render(<PullRequestsWorkspace sessionId="sess-one" />)
        expect(await screen.findByTestId('pull-request-view')).not.toBeNull()
        expect(screen.queryByTestId('pull-request-list')).toBeNull()
    })

    test('a run that opens a new pull request adds it to the list from the store', async () => {
        sessionAPI.getSessionPullRequests = mock(async () => ({
            pullRequest: older,
            pullRequests: [older],
            hasRepository: true,
        }))
        render(<PullRequestsWorkspace sessionId="sess-live" />)
        expect(await screen.findByTestId('pull-request-view')).not.toBeNull()
        await act(async () => {
            useAppStore.setState({ pullRequest: newest })
        })
        expect(await screen.findByTestId('pull-request-list')).not.toBeNull()
        expect(screen.getAllByTestId('pull-request-row')).toHaveLength(2)
    })
})
