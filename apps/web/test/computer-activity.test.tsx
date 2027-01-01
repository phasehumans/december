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
const { ComputerMiniWindow, miniSize } =
    await import('../src/features/preview/components/ComputerMiniWindow')
const { ComputerStepsRow, filmMask, pictureStateOf, stepPicturePlace } =
    await import('../src/features/chat/components/ComputerStepRows')
const { buildTurnItems, layoutFinishedTurn } = await import('../src/features/chat/lib/turnItems')
const { computerStepWords, isComputerTool } = await import('../src/features/chat/lib/computerSteps')
const { useAgentOnScreen } = await import('../src/features/preview/hooks/useComputerActivity')
const activityLib = await import('../src/features/preview/lib/computerActivity')
const {
    resetComputerScreens,
    takeComputerStepRequest,
    takeComputerStepRequestWithMarks,
    updateComputerScreen,
} = await import('../src/features/preview/lib/computerScreen')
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
        const batch = {
            actions: [
                { action: 'key', keys: 'Tab' },
                { action: 'key', keys: 'Return' },
            ],
        }
        expect(computerStepWords(cmd('d', 'computer', batch))).toEqual({
            verb: 'Did',
            target: '2 steps',
        })
    })

    test("UC1-D + PO1-A: the words open the Computer tab on the row's first step; the pictures show after the turn, the arrow folds them", async () => {
        // happy-dom never says a tile came into view: this one says so at once
        const realObserver = globalThis.IntersectionObserver
        globalThis.IntersectionObserver = class {
            constructor(
                private readonly onSeen: (entries: { isIntersecting: boolean }[]) => void
            ) {}
            observe() {
                this.onSeen([{ isIntersecting: true }])
            }
            disconnect() {}
            unobserve() {}
        } as unknown as typeof IntersectionObserver
        spies.push({ mockRestore: () => (globalThis.IntersectionObserver = realObserver) })
        applyActivityEvent(SESSION, computerStep('row-step-1', { toolCallId: 'c1' }))
        applyActivityEvent(SESSION, computerStep('row-step-2', { toolCallId: 'c2' }))
        // a step of another row is not marked
        applyActivityEvent(SESSION, computerStep('row-step-9', { toolCallId: 'c9' }))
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

        // UC1-B: the first step of the row, with the row's steps marked
        fireEvent.click(screen.getByTestId('computer-steps-open'))
        expect(peekWorkspaceTabRequest()).toBe('desktop')
        expect(takeComputerStepRequestWithMarks(SESSION)).toEqual({
            stepId: 'row-step-1',
            marked: ['row-step-1', 'row-step-2'],
        })

        // PO1-A: open after the turn too; the arrow folds the row and opens it again
        const arrow = screen.getByRole('button', { name: 'Hide steps' })
        expect(arrow.getAttribute('aria-expanded')).toBe('true')
        fireEvent.click(arrow)
        expect(
            screen.getByRole('button', { name: 'Show steps' }).getAttribute('aria-expanded')
        ).toBe('false')
        fireEvent.click(screen.getByRole('button', { name: 'Show steps' }))

        // UC1-C: the steps as a row of small pictures, numbered
        const film = screen.getByTestId('computer-step-film')
        const tiles = screen.getAllByTestId('computer-step-row')
        expect(tiles).toHaveLength(2)
        expect(tiles.every((tile) => film.contains(tile))).toBe(true)
        expect(tiles.map((tile) => tile.textContent)).toEqual(['1 Opened x/a', '2 Clicked at 1, 2'])
        // UC3-A: 112 px wide; UC2-B: no scroll bar
        expect(tiles[0]!.style.width).toBe('112px')
        expect(film.className).toContain('no-scrollbar')
        await waitFor(() =>
            expect(tiles.map((tile) => tile.querySelector('img')?.getAttribute('src'))).toEqual([
                'data:image/jpeg;base64,row-step-1',
                'data:image/jpeg;base64,row-step-2',
            ])
        )

        // a picture opens its own step, with the same marks
        fireEvent.click(tiles[1]!)
        expect(takeComputerStepRequestWithMarks(SESSION)).toEqual({
            stepId: 'row-step-2',
            marked: ['row-step-1', 'row-step-2'],
        })
    })

    test('the words of a row whose steps the page does not know read the saved list first', async () => {
        spies.push(
            spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([
                {
                    id: 'saved-step-1',
                    action: 'navigate',
                    label: 'Opened /a',
                    url: 'http://x/a',
                    title: '',
                    at: Date.now(),
                    toolCallId: 'c1',
                    hasPicture: true,
                },
            ])
        )
        render(
            <ComputerStepsRow
                blocks={[cmd('c1', 'browser_action', { action: 'navigate', url: 'http://x/a' })]}
                active={false}
                sessionId={SESSION}
            />
        )
        fireEvent.click(screen.getByTestId('computer-steps-open'))
        expect(peekWorkspaceTabRequest()).toBe('desktop')
        await waitFor(() =>
            expect(takeComputerStepRequestWithMarks(SESSION)).toEqual({
                stepId: 'saved-step-1',
                marked: ['saved-step-1'],
            })
        )
    })

    test('UC2-B: the fade of the film: the right edge while there is more, the left once moved', () => {
        expect(filmMask({ left: false, right: false })).toBeUndefined()
        expect(filmMask({ left: false, right: true })).toBe(
            'linear-gradient(to right, #000 0, #000 84%, transparent 100%)'
        )
        expect(filmMask({ left: true, right: false })).toBe(
            'linear-gradient(to right, transparent 0, #000 28px, #000 100%)'
        )
        expect(filmMask({ left: true, right: true })).toBe(
            'linear-gradient(to right, transparent 0, #000 28px, #000 84%, transparent 100%)'
        )
    })

    test('UC2-B: the wheel, a drag and the arrow keys move the film; a drag opens no step', () => {
        const blocks = Array.from({ length: 12 }, (_, i) =>
            cmd(`f${i}`, 'computer', { action: 'left_click', x: i, y: i })
        )
        render(<ComputerStepsRow blocks={blocks} active sessionId={SESSION} />)
        const film = screen.getByTestId('computer-step-film')
        // happy-dom has no layout: give the film a width and 12 tiles of content
        Object.defineProperty(film, 'clientWidth', { value: 400, configurable: true })
        Object.defineProperty(film, 'scrollWidth', { value: 1440, configurable: true })

        // a plain wheel turn moves it sideways and keeps the chat still
        const down = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
        act(() => {
            film.dispatchEvent(down)
        })
        expect(film.scrollLeft).toBe(100)
        expect(down.defaultPrevented).toBe(true)
        // a wheel that counts in lines moves by lines
        act(() => {
            film.dispatchEvent(
                new WheelEvent('wheel', {
                    deltaY: 1,
                    deltaMode: 1,
                    bubbles: true,
                    cancelable: true,
                })
            )
        })
        expect(film.scrollLeft).toBe(140)
        // a sideways wheel and a pinch are the browser's own
        const sideways = new WheelEvent('wheel', {
            deltaX: 50,
            deltaY: 10,
            bubbles: true,
            cancelable: true,
        })
        const pinch = new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true })
        // happy-dom's wheel event does not take ctrlKey from its options
        Object.defineProperty(pinch, 'ctrlKey', { value: true })
        act(() => {
            film.dispatchEvent(sideways)
            film.dispatchEvent(pinch)
        })
        expect(sideways.defaultPrevented).toBe(false)
        expect(pinch.defaultPrevented).toBe(false)
        expect(film.scrollLeft).toBe(140)

        // at its end the film lets the chat scroll
        film.scrollLeft = 1040
        const atEnd = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
        act(() => {
            film.dispatchEvent(atEnd)
        })
        expect(atEnd.defaultPrevented).toBe(false)
        film.scrollLeft = 0
        const atStart = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
        act(() => {
            film.dispatchEvent(atStart)
        })
        expect(atStart.defaultPrevented).toBe(false)

        // the arrow keys move it by one picture
        fireEvent.keyDown(film, { key: 'ArrowRight' })
        expect(film.scrollLeft).toBe(120)
        fireEvent.keyDown(film, { key: 'ArrowLeft' })
        expect(film.scrollLeft).toBe(0)

        // a drag with the mouse moves it, and the click that ends the drag opens nothing
        const tile = screen.getAllByTestId('computer-step-row')[3]!
        fireEvent.pointerDown(tile, { pointerType: 'mouse', button: 0, clientX: 300 })
        fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 298 })
        expect(film.scrollLeft).toBe(0)
        fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 180 })
        expect(film.scrollLeft).toBe(120)
        fireEvent.pointerUp(tile, { pointerType: 'mouse', clientX: 180 })
        fireEvent.click(tile)
        expect(peekWorkspaceTabRequest()).toBeNull()
        // the next plain click opens the step's tab
        fireEvent.pointerDown(tile, { pointerType: 'mouse', button: 0, clientX: 180 })
        fireEvent.pointerUp(tile, { pointerType: 'mouse', clientX: 180 })
        fireEvent.click(tile)
        expect(peekWorkspaceTabRequest()).toBe('desktop')
        // a finger does not drag the film by hand: the browser scrolls it
        clearWorkspaceTabRequest()
        fireEvent.pointerDown(tile, { pointerType: 'touch', button: 0, clientX: 300 })
        fireEvent.pointerMove(tile, { pointerType: 'touch', clientX: 100 })
        expect(film.scrollLeft).toBe(120)
    })

    test('WT1-B + WT2-B: a step has a picture unless it waits, says it has none, failed, or the saved list has no step for it', () => {
        const wait = cmd('w', 'computer', { action: 'wait', seconds: 2 })
        const click = cmd('k', 'computer', { action: 'left_click', x: 1, y: 2 })
        const failed = { ...click, status: 'error' as const, output: 'Error: no screen' }
        const running = cmd('r', 'computer', { action: 'left_click', x: 1, y: 2 }, 'running')
        expect(pictureStateOf(wait, null, false, true)).toBe('no')
        expect(pictureStateOf(wait, { hasPicture: true }, false, true)).toBe('no')
        expect(pictureStateOf(click, { hasPicture: true }, false, false)).toBe('yes')
        expect(pictureStateOf(click, { hasPicture: false }, true, false)).toBe('no')
        expect(pictureStateOf(failed, null, true, false)).toBe('no')
        expect(pictureStateOf(running, null, true, false)).toBe('yes')
        // a live turn's step event may come a moment late; a finished one reads the list first
        expect(pictureStateOf(click, null, true, true)).toBe('pending')
        expect(pictureStateOf(click, null, false, false)).toBe('pending')
        expect(pictureStateOf(click, null, false, true)).toBe('no')
    })

    test('WT1-B + WT2-B: the row shows and counts only steps with a picture', async () => {
        applyActivityEvent(SESSION, computerStep('pic-1', { toolCallId: 'p1' }))
        applyActivityEvent(SESSION, computerStep('pic-2', { toolCallId: 'p2', hasPicture: false }))
        applyActivityEvent(SESSION, computerStep('pic-4', { toolCallId: 'p4' }))
        render(
            <ComputerStepsRow
                blocks={[
                    cmd('p1', 'computer', { action: 'open_app', app: 'chromium' }),
                    cmd('p2', 'browser_action', { action: 'get_console_errors' }),
                    cmd('p3', 'computer', { action: 'wait', seconds: 2 }),
                    cmd('p4', 'computer', { action: 'left_click', x: 1, y: 2 }),
                    // a finished call the saved list has no step for
                    cmd('p5', 'computer', { action: 'key', keys: 'Return' }),
                ]}
                active={false}
                sessionId={SESSION}
            />
        )
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-open').textContent).toBe(
                'Used the computer · 2 steps'
            )
        )
        expect(screen.getAllByTestId('computer-step-row').map((tile) => tile.textContent)).toEqual([
            '1 Opened Chrome',
            '2 Clicked at 1, 2',
        ])
    })

    test('WT1-B: a row of waits alone shows nothing', () => {
        const { container } = render(
            <ComputerStepsRow
                blocks={[cmd('only-wait', 'computer', { action: 'wait', seconds: 3 })]}
                active={false}
                sessionId={SESSION}
            />
        )
        expect(container.innerHTML).toBe('')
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
    test('H1-B: 420 px wide, and never over the small picture', () => {
        const tile = (top: number, left = 174) => ({ top, bottom: top + 101, left })
        const big = { width: 1440, height: 900 }
        // room under it, then only over it
        expect(stepPicturePlace(tile(200), big)).toEqual({
            top: 305,
            left: 174,
            width: 420,
            pictureHeight: 306,
        })
        const above = stepPicturePlace(tile(504), big)
        expect(above.width).toBe(420)
        expect(above.top + 34 + above.pictureHeight).toBe(500)
        // a low window: smaller, still beside the small picture and inside the window
        const low = stepPicturePlace(tile(308), { width: 1440, height: 700 })
        expect(low.width).toBeLessThan(420)
        expect(low.top).toBeGreaterThanOrEqual(8)
        expect(low.top + 34 + low.pictureHeight).toBe(304)
        // the right edge of a narrow window
        const narrow = stepPicturePlace(tile(200, 380), { width: 500, height: 900 })
        expect(narrow.left + narrow.width).toBe(492)
    })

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
        // no Pop out on the small window, Fold only
        expect(screen.queryByRole('button', { name: 'Pop out' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Fold' })).toBeDefined()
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

    test('C1-A: phones get it 132 wide with Fold always shown; a tap opens Computer', () => {
        expect(miniSize({ width: 1280, height: 720 }, { width: 390, height: 600 }, true)).toEqual({
            width: 132,
            height: 75,
        })
        const realMatchMedia = window.matchMedia
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width'),
            media: query,
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia
        try {
            let opened = 0
            render(
                <ComputerMiniWindow
                    sessionId={SESSION}
                    machineStatus="ready"
                    lastStep={null}
                    onOpen={() => {
                        opened += 1
                    }}
                />
            )
            const mini = screen.getByTestId('computer-mini-window')
            expect(mini.style.width).toBe('132px')
            // no hover on a phone: the Fold row is not hidden
            const foldRow = screen.getByTestId('computer-mini-fold').closest('div.absolute')!
            expect(foldRow.className).toContain('opacity-100')
            expect(foldRow.className).not.toContain('opacity-0')
            fireEvent.pointerDown(mini, { button: 0, clientX: 10, clientY: 10 })
            fireEvent.pointerUp(mini, { clientX: 10, clientY: 10 })
            expect(opened).toBe(1)
        } finally {
            window.matchMedia = realMatchMedia
        }
    })

    test('D3-A: on a phone it starts above the iPhone home bar, and a drag stays above it', () => {
        const realMatchMedia = window.matchMedia
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width'),
            media: query,
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia
        // happy-dom has no env(): the box's variable reads as the 34 px of an iPhone
        const readStyle = window.getComputedStyle.bind(window)
        spies.push(
            spyOn(window, 'getComputedStyle').mockImplementation(((element: Element) => {
                const style = readStyle(element)
                if (element.getAttribute('data-testid') !== 'computer-mini-window') return style
                return new Proxy(style, {
                    get: (target, key) =>
                        key === 'getPropertyValue'
                            ? (name: string) =>
                                  name === '--mini-safe-bottom'
                                      ? '34px'
                                      : target.getPropertyValue(name)
                            : Reflect.get(target, key),
                })
            }) as typeof window.getComputedStyle),
            spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
                this: HTMLElement
            ) {
                const isBox = this.getAttribute('data-testid') === 'computer-mini-window'
                return new DOMRect(0, 0, isBox ? 132 : 390, isBox ? 100 : 700)
            })
        )
        try {
            render(
                <ComputerMiniWindow
                    sessionId={SESSION}
                    machineStatus="ready"
                    lastStep={null}
                    onOpen={() => {}}
                />
            )
            const mini = screen.getByTestId('computer-mini-window')
            expect(mini.style.bottom).toBe('34px')
            fireEvent.pointerDown(mini, { button: 0, clientX: 300, clientY: 600 })
            fireEvent.pointerMove(mini, { clientX: 300, clientY: 540 })
            expect(mini.style.bottom).toBe('94px')
            fireEvent.pointerMove(mini, { clientX: 300, clientY: 690 })
            fireEvent.pointerUp(mini, { clientX: 300, clientY: 690 })
            expect(mini.style.bottom).toBe('34px')
        } finally {
            window.matchMedia = realMatchMedia
        }
    })

    test('it starts at the bottom right on every tab, as on Artifacts', () => {
        renderWorkspace()
        emitAgentEvent(computerStep('mini-step-6'))
        for (const label of ['Terminal', 'Editor', 'Changes']) {
            fireEvent.click(tabNamed(label))
            const mini = screen.getByTestId('computer-mini-window')
            expect(mini.style.right).toBe('12px')
            expect(mini.style.bottom).toBe('12px')
            expect(mini.style.top).toBe('')
        }
    })

    test('the folded pill shows a grey screen mark, not a black blot, before any picture', () => {
        renderWorkspace()
        emitAgentEvent(computerStep('mini-step-7', { hasPicture: false }))
        fireEvent.click(screen.getByTestId('computer-mini-fold'))
        const pill = screen.getByTestId('computer-mini-pill')
        expect(pill.querySelector('img')).toBeNull()
        expect(pill.querySelector('[data-testid="computer-mini-pill-mark"]')).not.toBeNull()
        expect(pill.className).not.toContain('bg-black')
        expect(pill.innerHTML).not.toContain('bg-black')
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

    test('a drag moves it on every tab and keeps the place for the browser tab', () => {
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
        expect(JSON.parse(window.sessionStorage.getItem('december:computer-mini-place')!)).toEqual({
            right: 112,
            bottom: 62,
        })
        // a drag is not a click
        expect(tabNamed('Changes').getAttribute('aria-selected')).toBe('true')
    })
})
