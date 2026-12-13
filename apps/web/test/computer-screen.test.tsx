import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, beforeEach, afterEach, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the stage reports a size, so the screen is watched
const STAGE = { width: 800, height: 600 }
const setStage = (width: number, height: number) => {
    STAGE.width = width
    STAGE.height = height
}
globalThis.ResizeObserver = class {
    private callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
        this.callback = callback
    }
    observe() {
        this.callback([{ contentRect: STAGE } as ResizeObserverEntry], this as any)
    }
    unobserve() {}
    disconnect() {}
} as any

// react-dom after happy-dom registers
const { render, screen, fireEvent, cleanup, waitFor, act } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { screenAPI, machineAPI, browserProfileAPI } =
    await import('../src/features/preview/api/screen')
const { ApiError } = await import('../src/shared/api/client')
const startRequest = await import('../src/features/preview/lib/computerStartRequest')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { vncLoader, screenRetry } = await import('../src/features/preview/hooks/useComputerScreen')
// the retry waits, short enough for a test
screenRetry.delaysMs = [0, 10, 10]
screenRetry.upstreamFirstMs = 150
const lib = await import('../src/features/preview/lib/computerScreen')
const activity = await import('../src/features/preview/lib/computerActivity')
const { DesktopWorkspace } = await import('../src/features/preview/components/DesktopWorkspace')
const { TestTheAppButton } = await import('../src/features/chat/components/AssistantTurn')
const prompts = await import('../src/features/chat/lib/promptRequest')

class FakeSocket {
    static all: FakeSocket[] = []
    url: string
    listeners: Array<(event: { code: number }) => void> = []
    constructor(url: string) {
        this.url = url
        FakeSocket.all.push(this)
    }
    addEventListener(_type: 'close', listener: (event: { code: number }) => void) {
        this.listeners.push(listener)
    }
}

class FakeRfb {
    static all: FakeRfb[] = []
    /** the remote screen's size (the canvas noVNC draws) */
    static size = { width: 1024, height: 768 }
    /** what was set on or asked of it after it disconnected (noVNC logs an error for each) */
    afterDisconnect: string[] = []
    private gone = false
    private values = { viewOnly: true, scaleViewport: false, qualityLevel: 6 }
    private use(name: string) {
        if (this.gone) this.afterDisconnect.push(name)
    }
    get viewOnly() {
        return this.values.viewOnly
    }
    set viewOnly(value: boolean) {
        this.use('viewOnly')
        this.values.viewOnly = value
    }
    get scaleViewport() {
        return this.values.scaleViewport
    }
    set scaleViewport(value: boolean) {
        this.use('scaleViewport')
        this.values.scaleViewport = value
    }
    get qualityLevel() {
        return this.values.qualityLevel
    }
    set qualityLevel(value: number) {
        this.use('qualityLevel')
        this.values.qualityLevel = value
    }
    resizeSession = true
    focusOnClick = false
    background = ''
    compressionLevel = 2
    socket: FakeSocket
    url: string
    password: string
    disconnected = false
    pasted: string[] = []
    keys: Array<[number, boolean | undefined]> = []
    listeners: Record<string, Array<(event: any) => void>> = {}
    constructor(
        target: HTMLElement,
        socket: FakeSocket,
        options: { credentials: { password: string } }
    ) {
        this.socket = socket
        this.url = socket.url
        this.password = options.credentials.password
        const canvas = document.createElement('canvas')
        canvas.width = FakeRfb.size.width
        canvas.height = FakeRfb.size.height
        target.appendChild(canvas)
        FakeRfb.all.push(this)
    }
    addEventListener(type: string, listener: (event: any) => void) {
        ;(this.listeners[type] ??= []).push(listener)
    }
    fire(type: string, detail: Record<string, unknown> = {}) {
        for (const listener of this.listeners[type] ?? []) listener({ detail })
    }
    disconnect() {
        this.use('disconnect')
        this.disconnected = true
    }
    /** the server closes the socket with a code, then noVNC says disconnect */
    close(code: number) {
        for (const listener of this.socket.listeners) listener({ code })
        this.gone = true
        this.fire('disconnect', { clean: false })
    }
    focus() {
        this.use('focus')
    }
    blur() {
        this.use('blur')
    }
    sendCredentials() {}
    clipboardPasteFrom(text: string) {
        this.pasted.push(text)
    }
    sendKey(keysym: number, _code: string | null, down?: boolean) {
        this.keys.push([keysym, down])
    }
}

const latest = () => FakeRfb.all[FakeRfb.all.length - 1]!

// every listener of the agent events (the screen store and the step activity both listen)
const eventListeners = new Set<(event: unknown) => void>()
const emit = (event: unknown) => eventListeners.forEach((listener) => listener(event))
const spies: Array<{ mockRestore: () => void }> = []
const ticket = { ticket: 't1', password: 'pw', wsPath: '/api/v1/session/s1/screen/ws?ticket=t1' }

const live = async (props: Partial<React.ComponentProps<typeof DesktopWorkspace>> = {}) => {
    const view = render(<DesktopWorkspace sessionId="s1" machineStatus="ready" {...props} />)
    await waitFor(() => expect(FakeRfb.all.length).toBe(1))
    act(() => latest().fire('connect'))
    return view
}

// the page's own matchMedia, put back after each test (xterm in later files needs addListener)
const realMatchMedia = window.matchMedia
const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone && query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
    })) as any
}

beforeEach(() => {
    lib.resetComputerScreens()
    activity.resetComputerActivity()
    eventListeners.clear()
    setStage(800, 600)
    sessionStorage.clear()
    FakeRfb.all = []
    FakeRfb.size = { width: 1024, height: 768 }
    setPhone(false)
    useAppStore.setState({ desktopViewport: null, previewPorts: null })
    spies.push(
        spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
        spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
            port: null,
            ports: [],
            previewUrl: null,
        }),
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(lib.screenEvents, 'listen').mockImplementation((_sessionId, onEvent) => {
            eventListeners.add(onEvent)
            return () => {
                eventListeners.delete(onEvent)
            }
        }),
        spyOn(screenAPI, 'state').mockResolvedValue({ status: 'live', mode: 'agent' }),
        spyOn(screenAPI, 'ticket').mockResolvedValue(ticket),
        spyOn(screenAPI, 'control').mockImplementation(async (_id, mode) => ({ mode })),
        spyOn(vncLoader, 'load').mockResolvedValue(FakeRfb as any),
        spyOn(vncLoader, 'openSocket').mockImplementation(
            (url: string) => new FakeSocket(url) as unknown as WebSocket
        ),
        spyOn(browserProfileAPI, 'get').mockResolvedValue({ saved: false, savedAt: null })
    )
})

afterEach(() => {
    cleanup()
    // the next test file shares the screen store: nothing of these tests stays in it
    lib.resetComputerScreens()
    spies.splice(0).forEach((spy) => spy.mockRestore())
    window.matchMedia = realMatchMedia
    startRequest.resetComputerStartRequest()
})

describe('Computer tab: the real screen (CU1-B, CU9)', () => {
    it('off: starts by itself once, the wallpaper start screen with real step dots, then live over noVNC', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" isGenerating />)

        // the state comes from GET /screen: no ticket while the screen is off, a start instead
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        expect((screenAPI.ticket as any).mock.calls.length).toBe(0)
        expect(start.mock.calls.length).toBe(1)
        expect(start.mock.calls[0]![0]).toBe('s1')
        expect(screen.getByText('Starting the computer')).toBeDefined()
        // the December wallpaper in the size of the live screen, no other text
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(screen.queryByText('december')).toBeNull()

        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'desktop' }))
        const done = screen
            .getAllByTestId('computer-start-dot')
            .filter((dot) => dot.getAttribute('data-done') === 'true')
        expect(done.length).toBe(2)

        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(latest().url).toBe('ws://localhost:4000/api/v1/session/s1/screen/ws?ticket=t1')
        expect(latest().password).toBe('pw')
        expect(latest().viewOnly).toBe(true)
        // G1: Connecting on the screen, over the wallpaper (no picture yet)
        expect(screen.getByTestId('computer-connecting').textContent).toBe('Connecting')
        expect(screen.getByTestId('computer-spinner')).toBeDefined()
        act(() => latest().fire('connect'))
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        // BAR1: no status words and no address in the bar
        expect(screen.queryByText('Agent is using the computer')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('DT1-B: Agent | You calls /screen/control; You turns the bar blue and shows the hint', async () => {
        await live()
        const you = () => screen.getByRole('button', { name: 'You' })
        fireEvent.click(you())
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('true'))
        expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'user'])
        expect(screen.getByTestId('computer-screen').getAttribute('data-control')).toBe('user')
        // BAR1: no words in the bar; the hint is on the screen
        expect(screen.queryByText('You have control')).toBeNull()
        expect(screen.getByText('Keys go to the computer · Esc twice to leave')).toBeDefined()
        expect(latest().viewOnly).toBe(false)

        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('false'))
        expect((screenAPI.control as any).mock.calls[1]).toEqual(['s1', 'agent'])
        expect(latest().viewOnly).toBe(true)
    })

    it('DT7-A / DT8-A: Esc twice gives control back; ctrl+v pastes the clipboard first', async () => {
        await live()
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        const frame = screen.getByTestId('computer-screen')
        const readText = mock(async () => 'hello')
        Object.defineProperty(navigator, 'clipboard', {
            value: { readText, writeText: async () => {} },
            configurable: true,
        })
        fireEvent.keyDown(frame, { key: 'v', ctrlKey: true })
        await waitFor(() => expect(latest().pasted).toEqual(['hello']))
        expect(latest().keys.map(([key]) => key)).toEqual([0xffe3, 0x76, 0x76, 0xffe3])

        fireEvent.keyDown(frame, { key: 'Escape' })
        expect((screenAPI.control as any).mock.calls.length).toBe(0)
        fireEvent.keyDown(frame, { key: 'Escape' })
        await waitFor(() =>
            expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'agent'])
        )
    })

    it("RC2-A: the agent's pointer at its last step, a ring on a click, hidden while you control", async () => {
        await live()
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'c1',
                action: 'left_click',
                label: 'Clicked at 512, 384',
                x: 512,
                y: 384,
                at: 1,
            })
        )
        const pointer = screen.getByTestId('computer-agent-pointer')
        expect(pointer.style.left).toBe('50%')
        expect(pointer.style.top).toBe('50%')
        expect(screen.getByText('December')).toBeDefined()
        expect(screen.getByTestId('computer-pointer-ring')).toBeDefined()

        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(screen.queryByTestId('computer-agent-pointer')).toBeNull()
    })

    it('GET /screen on open: a screen the user already controls shows You pressed', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'live', mode: 'user' })
        await live()
        expect(screen.getByRole('button', { name: 'You' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect((screenAPI.state as any).mock.calls[0]).toEqual(['s1'])
        expect((screenAPI.ticket as any).mock.calls.length).toBe(1)
        expect(latest().viewOnly).toBe(false)
    })

    it('4401: a used or expired ticket gets a new ticket, 3 times, then Connection lost', async () => {
        await live()
        for (const count of [2, 3, 4]) {
            act(() => latest().close(4401))
            await waitFor(() => expect(FakeRfb.all.length).toBe(count))
            expect((screenAPI.ticket as any).mock.calls.length).toBe(count)
            act(() => latest().fire('connect'))
        }
        act(() => latest().close(4401))
        await waitFor(() => expect(screen.getByText('Connection lost')).toBeDefined())
        expect(FakeRfb.all.length).toBe(4)

        fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(5))
    })

    it("4002: websockify lost, the tab says Connecting and waits for the worker's check", async () => {
        await live()
        act(() => latest().close(4002))
        // IM2-B: it was live before: Reconnecting
        await waitFor(() => expect(screen.getByText('Reconnecting')).toBeDefined())
        // no new ticket at once: the worker checks the screen first
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(FakeRfb.all.length).toBe(1)
        expect(screen.queryByText('Connection lost')).toBeNull()
        // the worker started the screen again: Starting, then live, then a new stream
        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'screen' }))
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        await waitFor(() => expect(screen.queryByTestId('computer-connecting')).toBeNull())
    })

    it('4403 / 4003: no new ticket, Connection lost at once', async () => {
        await live()
        const reads = (screenAPI.state as any).mock.calls.length
        act(() => latest().close(4003))
        await waitFor(() => expect(screen.getByText('Connection lost')).toBeDefined())
        expect((screenAPI.state as any).mock.calls.length).toBe(reads)
        expect((screenAPI.ticket as any).mock.calls.length).toBe(1)
    })

    it('4001 / 4409: the server says the screen is off now; it was live, so nothing starts by itself (E #3)', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        FakeRfb.size = { width: 0, height: 0 }
        await live()
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        act(() => latest().close(4001))
        await waitFor(() => expect(screen.getByTestId('computer-off')).toBeDefined())
        await wait(30)
        expect(start.mock.calls.length).toBe(0)
        expect(screen.getByRole('button', { name: 'Start screen' })).toBeDefined()
        expect(screen.queryByText('Connection lost')).toBeNull()
        expect(screen.queryByTestId('computer-screen')).toBeNull()
        // E #4: the disconnected RFB is not closed again or changed
        expect(latest().afterDisconnect).toEqual([])
    })

    it('a start call that fails is said once on the wallpaper, with Try again', async () => {
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('down'))
        spies.push(start)
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        // the start call failed: the wallpaper says so, once, with Try again
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(1)
        expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
    })

    it('a start error from the worker: the words on the wallpaper, Try again, and no loop', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(start.mock.calls.length).toBe(1))
        act(() =>
            emit({
                type: 'ScreenStatus',
                status: 'off',
                error: 'The screen did not start.',
                errorKind: 'failed',
            })
        )
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        expect(screen.getByTestId('computer-off')).toBeDefined()
        // no second start by itself
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(1)
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(start.mock.calls.length).toBe(2))
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
    })

    it('GET /screen says this computer has no screen: the words, no button, no start', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'off',
            mode: 'agent',
            error: 'This computer has no screen. Start a new session to get one.',
            errorKind: 'no_screen',
        })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() =>
            expect(
                screen.getByText('This computer has no screen. Start a new session to get one.')
            ).toBeDefined()
        )
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(0)
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Start screen' })).toBeNull()
    })

    it('auto start waits for a running machine, and the hidden tab never starts', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        const view = render(
            <DesktopWorkspace sessionId="s1" machineStatus="starting" isVisible={false} />
        )
        await new Promise((resolve) => setTimeout(resolve, 30))
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />)
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(0)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() => expect(start.mock.calls.length).toBe(1))
    })

    it('DT10-A: a sleeping screen shows its kept picture and Wake, which starts it again', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'live' })
        const picture = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(
            'data:image/jpeg;base64,asleep'
        )
        spies.push(start, picture)
        await live()
        act(() => emit({ type: 'ScreenStatus', status: 'sleeping', stepId: 'sleep-1' }))
        expect(screen.getByText('The screen is asleep')).toBeDefined()
        expect(latest().disconnected).toBe(true)
        await waitFor(() =>
            expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
                'data:image/jpeg;base64,asleep'
            )
        )
        expect(picture.mock.calls[0]).toEqual(['s1', 'sleep-1'])
        fireEvent.click(screen.getByRole('button', { name: 'Wake' }))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    })

    it('GET /screen says sleeping on open: the tab shows Wake, no ticket', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'sleeping',
            mode: 'agent',
            stepId: 's9',
        })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'live' })
        const picture = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null)
        spies.push(start, picture)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(screen.getByText('The screen is asleep')).toBeDefined())
        expect((screenAPI.ticket as any).mock.calls.length).toBe(0)
        // no kept picture: the dim December wallpaper with Wake; asleep never starts by itself
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Wake' })).toBeDefined()
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(0)
    })

    it('RC5-A: files dropped on the screen go to its Desktop', async () => {
        const putFile = spyOn(screenAPI, 'putFile').mockResolvedValue({ path: '/x' } as any)
        spies.push(putFile)
        await live()
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        const file = new File(['a,b'], 'users.csv', { type: 'text/csv' })
        const frame = screen.getByTestId('computer-screen')
        fireEvent.dragOver(frame, { dataTransfer: { types: ['Files'], files: [file] } })
        expect(screen.getByText('Drop to put on the Desktop')).toBeDefined()
        fireEvent.drop(frame, { dataTransfer: { types: ['Files'], files: [file] } })
        await waitFor(() => expect(putFile).toHaveBeenCalledTimes(1))
        expect(putFile.mock.calls[0]![1].name).toBe('users.csv')
    })

    it('RC12-A: Select area cuts the box from the screen and adds it to the prompt', async () => {
        const rect = spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            x: 0,
            y: 0,
            right: 800,
            bottom: 600,
            width: 800,
            height: 600,
            toJSON: () => ({}),
        } as DOMRect)
        const picture = new File(['png'], 'screen.png', { type: 'image/png' })
        const crop = spyOn(lib.screenPicture, 'crop').mockResolvedValue(picture)
        spies.push(rect, crop)
        const added: Array<{ file: File; text: string }> = []
        const stop = prompts.onAddToPromptRequest('s1', (file, text) => added.push({ file, text }))
        try {
            await live()
            act(() => emit({ type: 'ScreenControl', mode: 'user' }))
            fireEvent.click(screen.getByRole('button', { name: 'More for the computer' }))
            fireEvent.click(screen.getByRole('menuitem', { name: 'Select area' }))
            const layer = screen.getByTestId('computer-select-area')
            fireEvent.pointerDown(layer, { clientX: 80, clientY: 60, pointerId: 1 })
            fireEvent.pointerMove(layer, { clientX: 400, clientY: 300, pointerId: 1 })
            fireEvent.pointerUp(layer, { clientX: 400, clientY: 300, pointerId: 1 })
            fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }))
            await waitFor(() => expect(added.length).toBe(1))
            expect(crop.mock.calls[0]![1]).toEqual({ x: 102, y: 77, width: 410, height: 307 })
            expect(added[0]).toEqual({ file: picture, text: 'On the screen: ' })
        } finally {
            stop()
        }
    })

    it('CU10-A / DT13-A: a phone only watches, no Agent | You, no Pop out', async () => {
        setPhone(true)
        await live()
        expect(screen.queryByTestId('computer-control-switch')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Pop out' })).toBeNull()
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(latest().viewOnly).toBe(true)
        expect(screen.queryByText('You have control')).toBeNull()
    })

    it('DT5-A: the step strip shows the picture of each step', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            {
                id: 'p1',
                action: 'left_click',
                label: 'Clicked Import',
                url: '',
                title: '',
                at: 1,
                hasPicture: true,
            },
        ])
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(
                'data:image/jpeg;base64,p1'
            )
        )
        await live()
        // CT3-B: folded under "1 step" on a desktop
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        expect(screen.queryByText('Clicked Import')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        await waitFor(() => expect(screen.getByText('Clicked Import')).toBeDefined())
        await waitFor(() =>
            expect(
                screen.getByTestId('browser-steps').querySelector('img')?.getAttribute('src')
            ).toBe('data:image/jpeg;base64,p1')
        )
    })
})

const openMenu = () =>
    fireEvent.click(screen.getByRole('button', { name: 'More for the computer' }))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// step pictures are read once per page: each test has its own step ids
let stepRun = 0
const twoSteps = () => {
    stepRun += 1
    return [
        {
            id: `a${stepRun}`,
            action: 'navigate',
            label: 'Opened /import',
            url: '',
            title: '',
            at: 1,
        },
        {
            id: `b${stepRun}`,
            action: 'left_click',
            label: 'Clicked Import',
            url: '',
            title: '',
            at: 2,
        },
    ]
}

describe('Computer tab round 2: size, bar, steps, take over', () => {
    it('SZ1-C: 1 s after the stage settles, the tab size goes to the server (source tab)', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({
            width: 1400,
            height: 904,
            source: 'tab',
            applied: true,
        })
        spies.push(setSize)
        await live()
        await wait(500)
        expect(setSize.mock.calls.length).toBe(0)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]).toEqual(['s1', { width: 1400, height: 904, source: 'tab' }])
        expect(lib.getComputerScreen('s1').size).toEqual({
            width: 1400,
            height: 904,
            source: 'tab',
        })
    })

    it('SZ1-C + Q1: a size the user picked is never changed by the tab', async () => {
        setStage(1400, 900)
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'live',
            mode: 'agent',
            size: { width: 1280, height: 800, source: 'user' },
        })
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        await live()
        expect(lib.getComputerScreen('s1').size).toEqual({
            width: 1280,
            height: 800,
            source: 'user',
        })
        await wait(1300)
        expect(setSize.mock.calls.length).toBe(0)
    })

    it('SZ1-C: no size is sent while the tab is hidden or on a phone', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        setPhone(true)
        await live()
        await wait(1300)
        expect(setSize.mock.calls.length).toBe(0)
    })

    it("⋯ > Screen size: a fixed size is the user's; Fit the tab ends it", async () => {
        const setSize = spyOn(screenAPI, 'setSize').mockImplementation(async (_id, size) => ({
            width: size.width,
            height: size.height,
            source: size.source,
            applied: true,
        }))
        spies.push(setSize)
        await live()
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        expect(
            screen.getByRole('menuitemradio', { name: 'Fit the tab' }).getAttribute('aria-checked')
        ).toBe('true')
        fireEvent.click(screen.getByRole('menuitemradio', { name: '1280 x 800' }))
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1))
        expect(setSize.mock.calls[0]).toEqual(['s1', { width: 1280, height: 800, source: 'user' }])
        await waitFor(() => expect(lib.getComputerScreen('s1').size?.source).toBe('user'))

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Fit the tab' }))
        await waitFor(() => expect(setSize.mock.calls.length).toBe(2))
        // the 800x600 tab: 1024 wide at least, its shape
        expect(setSize.mock.calls[1]).toEqual([
            's1',
            { width: 1024, height: 768, source: 'tab', fit: true },
        ])
    })

    it('ScreenSize events keep the size; the box takes the new shape before the stream draws', () => {
        lib.applyScreenEvent('s1', {
            type: 'ScreenSize',
            sessionId: 's1',
            width: 1280,
            height: 880,
            source: 'tab',
        })
        expect(lib.getComputerScreen('s1').size).toEqual({
            width: 1280,
            height: 880,
            source: 'tab',
        })
        expect(lib.applyScreenEvent('s1', { type: 'ScreenSize', width: 'x' })).toBe(false)
    })

    it('SZ2-B: the screen fills the stage edge to edge, no padding or frame', async () => {
        await live()
        const frame = screen.getByTestId('computer-screen')
        expect(frame.style.width).toBe('800px')
        expect(frame.style.height).toBe('600px')
        expect(frame.className).not.toContain('rounded')
        expect(screen.getByTestId('computer-stage').className).not.toContain('p-4')
    })

    it('SZ3-C: ⋯ > Full screen asks the browser for full screen on the tab alone', async () => {
        const request = mock(async () => {})
        ;(HTMLElement.prototype as any).requestFullscreen = request
        try {
            await live()
            openMenu()
            fireEvent.click(screen.getByRole('menuitem', { name: 'Full screen' }))
            expect(request).toHaveBeenCalledTimes(1)
            const root = screen.getByTestId('desktop-workspace')
            expect(request.mock.contexts?.[0] ?? root).toBe(root)
            Object.defineProperty(document, 'fullscreenElement', {
                value: root,
                configurable: true,
            })
            act(() => {
                document.dispatchEvent(new Event('fullscreenchange'))
            })
            expect(root.getAttribute('data-full-screen')).toBe('true')
            openMenu()
            expect(screen.getByRole('menuitem', { name: 'Leave full screen' })).toBeDefined()
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {
                value: null,
                configurable: true,
            })
            delete (HTMLElement.prototype as any).requestFullscreen
        }
    })

    it('BAR1: the bar has Agent | You and ⋯ only; the step is said on the screen', async () => {
        await live()
        expect(screen.getByTestId('computer-control-switch')).toBeDefined()
        expect(screen.getByRole('button', { name: 'More for the computer' })).toBeDefined()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByText('Live')).toBeNull()
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'c1',
                action: 'left_click',
                label: 'Clicking Import',
                x: 10,
                y: 10,
                at: 1,
            })
        )
        // only in the caption on the screen
        expect(screen.getAllByText(/Clicking Import/).length).toBe(1)
        expect(screen.getByTestId('computer-caption').textContent).toBe('Clicking Import')
    })

    it('CT2-B: a caption with the step and its number; none while the user has control', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            { id: 'c0', action: 'navigate', label: 'Opened /', url: '', title: '', at: 1 },
            { id: 'c1', action: 'left_click', label: 'Clicking Import', url: '', title: '', at: 2 },
        ])
        await live()
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'c1',
                action: 'left_click',
                label: 'Clicking Import',
                x: 10,
                y: 10,
                at: 2,
            })
        )
        await waitFor(() =>
            expect(screen.getByTestId('computer-caption').textContent).toBe(
                'Clicking Import · step 2'
            )
        )
        expect(screen.getByTestId('computer-caption').getAttribute('data-shown')).toBe('true')
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(screen.queryByTestId('computer-caption')).toBeNull()
    })

    it('CT3-B: "N steps" opens the strip over the screen; a click on the screen or Esc closes it', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null))
        await live()
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-button').textContent).toBe('2 steps')
        )
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        expect(screen.getByTestId('computer-strip-overlay')).toBeDefined()
        fireEvent.click(screen.getByTestId('computer-strip-catcher'))
        expect(screen.queryByTestId('computer-strip-overlay')).toBeNull()

        fireEvent.click(screen.getByTestId('computer-steps-button'))
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(screen.queryByTestId('computer-strip-overlay')).toBeNull()
    })

    it('CT4-B: the scrub line and the arrow keys move through every step; Live goes back', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
                async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
            )
        )
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), {
            target: { value: '0' },
        })
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,a${stepRun}`
            )
        )
        expect(screen.getByText('Step 1 of 2')).toBeDefined()

        fireEvent.keyDown(document.body, { key: 'ArrowRight' })
        await waitFor(() => expect(screen.getByText('Step 2 of 2')).toBeDefined())
        fireEvent.keyDown(document.body, { key: 'ArrowRight' })
        await waitFor(() => expect(screen.queryByText(/^Step \d/)).toBeNull())
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()

        fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
        await waitFor(() => expect(screen.getByText('Step 2 of 2')).toBeDefined())
        fireEvent.click(screen.getByRole('button', { name: 'Live' }))
        expect(screen.queryByText(/^Step \d/)).toBeNull()
    })

    it('CT4-B: the scrub line works with no sandbox (DT14-A)', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
                async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
            )
        )
        useAppStore.setState({
            desktopViewport: {
                url: 'http://localhost:3000',
                screenshot: 'data:image/png;base64,z',
            },
        })
        render(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), {
            target: { value: '0' },
        })
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,a${stepRun}`
            )
        )
        expect(screen.getByText('Step 1 of 2')).toBeDefined()
    })

    it('CT5-B: a click anywhere on an idle screen takes over', async () => {
        await live()
        fireEvent.click(screen.getByTestId('computer-take-over'))
        await waitFor(() =>
            expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'user'])
        )
    })

    it('CT5-B: an idle screen offers Take over; never while the agent works', async () => {
        const view = await live()
        expect(screen.getByTestId('computer-take-over')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Take over' }))
        await waitFor(() =>
            expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'user'])
        )
        await waitFor(() => expect(screen.queryByTestId('computer-take-over')).toBeNull())

        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isGenerating />)
        act(() => emit({ type: 'ScreenControl', mode: 'agent' }))
        expect(screen.queryByTestId('computer-take-over')).toBeNull()
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        // a step in the last 20 s: the agent is on the screen
        act(() =>
            emit({ type: 'ComputerStep', stepId: 'z', action: 'type', label: 'Typed', at: 1 })
        )
        expect(screen.queryByTestId('computer-take-over')).toBeNull()
    })

    it('SW1-B + BAR2-A + SW2-A + G4: the app is first in ⋯; no switch', async () => {
        ;(sessionAPI.getSessionPreviewPort as any).mockResolvedValue({
            port: 3000,
            ports: [3000],
            previewUrl: 'https://3000-sbx1.e2b.dev/',
            apps: [
                { port: 3000, running: true },
                { port: 5173, running: false },
            ],
        })
        const openPort = spyOn(screenAPI, 'openPort').mockResolvedValue({ ok: true })
        const open = spyOn(window, 'open').mockImplementation(() => null)
        const writeText = mock(async (_text: string) => {})
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText, readText: async () => '' },
            configurable: true,
        })
        spies.push(openPort, open)
        await live()
        expect(screen.queryByTestId('computer-view-switch')).toBeNull()
        expect(screen.queryByRole('button', { name: 'App :3000' })).toBeNull()
        await waitFor(() => expect(useAppStore.getState().previewPorts?.port).toBe(3000))
        openMenu()
        await waitFor(() =>
            expect(screen.getByRole('menuitem', { name: 'Open app :3000' })).toBeDefined()
        )
        const rows = Array.from(
            screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')
        ).map((row) => row.textContent)
        expect(rows.slice(0, 4)).toEqual([
            'Open app :3000',
            'App :5173 · not running',
            'Open :3000 in your browser',
            'Copy link',
        ])
        // G4: greyed, does nothing
        fireEvent.click(screen.getByRole('menuitem', { name: 'App :5173 · not running' }))
        expect(openPort).toHaveBeenCalledTimes(0)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open app :3000' }))
        await waitFor(() => expect(openPort.mock.calls[0]).toEqual(['s1', 3000]))

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open :3000 in your browser' }))
        expect(open.mock.calls[0]![0]).toBe('https://3000-sbx1.e2b.dev/')
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }))
        await waitFor(() => expect(writeText.mock.calls[0]![0]).toBe('https://3000-sbx1.e2b.dev/'))
    })

    it('ONE4-B: on a phone Open app :3000 opens the public link in the phone browser', async () => {
        setPhone(true)
        ;(sessionAPI.getSessionPreviewPort as any).mockResolvedValue({
            port: 3000,
            ports: [3000],
            previewUrl: 'https://3000-sbx1.e2b.dev/',
        })
        const openPort = spyOn(screenAPI, 'openPort').mockResolvedValue({ ok: true })
        const open = spyOn(window, 'open').mockImplementation(() => null)
        spies.push(openPort, open)
        await live()
        await waitFor(() => expect(useAppStore.getState().previewPorts?.port).toBe(3000))
        openMenu()
        await waitFor(() => expect(screen.getByText('Open app :3000')).toBeDefined())
        expect(screen.queryByText('Open :3000 in your browser')).toBeNull()
        fireEvent.click(screen.getByText('Open app :3000'))
        expect(open.mock.calls[0]![0]).toBe('https://3000-sbx1.e2b.dev/')
        expect(openPort).toHaveBeenCalledTimes(0)
    })

    it('TM4: a port the Terminal asks for opens in the desktop once the screen is live', async () => {
        const openPort = spyOn(screenAPI, 'openPort').mockResolvedValue({ ok: true })
        spies.push(openPort)
        const { requestComputerPort } =
            await import('../src/features/preview/lib/computerPortRequest')
        requestComputerPort(8080)
        await live()
        await waitFor(() => expect(openPort.mock.calls[0]).toEqual(['s1', 8080]))
        expect(screen.queryByTestId('desktop-preview-iframe')).toBeNull()
    })

    it('IM4-B + G2: the live picture is copied every few seconds; Connection lost shows it', async () => {
        const proto = HTMLCanvasElement.prototype as any
        const before = proto.toDataURL
        proto.toDataURL = () => 'data:image/jpeg;base64,live'
        try {
            await live()
            await waitFor(
                () =>
                    expect(lib.getComputerScreen('s1').lastPicture).toBe(
                        'data:image/jpeg;base64,live'
                    ),
                { timeout: 3000 }
            )
            act(() => latest().close(4003))
            await waitFor(() => expect(screen.getByTestId('computer-lost')).toBeDefined())
            expect(screen.getByText('Connection lost')).toBeDefined()
            expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
                'data:image/jpeg;base64,live'
            )
        } finally {
            proto.toDataURL = before
        }
    })

    it('IM1-B: a hidden page closes the stream; it opens again when the page shows', async () => {
        const setHidden = (hidden: boolean) => {
            Object.defineProperty(document, 'visibilityState', {
                value: hidden ? 'hidden' : 'visible',
                configurable: true,
            })
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'))
            })
        }
        try {
            await live()
            setHidden(true)
            await waitFor(() => expect(FakeRfb.all[0]!.disconnected).toBe(true))
            setHidden(false)
            await waitFor(() => expect(FakeRfb.all.length).toBe(2))
            // IM2-B: it was live before
            expect(screen.getByText('Reconnecting')).toBeDefined()
        } finally {
            Object.defineProperty(document, 'visibilityState', {
                value: 'visible',
                configurable: true,
            })
        }
    })

    it('IM3-B: a lost stream tries again when the network comes back', async () => {
        await live()
        act(() => latest().close(4003))
        await waitFor(() => expect(screen.getByText('Connection lost')).toBeDefined())
        act(() => {
            window.dispatchEvent(new Event('online'))
        })
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
    })

    it('G5: while the agent acts, a blue frame and its step stay on the screen', async () => {
        await live({ isGenerating: true })
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'g1',
                action: 'left_click',
                label: 'Clicking Import',
                x: 10,
                y: 10,
                at: Date.now(),
            })
        )
        const frame = screen.getByTestId('computer-screen')
        expect(frame.getAttribute('data-agent-acting')).toBe('true')
        expect(frame.className).toContain('outline-[#0066F5]')
        expect(screen.getByTestId('computer-caption').getAttribute('data-shown')).toBe('true')
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(screen.getByTestId('computer-screen').getAttribute('data-agent-acting')).toBeNull()
    })

    it('IM5-B: a file dragged anywhere over the tab shows the drop target on the screen', async () => {
        await live()
        const stage = screen.getByTestId('computer-stage')
        fireEvent.dragEnter(stage, { dataTransfer: { types: ['Files'], files: [] } })
        expect(screen.getByTestId('computer-drop-zone')).toBeDefined()
        fireEvent.dragLeave(stage.parentElement!, { relatedTarget: null })
        expect(screen.queryByTestId('computer-drop-zone')).toBeNull()
    })

    it('AS1-B + AS3-A: a click on the tab wakes a paused computer; Cancel stops it', async () => {
        const resume = spyOn(workspaceAPI, 'resume').mockResolvedValue({
            sandboxStatus: 'STARTING',
        })
        const pause = spyOn(machineAPI, 'pause').mockResolvedValue({
            sessionId: 's1',
            cancelled: true,
        })
        spies.push(resume, pause)
        render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        await wait(20)
        // a page load, or a click for another session, does not wake it
        act(() => startRequest.requestComputerStart('s2'))
        await wait(20)
        expect(resume).toHaveBeenCalledTimes(0)
        expect(screen.getByText('The computer is paused')).toBeDefined()

        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
        expect(screen.getByTestId('computer-waking').textContent).toContain('Waking your computer…')
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(pause.mock.calls[0]).toEqual(['s1']))
        await waitFor(() => expect(screen.getByText('The computer is paused')).toBeDefined())
    })

    it('AS4-A: no credits or no free slot: the screen says why, with the way out; no retry', async () => {
        const resume = spyOn(workspaceAPI, 'resume').mockRejectedValue(
            new ApiError('You are out of credits. Add credits to start the computer.', 402, {
                code: 'no_credits',
            })
        )
        spies.push(resume)
        render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() =>
            expect(
                screen.getByText('You are out of credits. Add credits to start the computer.')
            ).toBeDefined()
        )
        expect(screen.getByRole('button', { name: 'Add credits' })).toBeDefined()
        await wait(30)
        expect(resume).toHaveBeenCalledTimes(1)

        resume.mockRejectedValue(
            new ApiError('10 computers are running. Stop another session to start this one.', 409, {
                code: 'sandbox_limit',
            })
        )
        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() =>
            expect(
                screen.getByRole('link', { name: 'Stop another session' }).getAttribute('href')
            ).toBe('/sessions')
        )
        expect(resume).toHaveBeenCalledTimes(2)
    })

    it('G3 + AS2-B: no computer yet; Start computer really starts one', async () => {
        const start = spyOn(machineAPI, 'start').mockResolvedValue({
            sessionId: 's1',
            sandboxStatus: 'STARTING',
        })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(screen.getByText('No computer yet')).toBeDefined())
        fireEvent.click(screen.getByRole('button', { name: 'Start computer' }))
        await waitFor(() => expect(start.mock.calls[0]).toEqual(['s1']))
        expect(screen.getByText('Starting your computer…')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined()
    })

    it('G6: a computer that stops while the tab is open says Session ended', async () => {
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() =>
            expect(screen.getByText('Session ended · computer stopped')).toBeDefined()
        )
        expect(screen.getByRole('button', { name: 'Start computer' })).toBeDefined()
    })

    it('DV2-B: Keep logins asks once more, then saves; Forget logins when kept', async () => {
        const save = spyOn(browserProfileAPI, 'save').mockResolvedValue({
            saved: true,
            savedAt: '2026-12-13T00:00:00Z',
        })
        const forget = spyOn(browserProfileAPI, 'forget').mockResolvedValue({ saved: false })
        spies.push(save, forget)
        await live()
        openMenu()
        expect(screen.queryByRole('menuitem', { name: 'Forget logins' })).toBeNull()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Keep logins' }))
        expect(save).toHaveBeenCalledTimes(0)
        fireEvent.click(
            screen.getByRole('menuitem', { name: 'Keep logins for this repo? Click again' })
        )
        await waitFor(() => expect(save.mock.calls[0]).toEqual(['s1']))
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Forget logins' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Forget logins? Click again' }))
        await waitFor(() => expect(forget.mock.calls[0]).toEqual(['s1']))
    })

    it('Q #5: a start that stays starting says it did not start, with Try again', async () => {
        const limit = lib.screenStartLimit.ms
        lib.screenStartLimit.ms = 40
        try {
            ;(screenAPI.state as any).mockResolvedValue({
                status: 'starting',
                mode: 'agent',
                step: 'screen',
            })
            const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
            spies.push(start)
            render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
            await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
            await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
            fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
            await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
        } finally {
            lib.screenStartLimit.ms = limit
        }
    })

    it('Q #2: Restart screen says Starting at once; a live event before the answer stays', async () => {
        let answer: () => void = () => {}
        const restart = spyOn(screenAPI, 'restart').mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = () => resolve({ ok: true })
                })
        )
        spies.push(restart)
        await live()
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart screen' }))
        expect(lib.getComputerScreen('s1').status).toBe('starting')
        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await act(async () => {
            answer()
        })
        await wait(10)
        expect(lib.getComputerScreen('s1').status).toBe('live')
    })

    it('Q #8: another session in the same tab keeps nothing of the one before', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('down'))
        spies.push(start)
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        start.mockResolvedValue({ status: 'starting' })
        view.rerender(<DesktopWorkspace sessionId="s2" machineStatus="ready" />)
        await waitFor(() => expect(start.mock.calls.map((call) => call[0])).toEqual(['s1', 's2']))
        expect(screen.queryByText('The screen did not start.')).toBeNull()
    })

    it("Q #1: a screen event that names another session in its data is not this one's", () => {
        lib.resetComputerScreens()
        expect(
            lib.applyScreenEvent('s1', {
                type: 'ComputerStep',
                data: { sessionId: 's2', stepId: 'x', action: 'click', x: 1, y: 1 },
            })
        ).toBe(false)
        expect(
            lib.applyScreenEvent('s1', { type: 'ScreenControl', sessionId: 's2', mode: 'user' })
        ).toBe(false)
        expect(lib.getComputerScreen('s1').control).toBe('agent')
        expect(lib.getComputerScreen('s1').pointer).toBe(null)
    })

    it('helpers: the app link per port, the app ports, the refusal and the start request', () => {
        expect(lib.appPortUrl('https://3000-sbx.e2b.dev/', 5173)).toBe('https://5173-sbx.e2b.dev/')
        expect(lib.appPortUrl('https://session-s1-3000.preview.trydecember.com/', 8080)).toBe(
            'https://session-s1-8080.preview.trydecember.com/'
        )
        expect(lib.appPortUrl('https://api.x.com/api/v1/sessions/s1/preview/3000', 4000)).toBe(
            'https://api.x.com/api/v1/sessions/s1/preview/4000'
        )
        expect(lib.appPortUrl(null, 3000)).toBe(null)
        expect(
            lib.appPortsOf(
                [
                    { port: 5173, running: false },
                    { port: 3000, running: false },
                ],
                [3000, null]
            )
        ).toEqual([
            { port: 3000, running: true },
            { port: 5173, running: false },
        ])
        expect(lib.machineRefusalOf(new ApiError('x', 402, { code: 'no_credits' }), 'f')).toEqual({
            kind: 'no_credits',
            text: 'x',
        })
        expect(lib.machineRefusalOf(new Error(''), 'fallback')).toEqual({
            kind: 'other',
            text: 'fallback',
        })
        startRequest.requestComputerStart('s1')
        expect(startRequest.takeComputerStartRequest(['s2'])).toBe(false)
        expect(startRequest.takeComputerStartRequest(['s1'])).toBe(true)
        expect(startRequest.takeComputerStartRequest(['s1'])).toBe(false)
    })
})

describe('the December pointer (RC2-A, browser steps)', () => {
    it('a click step: the arrow with its December pill', async () => {
        await live()
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'k1',
                action: 'left_click',
                label: 'Clicked',
                x: 100,
                y: 100,
                at: 1,
            })
        )
        const pointer = screen.getByTestId('computer-agent-pointer')
        expect(pointer.textContent).toContain('December')
        expect(pointer.querySelector('svg')).not.toBeNull()
        expect(screen.queryByTestId('computer-agent-presence')).toBeNull()
    })

    it('a browser step with x/y moves the pointer', async () => {
        await live()
        act(() =>
            emit({
                type: 'BrowserViewportUpdate',
                sessionId: 's1',
                data: { stepId: 'b1', action: 'click', label: 'Clicked Sign in', x: 256, y: 192 },
            })
        )
        const pointer = screen.getByTestId('computer-agent-pointer')
        expect(pointer.style.left).toBe('25%')
        expect(pointer.style.top).toBe('25%')
        // a navigate has no place: the pointer stays
        act(() =>
            emit({
                type: 'BrowserViewportUpdate',
                sessionId: 's1',
                data: { stepId: 'b2', action: 'navigate', label: 'Opened /' },
            })
        )
        expect(screen.getByTestId('computer-agent-pointer').style.left).toBe('25%')
    })

    it("a 1600x1000 screen: the point counts in the step's own size, else the screen's size now", async () => {
        FakeRfb.size = { width: 1600, height: 1000 }
        await live()
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'w1',
                action: 'left_click',
                label: 'Clicked',
                x: 800,
                y: 250,
                screenWidth: 1600,
                screenHeight: 1000,
                at: 1,
            })
        )
        let pointer = screen.getByTestId('computer-agent-pointer')
        expect([pointer.style.left, pointer.style.top]).toEqual(['50%', '25%'])
        // no size on the step: the screen's real size (the stream), never a fixed 1024x768
        act(() =>
            emit({
                type: 'BrowserViewportUpdate',
                sessionId: 's1',
                data: { stepId: 'w2', action: 'click', label: 'Clicked', x: 1200, y: 500 },
            })
        )
        pointer = screen.getByTestId('computer-agent-pointer')
        expect([pointer.style.left, pointer.style.top]).toEqual(['75%', '50%'])
        // a step with no point keeps the point and the size it counts in
        act(() =>
            emit({ type: 'ComputerStep', stepId: 'w3', action: 'type', label: 'Typed', at: 3 })
        )
        expect(screen.getByTestId('computer-agent-pointer').style.left).toBe('75%')
    })

    it('pointerPlace: the step size first, else the size known now', () => {
        const step = { stepId: 'p', action: 'move', label: '', x: 800, y: 500, at: 1 }
        expect(lib.pointerPlace(step, { width: 1600, height: 1000 })).toEqual({
            left: 50,
            top: 50,
        })
        expect(
            lib.pointerPlace(
                { ...step, screenWidth: 1280, screenHeight: 1000 },
                { width: 1600, height: 1000 }
            )
        ).toEqual({ left: 62.5, top: 50 })
    })

    it('no place yet: the December pill alone in the corner; hidden while the user has control', async () => {
        await live()
        act(() =>
            emit({
                type: 'BrowserViewportUpdate',
                sessionId: 's1',
                data: { stepId: 'n1', action: 'navigate', label: 'Opened /' },
            })
        )
        expect(screen.queryByTestId('computer-agent-pointer')).toBeNull()
        expect(screen.getByTestId('computer-agent-presence').textContent).toBe('December')
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(screen.queryByTestId('computer-agent-presence')).toBeNull()
        expect(screen.queryByTestId('computer-agent-pointer')).toBeNull()
    })
})

describe('SZ1-C: the tab size', () => {
    it('rounds to 8 and stays inside 1024..1600 x 640..1200', () => {
        expect(lib.tabScreenSize({ width: 800, height: 600 })).toEqual({ width: 1024, height: 768 })
        expect(lib.tabScreenSize({ width: 1400, height: 900 })).toEqual({
            width: 1400,
            height: 904,
        })
        expect(lib.tabScreenSize({ width: 2400, height: 1000 })).toEqual({
            width: 1600,
            height: 664,
        })
        expect(lib.tabScreenSize({ width: 1100, height: 2000 })).toEqual({
            width: 1104,
            height: 1200,
        })
        expect(lib.tabScreenSize({ width: 0, height: 0 })).toBe(null)
    })
})

describe('Test the app (CU14-A)', () => {
    it('sends the test prompt to the chat of the session', () => {
        const sent: string[] = []
        const stop = prompts.onPromptSendRequest('s1', (text) => sent.push(text))
        try {
            render(<TestTheAppButton sessionId="s1" />)
            fireEvent.click(screen.getByRole('button', { name: 'Test the app' }))
            expect(sent).toEqual([prompts.TEST_APP_PROMPT])
        } finally {
            stop()
        }
    })
})

describe('Computer helpers', () => {
    it('the websocket link of a ticket path', () => {
        expect(
            lib.screenSocketUrl('/api/v1/session/s1/screen/ws?ticket=a', 'https://api.x.com')
        ).toBe('wss://api.x.com/api/v1/session/s1/screen/ws?ticket=a')
        expect(lib.screenSocketUrl('wss://h/p', 'http://x')).toBe('wss://h/p')
    })

    it('fit, the dragged box in screen pixels, and the pointer place', () => {
        expect(lib.fitScreen({ width: 512, height: 1000 })).toEqual({ width: 512, height: 384 })
        expect(lib.screenArea({ x1: 0, y1: 0, x2: 3, y2: 3 }, { width: 512, height: 384 })).toBe(
            null
        )
        expect(
            lib.screenArea({ x1: 256, y1: 192, x2: 0, y2: 0 }, { width: 512, height: 384 })
        ).toEqual({ x: 0, y: 0, width: 512, height: 384 })
        expect(
            lib.pointerPlace({ stepId: 'a', action: 'move', label: '', x: 2000, y: 0, at: 1 })
        ).toEqual({ left: 100, top: 0 })
    })

    it('DT9-A: lighter pictures on slow links and phones', () => {
        expect(lib.pickScreenQuality({ effectiveType: '4g', downlinkMbps: 20 })).toEqual({
            quality: 8,
            compression: 1,
        })
        expect(lib.pickScreenQuality({ effectiveType: '2g' })).toEqual({
            quality: 2,
            compression: 9,
        })
        expect(lib.pickScreenQuality({ isPhone: true })).toEqual({ quality: 5, compression: 4 })
    })

    it('screen events of another session are ignored; a step with no point keeps the pointer', () => {
        lib.resetComputerScreens()
        expect(
            lib.applyScreenEvent('s1', { type: 'ScreenStatus', sessionId: 's2', status: 'live' })
        ).toBe(false)
        lib.applyScreenEvent(
            's1',
            JSON.stringify({ type: 'ComputerStep', stepId: 'a', action: 'move', x: 5, y: 6, at: 1 })
        )
        lib.applyScreenEvent('s1', { type: 'ComputerStep', stepId: 'b', action: 'type', at: 2 })
        const pointer = lib.getComputerScreen('s1').pointer!
        expect([pointer.stepId, pointer.x, pointer.y]).toEqual(['b', 5, 6])
    })

    it('a step request is taken once, by its session', () => {
        lib.requestComputerStep('s1', 'step-9')
        expect(lib.takeComputerStepRequest('s2')).toBe(null)
        expect(lib.takeComputerStepRequest('s1')).toBe('step-9')
        expect(lib.takeComputerStepRequest('s1')).toBe(null)
    })
})

describe('pause and wake (E #1-#4)', () => {
    it('E #3: the off event of a pause shows Paused at once: no Start screen, no start by itself', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        const view = await live()
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        act(() => emit({ type: 'ScreenStatus', status: 'off', reason: 'pause' }))
        act(() => latest().close(4001))
        await waitFor(() => expect(screen.getByText('The computer is paused')).toBeDefined())
        // it still pauses: a resume now would find it running
        expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Start screen' })).toBeNull()
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
        expect(latest().afterDisconnect).toEqual([])

        // SandboxStatus PAUSED: Resume
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        expect(screen.getByRole('button', { name: 'Resume' })).toBeDefined()
        // the wake: the machine is ready again and the screen is off, so it starts by itself
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    })

    it('E #3: GET /screen says the computer pauses: Paused, nothing starts', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'off',
            mode: 'agent',
            reason: 'pause',
        })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(screen.getByText('The computer is paused')).toBeDefined())
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
    })

    it('E #1: a start refused because the computer pauses shows Paused, not a failed start', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockRejectedValue(
            new ApiError('The computer is paused. Resume it to see this.', 409, { code: 'pausing' })
        )
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(screen.getByText('The computer is paused')).toBeDefined())
        expect(screen.queryByText('The screen did not start.')).toBeNull()
        expect(lib.getComputerScreen('s1').startError).toBe(null)
    })

    it('E #2: a start error from before the pause does not stop the start after the wake', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'off',
            mode: 'agent',
            error: 'The screen did not start.',
            errorKind: 'failed',
        })
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('down'))
        spies.push(start)
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        expect(start).toHaveBeenCalledTimes(0)
        // a failed start call of this tab too
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))

        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        expect(lib.getComputerScreen('s1').startError).toBe(null)
        // the wake: the server has no error of this wake; nothing of before stays
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        start.mockResolvedValue({ status: 'starting' })
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        expect(screen.queryByText('The screen did not start.')).toBeNull()
    })

    it('E #4: nothing is set on the RFB once it disconnected; viewOnly and scale only while connected', async () => {
        await live()
        const first = latest()
        // You: the RFB is connected, so it takes keys
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(first.viewOnly).toBe(false))
        // the server closes it (a pause), then the control goes back
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        act(() => first.close(4001))
        act(() => emit({ type: 'ScreenControl', mode: 'agent' }))
        await wait(30)
        expect(first.afterDisconnect).toEqual([])
    })
})
