import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, renderHook, screen, cleanup, fireEvent, act, waitFor } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { AssistantTurn } = await import('../src/features/chat/components/AssistantTurn')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { useMobileWorkspaceTabs } =
    await import('../src/features/preview/hooks/useMobileWorkspaceTabs')
const { useOpenWorkspaceOnRequest } =
    await import('../src/features/preview/hooks/useOpenWorkspaceOnRequest')
const { useCreatePullRequest } = await import('../src/features/preview/hooks/useCreatePullRequest')
const { useOfferedPushedBranch } = await import('../src/features/preview/hooks/usePullRequestOffer')
const { lastPlanFinisherId, offeredPushedBranch, realPullRequestOf } =
    await import('../src/features/preview/lib/pullRequestState')
const { extractSessionFileDiffs } = await import('../src/features/preview/utils/diffParser')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest, requestWorkspaceChanges } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const GIT_DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,2 @@
 one
+two
diff --git a/src/b.ts b/src/b.ts
--- a/src/b.ts
+++ b/src/b.ts
@@ -1,1 +1,1 @@
-old
+new`

const realMatchMedia = window.matchMedia
const realScrollIntoView = Element.prototype.scrollIntoView
const realGetSessionDiff = sessionAPI.getSessionDiff
const realCreate = sessionAPI.createSessionPullRequest
const scrolled: string[] = []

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
    sessionAPI.getSessionDiff = realGetSessionDiff
    sessionAPI.createSessionPullRequest = realCreate
})

const withClient = (client = new QueryClient()) =>
    function Wrapper({ children }: { children: React.ReactNode }) {
        return <QueryClientProvider client={client}>{children}</QueryClientProvider>
    }

describe('a closed workspace panel opens for a chat request (desktop)', () => {
    test('a request opens the closed panel', () => {
        const open = mock(() => {})
        renderHook(() => useOpenWorkspaceOnRequest(true, open))
        act(() => requestWorkspaceChanges('src/a.ts'))
        expect(open).toHaveBeenCalledTimes(1)
        // the request waits for the panel to take it
        expect(peekWorkspaceTabRequest()).toBe('changes')
    })

    test('a request made while the panel was closing is taken at once', () => {
        requestWorkspaceChanges()
        const open = mock(() => {})
        renderHook(() => useOpenWorkspaceOnRequest(true, open))
        expect(open).toHaveBeenCalledTimes(1)
    })

    test('an open panel, or a phone, is left alone', () => {
        const open = mock(() => {})
        renderHook(() => useOpenWorkspaceOnRequest(false, open))
        act(() => requestWorkspaceChanges())
        expect(open).not.toHaveBeenCalled()

        setPhone(true)
        renderHook(() => useOpenWorkspaceOnRequest(true, open))
        act(() => requestWorkspaceChanges())
        expect(open).not.toHaveBeenCalled()
    })
})

const renderMainContent = () =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <WorkspaceScreenMainContent
                onOpenInNewTab={() => {}}
                isGenerating={false}
                iframeRef={React.createRef<HTMLIFrameElement>()}
                onIframeMessage={() => {}}
                showStructureOnly={false}
            />
        </QueryClientProvider>
    )

const tabNamed = (label: string) =>
    screen.getAllByRole('tab').find((tab) => tab.querySelector('.truncate')?.textContent === label)!

describe('a Changes file request is shown once', () => {
    test('coming back to Changes later does not jump to the old file again', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        renderMainContent()
        act(() => requestWorkspaceChanges('src/b.ts'))
        expect(scrolled).toEqual(['diff-file-src/b.ts'])

        fireEvent.click(tabNamed('Computer'))
        fireEvent.click(tabNamed('Changes'))
        expect(scrolled).toEqual(['diff-file-src/b.ts'])
    })

    test('"Review" (no path) after a file request shows no old file', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        renderMainContent()
        act(() => requestWorkspaceChanges('src/b.ts'))
        fireEvent.click(tabNamed('Computer'))
        act(() => requestWorkspaceChanges())
        expect(scrolled).toEqual(['diff-file-src/b.ts'])
    })

    test('the phone tabs drop the request once shown, and "Review" clears it', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs())
        act(() => requestWorkspaceChanges('src/b.ts'))
        const focus = result.current.changesFocus!
        expect(focus.path).toBe('src/b.ts')
        act(() => result.current.onChangesFocusApplied(focus.id))
        expect(result.current.changesFocus).toBeNull()

        act(() => requestWorkspaceChanges('src/a.ts'))
        expect(result.current.changesFocus?.path).toBe('src/a.ts')
        act(() => requestWorkspaceChanges())
        expect(result.current.changesFocus).toBeNull()
        expect(result.current.activeTab).toBe('changes')
    })

    test('a file asked for while the sandbox diff is read is shown on the diff, then dropped', async () => {
        let answer: (value: { gitDiff: string; gitStatus: string }) => void = () => {}
        sessionAPI.getSessionDiff = mock(
            () => new Promise<{ gitDiff: string; gitStatus: string }>((r) => (answer = r))
        )
        useAppStore.setState({
            activeProjectId: 'sess-1',
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        {
                            type: 'file_change',
                            filePath: 'src/b.ts',
                            action: 'modified',
                            diff: '+new',
                        },
                    ],
                },
            ],
        })
        const applied = mock((_id: number) => {})
        render(<ChangesWorkspace focus={{ path: 'src/b.ts', id: 1 }} onFocusApplied={applied} />)
        // the sandbox diff is still on the way: grey rows, and the request stays
        expect(screen.getByTestId('changes-skeleton')).not.toBeNull()
        expect(scrolled).toEqual([])
        expect(applied).not.toHaveBeenCalled()

        await act(async () => {
            answer({ gitDiff: GIT_DIFF, gitStatus: '' })
        })
        await waitFor(() => expect(applied).toHaveBeenCalledWith(1))
        expect(scrolled).toEqual(['diff-file-src/b.ts'])
    })
})

describe('the Changes count leaves failed edits out, as the chat does', () => {
    test('an edit that failed or did not finish is no changed file', () => {
        const edit = (id: string, status: 'success' | 'error' | 'running', output = '') => ({
            type: 'command' as const,
            toolCallId: id,
            toolName: 'edit_file',
            toolInput: { path: `src/${id}.ts`, targetContent: 'a', replacementContent: 'b' },
            status,
            output,
        })
        const messages: Message[] = [
            {
                id: 'm1',
                role: 'assistant',
                content: '',
                blocks: [
                    edit('ok', 'success'),
                    edit('err', 'error'),
                    edit('live', 'running'),
                    edit('said', 'success', 'Error: no match for the text'),
                ],
            },
        ]
        expect(extractSessionFileDiffs(messages).map((file) => file.filePath)).toEqual([
            'src/ok.ts',
        ])
    })
})

describe('one rule for "Create pull request"', () => {
    const branch = { state: 'branch', headRef: 'december/fix', title: '' }

    test('a pushed branch is offered only while the session has no real pull request', () => {
        expect(offeredPushedBranch(branch, null)).toBe('december/fix')
        expect(offeredPushedBranch(branch, { prNumber: 4 })).toBeNull()
        expect(offeredPushedBranch(null, null)).toBeNull()
        expect(offeredPushedBranch({ prNumber: 9, headRef: 'x' }, null)).toBeNull()
    })

    test('a session with no repository offers none (#686)', () => {
        expect(offeredPushedBranch(branch, { repoUrl: null, githubRepoName: null })).toBeNull()
        expect(offeredPushedBranch(branch, { repoUrl: null, githubRepoName: 'web' })).toBe(
            'december/fix'
        )
        // an answer without the fields says nothing
        expect(offeredPushedBranch(branch, { prNumber: null })).toBe('december/fix')
    })

    test('a pull request a run opened does not take the saved branch of an older one', () => {
        expect(
            realPullRequestOf({ prNumber: 9, title: 'New' }, { prNumber: 4, prBranch: 'old' })
                ?.branch
        ).toBeNull()
        expect(realPullRequestOf(null, { prNumber: 4, prBranch: 'old' })?.branch).toBe('old')
    })

    test('the chat reads the saved session from the cache for the same rule', () => {
        useAppStore.setState({ pullRequest: branch })
        const client = new QueryClient()
        const { result } = renderHook(() => useOfferedPushedBranch('sess-1'), {
            wrapper: withClient(client),
        })
        expect(result.current).toBe('december/fix')
        act(() => {
            client.setQueryData(['session', 'sess-1'], { id: 'sess-1', prNumber: 3 })
        })
        expect(result.current).toBeNull()
    })

    test('two buttons of one session send one request', async () => {
        let answer: (value: { pullRequest: any; created: boolean }) => void = () => {}
        sessionAPI.createSessionPullRequest = mock(
            () => new Promise<{ pullRequest: any; created: boolean }>((r) => (answer = r))
        )
        const wrapper = withClient()
        const header = renderHook(() => useCreatePullRequest('sess-two'), { wrapper })
        const chat = renderHook(() => useCreatePullRequest('sess-two'), { wrapper })

        act(() => {
            void header.result.current.create()
        })
        expect(chat.result.current.isPending).toBe(true)
        act(() => {
            void chat.result.current.create()
        })
        expect(sessionAPI.createSessionPullRequest).toHaveBeenCalledTimes(1)

        await act(async () => {
            answer({ created: true, pullRequest: { prNumber: 5, title: 'x', state: 'open' } })
        })
        expect(chat.result.current.isPending).toBe(false)
        expect(useAppStore.getState().pullRequest?.prNumber).toBe(5)
    })

    const planTurn = (
        id: string,
        statuses: Array<'pending' | 'in_progress' | 'done'>
    ): Message => ({
        id,
        role: 'assistant',
        content: 'done',
        blocks: [
            {
                type: 'command',
                toolCallId: `plan-${id}`,
                toolName: 'update_plan',
                toolInput: { items: statuses.map((status, i) => ({ text: `step ${i}`, status })) },
                status: 'success',
            },
            { type: 'text', content: 'done' },
        ],
    })

    test('only the last turn that finished the plan offers it in the chat', () => {
        const first = planTurn('a1', ['done', 'done'])
        const second = planTurn('a2', ['done', 'done', 'done'])
        const messages: Message[] = [
            { id: 'u0', role: 'user', content: 'go' },
            planTurn('a0', ['in_progress', 'pending']),
            { id: 'u1', role: 'user', content: 'go on' },
            first,
            { id: 'u2', role: 'user', content: 'one more step' },
            planTurn('a15', ['done', 'done', 'in_progress']),
            { id: 'u3', role: 'user', content: 'finish' },
            second,
        ]
        expect(lastPlanFinisherId(messages)).toBe('a2')

        useAppStore.setState({ messages, pullRequest: branch })
        const turn = (message: Message) => (
            <AssistantTurn
                messages={[message]}
                live={false}
                planOpenBefore
                finishesPlan
                sessionId="sess-offer"
            />
        )
        const Wrapper = withClient()
        const { rerender } = render(<Wrapper>{turn(first)}</Wrapper>)
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
        rerender(<Wrapper>{turn(second)}</Wrapper>)
        expect(screen.getByRole('button', { name: 'Create pull request' })).not.toBeNull()
    })
})
