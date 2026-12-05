import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, mock, afterEach, beforeEach } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

import { useAppStore } from '../src/app/store'
import { WorkspaceHeaderActions } from '../src/features/preview/components/WorkspaceHeaderActions'
import { WorkspaceHeaderViewTabs } from '../src/features/preview/components/WorkspaceHeaderViewTabs'
import { sessionAPI } from '../src/features/sessions/api/session'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')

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

    test('a refused Create pull request shows the error in its title', async () => {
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
        await waitFor(() =>
            expect(button.getAttribute('title')).toBe('Connect GitHub to open the pull request.')
        )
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

    test('WorkspaceHeaderActions 3 dots menu opens and shows actions without Session insights', async () => {
        sessionAPI.getSession = mock(async () => ({
            id: 'session-insights-test',
            title: 'Test App',
            type: 'WEB' as const,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            projectId: 'proj-1',
            projectName: 'Test App',
            lastMessage: 'hello',
        }))

        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <WorkspaceHeaderActions
                        projectId="session-insights-test"
                        projectName="Test App"
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        // Open 3 dots menu
        const moreButtons = screen.getAllByRole('button')
        const threeDotsButton =
            moreButtons.find(
                (btn) =>
                    btn.getAttribute('aria-label')?.includes('More') ||
                    btn.innerHTML.includes('lucide-more-horizontal')
            ) || moreButtons[moreButtons.length - 1]
        fireEvent.click(threeDotsButton)

        // Menu items should show Rename, Tags and Archive, and no Download ZIP (removed)
        expect(await screen.findByRole('button', { name: /Rename/i })).not.toBeNull()
        expect(await screen.findByRole('button', { name: /Tags/i })).not.toBeNull()
        expect(await screen.findByRole('button', { name: /Archive/i })).not.toBeNull()
        expect(screen.queryByRole('button', { name: /Download ZIP/i })).toBeNull()

        // Session insights should not be in the menu
        expect(screen.queryByRole('button', { name: /Session insights/i })).toBeNull()
    })
})
