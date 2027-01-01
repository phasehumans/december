import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists
const { render, renderHook, screen, cleanup, fireEvent, act, waitFor } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { WorkspaceHeaderViewTabs } =
    await import('../src/features/preview/components/WorkspaceHeaderViewTabs')
const { Tooltip } = await import('../src/shared/components/ui/Tooltip')
const { WorkspaceScreen } = await import('../src/features/preview/components/WorkspaceScreen')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { sessionTabTitle, tabTitleMark, useSessionTabTitle } =
    await import('../src/features/preview/hooks/useSessionTabTitle')
const { nextSeenCounts, useUnseenTabCounts } =
    await import('../src/features/preview/hooks/useUnseenTabCounts')
const {
    forgetSessionTabs,
    readWorkspaceLayout,
    recallSessionTab,
    rememberSessionTab,
    writeWorkspaceLayout,
} = await import('../src/features/preview/lib/workspaceLayout')
const { clearWorkspaceTabRequest, requestWorkspaceChanges } =
    await import('../src/features/preview/lib/workspaceTabRequest')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { screenAPI } = await import('../src/features/preview/api/screen')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { useModelSelection } = await import('../src/features/home/model-selection')

const LAYOUT_KEY = 'december.workspace.layout'
const TABS_KEY = 'december.workspace.tabs'

const GIT_DIFF = `diff --git a/src/a.ts b/src/a.ts
index 100..200 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,2 @@
 one
+two
diff --git a/src/b.ts b/src/b.ts
new file mode 100644
--- /dev/null
+++ b/src/b.ts
@@ -0,0 +1,1 @@
+three`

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

const spies: Array<{ mockRestore: () => void }> = []

beforeEach(() => {
    window.localStorage.clear()
    forgetSessionTabs()
    clearWorkspaceTabRequest()
    setPhone(false)
    Element.prototype.scrollIntoView = (() => {}) as typeof Element.prototype.scrollIntoView
    useAppStore.setState({
        messages: [],
        gitDiff: null,
        gitStatus: null,
        activeProjectId: null,
        activeProjectName: null,
        pullRequest: null,
        desktopViewport: null,
        previewPorts: null,
        isGenerating: false,
        isProjectOpening: false,
    })
    spies.push(
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(screenAPI, 'ticket').mockRejectedValue(new Error('no screen in tests')),
        spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
        spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
            port: null,
            ports: [],
            previewUrl: null,
        }),
        spyOn(sessionAPI, 'getSession').mockResolvedValue({
            id: 'keys-session',
            title: 'Add a CSV export',
        } as never)
    )
})

afterEach(() => {
    cleanup()
    spies.splice(0).forEach((spy) => spy.mockRestore())
    clearWorkspaceTabRequest()
    window.matchMedia = realMatchMedia
    Element.prototype.scrollIntoView = realScrollIntoView
    // nothing of this file is left for the test files after it
    window.localStorage.clear()
    forgetSessionTabs()
    Reflect.deleteProperty(document, 'hidden')
    useAppStore.setState({
        gitDiff: null,
        activeProjectId: null,
        activeProjectName: null,
        pullRequest: null,
    })
})

describe('what the browser remembers of the workspace (WK3-B)', () => {
    test('a new browser starts at the 45% split with the workspace shown', () => {
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
    })

    test('the width of the chat and the hidden workspace are read back', () => {
        writeWorkspaceLayout({ chatWidth: 412.6, isWorkspaceHidden: true })
        expect(readWorkspaceLayout()).toEqual({ chatWidth: 413, isWorkspaceHidden: true })
        // no width: the 45% the screen starts with
        writeWorkspaceLayout({ isWorkspaceHidden: false })
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
    })

    test('broken JSON, a width under the least and other types read as new', () => {
        window.localStorage.setItem(LAYOUT_KEY, '{not json')
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
        window.localStorage.setItem(
            LAYOUT_KEY,
            JSON.stringify({ chatWidth: 120, isWorkspaceHidden: 'yes' })
        )
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
        window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ chatWidth: '400' }))
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
        window.localStorage.setItem(TABS_KEY, '[[1,"changes"],["s1","plan"],["s2","shell"],7]')
        expect(recallSessionTab('s1')).toBeNull()
        expect(recallSessionTab('s2')).toBe('shell')
        window.localStorage.setItem(TABS_KEY, '{"s2":"shell"}')
        expect(recallSessionTab('s2')).toBeNull()
    })

    test('the last tab of each session: this page first, then the browser', () => {
        expect(recallSessionTab('s1')).toBeNull()
        rememberSessionTab('s1', 'desktop')
        rememberSessionTab('s2', 'editor')
        expect(recallSessionTab('s1')).toBe('desktop')
        // a reload: the page forgot, the browser did not
        forgetSessionTabs()
        expect(recallSessionTab('s1')).toBe('desktop')
        expect(recallSessionTab('s2')).toBe('editor')
        // what this page knows wins over an older value of the browser
        rememberSessionTab('s1', 'shell')
        window.localStorage.setItem(TABS_KEY, JSON.stringify([['s1', 'artifacts']]))
        expect(recallSessionTab('s1')).toBe('shell')
    })

    test('the tabs of 50 sessions are kept; the oldest leave first', () => {
        for (let i = 0; i < 55; i++) rememberSessionTab(`s${i}`, 'shell')
        // s10 changes its tab: it moves to the newest end and is not counted twice
        rememberSessionTab('s10', 'editor')
        const kept = JSON.parse(window.localStorage.getItem(TABS_KEY)!) as [string, string][]
        expect(kept).toHaveLength(50)
        expect(kept[0]![0]).toBe('s5')
        expect(kept[kept.length - 1]).toEqual(['s10', 'editor'])
        forgetSessionTabs()
        expect(recallSessionTab('s0')).toBeNull()
        expect(recallSessionTab('s54')).toBe('shell')
        expect(recallSessionTab('s10')).toBe('editor')
    })
})

describe('new things in a tab that is not open (WK7-B)', () => {
    const seen = { changes: 2, artifacts: 3 }

    test('a count that grew on another tab stays not seen; the open tab is seen', () => {
        expect(nextSeenCounts(seen, { changes: 2, artifacts: 4 }, 'changes', false)).toBe(seen)
        expect(nextSeenCounts(seen, { changes: 3, artifacts: 4 }, 'changes', false)).toEqual({
            changes: 3,
            artifacts: 3,
        })
        expect(nextSeenCounts(seen, { changes: 2, artifacts: 4 }, 'artifacts', false)).toEqual({
            changes: 2,
            artifacts: 4,
        })
    })

    test('a count that fell has nothing new, and the first counts after the load are not new', () => {
        expect(nextSeenCounts(seen, { changes: 1, artifacts: 3 }, 'desktop', false)).toEqual({
            changes: 1,
            artifacts: 3,
        })
        expect(nextSeenCounts(seen, { changes: 9, artifacts: 9 }, 'desktop', true)).toEqual({
            changes: 9,
            artifacts: 9,
        })
    })

    test('the hook marks a tab only after the counts settled, until the tab is opened', async () => {
        const { result, rerender } = renderHook(
            (props: { tab: 'changes' | 'artifacts' | 'desktop'; changes: number }) =>
                useUnseenTabCounts(props.tab, { changes: props.changes, artifacts: 0 }),
            { initialProps: { tab: 'desktop', changes: 0 } }
        )
        // the counts load: not new
        rerender({ tab: 'desktop', changes: 2 })
        expect(result.current.changes).toBe(false)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 2600))
        })
        expect(result.current.changes).toBe(false)
        rerender({ tab: 'desktop', changes: 3 })
        expect(result.current.changes).toBe(true)
        expect(result.current.artifacts).toBe(false)
        rerender({ tab: 'changes', changes: 3 })
        expect(result.current.changes).toBe(false)
        rerender({ tab: 'desktop', changes: 3 })
        expect(result.current.changes).toBe(false)
    })

    test('the count of a tab with new things is marked, and not on the open tab', () => {
        const tabs = (activeTab: 'changes' | 'artifacts') => (
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'artifacts']}
                activeTab={activeTab}
                setActiveTab={() => {}}
                counts={{ changes: '2', artifacts: '4' }}
                unseen={{ artifacts: true }}
            />
        )
        const { rerender } = render(tabs('changes'))
        expect(screen.getByTestId('tab-count-artifacts').getAttribute('data-unseen')).toBe('true')
        expect(screen.getByTestId('tab-count-changes').getAttribute('data-unseen')).toBeNull()
        rerender(tabs('artifacts'))
        expect(screen.getByTestId('tab-count-artifacts').getAttribute('data-unseen')).toBeNull()
    })
})

describe('the tab row (MO8, MO9, WK8-B)', () => {
    const tabs = (count: string) => (
        <WorkspaceHeaderViewTabs
            openTabs={['changes', 'artifacts', 'desktop']}
            activeTab="changes"
            setActiveTab={() => {}}
            counts={{ changes: count }}
        />
    )

    test('a count that changes rolls: the old number leaves, then only the new one is left', async () => {
        const { rerender } = render(tabs('2'))
        const count = () => screen.getByTestId('tab-count-changes')
        // the first number does not roll
        expect(count().children).toHaveLength(1)
        expect(count().className).not.toContain('text-white')
        rerender(tabs('3'))
        expect(Array.from(count().children).map((part) => part.textContent)).toEqual(['2', '3'])
        expect(count().children[0]!.getAttribute('aria-hidden')).toBe('true')
        expect(count().className).toContain('text-white')
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 260))
        })
        expect(count().textContent).toBe('3')
        expect(count().children).toHaveLength(1)
        // white for a moment more, then quiet again
        expect(count().className).toContain('text-white')
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 760))
        })
        expect(count().className).not.toContain('text-white')
    })

    test('a count that changes twice in a row keeps one old number only', async () => {
        const { rerender } = render(tabs('2'))
        rerender(tabs('3'))
        rerender(tabs('4'))
        const count = screen.getByTestId('tab-count-changes')
        expect(Array.from(count.children).map((part) => part.textContent)).toEqual(['3', '4'])
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 260))
        })
        expect(count.textContent).toBe('4')
    })

    test('with no measured size the open tab carries the grey itself, and there is no mark', () => {
        render(tabs('2'))
        // happy-dom has no layout: every size is 0
        expect(screen.queryByTestId('tab-mark')).toBeNull()
        expect(screen.getByRole('tab', { selected: true }).className).toContain('bg-[#262626]')
    })

    test('a tooltip of a tab ends with its key', () => {
        render(tabs('2'))
        const tab = screen.getAllByRole('tab')[2]!
        fireEvent.mouseEnter(tab.parentElement!)
        fireEvent.mouseEnter(tab)
        fireEvent.pointerEnter(tab)
        expect(document.body.textContent).toContain('Alt 3')
    })
})

describe('the title of the browser tab (WK6-B)', () => {
    test('one mark before the name: a dot, a check or a question mark', () => {
        expect(sessionTabTitle('Add a CSV export', null)).toBe('Add a CSV export')
        expect(sessionTabTitle('Add a CSV export', 'working')).toBe('● Add a CSV export')
        expect(sessionTabTitle('Add a CSV export', 'finished')).toBe('✓ Add a CSV export')
        expect(sessionTabTitle('Add a CSV export', 'needs-answer')).toBe('? Add a CSV export')
    })

    test('a question wins over work, and the check shows only with no other state', () => {
        const mark = (isWorking: boolean, needsAnswer: boolean, finishedAway: boolean) =>
            tabTitleMark({ isWorking, needsAnswer, finishedAway })
        expect(mark(false, false, false)).toBeNull()
        expect(mark(true, false, false)).toBe('working')
        expect(mark(true, true, true)).toBe('needs-answer')
        expect(mark(false, true, false)).toBe('needs-answer')
        expect(mark(true, false, true)).toBe('working')
        expect(mark(false, false, true)).toBe('finished')
    })

    test('the tab follows the session, shows the check after work that ended out of view, and gives the title back', () => {
        const setHidden = (hidden: boolean) => {
            Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'))
            })
        }
        document.title = 'December'
        const { rerender, unmount } = renderHook(
            (props: { title: string | null; isWorking: boolean; needsAnswer: boolean }) =>
                useSessionTabTitle(props),
            { initialProps: { title: null as string | null, isWorking: false, needsAnswer: false } }
        )
        // no name yet: the app's title stays
        expect(document.title).toBe('December')
        rerender({ title: 'Add a CSV export', isWorking: true, needsAnswer: false })
        expect(document.title).toBe('● Add a CSV export')
        // it ends while the tab is in view: no check
        rerender({ title: 'Add a CSV export', isWorking: false, needsAnswer: false })
        expect(document.title).toBe('Add a CSV export')

        rerender({ title: 'Add a CSV export', isWorking: true, needsAnswer: false })
        setHidden(true)
        rerender({ title: 'Add a CSV export', isWorking: false, needsAnswer: false })
        expect(document.title).toBe('✓ Add a CSV export')
        // the user comes back: the check goes
        setHidden(false)
        expect(document.title).toBe('Add a CSV export')

        rerender({ title: 'Add a CSV export', isWorking: false, needsAnswer: true })
        expect(document.title).toBe('? Add a CSV export')
        unmount()
        expect(document.title).toBe('December')
    })
})

const renderMainContent = (projectId = 'keys-session', isPreviewCollapsed = false) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <WorkspaceScreenMainContent
                onOpenInNewTab={() => {}}
                isGenerating={false}
                iframeRef={React.createRef<HTMLIFrameElement>()}
                onIframeMessage={() => {}}
                showStructureOnly={false}
                projectId={projectId}
                isPreviewCollapsed={isPreviewCollapsed}
            />
        </QueryClientProvider>
    )

// the tab of the workspace row that is open (the pull request view has tabs of its own)
const activeTab = () =>
    screen
        .getAllByRole('tab', { selected: true })
        .map((tab) => tab.querySelector('.truncate')?.textContent)
        .find(Boolean)

const press = (
    code: string,
    keys: Partial<Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>>,
    target: EventTarget = document.body,
    more: KeyboardEventInit = {}
) => {
    const event = new KeyboardEvent('keydown', {
        code,
        key: code.replace(/^Digit/, ''),
        bubbles: true,
        cancelable: true,
        ...keys,
        ...more,
    })
    act(() => {
        target.dispatchEvent(event)
    })
    return event
}

describe('Alt 1 to 6 open the tabs of the workspace (WK1-B)', () => {
    test('the tabs in their order; the sixth is Pull requests, when there is one (P1-A)', () => {
        renderMainContent()
        expect(activeTab()).toBe('Changes')
        expect(press('Digit3', { altKey: true }).defaultPrevented).toBe(true)
        expect(activeTab()).toBe('Computer')
        press('Digit5', { altKey: true })
        expect(activeTab()).toBe('Terminal')
        press('Digit2', { altKey: true })
        expect(activeTab()).toBe('Artifacts')
        // no pull request: no sixth tab
        expect(press('Digit6', { altKey: true }).defaultPrevented).toBe(false)
        expect(activeTab()).toBe('Artifacts')
        act(() => useAppStore.setState({ pullRequest: { prNumber: 12, state: 'open' } }))
        expect(press('Digit6', { altKey: true }).defaultPrevented).toBe(true)
        expect(activeTab()).toBe('Pull requests')
        press('Digit1', { altKey: true })
        expect(activeTab()).toBe('Changes')
        act(() => useAppStore.setState({ pullRequest: null }))
    })

    test('only Alt and the number: not a plain number, not with Ctrl or Shift, not 7, not a held key', () => {
        renderMainContent()
        expect(press('Digit3', {}).defaultPrevented).toBe(false)
        press('Digit3', { altKey: true, ctrlKey: true })
        press('Digit3', { altKey: true, metaKey: true })
        press('Digit3', { altKey: true, shiftKey: true })
        press('Digit7', { altKey: true })
        press('Digit3', { altKey: true }, document.body, { repeat: true })
        expect(activeTab()).toBe('Changes')
    })

    test('the editor and the terminal keep the keys while they have the focus', () => {
        renderMainContent()
        for (const className of ['cm-editor', 'xterm']) {
            const own = document.createElement('div')
            own.className = className
            const inner = document.createElement('textarea')
            own.appendChild(inner)
            document.body.appendChild(own)
            expect(press('Digit3', { altKey: true }, inner).defaultPrevented).toBe(false)
            expect(activeTab()).toBe('Changes')
            own.remove()
        }
        // the prompt box is not one of them
        const box = document.createElement('textarea')
        document.body.appendChild(box)
        press('Digit3', { altKey: true }, box)
        expect(activeTab()).toBe('Computer')
        box.remove()
    })

    test('not on a phone, and not in a panel that is on its way out', () => {
        setPhone(true)
        const phone = renderMainContent()
        press('Digit3', { altKey: true })
        expect(activeTab()).toBe('Changes')
        phone.unmount()
        setPhone(false)
        renderMainContent('keys-session-2', true)
        expect(press('Digit3', { altKey: true }).defaultPrevented).toBe(false)
        expect(activeTab()).toBe('Changes')
    })

    test('the tab a key opened is the one the session opens on the next time', () => {
        const first = renderMainContent('keys-session-3')
        press('Digit4', { altKey: true })
        expect(activeTab()).toBe('Editor')
        first.unmount()
        forgetSessionTabs()
        renderMainContent('keys-session-3')
        expect(activeTab()).toBe('Editor')
    })

    test('another session in the same panel shows its own last tab', () => {
        rememberSessionTab('keys-session-b', 'shell')
        const content = (projectId: string) => (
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
        const { rerender } = render(content('keys-session-a'))
        press('Digit2', { altKey: true })
        expect(activeTab()).toBe('Artifacts')
        rerender(content('keys-session-b'))
        expect(activeTab()).toBe('Terminal')
        expect(recallSessionTab('keys-session-a')).toBe('artifacts')
        expect(recallSessionTab('keys-session-b')).toBe('shell')
        rerender(content('keys-session-c'))
        expect(activeTab()).toBe('Changes')
    })
})

describe('a chat link lands on its file in Changes (MO10)', () => {
    const header = (path: string) =>
        screen.getByTestId(`diff-file-${path}`).firstElementChild as HTMLElement

    test('the file of the request has the tint once; a plain open of the tab has none', async () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        const { rerender } = render(<ChangesWorkspace />)
        expect(document.querySelector('.land-tint')).toBeNull()

        rerender(<ChangesWorkspace focus={{ path: 'src/b.ts', id: 1 }} />)
        expect(header('src/b.ts').className).toContain('land-tint')
        expect(header('src/a.ts').className).not.toContain('land-tint')

        // the request is done and dropped: the tint ends by itself, and does not come back
        rerender(<ChangesWorkspace focus={null} />)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 860))
        })
        expect(document.querySelector('.land-tint')).toBeNull()
        rerender(<ChangesWorkspace focus={{ path: 'src/b.ts', id: 1 }} />)
        expect(document.querySelector('.land-tint')).toBeNull()

        // a new request for the same file tints it again
        rerender(<ChangesWorkspace focus={{ path: 'src/b.ts', id: 2 }} />)
        expect(header('src/b.ts').className).toContain('land-tint')
    })

    test('through the workspace: a chat row tints, a click on the tab does not', () => {
        useAppStore.setState({ gitDiff: GIT_DIFF })
        renderMainContent('tint-session')
        expect(document.querySelector('.land-tint')).toBeNull()
        press('Digit3', { altKey: true })
        act(() => requestWorkspaceChanges('src/a.ts'))
        expect(activeTab()).toBe('Changes')
        expect(header('src/a.ts').className).toContain('land-tint')
        press('Digit3', { altKey: true })
        press('Digit1', { altKey: true })
        expect(activeTab()).toBe('Changes')
        expect(document.querySelector('.land-tint')).toBeNull()
    })
})

const renderScreen = () => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['byok'], { providers: [], credentials: [] })
    client.setQueryData(['connections', 'prompt-box'], { skills: [], plugins: [], mcps: [] })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <WorkspaceScreen onPromptSubmit={() => {}} />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

const panel = () => screen.queryByTestId('workspace-panel-frame')
const isPanelShown = () => Boolean(panel()) && panel()!.getAttribute('data-leaving') === null
const storedLayout = () => JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? '{}')
const waitForLeave = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 260))
    })

describe('the tooltip of a workspace tab (#682)', () => {
    const HINT = "The session's computer, shared with the agent"

    test('a click closes it, and it opens again once the pointer left and came back', () => {
        let picked = ''
        render(
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'desktop']}
                activeTab="changes"
                setActiveTab={(tab) => (picked = tab)}
            />
        )
        const tab = screen.getAllByRole('tab')[1]!
        const isShown = () => screen.queryByText(HINT) !== null
        fireEvent.mouseEnter(tab.parentElement!)
        expect(isShown()).toBe(true)
        fireEvent.click(tab)
        expect(picked).toBe('desktop')
        expect(isShown()).toBe(false)
        // the pointer moves on the tab: still closed
        fireEvent.mouseMove(tab)
        expect(isShown()).toBe(false)
        fireEvent.mouseLeave(tab.parentElement!)
        fireEvent.mouseEnter(tab.parentElement!)
        expect(isShown()).toBe(true)
    })

    test('any other tooltip stays open on a click', () => {
        render(
            <Tooltip content="Copy" usePortal>
                <button type="button">Go</button>
            </Tooltip>
        )
        const button = screen.getByText('Go')
        fireEvent.mouseEnter(button.parentElement!)
        fireEvent.click(button)
        expect(screen.queryByText('Copy') !== null).toBe(true)
    })
})

describe('Ctrl \\ and the divider on the workspace screen (WK1-B, WK2-B, MO11-B)', () => {
    beforeEach(() => {
        useAppStore.setState({ activeProjectId: 'keys-session', activeProjectName: 'Keys' })
    })

    test('Ctrl \\ hides the workspace and shows it again; the browser remembers', async () => {
        renderScreen()
        expect(isPanelShown()).toBe(true)
        expect(press('Backslash', { ctrlKey: true }).defaultPrevented).toBe(true)
        // WK2-B: the panel stays 200 ms to fade, then it is gone
        expect(panel()?.getAttribute('data-leaving')).toBe('true')
        expect(panel()?.className).toContain('animate-workspace-panel-out')
        expect(panel()?.className).toContain('pointer-events-none')
        expect(screen.queryByTestId('chat-resizer')).toBeNull()
        await waitForLeave()
        expect(panel()).toBeNull()
        expect(storedLayout().isWorkspaceHidden).toBe(true)

        // Cmd works in place of Ctrl
        press('Backslash', { metaKey: true })
        expect(isPanelShown()).toBe(true)
        expect(panel()?.className).toContain('animate-workspace-panel-in')
        expect(storedLayout().isWorkspaceHidden).toBe(false)
    })

    test('a workspace hidden before the reload starts hidden', () => {
        writeWorkspaceLayout({ chatWidth: 420, isWorkspaceHidden: true })
        renderScreen()
        expect(panel()).toBeNull()
        press('Backslash', { ctrlKey: true })
        expect(isPanelShown()).toBe(true)
        // the width the browser kept is the width of the chat
        const chat = screen.getByTestId('chat-resizer').previousElementSibling as HTMLElement
        expect(chat.style.width).toBe('420px')
    })

    test('not with Shift or Alt, not a held key, and not inside the editor or the terminal', () => {
        renderScreen()
        press('Backslash', { ctrlKey: true, shiftKey: true })
        press('Backslash', { ctrlKey: true, altKey: true })
        press('Backslash', {})
        press('Backslash', { ctrlKey: true }, document.body, { repeat: true })
        for (const className of ['cm-editor', 'xterm']) {
            const own = document.createElement('div')
            own.className = className
            document.body.appendChild(own)
            expect(press('Backslash', { ctrlKey: true }, own).defaultPrevented).toBe(false)
            own.remove()
        }
        expect(isPanelShown()).toBe(true)
        setPhone(true)
        press('Backslash', { ctrlKey: true })
        expect(isPanelShown()).toBe(true)
    })

    test('Alt and a number opens a hidden workspace on that tab', async () => {
        renderScreen()
        press('Backslash', { ctrlKey: true })
        await waitForLeave()
        expect(panel()).toBeNull()
        expect(press('Digit5', { altKey: true }).defaultPrevented).toBe(true)
        expect(isPanelShown()).toBe(true)
        expect(activeTab()).toBe('Terminal')
        // P1-A: no pull request, no sixth tab: the panel stays hidden
        press('Backslash', { ctrlKey: true })
        await waitForLeave()
        expect(press('Digit6', { altKey: true }).defaultPrevented).toBe(false)
        expect(panel()).toBeNull()
        act(() => useAppStore.setState({ pullRequest: { prNumber: 12, state: 'open' } }))
        expect(press('Digit6', { altKey: true }).defaultPrevented).toBe(true)
        expect(isPanelShown()).toBe(true)
        expect(activeTab()).toBe('Pull requests')
        act(() => useAppStore.setState({ pullRequest: null }))
    })

    test('Alt and a number while the panel still leaves opens a new panel on that tab', () => {
        renderScreen()
        expect(activeTab()).toBe('Changes')
        press('Backslash', { ctrlKey: true })
        expect(panel()?.getAttribute('data-leaving')).toBe('true')
        press('Digit4', { altKey: true })
        expect(isPanelShown()).toBe(true)
        expect(activeTab()).toBe('Editor')
    })

    test('a double click on the divider sets the split back to 45%', () => {
        writeWorkspaceLayout({ chatWidth: 420, isWorkspaceHidden: false })
        renderScreen()
        const divider = screen.getByTestId('chat-resizer')
        const chat = divider.previousElementSibling as HTMLElement
        expect(chat.style.width).toBe('420px')
        fireEvent.doubleClick(divider)
        expect(chat.style.width).toBe('45%')
        expect(storedLayout().chatWidth).toBeUndefined()
        expect(readWorkspaceLayout()).toEqual({ isWorkspaceHidden: false })
    })

    test('a drag writes the width once it ends, between the least and 55% of the window', () => {
        renderScreen()
        const divider = screen.getByTestId('chat-resizer')
        const chat = divider.previousElementSibling as HTMLElement
        fireEvent.mouseDown(divider, { clientX: 400 })
        act(() => {
            window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, cancelable: true }))
        })
        // far left: the least width; nothing is written during the drag
        expect(chat.style.width).toBe('260px')
        expect(storedLayout().chatWidth).toBeUndefined()
        act(() => {
            window.dispatchEvent(new MouseEvent('mouseup'))
        })
        expect(storedLayout().chatWidth).toBe(260)
    })
})

describe('a session at $0 on December credits (W1-A, M2-A)', () => {
    const renderBroke = (onBack: () => void) => {
        const client = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        })
        client.setQueryData(['byok'], { providers: [], credentials: [] })
        client.setQueryData(['connections', 'prompt-box'], { skills: [], plugins: [], mcps: [] })
        client.setQueryData(['billing-overview'], { creditBalance: 0, freeCreditsInCents: 500 })
        client.setQueryData(['free-credit-request'], null)
        return render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <WorkspaceScreen onPromptSubmit={() => {}} onBack={onBack} />
                </MemoryRouter>
            </QueryClientProvider>
        )
    }

    beforeEach(() => {
        useAppStore.setState({ isAuthenticated: true, showOutOfCreditsModal: false })
        useModelSelection.getState().select({ model: '', provider: '', source: 'CREDITS' })
    })
    afterEach(() => {
        useAppStore.setState({ isAuthenticated: false, showOutOfCreditsModal: false })
    })

    test('the session opens with the grey line and no card', () => {
        renderBroke(() => {})
        expect(screen.getByTestId('low-credits-line').textContent).toContain('Out of credits')
        expect(screen.queryByText('Use your own key')).toBeNull()
    })

    test('the card opens from the flag, and closing it keeps the session', () => {
        let left = false
        renderBroke(() => (left = true))
        act(() => useAppStore.getState().setShowOutOfCreditsModal(true))
        expect(screen.getByText('Use your own key')).not.toBeNull()
        expect(screen.getByText('Request $5 free')).not.toBeNull()
        fireEvent.click(screen.getByLabelText('Close'))
        expect(screen.queryByText('Use your own key')).toBeNull()
        expect(useAppStore.getState().showOutOfCreditsModal).toBe(false)
        expect(left).toBe(false)
    })

    // W1: the same grey line says "No connection", before low credits
    test('the browser goes offline: after 3 seconds the line says No connection', async () => {
        let isOnline = true
        Object.defineProperty(navigator, 'onLine', { get: () => isOnline, configurable: true })
        try {
            renderBroke(() => {})
            act(() => {
                isOnline = false
                window.dispatchEvent(new Event('offline'))
            })
            expect(screen.queryByTestId('no-connection-line')).toBeNull()
            await waitFor(() => expect(screen.getByTestId('no-connection-line')).not.toBeNull(), {
                timeout: 4000,
            })
            const line = screen.getByTestId('no-connection-line')
            expect(line.textContent).toBe('No connectionTry again')
            // a reload with the browser offline gives an empty page: the action waits
            expect(line.querySelector('button')?.disabled).toBe(true)
            expect(screen.queryByTestId('low-credits-line')).toBeNull()
        } finally {
            Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true })
        }
    }, 8000)
})
