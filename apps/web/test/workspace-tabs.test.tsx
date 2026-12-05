import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, renderHook, screen, cleanup, fireEvent, act, within } =
    await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { useMobileWorkspaceTabs } =
    await import('../src/features/preview/hooks/useMobileWorkspaceTabs')
const { findFileDiff, parseUnifiedGitDiff } =
    await import('../src/features/preview/utils/diffParser')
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
    setPhone(false)
    scrolled.length = 0
    Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.getAttribute('data-testid') ?? '')
    } as typeof Element.prototype.scrollIntoView
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
    window.matchMedia = realMatchMedia
    Element.prototype.scrollIntoView = realScrollIntoView
})

describe('Changes tab', () => {
    test('a totals row over the diff: files, lines, and one Collapse all switch', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        render(<ChangesWorkspace />)

        const totals = screen.getByTestId('changes-totals')
        expect(within(totals).getByText('2 files')).not.toBeNull()
        expect(within(totals).getByText('+5')).not.toBeNull()
        expect(within(totals).getByText('-1')).not.toBeNull()

        const routes = screen.getByTestId('diff-file-apps/server/src/modules/auth/auth.routes.ts')
        expect(routes.getAttribute('data-expanded')).toBe('true')

        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
        expect(routes.getAttribute('data-expanded')).toBe('false')
        expect(screen.queryAllByTestId('diff-hunk')).toHaveLength(0)

        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
        expect(routes.getAttribute('data-expanded')).toBe('true')
        expect(screen.getByRole('button', { name: 'Collapse all' })).not.toBeNull()
    })

    test('a thin @@ row with the line range between hunks', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        render(<ChangesWorkspace />)
        const hunks = screen.getAllByTestId('diff-hunk').map((row) => row.textContent)
        expect(hunks).toEqual(['@@ -8,3 +8,4 @@', '@@ -14,1 +15,2 @@', '@@ -0,0 +1,2 @@'])
    })

    test('a request with a path opens that file, marks it in the tree and scrolls to it', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        const { rerender } = render(<ChangesWorkspace />)
        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))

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
                .getByTestId('tree-file-apps/server/test/auth.test.ts')
                .getAttribute('aria-current')
        ).toBe('true')
        expect(scrolled).toEqual(['diff-file-apps/server/test/auth.test.ts'])
    })

    test('a request that comes before the diff waits for the file to show', () => {
        render(<ChangesWorkspace focus={{ path: 'auth.test.ts', id: 1 }} />)
        expect(screen.getByText('Nothing to compare')).not.toBeNull()
        expect(scrolled).toEqual([])

        act(() => {
            useAppStore.setState({ gitDiff: GIT_DIFF })
        })
        expect(
            screen
                .getByTestId('tree-file-apps/server/test/auth.test.ts')
                .getAttribute('aria-current')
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

const renderMainContent = () =>
    render(
        <WorkspaceScreenMainContent
            isChatSidebarCollapsed={false}
            onToggleSidebar={() => {}}
            onOpenInNewTab={() => {}}
            isGenerating={false}
            iframeRef={React.createRef<HTMLIFrameElement>()}
            onIframeMessage={() => {}}
            showStructureOnly={false}
        />
    )

// a tab's label and its count, without the hidden "Close" tooltip text
const labelOf = (tab: HTMLElement) =>
    [tab.querySelector('.truncate'), tab.querySelector('[data-testid^="tab-count-"]')]
        .map((part) => part?.textContent ?? '')
        .join(' ')
        .trim()
const tabLabels = () => screen.getAllByRole('tab').map(labelOf)
const activeTabLabel = () => labelOf(screen.getByRole('tab', { selected: true }))
const tabNamed = (label: string) =>
    screen.getAllByRole('tab').find((tab) => tab.querySelector('.truncate')?.textContent === label)!

describe('desktop workspace tabs', () => {
    test('Plan, Changes, Desktop, Shell; no Tests tab; Changes active; no counts when empty', () => {
        renderMainContent()
        expect(tabLabels()).toEqual(['Plan', 'Changes', 'Desktop', 'Shell'])
        expect(activeTabLabel()).toBe('Changes')
        expect(screen.queryByTestId('tab-count-plan')).toBeNull()
        expect(screen.queryByTestId('tab-count-changes')).toBeNull()
    })

    test('the + menu has no Tests', () => {
        renderMainContent()
        const plus = screen
            .getAllByRole('button')
            .find((button) => button.innerHTML.includes('lucide-plus'))
        fireEvent.click(plus!)
        expect(screen.queryByText('Tests')).toBeNull()
        expect(screen.getAllByText('Plan').length).toBeGreaterThan(1)
    })

    test('quiet counts: Plan done/total and the number of changed files', () => {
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
        expect(screen.getByTestId('tab-count-plan').textContent).toBe('1/3')
        expect(screen.getByTestId('tab-count-changes').textContent).toBe('2')
    })

    test("requestWorkspaceTab('plan') opens the Plan tab, even when it was closed", () => {
        useAppStore.setState({ messages: [planMessage([['Add limiter', 'in_progress']])] })
        renderMainContent()
        fireEvent.click(within(tabNamed('Plan')).getByRole('button'))
        expect(tabLabels().some((label) => label.startsWith('Plan'))).toBe(false)

        act(() => requestWorkspaceTab('plan'))
        expect(activeTabLabel()).toBe('Plan 0/1')
        expect(screen.getByText('Add limiter')).not.toBeNull()
        expect(peekWorkspaceTabRequest()).toBeNull()
    })

    test('a Changes request with a path switches to Changes at that file', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        renderMainContent()
        fireEvent.click(tabNamed('Desktop'))
        expect(activeTabLabel()).toBe('Desktop')

        act(() => requestWorkspaceChanges('apps/server/test/auth.test.ts'))
        expect(activeTabLabel()).toBe('Changes 2')
        expect(
            screen
                .getByTestId('tree-file-apps/server/test/auth.test.ts')
                .getAttribute('aria-current')
        ).toBe('true')
        expect(scrolled).toEqual(['diff-file-apps/server/test/auth.test.ts'])
    })

    test('a request made before the workspace opens is taken on mount', () => {
        requestWorkspaceTab('plan')
        renderMainContent()
        expect(activeTabLabel()).toBe('Plan')
        expect(screen.getByText('No plan yet')).not.toBeNull()
    })

    test('on a phone the desktop workspace leaves Changes and Plan requests to the phone tabs', () => {
        setPhone(true)
        renderMainContent()
        act(() => requestWorkspaceTab('plan'))
        expect(activeTabLabel()).toBe('Changes')
        expect(peekWorkspaceTabRequest()).toBe('plan')
    })
})

describe('phone tabs', () => {
    test('Chat, Changes, Desktop; Plan only once a plan exists, with counts', () => {
        const { result, rerender } = renderHook(() => useMobileWorkspaceTabs())
        expect(result.current.tabs).toEqual([
            { id: 'chat', count: null },
            { id: 'changes', count: null },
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
            { id: 'plan', count: '2/3' },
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

    test('on a phone a Plan request switches to Plan', () => {
        setPhone(true)
        useAppStore.setState({ messages: [planMessage([['Add limiter', 'in_progress']])] })
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceTab('plan'))
        expect(result.current.activeTab).toBe('plan')
        expect(result.current.tabs.map((tab) => tab.id)).toContain('plan')
    })

    test('on a desktop the phone tabs leave the requests alone', () => {
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceTab('plan'))
        expect(result.current.activeTab).toBe('chat')
        expect(peekWorkspaceTabRequest()).toBe('plan')
    })

    test('other requests (pull requests, shell) are not the phone tabs', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceTab('shell'))
        expect(result.current.activeTab).toBe('chat')
        expect(peekWorkspaceTabRequest()).toBe('shell')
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
