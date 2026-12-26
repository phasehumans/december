import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'
import type { SessionArtifactView } from '@december/shared/attachments'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, renderHook, screen, cleanup, fireEvent, act, waitFor, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { ArtifactsWorkspace } = await import('../src/features/preview/components/ArtifactsWorkspace')
const { useMobileWorkspaceTabs } =
    await import('../src/features/preview/hooks/useMobileWorkspaceTabs')
const { MobileWorkspaceTabBar } =
    await import('../src/features/preview/components/MobileWorkspaceTabBar')
const { artifactsAPI } = await import('../src/features/preview/api/artifacts')
const { useOpenArtifactFromLink } =
    await import('../src/features/preview/hooks/useSessionArtifacts')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { ToolStepRow } = await import('../src/features/chat/components/StepRows')
const { classifyTool, sharedFileNameOf, stepFailed } =
    await import('../src/features/chat/lib/toolSteps')
const {
    ARTIFACT_PAGE_CSP,
    artifactViewer,
    findRequestedArtifact,
    parseCsv,
    artifactKindText,
    withArtifactCsp,
} = await import('../src/features/preview/lib/artifacts')
const { resetComputerStartRequest, takeComputerStartRequest } =
    await import('../src/features/preview/lib/computerStartRequest')
const {
    clearWorkspaceTabRequest,
    peekWorkspaceArtifact,
    peekWorkspaceTabRequest,
    requestWorkspaceArtifact,
    requestWorkspaceFile,
    requestWorkspaceTab,
} = await import('../src/features/preview/lib/workspaceTabRequest')

const SESSION = 'sess-artifacts'

const artifactOf = (over: Partial<SessionArtifactView>): SessionArtifactView => ({
    id: 'a-1',
    kind: 'file',
    name: 'login-fix.md',
    title: null,
    contentType: 'text/markdown',
    sizeBytes: 1229,
    sourcePath: '/workspace/login-fix.md',
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    ...over,
})

const SCREENSHOT = artifactOf({
    id: 'a-shot',
    kind: 'screenshot',
    name: 'screenshot-20261213-101500.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 40_000,
    sourcePath: 'http://localhost:3000/login',
})
const NOTE = artifactOf({ id: 'a-note' })
const PAGE = artifactOf({
    id: 'a-html',
    name: 'report.html',
    contentType: 'text/html',
    sourcePath: '/workspace/report.html',
})
const LOGO = artifactOf({
    id: 'a-svg',
    name: 'logo.svg',
    contentType: 'image/svg+xml',
    sourcePath: '/workspace/logo.svg',
})

const RECORDING = artifactOf({
    id: 'a-rec',
    kind: 'recording',
    name: 'test-login.mp4',
    contentType: 'video/mp4',
    sizeBytes: 2_200_000,
    sourcePath: '/home/user/.december/recordings/test-login.mp4',
})

const HTML_BODY = '<h1>Report</h1><script>window.ran = true</script>'
const SVG_BODY =
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="4"/></svg>'

const planMessage = (items: Array<[string, 'pending' | 'in_progress' | 'done']>): Message => ({
    id: 'plan-msg',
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

const PLAN = planMessage([
    ['Find where the login error is lost', 'done'],
    ['Show the message in LoginForm', 'done'],
    ['Check it in the browser', 'in_progress'],
])

const shareBlock = (over: Record<string, unknown> = {}) =>
    ({
        type: 'command',
        toolCallId: 'call-share',
        toolName: 'share_file',
        toolInput: { path: 'notes/login-fix.md' },
        status: 'success',
        output: 'Shared login-fix.md. The user sees it in the Artifacts tab.',
        ...over,
    }) as any

const realList = artifactsAPI.list
const realContent = artifactsAPI.contentBlob
const realRemove = artifactsAPI.remove
const realOpenOnComputer = artifactsAPI.openOnComputer
const realGetSession = sessionAPI.getSession
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

let listed: SessionArtifactView[] = []
let removed: string[] = []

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
    listed = []
    removed = []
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
    // one socket for the whole test: a socket that is not connected is made again on use
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    socket.emit = (() => socket) as any
    artifactsAPI.list = mock(async () => listed)
    artifactsAPI.contentBlob = mock(async (_session: string, id: string) => {
        if (id === PAGE.id) return new Blob([HTML_BODY], { type: 'text/plain' })
        if (id === LOGO.id) return new Blob([SVG_BODY], { type: 'text/plain' })
        if (id === NOTE.id) return new Blob(['# Login fix\n\nWrong password now shows.'])
        if (id === RECORDING.id) {
            return new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'application/octet-stream' })
        }
        return new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })
    })
    artifactsAPI.remove = mock(async (_session: string, id: string) => {
        removed.push(id)
        listed = listed.filter((artifact) => artifact.id !== id)
        return { deleted: true }
    })
    sessionAPI.getSession = mock(async () => null) as any
    // no other request reaches a server
    globalThis.fetch = mock(
        async () =>
            new Response(JSON.stringify({ success: false, message: 'not here' }), { status: 404 })
    ) as any
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
    artifactsAPI.list = realList
    artifactsAPI.contentBlob = realContent
    artifactsAPI.remove = realRemove
    artifactsAPI.openOnComputer = realOpenOnComputer
    resetComputerStartRequest()
    sessionAPI.getSession = realGetSession
    globalThis.fetch = realFetch
    window.matchMedia = realMatchMedia
})

const newClient = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

const renderMain = (onAskAgent?: (text: string) => void) =>
    render(
        <QueryClientProvider client={newClient()}>
            <WorkspaceScreenMainContent
                projectId={SESSION}
                onOpenInNewTab={() => {}}
                isGenerating={false}
                iframeRef={React.createRef<HTMLIFrameElement>()}
                onIframeMessage={() => {}}
                showStructureOnly={false}
                onAskAgent={onAskAgent}
            />
        </QueryClientProvider>
    )

const labelOf = (tab: HTMLElement) =>
    [tab.querySelector('.truncate'), tab.querySelector('[data-testid^="tab-count-"]')]
        .map((part) => part?.textContent ?? '')
        .join(' ')
        .trim()
const tabLabels = () => screen.getAllByRole('tab').map(labelOf)
const tabNamed = (label: string) =>
    screen.getAllByRole('tab').find((tab) => tab.querySelector('.truncate')?.textContent === label)!

const renderTab = (onAskAgent?: (text: string) => void, isWorking = false) =>
    render(
        <QueryClientProvider client={newClient()}>
            <ArtifactsWorkspace sessionId={SESSION} onAskAgent={onAskAgent} isWorking={isWorking} />
        </QueryClientProvider>
    )

describe('the Artifacts tab is always there, second', () => {
    test('no plan and no artifact: the tab shows, with no count, and an empty state', async () => {
        renderMain()
        await waitFor(() => expect(artifactsAPI.list).toHaveBeenCalled())
        expect(tabLabels()).toEqual([
            'Changes',
            'Artifacts',
            'Computer',
            'Editor',
            'Terminal',
            'Pull requests',
        ])
        expect(screen.queryByTestId('tab-count-artifacts')).toBeNull()
        fireEvent.click(tabNamed('Artifacts'))
        const title = await screen.findByText('No artifacts yet')
        const empty = title.closest('[data-testid="workspace-empty-state"]')!
        expect(empty.textContent).toBe('No artifacts yet')
        expect(empty.querySelector('svg')).not.toBeNull()
    })

    test('a plan alone: no count, and the plan row instead of the empty state', async () => {
        useAppStore.setState({ messages: [PLAN] })
        renderMain()
        await waitFor(() => expect(artifactsAPI.list).toHaveBeenCalled())
        expect(tabLabels()).toEqual([
            'Changes',
            'Artifacts',
            'Computer',
            'Editor',
            'Terminal',
            'Pull requests',
        ])
        fireEvent.click(tabNamed('Artifacts'))
        expect(screen.getByTestId('artifacts-plan-row')).toBeTruthy()
        expect(screen.queryByText('No artifacts yet')).toBeNull()
    })

    test('artifacts: the count after the label, and the PR tab stays last', async () => {
        listed = [SCREENSHOT, NOTE]
        useAppStore.setState({ pullRequest: { prNumber: 7, state: 'open' } })
        renderMain()
        await waitFor(() =>
            expect(tabLabels()).toEqual([
                'Changes',
                'Artifacts 2',
                'Computer',
                'Editor',
                'Terminal',
                'Pull requests 1',
            ])
        )
    })

    test('an ArtifactShared event of this session counts at once', async () => {
        renderMain()
        await waitFor(() => expect(artifactsAPI.list).toHaveBeenCalled())
        expect(tabLabels()).toContain('Artifacts')
        const socket = getSharedSocket()
        // another session's artifact is not this one's
        act(() => {
            for (const listener of [...socket.listeners('agent_event')]) {
                ;(listener as any)({ type: 'ArtifactShared', sessionId: 'other', artifact: NOTE })
            }
        })
        expect(tabLabels()).not.toContain('Artifacts 1')
        listed = [NOTE]
        act(() => {
            for (const listener of [...socket.listeners('agent_event')]) {
                ;(listener as any)({ type: 'ArtifactShared', sessionId: SESSION, artifact: NOTE })
            }
        })
        await waitFor(() => expect(tabLabels()).toContain('Artifacts 1'))
    })

    test('phone tabs: Chat, Changes, Artifacts, Computer, with the Artifacts count', () => {
        const none = renderHook(() => useMobileWorkspaceTabs())
        expect(none.result.current.tabs).toEqual([
            { id: 'chat', count: null },
            { id: 'changes', count: null },
            { id: 'artifacts', count: null },
            { id: 'desktop', count: null },
        ])
        const some = renderHook(() => useMobileWorkspaceTabs(3))
        expect(some.result.current.tabs).toContainEqual({ id: 'artifacts', count: '3' })
    })

    test('phone: a Shared request opens the Artifacts tab with the item asked for', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs(1))
        act(() => requestWorkspaceArtifact({ name: 'login-fix.md' }))
        expect(result.current.activeTab).toBe('artifacts')
        expect(result.current.artifactRequest).toMatchObject({ name: 'login-fix.md' })
        expect(peekWorkspaceTabRequest()).toBeNull()
    })
})

describe('phone "+" tabs: Editor, Terminal and Pull requests', () => {
    const ids = (tabs: Array<{ id: string }>) => tabs.map((tab) => tab.id)

    beforeEach(() => sessionStorage.clear())

    test('"+" adds a tab after Computer and opens it; it stays for the session; × removes it', () => {
        const first = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        expect(first.result.current.addableTabs).toEqual(['editor', 'shell', 'pull_requests'])
        act(() => first.result.current.addTab('shell'))
        expect(ids(first.result.current.tabs)).toEqual([
            'chat',
            'changes',
            'artifacts',
            'desktop',
            'shell',
        ])
        expect(first.result.current.activeTab).toBe('shell')
        act(() => first.result.current.addTab('pull_requests'))
        act(() => first.result.current.addTab('editor'))
        expect(ids(first.result.current.tabs).slice(3)).toEqual([
            'desktop',
            'editor',
            'shell',
            'pull_requests',
        ])
        expect(first.result.current.addableTabs).toEqual([])
        first.unmount()

        // the same session opened again keeps them; another session has none
        const again = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        expect(again.result.current.addedTabs).toEqual(['editor', 'shell', 'pull_requests'])
        const other = renderHook(() => useMobileWorkspaceTabs(0, 'another-session'))
        expect(other.result.current.addedTabs).toEqual([])

        act(() => again.result.current.setActiveTab('editor'))
        act(() => again.result.current.removeTab('editor'))
        expect(again.result.current.addedTabs).toEqual(['shell', 'pull_requests'])
        expect(again.result.current.activeTab).toBe('desktop')
        expect(again.result.current.addableTabs).toEqual(['editor'])
    })

    test('on a phone a file link adds the Editor at that file, a Terminal request adds Terminal', () => {
        setPhone(true)
        const { result } = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        act(() => requestWorkspaceFile('src/app.ts', 12))
        expect(result.current.activeTab).toBe('editor')
        expect(result.current.addedTabs).toEqual(['editor'])
        expect(result.current.editorRequest).toMatchObject({ path: 'src/app.ts', line: 12 })
        act(() => requestWorkspaceTab('shell'))
        expect(result.current.activeTab).toBe('shell')
        expect(result.current.addedTabs).toEqual(['editor', 'shell'])
        expect(peekWorkspaceTabRequest()).toBeNull()
    })

    test('the bar: "+" opens a sheet with Editor, Terminal and Pull requests; × only on the active added tab', () => {
        const added: string[] = []
        const removed: string[] = []
        const labels: Record<string, string> = {
            chat: 'Chat',
            changes: 'Changes',
            artifacts: 'Artifacts',
            desktop: 'Computer',
            editor: 'Editor',
            shell: 'Terminal',
            pull_requests: 'Pull requests',
        }
        const bar = (activeTab: string, addedTabs: Array<'editor' | 'shell' | 'pull_requests'>) => (
            <MobileWorkspaceTabBar
                tabs={['chat', 'changes', 'artifacts', 'desktop', ...addedTabs].map((id) => ({
                    id: id as any,
                    count: null,
                }))}
                activeTab={activeTab as any}
                labelOf={(id) => labels[id]!}
                onSelect={() => {}}
                addedTabs={addedTabs}
                addableTabs={(['editor', 'shell', 'pull_requests'] as const).filter(
                    (id) => !addedTabs.includes(id)
                )}
                onAdd={(id) => added.push(id)}
                onRemove={(id) => removed.push(id)}
            />
        )
        const { rerender } = render(bar('chat', []))
        expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Add a tab' }))
        expect(screen.getByText('Editor')).toBeTruthy()
        expect(screen.getByText('Pull requests')).toBeTruthy()
        fireEvent.click(screen.getByText('Terminal'))
        expect(added).toEqual(['shell'])

        rerender(bar('desktop', ['shell']))
        expect(screen.queryByRole('button', { name: 'Remove Terminal' })).toBeNull()
        rerender(bar('shell', ['shell']))
        fireEvent.click(screen.getByRole('button', { name: 'Remove Terminal' }))
        expect(removed).toEqual(['shell'])

        rerender(bar('chat', ['editor', 'shell', 'pull_requests']))
        expect(screen.queryByRole('button', { name: 'Add a tab' })).toBeNull()
    })
})

describe('the list', () => {
    test('NS3-B: a "Shared" heading over the files, with a plan on top or none', async () => {
        listed = [NOTE]
        useAppStore.setState({ messages: [PLAN] })
        const { unmount } = renderTab()
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(1))
        expect(screen.getByText('Shared')).toBeTruthy()
        unmount()
        useAppStore.setState({ messages: [] })
        renderTab()
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(1))
        // NS1-A: the same text as the Plan heading
        expect(screen.getByText('Shared').className).toContain('text-[13.5px]')
    })

    test('PU2-C: the current ring turns only while December works', () => {
        listed = []
        useAppStore.setState({ messages: [PLAN] })
        const { unmount } = renderTab(undefined, true)
        expect(document.querySelectorAll('[data-live="true"]')).toHaveLength(1)
        unmount()
        renderTab(undefined, false)
        expect(document.querySelector('[data-live="true"]')).toBeNull()
    })

    test('a finished plan says "Done · 3 steps" and stays open, a click folds it', () => {
        listed = []
        useAppStore.setState({
            messages: [
                planMessage([
                    ['one', 'done'],
                    ['two', 'done'],
                    ['three', 'done'],
                ]),
            ],
        })
        renderTab()
        const row = screen.getByTestId('artifacts-plan-row')
        expect(row.textContent).toContain('Done · 3 steps')
        expect(row.getAttribute('aria-expanded')).toBe('true')
        fireEvent.click(row)
        expect(row.getAttribute('aria-expanded')).toBe('false')
    })

    test('the plan row first, open on the checklist, then rows newest first', async () => {
        listed = [SCREENSHOT, NOTE]
        useAppStore.setState({ messages: [PLAN] })
        renderTab()
        const planRow = screen.getByTestId('artifacts-plan-row')
        expect(planRow.textContent).toContain('Plan')
        expect(planRow.textContent).toContain('2 of 3')
        // PU1-B: its own block with a line of one segment per step, no file thumbnail
        const block = screen.getByTestId('artifacts-plan')
        expect(block.querySelectorAll('i')).toHaveLength(3)
        expect(block.textContent).not.toContain('plan')
        expect(planRow.getAttribute('aria-expanded')).toBe('true')
        expect(document.querySelector('[data-plan-checklist]')?.textContent).toContain(
            'Check it in the browser'
        )
        fireEvent.click(planRow)
        expect(planRow.getAttribute('aria-expanded')).toBe('false')

        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(2))
        const rows = screen.getAllByTestId('artifact-row')
        expect(rows[0]!.textContent).toContain('screenshot-20261213-101500.jpg')
        expect(rows[0]!.textContent).toContain('Screenshot')
        expect(rows[1]!.textContent).toContain('login-fix.md')
        expect(rows[1]!.textContent).toContain('File · 1.2 KB')
        expect(rows[1]!.textContent).toContain('1m ago')
        // a file with no picture: its extension on the thumbnail
        expect(rows[1]!.textContent).toContain('md')
        await waitFor(() =>
            expect(within(rows[0]!).getByTestId('artifact-thumb-image')).toBeTruthy()
        )
    })

    test('the list failed: one title and Retry', async () => {
        artifactsAPI.list = mock(async () => {
            throw new Error('down')
        })
        renderTab()
        // the hook tries once more before it gives up
        await waitFor(() => expect(screen.getByText('Could not load artifacts')).toBeTruthy(), {
            timeout: 4000,
        })
        const before = (artifactsAPI.list as ReturnType<typeof mock>).mock.calls.length
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() =>
            expect((artifactsAPI.list as ReturnType<typeof mock>).mock.calls.length).toBe(
                before + 1
            )
        )
    })

    test('a row opens the item in place; "Artifacts" goes back to the list', async () => {
        listed = [NOTE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        expect(screen.getByTestId('artifact-open').textContent).toContain('login-fix.md')
        await waitFor(() => expect(screen.getByText('Login fix')).toBeTruthy())
        fireEvent.click(screen.getByRole('button', { name: 'Artifacts' }))
        expect(screen.getByTestId('artifacts-list')).toBeTruthy()
    })
})

describe('viewers never run artifact markup', () => {
    test('HTML runs its scripts in an opaque origin, under a strict CSP (ONE2-B)', async () => {
        listed = [PAGE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        const frame = (await screen.findByTestId('artifact-html')) as HTMLIFrameElement
        expect(frame.tagName).toBe('IFRAME')
        // scripts only: never same origin, forms, popups or top navigation
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
        const srcdoc = frame.getAttribute('srcdoc') ?? ''
        // the CSP comes first, before any script of the page
        expect(srcdoc.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true)
        expect(srcdoc).toContain(ARTIFACT_PAGE_CSP)
        expect(srcdoc.endsWith(HTML_BODY)).toBe(true)
        // the page itself never gets the markup
        expect(document.body.querySelector('h1')).toBeNull()
        expect(document.body.querySelectorAll('script')).toHaveLength(0)
    })

    test('SVG shows only as an <img> of a data link, never inline', async () => {
        listed = [LOGO]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        const image = (await screen.findByTestId('artifact-image')) as HTMLImageElement
        expect(image.tagName).toBe('IMG')
        await waitFor(() =>
            expect(image.getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true)
        )
        expect(document.body.innerHTML).not.toContain('alert(1)')
        expect(document.body.querySelector('circle[r="4"]')).toBeNull()
        expect(document.body.querySelectorAll('script')).toHaveLength(0)
    })
})

describe('the CSP of an HTML artifact (ONE2-B)', () => {
    test('no calls out, no forms, no base; CDN scripts, styles and pictures allowed', () => {
        expect(ARTIFACT_PAGE_CSP).toContain("default-src 'none'")
        expect(ARTIFACT_PAGE_CSP).toContain("connect-src 'none'")
        expect(ARTIFACT_PAGE_CSP).toContain("form-action 'none'")
        expect(ARTIFACT_PAGE_CSP).toContain("base-uri 'none'")
        expect(ARTIFACT_PAGE_CSP).toContain("script-src 'unsafe-inline' https:")
        expect(ARTIFACT_PAGE_CSP).toContain('img-src data: blob: https:')
    })

    test('the meta goes after a doctype, else first', () => {
        const page = '<!DOCTYPE html>\n<html><head><script>1</script></head></html>'
        const out = withArtifactCsp(page)
        expect(out.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(
            true
        )
        expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<script>'))
        expect(withArtifactCsp('<p>hi</p>').startsWith('<meta ')).toBe(true)
        expect(withArtifactCsp('<p>hi</p>').endsWith('<p>hi</p>')).toBe(true)
    })
})

describe('recordings (DV3-B)', () => {
    test('a video artifact is a Recording row and plays in a <video controls>', async () => {
        listed = [RECORDING]
        renderTab()
        const row = await screen.findByTestId('artifact-row')
        expect(row.textContent).toContain('Recording · 2.1 MB')
        expect(row.textContent).toContain('mp4')
        fireEvent.click(row)
        const video = (await screen.findByTestId('artifact-video')) as HTMLVideoElement
        expect(video.tagName).toBe('VIDEO')
        expect(video.hasAttribute('controls')).toBe(true)
        await waitFor(() => expect(video.getAttribute('src')?.startsWith('blob:')).toBe(true))
    })

    test('the viewer of mp4 and webm, by type or extension', () => {
        expect(artifactViewer({ name: 'a.mp4', contentType: 'video/mp4' })).toBe('video')
        expect(artifactViewer({ name: 'a.webm', contentType: 'application/octet-stream' })).toBe(
            'video'
        )
        expect(artifactViewer({ name: 'rec', contentType: 'video/webm' })).toBe('video')
        expect(artifactViewer({ name: 'a.mov', contentType: 'video/quicktime' })).toBe('download')
    })
})

describe('Open on the computer (ONE1-B)', () => {
    const openMenu = async () => {
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for report.html' }))
    }

    test('no row while the computer does not run, nor for a file that is not HTML', async () => {
        listed = [PAGE]
        renderTab()
        await openMenu()
        expect(screen.queryByRole('menuitem', { name: 'Open on the computer' })).toBeNull()
        cleanup()

        sessionAPI.getSession = mock(async () => ({ id: SESSION, sandboxStatus: 'RUNNING' })) as any
        listed = [NOTE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(screen.queryByRole('menuitem', { name: 'Open on the computer' })).toBeNull()
    })

    test('the computer runs: opens the page there, then shows the Computer tab', async () => {
        sessionAPI.getSession = mock(async () => ({ id: SESSION, sandboxStatus: 'RUNNING' })) as any
        const opened: string[] = []
        artifactsAPI.openOnComputer = mock(async (_session: string, id: string) => {
            opened.push(id)
            return { ok: true }
        }) as any
        listed = [PAGE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for report.html' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Open on the computer' }))
        await waitFor(() => expect(opened).toEqual([PAGE.id]))
        await waitFor(() => expect(peekWorkspaceTabRequest()).toBe('desktop'))
        expect(takeComputerStartRequest([SESSION])).toBe(true)
    })

    test('a refusal other than "screen not live" shows its words and stays', async () => {
        sessionAPI.getSession = mock(async () => ({ id: SESSION, sandboxStatus: 'RUNNING' })) as any
        const { ApiError } = await import('../src/shared/api/client')
        artifactsAPI.openOnComputer = mock(async () => {
            throw new ApiError('Too many opens. Try again in a minute.', 429)
        }) as any
        listed = [PAGE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for report.html' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Open on the computer' }))
        expect((await screen.findByRole('alert')).textContent).toBe(
            'Too many opens. Try again in a minute.'
        )
        expect(peekWorkspaceTabRequest()).toBe(null)
        expect(takeComputerStartRequest([SESSION])).toBe(false)
    })
})

describe('the ⋯ menu', () => {
    test('Delete asks first, then deletes and goes back to the list', async () => {
        listed = [NOTE, SCREENSHOT]
        renderTab()
        fireEvent.click((await screen.findAllByTestId('artifact-row'))[0]!)
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(screen.getByText('Delete this artifact')).toBeTruthy()
        expect(removed).toEqual([])

        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(removed).toEqual([NOTE.id]))
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(1))
        expect(screen.queryByText('login-fix.md')).toBeNull()
    })

    test('Cancel keeps the artifact', async () => {
        listed = [NOTE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(removed).toEqual([])
        expect(screen.getByTestId('artifact-open')).toBeTruthy()
    })

    test('Add to chat puts "Look at <name> in Artifacts: " in the prompt box', async () => {
        listed = [NOTE]
        const asked: string[] = []
        renderTab((text) => asked.push(text))
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Add to chat' }))
        expect(asked).toEqual(['Look at login-fix.md in Artifacts: '])
    })

    test('R10: a file that does not load has the drawing, the title and Try again', async () => {
        listed = [NOTE]
        let refuse = true
        artifactsAPI.contentBlob = mock(async () => {
            if (refuse) throw new Error('not found')
            return new Blob(['# Login fix'])
        })
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        // the read is tried two times, one second apart, before it gives up
        await act(() => new Promise((resolve) => setTimeout(resolve, 1300)))
        const title = screen.getByText('Could not load the file')
        const state = title.closest('[data-testid="workspace-empty-state"]')!
        expect(state.querySelector('svg')).not.toBeNull()
        refuse = false
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
        expect(screen.queryByText('Could not load the file')).toBeNull()
        expect(artifactsAPI.contentBlob).toHaveBeenCalledTimes(3)
    })

    test('R7: an open artifact that loads shows grey lines after 200 ms, not at once', async () => {
        listed = [NOTE]
        artifactsAPI.contentBlob = mock(() => new Promise<Blob>(() => {}))
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        const pane = screen.getByTestId('artifact-loading')
        expect(pane.children.length).toBe(0)
        await act(() => new Promise((resolve) => setTimeout(resolve, 260)))
        expect(screen.getByTestId('artifact-loading').children.length).toBe(5)
    })

    test('R5: Download says "Downloading…" and is off while the file is on its way', async () => {
        const ZIP = artifactOf({
            id: 'a-zip',
            name: 'login-report.zip',
            contentType: 'application/zip',
            sizeBytes: 482_113,
            sourcePath: '/workspace/out/login-report.zip',
        })
        listed = [ZIP]
        let release: () => void = () => {}
        artifactsAPI.contentBlob = mock(
            () =>
                new Promise<Blob>((resolve) => {
                    release = () => resolve(new Blob([new Uint8Array([0x50, 0x4b])]))
                })
        )
        const realCreate = URL.createObjectURL
        const realRevoke = URL.revokeObjectURL
        URL.createObjectURL = mock(() => 'blob:zip')
        URL.revokeObjectURL = mock(() => {})
        try {
            renderTab()
            fireEvent.click(await screen.findByTestId('artifact-row'))
            fireEvent.click(screen.getByRole('button', { name: 'Download' }))
            const busy = screen.getByRole('button', { name: 'Downloading…' }) as HTMLButtonElement
            expect(busy.disabled).toBe(true)
            // a second click asks for nothing more
            fireEvent.click(busy)
            expect(artifactsAPI.contentBlob).toHaveBeenCalledTimes(1)
            await act(async () => release())
            await waitFor(() =>
                expect(
                    (screen.getByRole('button', { name: 'Download' }) as HTMLButtonElement).disabled
                ).toBe(false)
            )
        } finally {
            URL.createObjectURL = realCreate
            URL.revokeObjectURL = realRevoke
        }
    })

    test('each list row has the same ⋯ menu, and it does not open the item', async () => {
        listed = [NOTE, SCREENSHOT]
        const asked: string[] = []
        renderTab((text) => asked.push(text))
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(2))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        expect(screen.queryByTestId('artifact-open')).toBeNull()
        expect(screen.getAllByRole('menuitem').map((row) => row.textContent)).toEqual([
            'Download',
            'Copy link',
            'Add to chat',
            'Delete',
        ])
        fireEvent.click(screen.getByRole('menuitem', { name: 'Add to chat' }))
        expect(asked).toEqual(['Look at login-fix.md in Artifacts: '])
        expect(screen.queryByTestId('artifact-open')).toBeNull()
    })

    test('Delete from a list row asks first, then the row leaves and the list stays', async () => {
        listed = [NOTE, SCREENSHOT]
        renderTab()
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(2))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(removed).toEqual([])
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(removed).toEqual([NOTE.id]))
        await waitFor(() => expect(screen.getAllByTestId('artifact-row')).toHaveLength(1))
        expect(screen.queryByTestId('artifact-open')).toBeNull()
    })
})

describe('Copy link and the link it copies', () => {
    const setUrl = (path: string) => {
        ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
            `http://localhost${path}`
        )
    }
    afterEach(() => setUrl('/'))

    test('the menu: Download, Copy link, Add to chat, Delete; Copy link copies the item link', async () => {
        listed = [NOTE]
        const writeText = mock(async (_text: string) => {})
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText, readText: async () => '' },
            configurable: true,
        })
        renderTab(() => {})
        fireEvent.click(await screen.findByTestId('artifact-row'))
        fireEvent.click(screen.getByRole('button', { name: 'More for login-fix.md' }))
        expect(screen.getAllByRole('menuitem').map((row) => row.textContent)).toEqual([
            'Download',
            'Copy link',
            'Add to chat',
            'Delete',
        ])
        fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }))
        await waitFor(() =>
            expect(screen.getByRole('menuitem', { name: 'Link copied' })).toBeTruthy()
        )
        expect(writeText.mock.calls[0]![0]).toBe(
            `${window.location.origin}/sessions/${SESSION}?tab=artifacts&artifact=${NOTE.id}`
        )
        // the menu closes once "Link copied" has shown
        await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
        expect(screen.queryByRole('menu')).toBeNull()
    })

    test('opening the link opens the Artifacts tab on that item (desktop)', async () => {
        listed = [SCREENSHOT, NOTE]
        setUrl(`/sessions/${SESSION}?tab=artifacts&artifact=${NOTE.id}`)
        const Opener = () => {
            useOpenArtifactFromLink(SESSION)
            return null
        }
        render(
            <QueryClientProvider client={newClient()}>
                <WorkspaceScreenMainContent
                    projectId={SESSION}
                    onOpenInNewTab={() => {}}
                    isGenerating={false}
                    iframeRef={React.createRef<HTMLIFrameElement>()}
                    onIframeMessage={() => {}}
                    showStructureOnly={false}
                />
                <Opener />
            </QueryClientProvider>
        )
        await waitFor(() => expect(screen.getByTestId('artifact-open')).toBeTruthy())
        expect(labelOf(screen.getByRole('tab', { selected: true }))).toBe('Artifacts 2')
        expect(screen.getByTestId('artifact-open').textContent).toContain('login-fix.md')
    })

    test('on a phone the link opens the phone Artifacts tab; a link without the tab does nothing', () => {
        setPhone(true)
        setUrl(`/sessions/${SESSION}?tab=artifacts&artifact=${NOTE.id}`)
        const { result } = renderHook(() => {
            useOpenArtifactFromLink(SESSION)
            return useMobileWorkspaceTabs(1, SESSION)
        })
        expect(result.current.activeTab).toBe('artifacts')
        expect(result.current.artifactRequest).toMatchObject({ artifactId: NOTE.id })

        clearWorkspaceTabRequest()
        setUrl(`/sessions/${SESSION}`)
        renderHook(() => useOpenArtifactFromLink('another'))
        expect(peekWorkspaceTabRequest()).toBeNull()
    })
})

describe('phone back', () => {
    test('the back gesture closes an open item back to the list', async () => {
        // a fresh page with one history entry, as the back-to-close tests do
        ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
            'http://localhost/start'
        )
        window.history.replaceState({ page: 'start' }, '', '/start')
        setPhone(true)
        listed = [NOTE]
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        expect(screen.getByTestId('artifact-open')).toBeTruthy()
        await act(async () => {
            window.history.back()
            await new Promise((resolve) => setTimeout(resolve, 30))
        })
        expect(screen.queryByTestId('artifact-open')).toBeNull()
        expect(screen.getByTestId('artifacts-list')).toBeTruthy()
    })

    test('on a desktop the item adds no history entry', async () => {
        listed = [NOTE]
        const before = window.history.length
        renderTab()
        fireEvent.click(await screen.findByTestId('artifact-row'))
        expect(window.history.length).toBe(before)
    })
})

describe('AR6-A: the "Shared" chat row', () => {
    test('share_file is a "Shared <name>" row whose click opens that item in Artifacts', async () => {
        listed = [NOTE, SCREENSHOT]
        renderMain()
        await waitFor(() => expect(tabLabels()).toContain('Artifacts 2'))
        fireEvent.click(tabNamed('Computer'))

        render(<ToolStepRow block={shareBlock()} />)
        const row = screen.getByRole('button', { name: /Shared\s*login-fix\.md/ })
        fireEvent.click(row)

        await waitFor(() => expect(screen.getByTestId('artifact-open')).toBeTruthy())
        expect(labelOf(screen.getByRole('tab', { selected: true }))).toBe('Artifacts 2')
        expect(screen.getByTestId('artifact-open').textContent).toContain('login-fix.md')
        expect(peekWorkspaceTabRequest()).toBeNull()
    })

    test('the name comes from the result, else the path; a refusal is a failed row', () => {
        expect(classifyTool('share_file')).toBe('share')
        expect(sharedFileNameOf(shareBlock())).toBe('login-fix.md')
        expect(
            sharedFileNameOf(
                shareBlock({
                    output: 'Shared my_report.pdf. The user sees it in the Artifacts tab.',
                    toolInput: { path: '/workspace/out/my report.pdf' },
                })
            )
        ).toBe('my_report.pdf')
        expect(sharedFileNameOf(shareBlock({ output: '', status: 'running' }))).toBe('login-fix.md')
        const refused = shareBlock({ output: 'out is a directory, not a file.' })
        expect(stepFailed(refused)).toBe(true)
        expect(stepFailed(shareBlock())).toBe(false)

        render(<ToolStepRow block={refused} />)
        expect(screen.queryByRole('button', { name: /^Shared/ })).toBeNull()
        expect(screen.getByRole('button', { name: /Share\s*login-fix\.md/ })).toBeTruthy()
    })

    test('a request names the artifact; matching by id, else the newest with that name', () => {
        requestWorkspaceArtifact({ name: 'a.png' })
        expect(peekWorkspaceTabRequest()).toBe('artifacts')
        expect(peekWorkspaceArtifact()).toEqual({ name: 'a.png' })
        const older = artifactOf({ id: 'old', name: 'a.png' })
        const newer = artifactOf({ id: 'new', name: 'a.png' })
        expect(findRequestedArtifact([newer, older], { name: 'a.png' })?.id).toBe('new')
        expect(findRequestedArtifact([newer, older], { artifactId: 'old' })?.id).toBe('old')
        expect(findRequestedArtifact([newer], { name: 'b.png' })).toBeNull()
    })
})

describe('artifact helpers', () => {
    test('the viewer of each kind', () => {
        const kind = (name: string, contentType: string) => artifactViewer({ name, contentType })
        expect(kind('a.png', 'image/png')).toBe('image')
        expect(kind('a.svg', 'image/svg+xml')).toBe('svg')
        expect(kind('a.svg', 'text/plain')).toBe('svg')
        expect(kind('a.md', 'text/markdown')).toBe('markdown')
        expect(kind('a.csv', 'text/csv')).toBe('csv')
        expect(kind('a.pdf', 'application/pdf')).toBe('pdf')
        expect(kind('a.html', 'text/html')).toBe('html')
        expect(kind('a.log', 'text/plain')).toBe('text')
        expect(kind('a.json', 'application/json')).toBe('text')
        expect(kind('a.zip', 'application/octet-stream')).toBe('download')
        const kindText = (kind: 'file' | 'screenshot', sizeBytes: number, name = 'a.md') =>
            artifactKindText({ kind, sizeBytes, name, contentType: 'text/plain' })
        expect(kindText('file', 1229)).toBe('File · 1.2 KB')
        expect(kindText('screenshot', 1)).toBe('Screenshot')
        expect(kindText('file', 2_200_000, 'run.mp4')).toBe('Recording · 2.1 MB')
    })

    test('CSV: quotes, commas and line breaks inside quotes, and a row cap', () => {
        expect(parseCsv('name,note\n"Lee, A","said ""hi""\nthen left"\r\nB,x\n')).toEqual([
            ['name', 'note'],
            ['Lee, A', 'said "hi"\nthen left'],
            ['B', 'x'],
        ])
        expect(parseCsv('a\nb\nc\nd', 2)).toEqual([['a'], ['b']])
    })
})
