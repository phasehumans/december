import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import React from 'react'

import type { Message, MessageBlock } from '../src/features/chat/types'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, renderHook, screen, cleanup, fireEvent, act, waitFor } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { screenAPI } = await import('../src/features/preview/api/screen')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { WorkspaceScreenMainContent } =
    await import('../src/features/preview/components/WorkspaceScreenMainContent')
const { WorkspaceHeaderViewTabs } =
    await import('../src/features/preview/components/WorkspaceHeaderViewTabs')
const { miniSize } = await import('../src/features/preview/components/ComputerMiniWindow')
const { ComputerStepsRow } = await import('../src/features/chat/components/ComputerStepRows')
const { buildTurnItems, layoutFinishedTurn } = await import('../src/features/chat/lib/turnItems')
const { computerStepWords, isComputerTool } = await import('../src/features/chat/lib/computerSteps')
const { useAgentOnScreen } = await import('../src/features/preview/hooks/useComputerActivity')
const activityLib = await import('../src/features/preview/lib/computerActivity')
const { resetComputerScreens, takeComputerStepRequest, updateComputerScreen } =
    await import('../src/features/preview/lib/computerScreen')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const {
    AGENT_SCREEN_WINDOW_MS,
    applyActivityEvent,
    getComputerActivity,
    isAgentOnScreen,
    resetComputerActivity,
    stepClock,
    stepOfEvent,
} = activityLib

const SESSION = 'sess-computer'

const cmd = (
    id: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    status: 'running' | 'success' | 'error' = 'success'
): Extract<MessageBlock, { type: 'command' }> => ({
    type: 'command',
    toolCallId: id,
    toolName,
    toolInput,
    status,
    output: '',
})

const assistant = (id: string, blocks: MessageBlock[]): Message => ({
    id,
    role: 'assistant',
    content: '',
    blocks,
    status: 'done',
    createdAt: new Date().toISOString(),
})

const userMessage = (id: string): Message => ({
    id,
    role: 'user',
    content: 'try it',
    status: 'done',
    createdAt: new Date().toISOString(),
})

const computerStep = (stepId: string, extra: Record<string, unknown> = {}) => ({
    type: 'ComputerStep',
    sessionId: SESSION,
    stepId,
    action: 'left_click',
    label: 'Clicked at 412, 300',
    x: 412,
    y: 300,
    hasPicture: true,
    at: Date.now(),
    ...extra,
})

const emitAgentEvent = (event: unknown) => {
    const socket = getSharedSocket()
    act(() => {
        for (const listener of [...socket.listeners('agent_event')]) {
            ;(listener as any)(event)
        }
    })
}

const spies: Array<{ mockRestore: () => void }> = []

beforeEach(() => {
    resetComputerActivity()
    resetComputerScreens()
    clearWorkspaceTabRequest()
    takeComputerStepRequest(SESSION)
    window.sessionStorage.clear()
    useAppStore.setState({ messages: [], desktopViewport: null, pullRequest: null })
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    socket.emit = (() => socket) as any
    spies.push(
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
            async (_session: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
        ),
        spyOn(screenAPI, 'ticket').mockRejectedValue(new Error('no screen in tests')),
        spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
        spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
            port: null,
            ports: [],
            previewUrl: null,
        })
    )
})

afterEach(() => {
    cleanup()
    spies.splice(0).forEach((spy) => spy.mockRestore())
})

describe('the agent on the screen (DT2-B)', () => {
    test('a step in the last 20 s, or a live screen while the turn runs', () => {
        const now = 1_000_000
        const base = { now, screenLive: false, turnRunning: false }
        expect(isAgentOnScreen({ ...base, lastStepAt: now - 5_000 })).toBe(true)
        expect(isAgentOnScreen({ ...base, lastStepAt: now - AGENT_SCREEN_WINDOW_MS })).toBe(false)
        expect(isAgentOnScreen({ ...base, lastStepAt: null })).toBe(false)
        expect(
            isAgentOnScreen({ ...base, lastStepAt: null, screenLive: true, turnRunning: true })
        ).toBe(true)
        expect(isAgentOnScreen({ ...base, lastStepAt: null, screenLive: true })).toBe(false)
    })

    test('steps come from ComputerStep and BrowserViewportUpdate, flat or in data, of this session only', () => {
        expect(stepOfEvent(SESSION, computerStep('s1', { toolCallId: 'call-1' }))).toMatchObject({
            stepId: 's1',
            toolCallId: 'call-1',
            hasPicture: true,
        })
        expect(
            stepOfEvent(
                SESSION,
                JSON.stringify({
                    type: 'BrowserViewportUpdate',
                    sessionId: SESSION,
                    data: { stepId: 'b1', label: 'Opened /login', screenshot: 'AAA' },
                })
            )
        ).toMatchObject({ stepId: 'b1', label: 'Opened /login', hasPicture: true })
        expect(stepOfEvent(SESSION, { ...computerStep('s2'), sessionId: 'other' })).toBeNull()
        expect(stepOfEvent(SESSION, { type: 'ScreenStatus', status: 'live' })).toBeNull()
    })

    test('the same step heard twice is one step', () => {
        applyActivityEvent(SESSION, computerStep('s1'), 100)
        applyActivityEvent(SESSION, computerStep('s1'), 200)
        const activity = getComputerActivity(SESSION)
        expect(activity.steps).toHaveLength(1)
        expect(activity.lastStepAt).toBe(100)
    })

    test('the hook turns on with a step event and off for an old step', () => {
        // a step from 25 s ago: not now
        applyActivityEvent(SESSION, computerStep('old'), Date.now() - 25_000)
        const { result } = renderHook(() => useAgentOnScreen(SESSION, false))
        expect(result.current.onScreen).toBe(false)

        emitAgentEvent(computerStep('new'))
        expect(result.current.onScreen).toBe(true)
        expect(result.current.lastStep?.stepId).toBe('new')
    })

    test('a live screen counts only while the turn runs', () => {
        updateComputerScreen(SESSION, { status: 'live' })
        const { result, rerender } = renderHook(
            ({ running }) => useAgentOnScreen(SESSION, running),
            { initialProps: { running: false } }
        )
        expect(result.current.onScreen).toBe(false)
        rerender({ running: true })
        expect(result.current.onScreen).toBe(true)
    })

    test('MW1-B: the small window stays from the first screen step of the turn until it ends', () => {
        const { result, rerender } = renderHook(
            ({ running }) => useAgentOnScreen(SESSION, running),
            { initialProps: { running: false } }
        )
        rerender({ running: true })
        // a turn with no screen step yet: no window
        expect(result.current.showWindow).toBe(false)
        const realNow = Date.now
        try {
            emitAgentEvent(computerStep('turn-step'))
            expect(result.current.showWindow).toBe(true)
            // long after the step (the 20 s are over) it stays while the turn runs
            Date.now = () => realNow() + AGENT_SCREEN_WINDOW_MS + 5_000
            rerender({ running: true })
            expect(result.current.showWindow).toBe(true)
            // the turn ends: only the old rule is left (a step in the last 20 s)
            rerender({ running: false })
            expect(result.current.showWindow).toBe(result.current.onScreen)
        } finally {
            Date.now = realNow
        }
    })

    test('the green dot shows on the tab marked live only', () => {
        const { rerender } = render(
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'desktop']}
                activeTab="changes"
                setActiveTab={() => {}}
                live={{ desktop: true }}
            />
        )
        const dots = screen.getAllByTestId('computer-live-dot')
        expect(dots).toHaveLength(1)
        const computerTab = screen
            .getAllByRole('tab')
            .find((tab) => tab.textContent?.includes('Computer'))!
        expect(computerTab.contains(dots[0]!)).toBe(true)

        rerender(
            <WorkspaceHeaderViewTabs
                openTabs={['changes', 'desktop']}
                activeTab="changes"
                setActiveTab={() => {}}
            />
        )
        expect(screen.queryByTestId('computer-live-dot')).toBeNull()
    })
})

describe('the chat row of computer steps (DT2-B)', () => {
    test('a turn groups its browser and computer steps in one row where the first was', () => {
        const items = buildTurnItems(
            [
                assistant('m1', [
                    cmd('c1', 'browser_action', {
                        action: 'navigate',
                        url: 'http://localhost:3000/import',
                    }),
                    { type: 'thinking', content: 'pick the file' } as MessageBlock,
                    cmd('c2', 'computer', { action: 'left_click', x: 412, y: 300 }),
                    cmd('c3', 'bash', { command: 'ls' }),
                    cmd('c4', 'computer', { action: 'open_app', app: 'files' }),
                ]),
            ],
            false
        )
        expect(items.map((item) => item.kind)).toEqual(['computer', 'thought', 'tool'])
        const group = items[0] as Extract<(typeof items)[number], { kind: 'computer' }>
        expect(group.blocks.map((block) => block.toolCallId)).toEqual(['c1', 'c2', 'c4'])
        // the Worked row counts each step
        expect(layoutFinishedTurn(items).stepCount).toBe(4)
    })

    test('step words', () => {
        expect(isComputerTool('browser_action')).toBe(true)
        expect(isComputerTool('computer')).toBe(true)
        expect(isComputerTool('bash')).toBe(false)
        expect(
            computerStepWords(
                cmd('a', 'browser_action', { action: 'navigate', url: 'http://localhost:3000/x' })
            )
        ).toEqual({ verb: 'Opened', target: 'localhost:3000/x' })
        expect(
            computerStepWords(cmd('b', 'computer', { action: 'left_click', x: 4, y: 5 }))
        ).toEqual({ verb: 'Clicked at', target: '4, 5' })
        expect(computerStepWords(cmd('c', 'computer', { action: 'key', keys: 'ctrl+l' }))).toEqual({
            verb: 'Pressed',
            target: 'ctrl+l',
        })
    })

    test('"Used the computer · N steps" opens the Computer tab; the chevron shows the steps', () => {
        render(
            <ComputerStepsRow
                blocks={[
                    cmd('c1', 'browser_action', { action: 'navigate', url: 'http://x/a' }),
                    cmd('c2', 'computer', { action: 'left_click', x: 1, y: 2 }),
                ]}
                active={false}
                sessionId={SESSION}
            />
        )
        expect(screen.getByTestId('computer-steps-open').textContent).toBe(
            'Used the computer · 2 steps'
        )
        // closed after the turn
        expect(screen.queryAllByTestId('computer-step-row')).toHaveLength(0)

        fireEvent.click(screen.getByTestId('computer-steps-open'))
        expect(peekWorkspaceTabRequest()).toBe('desktop')

        fireEvent.click(screen.getByRole('button', { name: 'Show steps' }))
        expect(screen.getAllByTestId('computer-step-row')).toHaveLength(2)
    })

    test('a live turn says "Using the computer" and shows its steps', () => {
        render(
            <ComputerStepsRow
                blocks={[cmd('c1', 'computer', { action: 'screenshot' }, 'running')]}
                active
                sessionId={SESSION}
            />
        )
        expect(screen.getByTestId('computer-steps-open').textContent).toBe(
            'Using the computer · 1 step'
        )
        expect(screen.getAllByTestId('computer-step-row')).toHaveLength(1)
    })
})

describe('step picture on hover (DT4-A)', () => {
    test('hover shows the step picture and its time; a click opens Computer on that step', async () => {
        const at = new Date(2026, 11, 13, 10, 51).getTime()
        applyActivityEvent(SESSION, computerStep('hover-step-1', { toolCallId: 'call-7', at }))
        render(
            <ComputerStepsRow
                blocks={[cmd('call-7', 'computer', { action: 'left_click', x: 1, y: 2 })]}
                active
                sessionId={SESSION}
            />
        )
        const row = screen.getByTestId('computer-step-row')
        fireEvent.pointerEnter(row.parentElement!, { pointerType: 'mouse' })

        const picture = (await screen.findByTestId('computer-step-picture')) as HTMLImageElement
        expect(picture.src).toBe('data:image/jpeg;base64,hover-step-1')
        expect(screen.getByTestId('computer-step-popover').textContent).toBe(
            `${stepClock(at)} · click to open in Computer`
        )
        expect(stepClock(at)).toBe('10:51')

        fireEvent.click(row)
        expect(peekWorkspaceTabRequest()).toBe('desktop')
        expect(takeComputerStepRequest(SESSION)).toBe('hover-step-1')
        expect(screen.queryByTestId('computer-step-popover')).toBeNull()
    })

    test('a step the events did not bring is read from the saved list', async () => {
        spies.push(
            spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([
                {
                    id: 'hover-step-2',
                    action: 'navigate',
                    label: 'Opened /import',
                    url: 'http://localhost:3000/import',
                    title: '',
                    at: Date.now(),
                    toolCallId: 'call-9',
                    hasPicture: true,
                },
            ])
        )
        render(
            <ComputerStepsRow
                blocks={[cmd('call-9', 'browser_action', { action: 'navigate', url: '/import' })]}
                active
                sessionId={SESSION}
            />
        )
        fireEvent.pointerEnter(screen.getByTestId('computer-step-row').parentElement!, {
            pointerType: 'mouse',
        })
        const picture = (await screen.findByTestId('computer-step-picture')) as HTMLImageElement
        expect(picture.src).toBe('data:image/jpeg;base64,hover-step-2')
        expect(workspaceAPI.getBrowserSteps).toHaveBeenCalledWith(SESSION, 300)
    })
})

describe('the small window on other tabs (DT3-A)', () => {
    const newClient = () =>
        new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    const renderWorkspace = () =>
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
            </QueryClientProvider>
        )
    const tabNamed = (label: string) =>
        screen
            .getAllByRole('tab')
            .find((tab) => tab.querySelector('.truncate')?.textContent === label)!

    test('shows on other tabs while the agent uses the screen, not on Computer; Fold makes it a pill', async () => {
        renderWorkspace()
        expect(screen.queryByTestId('computer-mini-window')).toBeNull()
        expect(screen.queryByTestId('computer-live-dot')).toBeNull()

        emitAgentEvent(computerStep('mini-step-1', { label: 'Clicking Import' }))

        // the dot on Computer, and the window over Changes; the tab stays on Changes
        expect(tabNamed('Computer').querySelector('[data-testid="computer-live-dot"]')).not.toBe(
            null
        )
        expect(tabNamed('Changes').getAttribute('aria-selected')).toBe('true')
        const mini = screen.getByTestId('computer-mini-window')
        // MW3-B: the step words sit on the picture, no header
        expect(mini.textContent).toContain('Clicking Import')
        const picture = (await screen.findByTestId('computer-mini-picture')) as HTMLImageElement
        expect(picture.src).toBe('data:image/jpeg;base64,mini-step-1')

        // on Computer it is gone
        fireEvent.click(tabNamed('Computer'))
        expect(screen.queryByTestId('computer-mini-window')).toBeNull()
        fireEvent.click(tabNamed('Changes'))
        expect(screen.getByTestId('computer-mini-window')).toBeDefined()

        // MW5-B: Fold makes a pill with the step words, and it stays a pill for new steps
        fireEvent.click(screen.getByTestId('computer-mini-fold'))
        expect(screen.queryByTestId('computer-mini-window')).toBeNull()
        expect(screen.getByTestId('computer-mini-pill').textContent).toContain('Clicking Import')
        emitAgentEvent(computerStep('mini-step-2', { label: 'Typing in Email' }))
        expect(screen.getByTestId('computer-mini-pill').textContent).toContain('Typing in Email')
        // a click on the pill opens the window again
        fireEvent.click(screen.getByTestId('computer-mini-pill'))
        expect(screen.getByTestId('computer-mini-window')).toBeDefined()
        expect(screen.queryByTestId('computer-mini-pill')).toBeNull()
    })

    test('opens at its one size in the shape of the screen, with no size button', () => {
        renderWorkspace()
        emitAgentEvent(computerStep('mini-step-5'))
        const mini = () => screen.getByTestId('computer-mini-window')
        // the template's 4:3 screen
        expect(mini().style.width).toBe('420px')
        expect(mini().style.height).toBe('316px')
        expect(screen.queryByRole('button', { name: 'Bigger' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Smaller' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Pop out' })).toBeDefined()
        // the screen takes another shape: the window follows it
        act(() => updateComputerScreen(SESSION, { size: { width: 1280, height: 720 } }))
        expect(mini().style.width).toBe('420px')
        expect(mini().style.height).toBe('237px')
    })

    test('its size is always 420 wide in the shape of the screen, less only with no room', () => {
        const wide = { width: 1280, height: 720 }
        const tall = { width: 1024, height: 1200 }
        expect(miniSize(wide, { width: 1000, height: 800 })).toEqual({ width: 420, height: 237 })
        expect(miniSize(tall, { width: 1000, height: 800 })).toEqual({ width: 420, height: 492 })
        // a narrow workspace does not make it smaller
        expect(miniSize(wide, { width: 500, height: 800 }).width).toBe(420)
        // only one it does not fit in, so it is never cut off
        expect(miniSize(wide, { width: 400, height: 800 }).width).toBe(376)
        // a low workspace keeps it under the tab bar
        expect(miniSize(tall, { width: 1000, height: 300 }).height).toBeLessThanOrEqual(248)
    })

    test('MW4-B: Terminal starts at the top, Editor left of the minimap', () => {
        renderWorkspace()
        emitAgentEvent(computerStep('mini-step-6'))
        fireEvent.click(tabNamed('Terminal'))
        const onTerminal = screen.getByTestId('computer-mini-window')
        expect(onTerminal.style.top).toBe('40px')
        expect(onTerminal.style.bottom).toBe('')
        fireEvent.click(tabNamed('Editor'))
        const onEditor = screen.getByTestId('computer-mini-window')
        expect(onEditor.style.right).toBe('84px')
        expect(onEditor.style.bottom).toBe('12px')
    })

    test('a click on it goes to Computer', () => {
        renderWorkspace()
        emitAgentEvent(computerStep('mini-step-3'))
        const mini = screen.getByTestId('computer-mini-window')
        fireEvent.pointerDown(mini, { button: 0, clientX: 50, clientY: 50 })
        fireEvent.pointerUp(mini, { clientX: 50, clientY: 50 })
        expect(tabNamed('Computer').getAttribute('aria-selected')).toBe('true')
        expect(screen.queryByTestId('computer-mini-window')).toBeNull()
    })

    test('a drag moves it and keeps the place for the browser tab', () => {
        const rect = spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
            function (this: HTMLElement) {
                const isBox = this.getAttribute('data-testid') === 'computer-mini-window'
                const width = isBox ? 240 : 900
                const height = isBox ? 205 : 700
                return {
                    x: 0,
                    y: 0,
                    top: 0,
                    left: 0,
                    right: width,
                    bottom: height,
                    width,
                    height,
                    toJSON: () => ({}),
                } as DOMRect
            }
        )
        spies.push(rect)
        renderWorkspace()
        // the panel opens on the tab the session was on in the test before
        fireEvent.click(tabNamed('Changes'))
        emitAgentEvent(computerStep('mini-step-4'))
        const mini = screen.getByTestId('computer-mini-window')
        fireEvent.pointerDown(mini, { button: 0, clientX: 500, clientY: 500 })
        fireEvent.pointerMove(mini, { clientX: 400, clientY: 450 })
        fireEvent.pointerUp(mini, { clientX: 400, clientY: 450 })
        expect(mini.style.right).toBe('112px')
        expect(mini.style.bottom).toBe('62px')
        expect(
            JSON.parse(window.sessionStorage.getItem('december:computer-mini-place:changes')!)
        ).toEqual({
            right: 112,
            bottom: 62,
        })
        // a drag is not a click
        expect(tabNamed('Changes').getAttribute('aria-selected')).toBe('true')
    })
})
