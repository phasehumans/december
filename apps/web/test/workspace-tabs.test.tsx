import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, renderHook, screen, cleanup, fireEvent, act, waitFor, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { MemoryRouter } = await import('react-router-dom')
const { WorkspaceScreen } = await import('../src/features/preview/components/WorkspaceScreen')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { useMobileWorkspaceTabs } =
    await import('../src/features/preview/hooks/useMobileWorkspaceTabs')
const { findFileDiff, parseUnifiedGitDiff } =
    await import('../src/features/preview/utils/diffParser')
const { recallSessionTab, rememberSessionTab } =
    await import('../src/features/preview/lib/workspaceLayout')
const { realPullRequestOf } = await import('../src/features/preview/lib/pullRequestState')
const {
    clearWorkspaceTabRequest,
    peekWorkspaceTabRequest,
    requestWorkspaceChanges,
    requestWorkspaceTab,
} = await import('../src/features/preview/lib/workspaceTabRequest')

const GIT_DIFF = `diff --git a/apps/server/src/modules/auth/auth.routes.ts b/apps/server/src/modules/auth/auth.routes.ts
index 100..200 100644
--- a/apps/server/src/modules/auth/auth.routes.ts
+++ b/apps/server/src/modules/auth/auth.routes.ts
@@ -8,3 +8,4 @@ import x
 import { authController } from './auth.controller'
+import { rateLimit } from '@/middleware/rate-limit'
@@ -14,1 +15,2 @@
-authRouter.post('/login', authController.login)
+authRouter.post('/login', rateLimit(), authController.login)
+export default authRouter
diff --git a/apps/server/test/auth.test.ts b/apps/server/test/auth.test.ts
new file mode 100644
--- /dev/null
+++ b/apps/server/test/auth.test.ts
@@ -0,0 +1,2 @@
+test('blocks the 6th try', () => {})
+test('lets 5 through', () => {})`

const planMessage = (items: Array<[string, 'pending' | 'in_progress' | 'done']>): Message => ({
    id: `plan-${items.length}-${items.filter(([, s]) => s === 'done').length}`,
    role: 'assistant',
    content: '',
    blocks: [
        {
            type: 'command',
            toolCallId: 'call-plan',
            toolName: 'update_plan',
            toolInput: { items: items.map(([text, status]) => ({ text, status })) },
            status: 'success',
        },
    ],
})

const realMatchMedia = window.matchMedia
const realScrollIntoView = Element.prototype.scrollIntoView
const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
}

const scrolled: string[] = []

beforeEach(() => {
    useAppStore.setState({
        messages: [],
        gitDiff: null,
        gitStatus: null,
        activeProjectId: null,
        pullRequest: null,
        desktopViewport: null,
    })
    clearWorkspaceTabRequest()
    // the PR tab's count reads the session's pull requests: none on the server here
    sessionAPI.getSessionPullRequests = async () => ({ pullRequest: null, pullRequests: [] })
    setPhone(false)
    scrolled.length = 0
    Element.prototype.scrollIntoView = function (this: Element) {
        // a workspace tab also scrolls itself into view (review A33); these tests follow the diff files
        const id = this.getAttribute('data-testid')
        if (id) scrolled.push(id)
    } as typeof Element.prototype.scrollIntoView
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
    window.matchMedia = realMatchMedia
    Element.prototype.scrollIntoView = realScrollIntoView
})

describe('Changes tab', () => {
    test('a totals row over the diff: files, lines, and one Expand / Collapse all switch', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        render(<ChangesWorkspace />)

        const totals = screen.getByTestId('changes-totals')
        expect(within(totals).getByText('2 files')).not.toBeNull()
        expect(within(totals).getByText('+5')).not.toBeNull()
        expect(within(totals).getByText('-1')).not.toBeNull()

        // X1-A: every file starts closed
        const routes = screen.getByTestId('diff-file-apps/server/src/modules/auth/auth.routes.ts')
        expect(routes.getAttribute('data-expanded')).toBe('false')
        expect(screen.queryAllByTestId('diff-hunk')).toHaveLength(0)

        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
        expect(routes.getAttribute('data-expanded')).toBe('true')
        expect(screen.getByRole('button', { name: 'Collapse all' })).not.toBeNull()
    })

    test('the hunk row shows only the name git gives, no @@ numbers (DB2-B)', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        render(<ChangesWorkspace />)
        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
        const hunks = screen.getAllByTestId('diff-hunk').map((row) => row.textContent)
        expect(hunks).toContain('import x')
        expect(hunks.join(' ')).not.toContain('@@')
    })

    test('a request with a path opens that file, marks it in the tree and scrolls to it', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        const { rerender } = render(<ChangesWorkspace />)

        rerender(
            <ChangesWorkspace focus={{ path: '/workspace/apps/server/test/auth.test.ts', id: 1 }} />
        )

        const testFile = screen.getByTestId('diff-file-apps/server/test/auth.test.ts')
        expect(testFile.getAttribute('data-expanded')).toBe('true')
        expect(
            screen
                .getByTestId('diff-file-apps/server/src/modules/auth/auth.routes.ts')
                .getAttribute('data-expanded')
        ).toBe('false')
        expect(
            screen
                .getByTestId('diff-file-apps/server/test/auth.test.ts')
                .getAttribute('data-expanded')
        ).toBe('true')
        expect(scrolled).toEqual(['diff-file-apps/server/test/auth.test.ts'])
    })

    test('a request that comes before the diff waits for the file to show', () => {
        render(<ChangesWorkspace focus={{ path: 'auth.test.ts', id: 1 }} />)
        expect(screen.getByText('No changes yet')).not.toBeNull()
        expect(scrolled).toEqual([])

        act(() => {
            useAppStore.setState({ gitDiff: GIT_DIFF })
        })
        expect(
            screen
                .getByTestId('diff-file-apps/server/test/auth.test.ts')
                .getAttribute('data-expanded')
        ).toBe('true')
        expect(scrolled).toEqual(['diff-file-apps/server/test/auth.test.ts'])
    })

    test('a path finds its file: full, workspace or shorter paths', () => {
        const files = parseUnifiedGitDiff(GIT_DIFF)
        const routes = 'apps/server/src/modules/auth/auth.routes.ts'
        expect(findFileDiff(files, routes)?.filePath).toBe(routes)
        expect(findFileDiff(files, `/workspace/${routes}`)?.filePath).toBe(routes)
        expect(findFileDiff(files, 'auth/auth.routes.ts')?.filePath).toBe(routes)
        expect(findFileDiff(files, '/home/user/repo/apps/server/test/auth.test.ts')?.filePath).toBe(
            'apps/server/test/auth.test.ts'
        )
        expect(findFileDiff(files, 'routes.ts')).toBeNull()
        expect(findFileDiff(files, '')).toBeNull()
    })
})

const renderMainContent = (projectId?: string) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <WorkspaceScreenMainContent
                onOpenInNewTab={() => {}}
                isGenerating={false}
                iframeRef={React.createRef<HTMLIFrameElement>()}
                onIframeMessage={() => {}}
                showStructureOnly={false}
                projectId={projectId}
            />
        </QueryClientProvider>
    )

/** the whole screen, which reads the store the way the app does */
const renderScreen = () =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter>
                <WorkspaceScreen onPromptSubmit={() => {}} />
            </MemoryRouter>
        </QueryClientProvider>
    )

// a tab's label and its count, without the hidden "Close" tooltip text
const labelOf = (tab: HTMLElement) =>
    [tab.querySelector('.truncate'), tab.querySelector('[data-testid^="tab-count-"]')]
        .map((part) => part?.textContent ?? '')
        .join(' ')
        .trim()
const ALL_TABS = ['Changes', 'Artifacts', 'Computer', 'Editor', 'Terminal']
const tabLabels = () => screen.getAllByRole('tab').map(labelOf)
const activeTabLabel = () => labelOf(screen.getByRole('tab', { selected: true }))
const tabNamed = (label: string) =>
    screen.getAllByRole('tab').find((tab) => tab.querySelector('.truncate')?.textContent === label)!

describe('the phone tabs of a session', () => {
    const open = async (prNumber: number | null) => {
        setPhone(true)
        const pullRequest = prNumber ? { prNumber, title: 'Fix', state: 'open' } : null
        const read = mock(async () => ({
            pullRequest,
            pullRequests: pullRequest ? [pullRequest] : [],
            hasRepository: true,
        }))
        sessionAPI.getSessionPullRequests = read as typeof sessionAPI.getSessionPullRequests
        useAppStore.setState({ activeProjectId: 'phone-add' } as any)
        renderScreen()
        await waitFor(() => expect(read).toHaveBeenCalled())
        await act(async () => {})
    }

    afterEach(() => {
        useAppStore.setState({ activeProjectId: null, pullRequest: null } as any)
    })

    test('P1-A: no Pull requests tab without one, and "+" does not offer it', async () => {
        await open(null)
        expect(screen.queryByTestId('mobile-tab-pull_requests')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Add a tab' }))
        const rows = within(await screen.findByRole('dialog', { name: 'Add a tab' }))
        expect(rows.getByText('Terminal')).not.toBeNull()
        expect(rows.queryByText('Pull requests')).toBeNull()
    })

    test('a tab asked for without a pull request is forgotten: one that opens later does not take the user there', async () => {
        requestWorkspaceTab('pull_requests')
        await open(null)
        act(() => useAppStore.setState({ pullRequest: { prNumber: 12, state: 'open' } }))
        expect(await screen.findByTestId('mobile-tab-pull_requests')).not.toBeNull()
        expect(screen.getByTestId('mobile-tab-chat').parentElement!.className).toContain(
            'bg-[#262626]'
        )
        expect(screen.getByTestId('mobile-tab-pull_requests').parentElement!.className).toContain(
            'bg-transparent'
        )
    })

    test('the Terminal keeps You while another tab shows', async () => {
        await open(null)
        fireEvent.click(screen.getByRole('button', { name: 'Add a tab' }))
        const rows = within(await screen.findByRole('dialog', { name: 'Add a tab' }))
        fireEvent.click(rows.getByText('Terminal'))
        const tab = await screen.findByTestId('mobile-tab-shell')
        fireEvent.click(screen.getAllByRole('button', { name: 'You' }).at(0)!)
        fireEvent.click(screen.getByTestId('mobile-tab-chat'))
        fireEvent.click(tab)
        expect(
            screen.getAllByRole('button', { name: 'You' }).at(0)!.getAttribute('aria-pressed')
        ).toBe('true')
    })

    test('P1-A: the tab is there, with its count, once the session has one', async () => {
        await open(7)
        const tab = await screen.findByTestId('mobile-tab-pull_requests')
        expect(tab.textContent).toBe('Pull requests1')
        fireEvent.click(tab)
        // it is no added tab: no × takes it away
        expect(screen.queryByRole('button', { name: 'Remove Pull requests' })).toBeNull()
    })
})

describe('desktop workspace tabs', () => {
    test('Changes, Artifacts, Computer, Editor, Terminal; no Plan or Tests tab; Changes active; no counts when empty', () => {
        renderMainContent()
        expect(tabLabels()).toEqual(ALL_TABS)
        expect(activeTabLabel()).toBe('Changes')
        expect(screen.queryByTestId('tab-count-changes')).toBeNull()
    })

    test('a fixed set: no + button, no New tab, Files or Processes, and no tab closes', () => {
        renderMainContent()
        expect(screen.queryByRole('button', { name: 'New tab' })).toBeNull()
        expect(screen.queryByText('Files')).toBeNull()
        expect(screen.queryByText('Processes')).toBeNull()
        expect(screen.queryByRole('button', { name: /close/i })).toBeNull()
    })

    test('P1-A, T2-B: Pull requests is last once there is one, counting its pull requests', () => {
        renderMainContent()
        expect(tabLabels()).toEqual(ALL_TABS)
        expect(screen.queryByTestId('tab-count-pull_requests')).toBeNull()
        act(() => useAppStore.setState({ pullRequest: { prNumber: 12, state: 'open' } }))
        expect(tabLabels()).toEqual([...ALL_TABS, 'Pull requests 1'])
        act(() => useAppStore.setState({ pullRequest: null }))
        expect(tabLabels()).toEqual(ALL_TABS)
    })

    test('P1-A: a remembered Pull requests tab gives way to Changes, and does not come back by itself', async () => {
        const read = mock(async () => ({ pullRequest: null, pullRequests: [] }))
        sessionAPI.getSessionPullRequests = read as typeof sessionAPI.getSessionPullRequests
        rememberSessionTab('session-old-pr', 'pull_requests')
        renderMainContent('session-old-pr')
        expect(activeTabLabel()).toBe('Changes')
        await waitFor(() => expect(recallSessionTab('session-old-pr')).toBe('changes'))
        // the run opens one: the tab comes, the user stays where they are
        act(() => useAppStore.setState({ pullRequest: { prNumber: 12, state: 'open' } }))
        expect(tabLabels()).toEqual([...ALL_TABS, 'Pull requests 1'])
        expect(activeTabLabel()).toBe('Changes')
        act(() => useAppStore.setState({ pullRequest: null }))
    })

    test('a pushed branch with no pull request has no tab', () => {
        useAppStore.setState({ pullRequest: { state: 'branch', headRef: 'feat/x', title: '' } })
        renderMainContent()
        expect(tabLabels()).toEqual(ALL_TABS)
        expect(screen.queryByTestId('tab-count-pull_requests')).toBeNull()
    })

    test('a closed panel opens again on the tab it was on, for that session only', () => {
        const first = renderMainContent('session-tab-a')
        fireEvent.click(tabNamed('Artifacts'))
        expect(activeTabLabel()).toBe('Artifacts')
        first.unmount()

        const again = renderMainContent('session-tab-a')
        expect(activeTabLabel()).toBe('Artifacts')
        again.unmount()

        renderMainContent('session-tab-b')
        expect(activeTabLabel()).toBe('Changes')
    })

    test('P1-B: the workspace is a rounded panel with a gap on the left only when the chat is closed', () => {
        const first = renderMainContent()
        const panel = screen.getByTestId('workspace-panel')
        expect(panel.className).toContain('rounded-xl')
        expect(panel.className).not.toContain('ml-2')
        first.unmount()
        render(
            <QueryClientProvider client={new QueryClient()}>
                <WorkspaceScreenMainContent
                    onOpenInNewTab={() => {}}
                    isGenerating={false}
                    iframeRef={React.createRef<HTMLIFrameElement>()}
                    onIframeMessage={() => {}}
                    showStructureOnly={false}
                    isChatCollapsed
                />
            </QueryClientProvider>
        )
        expect(screen.getByTestId('workspace-panel').className).toContain('ml-2')
    })

    test('quiet count: the number of changed files, and none for a plan', () => {
        useAppStore.setState({
            gitDiff: GIT_DIFF,
            messages: [
                planMessage([
                    ['Add limiter', 'done'],
                    ['Fix the typecheck', 'in_progress'],
                    ['Run the tests', 'pending'],
                ]),
            ],
        })
        renderMainContent()
        expect(screen.queryByTestId('tab-count-plan')).toBeNull()
        expect(screen.getByTestId('tab-count-changes').textContent).toBe('2')
    })

    test('a Changes request with a path switches to Changes at that file', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        renderMainContent()
        fireEvent.click(tabNamed('Computer'))
        expect(activeTabLabel()).toBe('Computer')

        act(() => requestWorkspaceChanges('apps/server/test/auth.test.ts'))
        expect(activeTabLabel()).toBe('Changes 2')
        expect(
            screen
                .getByTestId('diff-file-apps/server/test/auth.test.ts')
                .getAttribute('data-expanded')
        ).toBe('true')
        expect(scrolled).toEqual(['diff-file-apps/server/test/auth.test.ts'])
    })

    test('a file the agent writes does not move the tab; opening a file does, also twice', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        const path = 'apps/server/test/auth.test.ts'
        renderScreen()
        fireEvent.click(tabNamed('Computer'))

        const store = useAppStore.getState()
        act(() => store.startGeneratedFile({ path, purpose: '', generator: 'agent' }))
        expect(activeTabLabel()).toBe('Computer')
        act(() => store.replaceGeneratedOutput({ [path]: 'a', 'src/b.ts': 'b' }))
        expect(activeTabLabel()).toBe('Computer')

        for (let time = 0; time < 2; time++) {
            act(() => requestWorkspaceChanges(path))
            expect(activeTabLabel()).toBe('Changes 2')
            fireEvent.click(tabNamed('Computer'))
            expect(activeTabLabel()).toBe('Computer')
        }
        act(() => store.resetGeneratedOutput())
    })

    test('a request made before the workspace opens is taken on mount', () => {
        requestWorkspaceTab('shell')
        renderMainContent()
        expect(activeTabLabel()).toBe('Terminal')
    })

    test('on a phone the desktop workspace leaves Changes requests to the phone tabs', () => {
        setPhone(true)
        renderMainContent()
        fireEvent.click(tabNamed('Computer'))
        act(() => requestWorkspaceChanges())
        expect(activeTabLabel()).toBe('Computer')
        expect(peekWorkspaceTabRequest()).toBe('changes')
    })
})

describe('phone tabs', () => {
    test('Chat, Changes, Artifacts, Computer, with the Changes count; no PR until added, no Plan tab', () => {
        const { result, rerender } = renderHook(() => useMobileWorkspaceTabs())
        expect(result.current.tabs).toEqual([
            { id: 'chat', count: null },
            { id: 'changes', count: null },
            { id: 'artifacts', count: null },
            { id: 'desktop', count: null },
        ])

        act(() => {
            useAppStore.setState({
                gitDiff: GIT_DIFF,
                messages: [
                    planMessage([
                        ['Add limiter', 'done'],
                        ['Fix the typecheck', 'done'],
                        ['Run the tests', 'in_progress'],
                    ]),
                ],
            })
        })
        rerender()
        expect(result.current.tabs).toEqual([
            { id: 'chat', count: null },
            { id: 'changes', count: '2' },
            { id: 'artifacts', count: null },
            { id: 'desktop', count: null },
        ])
    })

    test('on a phone a Changes request switches to Changes with the file to open', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        expect(result.current.activeTab).toBe('chat')

        act(() => requestWorkspaceChanges('apps/server/test/auth.test.ts'))
        expect(result.current.activeTab).toBe('changes')
        expect(result.current.changesFocus).toEqual({
            path: 'apps/server/test/auth.test.ts',
            id: 1,
        })
        expect(peekWorkspaceTabRequest()).toBeNull()
    })

    test('on a phone a file the agent writes does not move the tab', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => result.current.setActiveTab('desktop'))
        act(() => useAppStore.getState().replaceGeneratedOutput({ 'src/a.ts': 'a' }))
        expect(result.current.activeTab).toBe('desktop')
        act(() => requestWorkspaceChanges('src/a.ts'))
        expect(result.current.activeTab).toBe('changes')
        act(() => useAppStore.getState().resetGeneratedOutput())
    })

    test('on a desktop the phone tabs leave the requests alone', () => {
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceChanges())
        expect(result.current.activeTab).toBe('chat')
        expect(peekWorkspaceTabRequest()).toBe('changes')
    })

    test('P-A: on a phone a pull request request opens the PR tab', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceTab('pull_requests'))
        expect(result.current.activeTab).toBe('pull_requests')
        expect(peekWorkspaceTabRequest()).toBeNull()
    })
})

describe('the real pull request of a session', () => {
    test('none without a number: a repository or a pushed branch is no pull request', () => {
        expect(realPullRequestOf(null, null)).toBeNull()
        expect(realPullRequestOf(null, { repoUrl: 'https://github.com/acme/web' })).toBeNull()
        expect(
            realPullRequestOf(
                { state: 'branch', headRef: 'december/x', title: '' },
                { prNumber: null }
            )
        ).toBeNull()
    })

    test('the saved session: its number, title, branch, state and link', () => {
        expect(
            realPullRequestOf(null, {
                prNumber: 9,
                prTitle: 'Add dark mode',
                prBranch: 'december/dark',
                prState: 'merged',
                prUrl: 'https://github.com/acme/web/pull/9',
            })
        ).toEqual({
            number: 9,
            title: 'Add dark mode',
            branch: 'december/dark',
            state: 'merged',
            url: 'https://github.com/acme/web/pull/9',
        })
    })

    test('the link is built from the GitHub repository when none was saved', () => {
        expect(
            realPullRequestOf(null, { prNumber: 3, repoUrl: 'https://github.com/acme/web.git' })
                ?.url
        ).toBe('https://github.com/acme/web/pull/3')
        expect(realPullRequestOf(null, { prNumber: 3, githubRepoName: 'acme/web' })?.url).toBe(
            'https://github.com/acme/web/pull/3'
        )
        expect(realPullRequestOf(null, { prNumber: 3, githubRepoName: 'web' })?.url).toBeNull()
        expect(
            realPullRequestOf(null, { prNumber: 3, prUrl: 'javascript:alert(1)' })?.url
        ).toBeNull()
    })

    test('a pull request a run opened (the store) wins over an older saved one', () => {
        const pr = realPullRequestOf(
            {
                prNumber: 12,
                title: 'Fix the cart',
                url: 'https://github.com/acme/shop/pull/12',
                state: 'open',
                headRef: 'december/cart',
            },
            { prNumber: 4, prTitle: 'Old one', prUrl: 'https://github.com/acme/shop/pull/4' }
        )
        expect(pr).toEqual({
            number: 12,
            title: 'Fix the cart',
            branch: 'december/cart',
            state: 'open',
            url: 'https://github.com/acme/shop/pull/12',
        })
    })
})
