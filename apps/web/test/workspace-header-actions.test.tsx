import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, mock, afterEach, beforeEach } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom checks for the input event once, when it loads: load it after the dom is up,
// or a typed value never reaches a textarea's onChange
const { render, screen, fireEvent, cleanup, waitFor, within } =
    await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { WorkspaceHeaderActions } =
    await import('../src/features/preview/components/WorkspaceHeaderActions')
const { WorkspaceHeaderViewTabs } =
    await import('../src/features/preview/components/WorkspaceHeaderViewTabs')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { NEW_SESSION_REQUEST_EVENT } = await import('../src/shared/lib/appEvents')

describe('Ticket #401: Workspace Header Actions, PR Badge, and Feedback Integration', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        useAppStore.setState({ pullRequest: null })
        queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                },
            },
        })
    })

    afterEach(() => {
        cleanup()
    })

    test('PR badge is hidden when session has no pull request metadata', async () => {
        sessionAPI.getSession = mock(async () => ({
            id: 'session-no-pr',
            title: 'Project Without PR',
            type: 'WEB' as const,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            projectId: null,
            projectName: null,
            lastMessage: 'hello',
            prNumber: null,
            prState: null,
        }))

        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <WorkspaceHeaderActions
                        projectId="session-no-pr"
                        projectName="Project Without PR"
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        // Wait for query to settle
        await waitFor(() => {
            const prBadge = screen.queryByTitle(/Open Pull Request/i)
            expect(prBadge).toBeNull()
        })
    })

    const baseSession = {
        type: 'WEB' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        projectId: 'proj-1',
        projectName: 'feature-awesome',
        lastMessage: 'hello',
    }

    const renderActions = (projectId: string) =>
        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <WorkspaceHeaderActions projectId={projectId} projectName="feature-awesome" />
                </MemoryRouter>
            </QueryClientProvider>
        )

    test('PR badge shows the real number, title, branch and link of a saved pull request', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-with-pr',
            title: 'feature-awesome',
            prNumber: 401,
            prState: 'open' as const,
            prTitle: 'Add a rate limit to login',
            prBranch: 'december/rate-limit',
            repoUrl: 'https://github.com/acme/web.git',
        }))
        const open = mock(() => null)
        window.open = open as unknown as typeof window.open

        renderActions('session-with-pr')

        const prBadge = await screen.findByTitle('Open pull request #401')
        expect(screen.getByText('#401')).not.toBeNull()

        fireEvent.mouseEnter(prBadge)
        expect(await screen.findByText('Add a rate limit to login')).not.toBeNull()
        expect(screen.getByText('december/rate-limit')).not.toBeNull()
        // no made-up title or branch
        expect(screen.queryByText(/feat\(workspace\)/)).toBeNull()
        expect(screen.queryByText(/feature\//)).toBeNull()

        fireEvent.click(prBadge)
        expect(open).toHaveBeenCalledWith(
            'https://github.com/acme/web/pull/401',
            '_blank',
            'noopener,noreferrer'
        )
    })

    test('a session with only a repository shows no badge and no made-up number', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-repo-only',
            title: 'feature-awesome',
            prNumber: null,
            githubRepoUrl: 'https://github.com/phasehumans/december',
            repoUrl: 'https://github.com/phasehumans/december',
        }))

        renderActions('session-repo-only')

        await waitFor(() => expect(sessionAPI.getSession).toHaveBeenCalled())
        expect(screen.queryByTitle(/pull request #/i)).toBeNull()
        expect(screen.queryByText('#1')).toBeNull()
    })

    test('a pull request a run opened shows from the store with its own link', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-live-pr',
            title: 'feature-awesome',
        }))
        useAppStore.setState({
            pullRequest: {
                prNumber: 12,
                title: 'Fix the cart total',
                url: 'https://gitlab.com/acme/shop/-/merge_requests/12',
                state: 'open',
                headRef: 'december/cart',
            },
        })
        const open = mock(() => null)
        window.open = open as unknown as typeof window.open

        renderActions('session-live-pr')

        const prBadge = await screen.findByTitle('Open pull request #12')
        fireEvent.click(prBadge)
        expect(open).toHaveBeenCalledWith(
            'https://gitlab.com/acme/shop/-/merge_requests/12',
            '_blank',
            'noopener,noreferrer'
        )
        expect(screen.queryByText('Create pull request')).toBeNull()
    })

    test('B1-B: the workspace header leaves the PR to the PR tab', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-status-part',
            title: 'feature-awesome',
            prNumber: 7,
        }))
        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <WorkspaceHeaderActions
                        projectId="session-status-part"
                        projectName="feature-awesome"
                        part="status"
                        onTogglePreview={() => {}}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )
        expect(await screen.findByLabelText('Hide workspace')).not.toBeNull()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(screen.queryByTitle('Pull request #7')).toBeNull()
    })

    test('a pull request with no known link shows the number and opens nothing', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-no-link',
            title: 'feature-awesome',
            prNumber: 5,
        }))
        const open = mock(() => null)
        window.open = open as unknown as typeof window.open

        renderActions('session-no-link')

        const prBadge = await screen.findByTitle('Pull request #5')
        fireEvent.click(prBadge)
        expect(open).not.toHaveBeenCalled()
    })

    test('a pushed branch with no pull request shows Create pull request, which opens one', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-pushed',
            title: 'feature-awesome',
        }))
        useAppStore.setState({
            pullRequest: { state: 'branch', headRef: 'december/rate-limit', title: '' },
        })
        sessionAPI.createSessionPullRequest = mock(async () => ({
            created: true,
            pullRequest: {
                prNumber: 77,
                title: 'Add a rate limit',
                url: 'https://github.com/acme/web/pull/77',
                state: 'open',
                headRef: 'december/rate-limit',
            },
        }))

        renderActions('session-pushed')

        const button = await screen.findByRole('button', { name: 'Create pull request' })
        fireEvent.click(button)
        await waitFor(() =>
            expect(sessionAPI.createSessionPullRequest).toHaveBeenCalledWith('session-pushed')
        )
        // after it opens: the badge, no button
        expect(await screen.findByTitle('Open pull request #77')).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
    })

    test('a refused Create pull request shows the error in its tooltip', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-refused',
            title: 'feature-awesome',
        }))
        useAppStore.setState({
            pullRequest: { state: 'branch', headRef: 'december/fix', title: '' },
        })
        sessionAPI.createSessionPullRequest = mock(async () => {
            throw new Error('Connect GitHub to open the pull request.')
        })

        renderActions('session-refused')

        const button = await screen.findByRole('button', { name: 'Create pull request' })
        fireEvent.click(button)
        await waitFor(() => expect(button.getAttribute('data-error')).toBe('true'))
        expect(screen.getByText('Connect GitHub to open the pull request.')).not.toBeNull()
    })

    test('no Create pull request without a pushed branch', async () => {
        sessionAPI.getSession = mock(async () => ({
            ...baseSession,
            id: 'session-nothing',
            title: 'feature-awesome',
        }))

        renderActions('session-nothing')

        await waitFor(() => expect(sessionAPI.getSession).toHaveBeenCalled())
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
    })

    test('WorkspaceHeaderViewTabs does not show hardcoded PR #97 when no PRs exist', () => {
        const setActiveTab = mock()
        const onCloseTab = mock()
        const onAddTab = mock()
        const onReorderTabs = mock()

        render(
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'desktop']}
                activeTab="changes"
                setActiveTab={setActiveTab}
                onCloseTab={onCloseTab}
                onAddTab={onAddTab}
                onReorderTabs={onReorderTabs}
            />
        )

        // There should not be any tab or text named "PR #97"
        expect(screen.queryByText('PR #97')).toBeNull()

        // Open + add tab dropdown
        const buttons = screen.getAllByRole('button')
        const plusButton =
            buttons.find((btn) => btn.innerHTML.includes('lucide-plus')) ||
            buttons[buttons.length - 1]
        fireEvent.click(plusButton)

        // Pull requests submenu trigger should not be present when no PRs exist
        expect(screen.queryByText('Pull requests')).toBeNull()
    })

    test('WorkspaceHeaderViewTabs shows PR tab when available PR is provided', () => {
        const setActiveTab = mock()
        const onCloseTab = mock()
        const onAddTab = mock()
        const onReorderTabs = mock()

        const realPr = {
            id: 'pull_requests' as const,
            label: 'PR #401',
            icon: <span>PR</span>,
        }

        render(
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'pull_requests']}
                activeTab="pull_requests"
                setActiveTab={setActiveTab}
                onCloseTab={onCloseTab}
                onAddTab={onAddTab}
                onReorderTabs={onReorderTabs}
                availablePrs={[realPr]}
            />
        )

        expect(screen.getByText('PR #401')).not.toBeNull()
    })

    const sessionRow = (extra: Record<string, unknown> = {}) => ({
        id: 'session-menu-test',
        title: 'Test App',
        type: 'WEB' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        projectId: 'proj-1',
        projectName: 'Test App',
        lastMessage: 'hello',
        ...extra,
    })

    const openMenu = async (path = '/') => {
        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter initialEntries={[path]}>
                    <WorkspaceHeaderActions projectId="session-menu-test" projectName="Test App" />
                </MemoryRouter>
            </QueryClientProvider>
        )
        // the menu waits for the session, so the session rows show
        await waitFor(() =>
            expect(queryClient.getQueryData(['session', 'session-menu-test'])).toBeTruthy()
        )
        const threeDots = screen
            .getAllByRole('button')
            .find(
                (btn) =>
                    btn.innerHTML.includes('lucide-ellipsis') ||
                    btn.innerHTML.includes('more-horizontal')
            )
        fireEvent.click(threeDots ?? screen.getAllByRole('button').at(-1)!)
    }

    const itemLabels = () => screen.getAllByRole('menuitem').map((item) => item.textContent)

    test('the 3 dots menu: every row, in its groups, and no Stop when nothing runs', async () => {
        sessionAPI.getSession = mock(async () => sessionRow())
        await openMenu()

        await waitFor(() => expect(itemLabels()).toContain('Delete'))
        expect(itemLabels()).toEqual([
            'Copy link',
            'Pin',
            'Rename',
            'Edit tag',
            'Session insights',
            'Give feedback',
            'Report session',
            'Archive',
            'Delete',
        ])
        expect(screen.queryByText('Download ZIP')).toBeNull()
    })

    test('a pinned session shows Unpin; a repo session shows New session in this repository', async () => {
        sessionAPI.getSession = mock(async () =>
            sessionRow({
                pinnedAt: new Date().toISOString(),
                githubRepoOwner: 'acme',
                githubRepoName: 'app',
            })
        )
        await openMenu()

        await waitFor(() => expect(itemLabels()).toContain('Unpin'))
        expect(itemLabels()).toContain('New session in this repository')
        expect(itemLabels()).not.toContain('Pin')
    })

    test('Stop session shows while the sandbox runs and calls the stop endpoint', async () => {
        sessionAPI.getSession = mock(async () =>
            sessionRow({ vmStatus: 'RUNNING', sandboxStatus: 'RUNNING' })
        )
        const { sandboxAPI } = await import('../src/features/profile/api/sandbox')
        const originalStop = sandboxAPI.stop
        const stopped: string[] = []
        sandboxAPI.stop = mock(async (sessionId: string) => {
            stopped.push(sessionId)
            return { sessionId, vmStatus: 'STOPPED', sandboxStatus: 'PAUSED' }
        })
        try {
            await openMenu()
            const stop = await screen.findByRole('menuitem', { name: 'Stop session' })
            fireEvent.click(stop)
            await waitFor(() => expect(stopped).toEqual(['session-menu-test']))
        } finally {
            sandboxAPI.stop = originalStop
        }
    })

    test('R2: a refused unarchive from the menu says so', async () => {
        sessionAPI.getSession = mock(async () => sessionRow({ isArchived: true }))
        const originalUnarchive = sessionAPI.unarchiveSession
        sessionAPI.unarchiveSession = mock(async () => {
            throw new Error('Could not update the session')
        })
        try {
            await openMenu()
            fireEvent.click(await screen.findByRole('menuitem', { name: 'Unarchive' }))
            expect((await screen.findByRole('alert')).textContent).toContain(
                'Could not update the session'
            )
        } finally {
            sessionAPI.unarchiveSession = originalUnarchive
        }
    })

    test('R2: a refused rename and a refused tag save from the header say so', async () => {
        const { WorkspaceHeader } =
            await import('../src/features/preview/components/WorkspaceHeader')
        sessionAPI.getSession = mock(async () => sessionRow())
        const originalRename = sessionAPI.renameSession
        const originalTags = sessionAPI.updateSessionTags
        sessionAPI.renameSession = mock(async () => {
            throw new Error('Could not rename the session')
        })
        sessionAPI.updateSessionTags = mock(async () => {
            throw new Error('Could not update the tags')
        })
        try {
            render(
                <QueryClientProvider client={queryClient}>
                    <MemoryRouter>
                        <WorkspaceHeader
                            projectId="session-menu-test"
                            projectName="Test App"
                            sessionTag="frontend"
                        />
                    </MemoryRouter>
                </QueryClientProvider>
            )
            fireEvent.doubleClick(screen.getByText('Test App'))
            const field = screen.getByDisplayValue('Test App')
            fireEvent.change(field, { target: { value: 'New name' } })
            fireEvent.keyDown(field, { key: 'Enter' })
            expect((await screen.findByRole('alert')).textContent).toContain(
                'Could not rename the session'
            )
            expect(sessionAPI.renameSession).toHaveBeenCalledWith('session-menu-test', 'New name')

            fireEvent.doubleClick(screen.getByText('frontend'))
            const dialog = await screen.findByRole('dialog')
            const tagField = within(dialog).getByDisplayValue('frontend')
            fireEvent.change(tagField, { target: { value: 'backend' } })
            fireEvent.submit(tagField.closest('form')!)
            await waitFor(() =>
                expect(screen.getByRole('alert').textContent).toContain('Could not update the tags')
            )
        } finally {
            sessionAPI.renameSession = originalRename
            sessionAPI.updateSessionTags = originalTags
        }
    })

    test('Delete of the open session leaves through the new session step of the app', async () => {
        sessionAPI.getSession = mock(async () => sessionRow())
        const originalDelete = sessionAPI.deleteSession
        sessionAPI.deleteSession = mock(async () => {})
        useAppStore.setState({ activeProjectId: 'session-menu-test' })
        let leaves = 0
        const onLeave = () => void leaves++
        window.addEventListener(NEW_SESSION_REQUEST_EVENT, onLeave)
        try {
            await openMenu('/sessions/session-menu-test')
            fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
            const dialog = await screen.findByRole('dialog', { name: 'Delete this session' })
            fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
            await waitFor(() =>
                expect(sessionAPI.deleteSession).toHaveBeenCalledWith('session-menu-test')
            )
            // the app's step marks the way home first, so the gone session is never looked up
            expect(leaves).toBe(1)
        } finally {
            window.removeEventListener(NEW_SESSION_REQUEST_EVENT, onLeave)
            sessionAPI.deleteSession = originalDelete
            useAppStore.setState({ activeProjectId: null })
        }
    })

    test('Copy link copies the session url', async () => {
        sessionAPI.getSession = mock(async () => sessionRow())
        const copied: string[] = []
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async (text: string) => void copied.push(text) },
        })
        await openMenu()
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }))
        await waitFor(() =>
            expect(copied).toEqual([`${window.location.origin}/sessions/session-menu-test`])
        )
        expect(await screen.findByRole('menuitem', { name: 'Link copied' })).not.toBeNull()
    })

    test('Report session sends a report with the session', async () => {
        sessionAPI.getSession = mock(async () => sessionRow())
        const { profileAPI } = await import('../src/features/profile/api/profile')
        const originalSubmit = profileAPI.submitFeedback
        const sent: unknown[] = []
        profileAPI.submitFeedback = mock(async (data: unknown) => {
            sent.push(data)
            return { message: 'ok' }
        })
        try {
            await openMenu()
            fireEvent.click(await screen.findByRole('menuitem', { name: 'Report session' }))
            const box = await screen.findByPlaceholderText('What went wrong…')
            fireEvent.change(box, { target: { value: 'it got stuck' } })
            // Send turns on once the typed text is in state
            await waitFor(() =>
                expect(
                    (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled
                ).toBe(false)
            )
            fireEvent.submit(box.closest('form')!)
            await waitFor(() =>
                expect(sent).toEqual([
                    {
                        rating: null,
                        feedback: 'it got stuck',
                        kind: 'report',
                        sessionId: 'session-menu-test',
                    },
                ])
            )
        } finally {
            profileAPI.submitFeedback = originalSubmit
        }
    })
})
