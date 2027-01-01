import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, beforeEach, afterEach, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// Bun 1.3 reads a test file over 50 KB from its transpiler cache on the second run, and then
// parses the PNG that the Computer imports as code ("Unexpected ..."): the picture is a plain
// link here, as it is in the built page
mock.module('../assets/computer-wallpaper.png', () => ({ default: '/computer-wallpaper.png' }))
mock.module('../assets/credits-out.webp', () => ({ default: '/credits-out.webp' }))
mock.module('../assets/credits-added.webp', () => ({ default: '/credits-added.webp' }))
mock.module('../assets/computer-wordmark.png', () => ({ default: '/computer-wordmark.png' }))

// the stage reports a size, so the screen is watched
const STAGE = { width: 800, height: 600 }
const setStage = (width: number, height: number) => {
    STAGE.width = width
    STAGE.height = height
}
const stageObservers = new Set<() => void>()
globalThis.ResizeObserver = class {
    private callback: ResizeObserverCallback
    private report = () =>
        this.callback([{ contentRect: STAGE } as ResizeObserverEntry], this as any)
    constructor(callback: ResizeObserverCallback) {
        this.callback = callback
    }
    observe() {
        stageObservers.add(this.report)
        this.report()
    }
    unobserve() {}
    disconnect() {
        stageObservers.delete(this.report)
    }
} as any

// react-dom after happy-dom registers
const { render, screen, fireEvent, cleanup, waitFor, act, within } =
    await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { screenAPI, machineAPI, browserProfileAPI } =
    await import('../src/features/preview/api/screen')
const { ApiError } = await import('../src/shared/api/client')
const startRequest = await import('../src/features/preview/lib/computerStartRequest')
const { terminalAPI } = await import('../src/features/preview/api/terminal')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { vncLoader, screenRetry, screenLinger } =
    await import('../src/features/preview/hooks/useComputerScreen')
// the retry waits, short enough for a test; the tries still go on for 2 min (RN4-B)
screenRetry.delaysMs = [0, 10, 10]
screenRetry.everyMs = 10
screenRetry.upstreamFirstMs = 150
screenRetry.stateMs = 10
const RETRY = { ...screenRetry }
const LINGER_MS = screenLinger.ms
const LINGER_TAB_MS = screenLinger.tabMs
const lib = await import('../src/features/preview/lib/computerScreen')
const activity = await import('../src/features/preview/lib/computerActivity')
const { DesktopWorkspace, computerQuiet } =
    await import('../src/features/preview/components/DesktopWorkspace')
const QUIET = { ...computerQuiet }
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

/**
 * one state over the screen: a card (it waits for a click) or a pill (it passes). Its title,
 * its words and its buttons. C1-A, C2-A: no drawing; a pill has the spinner
 */
const card = (testId: string) => {
    const element = screen.getByTestId(testId)
    return {
        title: element.querySelector('h2')?.textContent ?? '',
        text: element.textContent ?? '',
        hasDrawing: element.querySelector('svg') !== null,
        hasSpinner: element.querySelector('.animate-spin') !== null,
        isPassing: element.getAttribute('data-passing') === 'true',
        button: (name: string) => within(element).getByRole('button', { name }),
        hasButton: (name: string) => within(element).queryByRole('button', { name }) !== null,
    }
}
/** ST1-B: the words of the line under the screen */
const lineWords = () => screen.getByTestId('computer-now').textContent
/** grey: a passing state; dim: a state that needs a click; plain: the quiet first 1.5 s */
const backdropTone = () =>
    (
        screen.queryByTestId('computer-cover-picture') ?? screen.getByTestId('computer-wallpaper')
    ).getAttribute('data-tone')
/** the element noVNC draws in (RN2-B): one per session, moved between the views */
const vncHost = () => document.querySelector('[data-testid="computer-vnc-host"]')!

const ticketCalls = () => (screenAPI.ticket as any).mock.calls.length
const stateCalls = () => (screenAPI.state as any).mock.calls.length

const setPageHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', {
        value: hidden ? 'hidden' : 'visible',
        configurable: true,
    })
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
    })
}
/** the stage takes another size (a divider drag, the chat opens) */
const resizeStage = (width: number, height: number) => {
    setStage(width, height)
    act(() => stageObservers.forEach((report) => report()))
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

/** the ports something listens on now on the computer (A2-A) */
let listening: number[] = []

beforeEach(() => {
    listening = [22, 3000, 5173, 8080]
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
        spyOn(terminalAPI, 'getListeningPorts').mockImplementation(async () => listening),
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(lib.screenEvents, 'listen').mockImplementation((_sessionId, onEvent) => {
            eventListeners.add(onEvent)
            return () => {
                eventListeners.delete(onEvent)
            }
        }),
        spyOn(screenAPI, 'state').mockResolvedValue({ status: 'live' }),
        spyOn(screenAPI, 'ticket').mockResolvedValue(ticket),
        spyOn(vncLoader, 'load').mockResolvedValue(FakeRfb as any),
        spyOn(vncLoader, 'openSocket').mockImplementation(
            (url: string) => new FakeSocket(url) as unknown as WebSocket
        ),
        spyOn(browserProfileAPI, 'get').mockResolvedValue({ saved: false, savedAt: null }),
        // ZM2-B: the tab sends its size 1 s after the stream is up; no test reaches the network
        spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
    )
})

afterEach(() => {
    cleanup()
    Object.assign(screenRetry, RETRY)
    screenLinger.ms = LINGER_MS
    screenLinger.tabMs = LINGER_TAB_MS
    Object.assign(computerQuiet, QUIET)
    stageObservers.clear()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    // the next test file shares the screen store: nothing of these tests stays in it
    lib.resetComputerScreens()
    spies.splice(0).forEach((spy) => spy.mockRestore())
    window.matchMedia = realMatchMedia
    startRequest.resetComputerStartRequest()
})

describe('Computer tab: the real screen (CU1-B, CU9)', () => {
    it('AS1-B: off: nothing starts it; the worker starts it, the wallpaper shows the named steps, then live over noVNC', async () => {
        computerQuiet.ms = 0
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" isGenerating />)

        // the state comes from GET /screen: no ticket while the screen is off, and no start
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        expect(card('computer-off').text).toContain('It starts when December needs it')
        expect(backdropTone()).toBe('grey')
        await wait(30)
        expect(ticketCalls()).toBe(0)
        expect(start.mock.calls.length).toBe(0)

        // the first run starts it from the worker: the December wallpaper with its steps
        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'screen' }))
        // AN-C + WD-B: the sea of the wallpaper, with one line of words
        const startWords = () =>
            within(screen.getByTestId('computer-start-screen')).getByRole('status').textContent
        expect(screen.getByTestId('computer-sea')).toBeDefined()
        expect(startWords()).toBe('Opening the desktop')
        expect(screen.queryByText('december')).toBeNull()

        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'desktop' }))
        expect(startWords()).toBe('Opening the desktop')

        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(latest().url).toBe('ws://localhost:4000/api/v1/session/s1/screen/ws?ticket=t1')
        expect(latest().password).toBe('pw')
        expect(latest().viewOnly).toBe(true)
        // HO-B: the same start screen stays while the stream connects: no pill, no cut
        expect(startWords()).toBe('Connecting')
        await wait(1600)
        expect(startWords()).toBe('Connecting')
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        expect(screen.getByTestId('computer-not-live').textContent).toBe('Not live')
        act(() => latest().fire('connect'))
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        expect(screen.getByTestId('computer-live').textContent).toBe('Live')
        // then it settles, fades out and goes
        expect(screen.getByTestId('computer-start-screen').getAttribute('data-leaving')).toBe(
            'true'
        )
        // a boolean: a failed try must not print the whole page, which blocks the fade's timer
        await waitFor(
            () => expect(screen.queryByTestId('computer-start-screen') === null).toBe(true),
            { timeout: 2000 }
        )
        // BAR1: no status words and no address in the bar
        expect(screen.queryByText('Agent is using the computer')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('TK1-B: the screen is watch only: no Agent | You, no Take over, keys and clicks take nothing', async () => {
        await live()
        expect(screen.queryByRole('button', { name: 'You' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull()
        expect(screen.queryByText('Take over')).toBeNull()
        expect(latest().viewOnly).toBe(true)
        expect(latest().focusOnClick).toBe(false)
        const frame = screen.getByTestId('computer-screen')
        expect(frame.getAttribute('data-control')).toBeNull()
        fireEvent.pointerDown(screen.getByTestId('computer-vnc'))
        fireEvent.keyDown(frame, { key: 'Escape' })
        fireEvent.keyDown(frame, { key: 'Escape' })
        expect(lineWords()).toBe('Ready')
        expect(latest().viewOnly).toBe(true)
        // the old event does nothing now
        expect(lib.applyScreenEvent('s1', { type: 'ScreenControl', mode: 'user' })).toBe(false)
    })

    it("RC2-A: the agent's pointer at its last step, a ring on a click", async () => {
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
    })

    it('RN4-B: a dropped stream gets a new ticket for as long as the tries last, then Connection lost', async () => {
        screenRetry.forMs = 500
        await live()
        const droppedAt = Date.now()
        // more tries than the three of before: they go on while the time lasts
        for (const count of [2, 3, 4, 5, 6]) {
            act(() => latest().close(4401))
            await waitFor(() => expect(FakeRfb.all.length).toBe(count))
            expect(ticketCalls()).toBe(count)
            expect(screen.queryByTestId('computer-lost')).toBeNull()
            act(() => latest().fire('connect'))
        }
        // the time since the first drop is over: the next drop is Connection lost
        await wait(Math.max(0, 520 - (Date.now() - droppedAt)))
        act(() => latest().close(4401))
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
        expect(card('computer-lost').text).toContain('Tried for 2 min.')
        // C1-A: a state that waits for a click is a card with no drawing and no spinner
        expect(card('computer-lost').hasDrawing).toBe(false)
        expect(card('computer-lost').hasSpinner).toBe(false)
        expect(card('computer-lost').isPassing).toBe(false)
        expect(backdropTone()).toBe('dim')
        expect(lineWords()).toBe('Not connected')
        expect(screen.getByTestId('computer-not-live')).toBeDefined()
        await wait(40)
        expect(FakeRfb.all.length).toBe(6)

        // Reconnect starts the tries again
        fireEvent.click(card('computer-lost').button('Reconnect'))
        await waitFor(() => expect(FakeRfb.all.length).toBe(7))
        act(() => latest().fire('connect'))
        act(() => latest().close(4401))
        await waitFor(() => expect(FakeRfb.all.length).toBe(8))
        expect(screen.queryByTestId('computer-lost')).toBeNull()
    })

    for (const code of [4008, 1001, 1006, 4503]) {
        it(`RN4-B: close ${code} gets a new ticket at once, never Connection lost`, async () => {
            await live()
            act(() => latest().close(code))
            await waitFor(() => expect(FakeRfb.all.length).toBe(2))
            expect(ticketCalls()).toBe(2)
            expect(screen.queryByTestId('computer-lost')).toBeNull()
            act(() => latest().fire('connect'))
            expect(screen.getByTestId('computer-live')).toBeDefined()
            // E #4: the RFB that dropped is not touched again
            expect(FakeRfb.all[0]!.afterDisconnect).toEqual([])
        })
    }

    it("4002: websockify lost, the tab says Reconnecting and waits for the worker's check", async () => {
        computerQuiet.ms = 0
        await live()
        act(() => latest().close(4002))
        // IM2-B: it was live before: Reconnecting
        await waitFor(() => expect(card('computer-connecting').title).toBe('Reconnecting'))
        expect(card('computer-connecting').hasDrawing).toBe(false)
        expect(card('computer-connecting').hasSpinner).toBe(true)
        // no new ticket at once: the worker checks the screen first
        await wait(60)
        expect(FakeRfb.all.length).toBe(1)
        expect(screen.queryByTestId('computer-lost')).toBeNull()
        // the worker started the screen again: Starting, then live, then a new stream
        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'screen' }))
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        await waitFor(() => expect(screen.queryByTestId('computer-connecting')).toBeNull())
    })

    it('4002: with no word from the worker the next ticket comes after the first wait', async () => {
        await live()
        act(() => latest().close(4002))
        await wait(60)
        expect(FakeRfb.all.length).toBe(1)
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(ticketCalls()).toBe(2)
    })

    for (const code of [4403, 4003, 4004]) {
        it(`close ${code}: no new ticket, Connection lost at once`, async () => {
            await live()
            const reads = stateCalls()
            act(() => latest().close(code))
            await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
            // it did not try for 2 min: the card does not say so
            expect(card('computer-lost').text).not.toContain('Tried for 2 min.')
            expect(card('computer-lost').hasButton('Reconnect')).toBe(true)
            await wait(40)
            expect(stateCalls()).toBe(reads)
            expect(ticketCalls()).toBe(1)
        })
    }

    for (const status of [404, 401, 403]) {
        it(`RN4-B: a ${status} on the ticket is final: Connection lost, no second ask`, async () => {
            ;(screenAPI.ticket as any).mockRejectedValue(new ApiError('no', status))
            render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
            await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
            await wait(40)
            expect(ticketCalls()).toBe(1)
            expect(FakeRfb.all.length).toBe(0)
        })
    }

    it('RN4-B + RN7: a 500, a 429 or a network error on the ticket is asked again until it comes', async () => {
        computerQuiet.ms = 0
        ;(screenAPI.ticket as any)
            .mockRejectedValueOnce(new ApiError('The server restarts', 500))
            .mockRejectedValueOnce(new ApiError('Too many asks', 429))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(ticketCalls()).toBe(4)
        expect(screen.queryByTestId('computer-lost')).toBeNull()
        // never up before: Connecting, not Reconnecting
        await waitFor(() => expect(card('computer-connecting').title).toBe('Connecting'))
        act(() => latest().fire('connect'))
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('RN4-B: a ticket that never comes is Connection lost once the tries have lasted', async () => {
        screenRetry.forMs = 120
        ;(screenAPI.ticket as any).mockRejectedValue(new ApiError('The server restarts', 502))
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'), {
            timeout: 2000,
        })
        expect(card('computer-lost').text).toContain('Tried for 2 min.')
        const asked = ticketCalls()
        expect(asked).toBeGreaterThan(2)
        await wait(60)
        expect(ticketCalls()).toBe(asked)
    })

    it('a 409 on the ticket: the screen is not live, so it is off (Start), not lost', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        await live()
        ;(screenAPI.ticket as any).mockRejectedValue(new ApiError('The screen is not live', 409))
        act(() => latest().close(4401))
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        expect(card('computer-off').hasButton('Resume')).toBe(true)
        expect(screen.queryByTestId('computer-lost')).toBeNull()
        expect(lib.getComputerScreen('s1').status).toBe('off')
        // nothing starts by itself (AS1-B); the button does
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
        fireEvent.click(card('computer-off').button('Resume'))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    })

    it('RN7: GET /screen that fails on open is asked again; the screen shows when it answers', async () => {
        ;(screenAPI.state as any)
            .mockRejectedValueOnce(new ApiError('The server restarts', 503))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(stateCalls()).toBe(3)
        expect(screen.queryByTestId('computer-lost')).toBeNull()
    })

    it('RN7: GET /screen that keeps failing is Connection lost after the tries; a 404 at once', async () => {
        screenRetry.forMs = 60
        ;(screenAPI.state as any).mockRejectedValue(new ApiError('The server restarts', 500))
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'), {
            timeout: 2000,
        })
        const asked = stateCalls()
        // the first ask and one every stateMs (10 ms) for forMs (60 ms)
        expect(asked).toBe(7)
        await wait(40)
        expect(stateCalls()).toBe(asked)
        expect(ticketCalls()).toBe(0)
        view.unmount()

        lib.resetComputerScreens()
        ;(screenAPI.state as any).mockClear()
        ;(screenAPI.state as any).mockRejectedValue(new ApiError('Not found', 404))
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
        await wait(40)
        expect(stateCalls()).toBe(1)
    })

    it('RN7: after a drop, GET /screen that fails does not end the tries; a 404 does', async () => {
        await live()
        ;(screenAPI.state as any).mockRejectedValue(new ApiError('The server restarts', 500))
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(screen.queryByTestId('computer-lost')).toBeNull()
        act(() => latest().fire('connect'))
        ;(screenAPI.state as any).mockRejectedValue(new ApiError('Not found', 404))
        act(() => latest().close(1006))
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
        expect(FakeRfb.all.length).toBe(2)
    })

    it('4001 / 4409: the server says the screen is off now; nothing starts by itself (AS1-B)', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        FakeRfb.size = { width: 0, height: 0 }
        await live()
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        act(() => latest().close(4001))
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        await wait(30)
        expect(start.mock.calls.length).toBe(0)
        expect(card('computer-off').hasButton('Resume')).toBe(true)
        expect(card('computer-off').hasDrawing).toBe(false)
        expect(screen.queryByText('Connection lost')).toBeNull()
        // DL-A: the card sits on the screen's own box; neither Live nor Not live is said
        expect(screen.getByTestId('computer-screen').getAttribute('data-view')).toBe('off')
        expect(lineWords()).toBe('Computer is off')
        expect(screen.queryByTestId('computer-live')).toBeNull()
        expect(screen.queryByTestId('computer-not-live')).toBeNull()
        // E #4: the disconnected RFB is not closed again or changed
        expect(latest().afterDisconnect).toEqual([])
    })

    it('a start call that fails is said once on the wallpaper, with Try again', async () => {
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('down'))
        spies.push(start)
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
        // the start call failed: the wallpaper says so, once, with Try again
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(start.mock.calls.length).toBe(1)
        expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
    })

    it('a start error from the worker: the words on the wallpaper, Try again, and no loop', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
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
        expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    })

    it('AS1-B: neither a machine that starts running nor the tab that shows starts the screen', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        const view = render(
            <DesktopWorkspace sessionId="s1" machineStatus="starting" isVisible={false} />
        )
        await wait(30)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />)
        await wait(30)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        await wait(30)
        expect(start.mock.calls.length).toBe(0)
    })

    it('DT10-A + AS1-B: a sleeping screen shows its kept picture, Asleep and Wake; only Wake wakes it', async () => {
        let answer: (value: { status: string }) => void = () => {}
        const start = spyOn(screenAPI, 'start').mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = resolve
                }) as any
        )
        const picture = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(
            'data:image/jpeg;base64,asleep'
        )
        spies.push(start, picture)
        await live()
        act(() => emit({ type: 'ScreenStatus', status: 'sleeping', stepId: 'sleep-1' }))
        expect(card('desktop-sleeping').title).toBe('Asleep')
        expect(card('desktop-sleeping').text).toContain('No step for 10 min')
        expect(card('desktop-sleeping').hasDrawing).toBe(false)
        expect(card('desktop-sleeping').isPassing).toBe(false)
        expect(lineWords()).toBe('Asleep')
        expect(latest().disconnected).toBe(true)
        await waitFor(() =>
            expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
                'data:image/jpeg;base64,asleep'
            )
        )
        expect(backdropTone()).toBe('grey')
        expect(picture.mock.calls[0]).toEqual(['s1', 'sleep-1'])
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)

        fireEvent.click(card('desktop-sleeping').button('Resume'))
        expect(start).toHaveBeenCalledTimes(1)
        await act(async () => answer({ status: 'live' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(screen.queryByTestId('desktop-sleeping')).toBeNull()
    })

    it('a Wake that failed says why on the Asleep card; no second wake by itself', async () => {
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('The worker is busy'))
        spies.push(start, spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null))
        await live()
        act(() => emit({ type: 'ScreenStatus', status: 'sleeping', stepId: 'sleep-2' }))
        fireEvent.click(card('desktop-sleeping').button('Resume'))
        await waitFor(() => expect(card('desktop-sleeping').text).toContain('The worker is busy'))
        expect(backdropTone()).toBe('dim')
        await wait(40)
        expect(start).toHaveBeenCalledTimes(1)

        start.mockResolvedValue({ status: 'live' })
        fireEvent.click(card('desktop-sleeping').button('Resume'))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
    })

    it('GET /screen says sleeping on open: Asleep with Wake, no ticket, no start', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'sleeping',
            stepId: 's9',
        })
        const start = spyOn(screenAPI, 'start').mockImplementation(() => new Promise(() => {}))
        const picture = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null)
        spies.push(start, picture)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('desktop-sleeping').title).toBe('Asleep'))
        expect(ticketCalls()).toBe(0)
        // no kept picture: the grey December wallpaper behind the card
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(card('desktop-sleeping').hasButton('Resume')).toBe(true)
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
    })

    it('TK3: no file goes onto the screen: a dropped file does nothing', async () => {
        await live()
        const file = new File(['a,b'], 'users.csv', { type: 'text/csv' })
        const frame = screen.getByTestId('computer-screen')
        fireEvent.dragOver(frame, { dataTransfer: { types: ['Files'], files: [file] } })
        expect(screen.queryByText('Drop to put on the Desktop')).toBeNull()
        expect(screen.queryByTestId('computer-drop-zone')).toBeNull()
        expect('putFile' in screenAPI).toBe(false)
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
            fireEvent.click(screen.getByRole('button', { name: 'Select area' }))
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

    it('Select area: the bar has Cancel before a drag, and the button turns it off', async () => {
        await live()
        const button = screen.getByRole('button', { name: 'Select area' })
        fireEvent.click(button)
        expect(button.getAttribute('aria-pressed')).toBe('true')
        const bar = screen.getByTestId('select-area-bar')
        expect(bar.textContent).toContain('Drag to select an area')
        fireEvent.click(within(bar).getByRole('button', { name: 'Cancel' }))
        expect(screen.queryByTestId('computer-select-area')).toBeNull()
        expect(button.getAttribute('aria-pressed')).toBe('false')

        fireEvent.click(button)
        const layer = screen.getByTestId('computer-select-area')
        fireEvent.pointerDown(layer, { clientX: 80, clientY: 60, pointerId: 1 })
        expect(screen.queryByTestId('select-area-bar')).toBeNull()
        // a click with no drag keeps it on, with the bar back
        fireEvent.pointerUp(layer, { clientX: 80, clientY: 60, pointerId: 1 })
        expect(screen.getByTestId('select-area-bar')).toBeTruthy()
        fireEvent.click(button)
        expect(screen.queryByTestId('computer-select-area')).toBeNull()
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
/** the rows of the open ⋯ menu (or of its open level), top to bottom */
const menuRows = () =>
    Array.from(screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')).map(
        (row) => row.textContent
    )
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// step pictures are read once per page: each test has its own step ids
let stepRun = 0
const manySteps = (count: number) => {
    stepRun += 1
    return Array.from({ length: count }, (_, index) => ({
        id: `m${stepRun}-${index + 1}`,
        action: 'left_click',
        label: `Step ${index + 1}`,
        url: '',
        title: '',
        at: index + 1,
    }))
}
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

describe('Computer tab round 2: size, bar, steps', () => {
    it('SZ1-C + SP5-B: 1 s after the tab opens its size goes to the server, 1280 wide at most', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({
            width: 1280,
            height: 816,
            applied: true,
        })
        spies.push(setSize)
        await live()
        await wait(500)
        expect(setSize.mock.calls.length).toBe(0)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        // the tab is 1400 wide; the screen it asks for is not (SCREEN_TAB_MAX_WIDTH)
        expect(lib.SCREEN_TAB_MAX_WIDTH).toBe(1280)
        expect(setSize.mock.calls[0]).toEqual(['s1', { width: 1280, height: 816 }])
        expect(lib.getComputerScreen('s1').size).toEqual({ width: 1280, height: 816 })
    })

    it('ZM2-B: a drag only scales the picture; 1 s after it stops the screen takes the new size once', async () => {
        setStage(2000, 1000)
        const setSize = spyOn(screenAPI, 'setSize').mockImplementation(async (_id, size) => ({
            width: size.width,
            height: size.height,
            applied: true,
        }))
        spies.push(setSize)
        await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]![1]).toEqual({ width: 1280, height: 640 })

        // a divider drag: the stage changes every 300 ms, and nothing is sent meanwhile
        resizeStage(1500, 1000)
        await wait(300)
        resizeStage(1300, 950)
        await wait(300)
        resizeStage(1100, 900)
        await wait(700)
        expect(setSize.mock.calls.length).toBe(1)
        // the picture scales to the stage at once
        expect(latest().scaleViewport).toBe(true)
        // FT1-A: noVNC's box undoes the page zoom, so its measure (screen pixels) and the
        // canvas (CSS pixels) agree on a wide window and nothing is cut
        expect(vncHost().className).toContain('[zoom:calc(1/var(--zoom))]')
        expect(screen.getByTestId('computer-screen').style.width).toBe('1100px')
        // 1 s after the last change: the stage's own size, rounded down to 8, once
        await waitFor(() => expect(setSize.mock.calls.length).toBe(2), { timeout: 2000 })
        expect(setSize.mock.calls[1]![1]).toEqual({ width: 1096, height: 896 })
        await wait(1200)
        expect(setSize.mock.calls.length).toBe(2)
        // no card and no words of a reconnect for it
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        expect(screen.getByTestId('computer-live').textContent).toBe('Live')

        // full screen: one more size, of the stage as it is then, up to 1600 wide
        const root = screen.getByTestId('desktop-workspace')
        try {
            Object.defineProperty(document, 'fullscreenElement', {
                value: root,
                configurable: true,
            })
            resizeStage(1800, 1000)
            act(() => {
                document.dispatchEvent(new Event('fullscreenchange'))
            })
            await wait(500)
            expect(setSize.mock.calls.length).toBe(2)
            await waitFor(() => expect(setSize.mock.calls.length).toBe(3), { timeout: 2000 })
            expect(setSize.mock.calls[2]![1]).toEqual({ width: 1600, height: 888 })
            await wait(1200)
            expect(setSize.mock.calls.length).toBe(3)
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {
                value: null,
                configurable: true,
            })
        }
    }, 15_000)

    it('ZM1-C: Pop out asks for up to 1600 wide', async () => {
        setStage(1500, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        await live({ popout: true })
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]![1]).toEqual({ width: 1496, height: 896 })
    })

    it('ZM2-B: a stream that closes for the tab own resize shows no card and no "Reconnecting"', async () => {
        computerQuiet.ms = 0
        setStage(1200, 800)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        // the screen's server drops the stream for the new size
        act(() => latest().fire('disconnect'))
        await wait(100)
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        expect(lineWords()).toBe('')
        expect(screen.queryByText('Reconnecting')).toBeNull()
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        expect(screen.getByTestId('computer-live').textContent).toBe('Live')
    })

    it('ZM2-B: while Steps is open no size is sent; the screen keeps its size', async () => {
        setStage(1200, 800)
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        const setSize = spyOn(screenAPI, 'setSize').mockImplementation(async (_id, size) => ({
            width: size.width,
            height: size.height,
            applied: true,
        }))
        spies.push(setSize)
        await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]![1]).toEqual({ width: 1200, height: 800 })
        fireEvent.click(await screen.findByTestId('computer-steps-button'))
        // the row of pictures takes room from the stage
        resizeStage(1200, 650)
        await wait(1300)
        expect(setSize.mock.calls.length).toBe(1)
        // Steps closes: the tab's size goes again
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        await waitFor(() => expect(setSize.mock.calls.length).toBe(2), { timeout: 2000 })
        expect(setSize.mock.calls[1]![1]).toEqual({ width: 1200, height: 648 })
    }, 10_000)

    it('SZ1-C: a size 16 px away or less is not sent', async () => {
        setStage(1030, 772)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        await live()
        // 1024 x 768 wanted, 1024 x 768 now: nothing is sent
        await wait(1200)
        expect(setSize.mock.calls.length).toBe(0)
        // 1040 x 784 wanted: 16 px away, inside the slack
        resizeStage(1040, 784)
        await wait(1200)
        expect(setSize.mock.calls.length).toBe(0)
        resizeStage(1200, 800)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]![1]).toEqual({ width: 1200, height: 800 })
    }, 10_000)

    it('ZM2-B: a tab that is hidden and shown again at another size takes that size', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        const view = await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />)
        resizeStage(1100, 900)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(2), { timeout: 2000 })
        expect(setSize.mock.calls[1]![1]).toEqual({ width: 1096, height: 896 })
    }, 10_000)

    it('SZ1-C: no size is sent while the tab is hidden or on a phone', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        setPhone(true)
        await live()
        await wait(1300)
        expect(setSize.mock.calls.length).toBe(0)
    })

    it('TK1-B: ⋯ has no Screen size: the size follows the tab only', async () => {
        await live()
        openMenu()
        expect(screen.queryByRole('menuitem', { name: 'Screen size' })).toBeNull()
        // ZM3-B: and no Zoom: the picture always fits
        expect(screen.queryByRole('menuitem', { name: 'Zoom' })).toBeNull()
        expect(latest().scaleViewport).toBe(true)
    })

    it('ScreenSize events keep the size; the box takes the new shape before the stream draws', () => {
        lib.applyScreenEvent('s1', {
            type: 'ScreenSize',
            sessionId: 's1',
            width: 1280,
            height: 880,
            source: 'tab',
        })
        expect(lib.getComputerScreen('s1').size).toEqual({ width: 1280, height: 880 })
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

    it('BAR1 + TK1-B: the bar has ⋯ and no made-up words; the step is said in the line under the screen', async () => {
        await live()
        expect(screen.queryByRole('button', { name: 'You' })).toBeNull()
        // LB1-E: nothing is known of the machine: no words at all, never the old text
        expect(screen.queryByText("December's computer")).toBeNull()
        expect(screen.queryByTestId('computer-machine')).toBeNull()
        expect(screen.getByRole('button', { name: 'More for the computer' })).toBeDefined()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        // the line: what happens now, and Live; nothing on the picture
        const line = screen.getByTestId('computer-line')
        expect(lineWords()).toBe('Ready')
        expect(within(line).getByTestId('computer-live').textContent).toBe('Live')
        expect(screen.getAllByText('Live').length).toBe(1)
        expect(screen.queryByTestId('computer-steps-button')).toBeNull()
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
        // only in the line
        expect(screen.getAllByText(/Clicking Import/).length).toBe(1)
        expect(lineWords()).toBe('Clicking Import')
        expect(screen.queryByTestId('computer-caption')).toBeNull()
        expect(within(line).getByTestId('computer-steps-button').textContent).toBe('Steps 1')
    })

    it('SP2: the steps are read once; a new step comes from its event, with no second read', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            { id: 'c0', action: 'navigate', label: 'Opened /', url: '', title: '', at: 1 },
            { id: 'c1', action: 'left_click', label: 'Clicking Import', url: '', title: '', at: 2 },
        ])
        await live()
        const count = () => screen.getByTestId('computer-steps-button').textContent
        await waitFor(() => expect(count()).toBe('Steps 2'))
        // a step the list already has is not there twice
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
        expect(count()).toBe('Steps 2')
        expect(lineWords()).toBe('Clicking Import')
        // a new computer step and a new browser step: each one more, in order
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'c2',
                action: 'type',
                label: 'Typed a name',
                at: 3,
            })
        )
        expect(count()).toBe('Steps 3')
        act(() =>
            emit({
                type: 'BrowserViewportUpdate',
                sessionId: 's1',
                data: { stepId: 'c3', action: 'navigate', label: 'Opened /users', at: 4 },
            })
        )
        expect(count()).toBe('Steps 4')
        expect(lineWords()).toBe('Opened /users')
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        const pictures = within(screen.getByTestId('browser-steps')).getAllByRole('button')
        expect(pictures.map((button) => button.textContent)).toEqual([
            '1 Opened /',
            '2 Clicking Import',
            '3 Typed a name',
            '4 Opened /users',
        ])
        await wait(30)
        expect(workspaceAPI.getBrowserSteps).toHaveBeenCalledTimes(1)
        expect((workspaceAPI.getBrowserSteps as any).mock.calls[0]).toEqual(['s1', 300])
    })

    it('SP2: a step that comes while the list is still read is kept, once', async () => {
        let answer: (steps: unknown[]) => void = () => {}
        ;(workspaceAPI.getBrowserSteps as any).mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = resolve
                })
        )
        await live()
        act(() =>
            emit({ type: 'ComputerStep', stepId: 'e9', action: 'type', label: 'Typed', at: 9 })
        )
        expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 1')
        await act(async () =>
            answer([
                { id: 'e7', action: 'navigate', label: 'Opened /', url: '', title: '', at: 7 },
                { id: 'e8', action: 'left_click', label: 'Clicked', url: '', title: '', at: 8 },
            ])
        )
        expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 3')
        // the read had it too: still once
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: 'e8',
                action: 'left_click',
                label: 'Clicked',
                at: 8,
            })
        )
        expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 3')
    })

    it('SP2: a hidden tab takes no step; it reads the list again when it shows', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            { id: 'h1', action: 'navigate', label: 'Opened /', url: '', title: '', at: 1 },
        ])
        const view = await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />)
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            { id: 'h1', action: 'navigate', label: 'Opened /', url: '', title: '', at: 1 },
            { id: 'h2', action: 'left_click', label: 'Clicked', url: '', title: '', at: 2 },
            { id: 'h3', action: 'type', label: 'Typed', url: '', title: '', at: 3 },
        ])
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 3')
        )
        expect(workspaceAPI.getBrowserSteps).toHaveBeenCalledTimes(2)
    })

    it('ST1-B + ST2-G: "Steps N" opens the slider in the line and the pictures under it; again or Esc closes', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null))
        await live()
        const button = () => screen.getByTestId('computer-steps-button')
        await waitFor(() => expect(button().textContent).toBe('Steps 2'))
        expect(button().getAttribute('aria-expanded')).toBe('false')
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(screen.queryByTestId('computer-scrub')).toBeNull()

        fireEvent.click(button())
        expect(button().getAttribute('aria-expanded')).toBe('true')
        const line = screen.getByTestId('computer-line')
        // the slider takes the place of the words in the line
        expect(within(line).getByTestId('computer-scrub')).toBeDefined()
        expect(within(line).getByRole('button', { name: 'Step before' })).toBeDefined()
        expect(within(line).getByRole('button', { name: 'Next step' })).toBeDefined()
        expect(within(line).getByRole('slider', { name: 'Steps' })).toBeDefined()
        expect(screen.queryByTestId('computer-now')).toBeNull()
        expect(screen.getByTestId('computer-step-place').textContent).toBe('2 / 2 · Clicked Import')
        // the pictures are under the line, not over the screen
        const row = screen.getByTestId('browser-steps')
        expect(line.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(screen.getByTestId('computer-screen').contains(row)).toBe(false)
        expect(within(row).getAllByRole('button')[0]!.style.width).toBe('112px')
        expect(screen.queryByTestId('computer-strip-overlay')).toBeNull()
        expect(screen.queryByTestId('computer-strip-catcher')).toBeNull()

        fireEvent.click(button())
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(screen.getByTestId('computer-now')).toBeDefined()

        fireEvent.click(button())
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(button().getAttribute('aria-expanded')).toBe('false')
    })

    it('CT4-B + ST3-B: the slider and the arrow keys move through every step; Back to live goes back', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
                async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
            )
        )
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        const place = () => screen.getByTestId('computer-step-place').textContent
        const shownPicture = () =>
            screen.queryByTestId('desktop-screenshot-image')?.getAttribute('src') ?? null
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), {
            target: { value: '0' },
        })
        await waitFor(() => expect(shownPicture()).toBe(`data:image/jpeg;base64,a${stepRun}`))
        expect(place()).toBe('1 / 2 · Opened /import')
        expect(screen.queryByText('Step 1 of 2')).toBeNull()
        // the live stream is hidden behind the step, and Live gives way to Back to live
        expect(screen.getByTestId('computer-vnc').className).toContain('invisible')
        expect(screen.queryByTestId('computer-live')).toBeNull()
        expect(screen.getByTestId('computer-back-live').textContent).toBe('Back to live')

        fireEvent.keyDown(document.body, { key: 'ArrowRight' })
        await waitFor(() => expect(shownPicture()).toBe(`data:image/jpeg;base64,b${stepRun}`))
        expect(place()).toBe('2 / 2 · Clicked Import')
        // past the last step: live
        fireEvent.keyDown(document.body, { key: 'ArrowRight' })
        await waitFor(() => expect(shownPicture()).toBeNull())
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(screen.getByTestId('computer-vnc').className).not.toContain('invisible')

        fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
        await waitFor(() => expect(shownPicture()).toBe(`data:image/jpeg;base64,b${stepRun}`))
        fireEvent.click(screen.getByTestId('computer-back-live'))
        expect(shownPicture()).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
        // the steps stay open after Back to live; Esc closes them
        expect(screen.getByTestId('browser-steps')).toBeDefined()

        // ST3-B: Esc on a step closes the steps and goes live in one press
        fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
        await waitFor(() => expect(shownPicture()).not.toBeNull())
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(shownPicture()).toBeNull()
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('ST2-G: the two arrows step one at a time; the last place of the slider is live', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(manySteps(3))
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
                async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
            )
        )
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        const before = () =>
            screen.getByRole('button', { name: 'Step before' }) as HTMLButtonElement
        const next = () => screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement
        const slider = () => screen.getByRole('slider', { name: 'Steps' }) as HTMLInputElement
        const place = () => screen.getByTestId('computer-step-place').textContent
        const isLive = () => screen.queryByTestId('computer-live') !== null

        // live: the handle is at the end, and there is no next step
        expect([slider().min, slider().max, slider().value]).toEqual(['0', '2', '2'])
        expect(next().disabled).toBe(true)
        expect(before().disabled).toBe(false)
        expect(isLive()).toBe(true)

        fireEvent.click(before())
        await waitFor(() => expect(place()).toBe('2 / 3 · Step 2'))
        expect(slider().value).toBe('1')
        expect(isLive()).toBe(false)
        fireEvent.click(before())
        await waitFor(() => expect(place()).toBe('1 / 3 · Step 1'))
        expect(before().disabled).toBe(true)

        fireEvent.click(next())
        await waitFor(() => expect(place()).toBe('2 / 3 · Step 2'))
        // one more is the last step, which is what the live screen shows: live
        fireEvent.click(next())
        await waitFor(() => expect(isLive()).toBe(true))
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(next().disabled).toBe(true)

        // the slider itself: a place in the list, and its end is live
        fireEvent.change(slider(), { target: { value: '0' } })
        await waitFor(() => expect(place()).toBe('1 / 3 · Step 1'))
        expect(isLive()).toBe(false)
        fireEvent.change(slider(), { target: { value: '2' } })
        await waitFor(() => expect(isLive()).toBe(true))
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
    })

    it('ST3-B: Back to live counts the steps that came while you looked back', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(manySteps(3))
        spies.push(
            spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
                async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
            )
        )
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), { target: { value: '0' } })
        const back = () => screen.getByTestId('computer-back-live').textContent
        await waitFor(() => expect(back()).toBe('Back to live'))

        const step = (id: string, at: number) =>
            emit({ type: 'ComputerStep', stepId: id, action: 'type', label: `New ${id}`, at })
        act(() => step('n1', 50))
        expect(back()).toBe('Back to live · 1 new')
        act(() => step('n2', 51))
        expect(back()).toBe('Back to live · 2 new')
        // the place stays on the step you look at; the count grows
        expect(screen.getByTestId('computer-step-place').textContent).toBe('1 / 5 · Step 1')
        // another step picked: still the steps since the look back began
        fireEvent.click(screen.getByRole('button', { name: 'Next step' }))
        await waitFor(() =>
            expect(screen.getByTestId('computer-step-place').textContent).toBe('2 / 5 · Step 2')
        )
        expect(back()).toBe('Back to live · 2 new')

        fireEvent.click(screen.getByTestId('computer-back-live'))
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
        // a new look back starts its own count
        fireEvent.click(screen.getByRole('button', { name: 'Step before' }))
        await waitFor(() => expect(back()).toBe('Back to live'))
    })

    it('ST4-B: steps with the same words in a row are one picture with ×N; a click shows it, again goes live', async () => {
        stepRun += 1
        const step = (name: string, label: string, at: number) => ({
            id: `g${stepRun}-${name}`,
            action: 'left_click',
            label,
            url: '',
            title: '',
            at,
        })
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue([
            step('open', 'Opened /users', 1),
            step('next1', 'Clicked Next', 2),
            step('next2', 'Clicked Next', 3),
            step('next3', 'Clicked Next', 4),
            step('type', 'Typed a name', 5),
            step('next4', 'Clicked Next', 6),
        ])
        const read = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
            async (_sid: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
        )
        spies.push(read)
        await live()
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 6')
        )
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        const pictures = () => within(screen.getByTestId('browser-steps')).getAllByRole('button')
        // the number is the place of the group's last step in the whole list
        expect(pictures().map((button) => button.textContent)).toEqual([
            '1 Opened /users',
            '4 Clicked Next ×3',
            '5 Typed a name',
            '6 Clicked Next',
        ])
        // live: the last one is the one you look at
        expect(pictures().map((button) => button.getAttribute('aria-pressed'))).toEqual([
            'false',
            'false',
            'false',
            'true',
        ])
        // one picture per group (its last step), not one per step; happy-dom has no layout,
        // so the row is told that its start is in view
        const row = screen.getByTestId('browser-steps')
        row.scrollLeft = 0
        fireEvent.scroll(row)
        await waitFor(() => expect(pictures()[1]!.querySelector('img')).not.toBeNull())
        expect(pictures()[1]!.querySelector('img')!.getAttribute('src')).toBe(
            `data:image/jpeg;base64,g${stepRun}-next3`
        )
        const asked = read.mock.calls.map((call) => call[1])
        expect(asked).not.toContain(`g${stepRun}-next1`)
        expect(asked).not.toContain(`g${stepRun}-next2`)

        fireEvent.click(pictures()[1]!)
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,g${stepRun}-next3`
            )
        )
        expect(screen.getByTestId('computer-step-place').textContent).toBe('4 / 6 · Clicked Next')
        expect(pictures()[1]!.getAttribute('aria-pressed')).toBe('true')
        // the ones after it are grey
        expect(pictures()[2]!.className).toContain('opacity-45')
        expect(pictures()[0]!.className).not.toContain('opacity-45')
        // any step of the group keeps the group lit
        fireEvent.click(screen.getByRole('button', { name: 'Step before' }))
        await waitFor(() =>
            expect(screen.getByTestId('computer-step-place').textContent).toBe(
                '3 / 6 · Clicked Next'
            )
        )
        expect(pictures()[1]!.getAttribute('aria-pressed')).toBe('true')
        // the same picture again: back to live
        fireEvent.click(pictures()[1]!)
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
        // the last picture is what the live screen shows: a click on it is live too
        fireEvent.click(pictures()[0]!)
        await waitFor(() => expect(screen.getByTestId('desktop-screenshot-image')).toBeDefined())
        fireEvent.click(pictures()[3]!)
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
    })

    it('ST2-G: the row has every step, not the last 10; only the pictures in view are read', async () => {
        const steps = manySteps(40)
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(steps)
        const read = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null)
        spies.push(read)
        await live()
        await waitFor(() =>
            expect(screen.getByTestId('computer-steps-button').textContent).toBe('Steps 40')
        )
        // closed: no picture is read at all
        await wait(30)
        expect(read).toHaveBeenCalledTimes(0)
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        const row = screen.getByTestId('browser-steps')
        expect(within(row).getAllByRole('button').length).toBe(40)
        await wait(30)
        const asked = () => new Set(read.mock.calls.map((call) => call[1]))
        expect(asked().has(steps[39]!.id)).toBe(true)
        expect(asked().has(steps[0]!.id)).toBe(false)
        expect(asked().size).toBeLessThan(20)

        // the row scrolls to its start: those pictures are read then
        row.scrollLeft = 0
        fireEvent.scroll(row)
        await waitFor(() => expect(asked().has(steps[0]!.id)).toBe(true))
        expect(asked().size).toBeLessThan(35)
    })

    it('CT4-B: the slider works with no sandbox (DT14-A); its end is the last step, and the way back says Back', async () => {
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
        const shownPicture = () =>
            screen.queryByTestId('desktop-screenshot-image')?.getAttribute('src') ?? null
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), {
            target: { value: '0' },
        })
        await waitFor(() => expect(shownPicture()).toBe(`data:image/jpeg;base64,a${stepRun}`))
        expect(screen.getByTestId('computer-step-place').textContent).toBe('1 / 2 · Opened /import')
        // nothing is live here: the last place shows the last step's picture
        fireEvent.click(screen.getByRole('button', { name: 'Next step' }))
        await waitFor(() => expect(shownPicture()).toBe(`data:image/jpeg;base64,b${stepRun}`))
        expect(screen.getByTestId('computer-back-live').textContent).toBe('Back')
        fireEvent.click(screen.getByTestId('computer-back-live'))
        // back on the state card of a stopped computer, over its last picture
        expect(shownPicture()).toBeNull()
        expect(card('computer-ended').title).toBe('Computer stopped')
        expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
            'data:image/png;base64,z'
        )
    })

    it('SW1-B + BAR2-A + G4 + MN2-B: the app is first in ⋯ with its own rows; no switch', async () => {
        listening = [3000]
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
        // A2-A: an app that does not run has no row
        expect(menuRows().slice(0, 2)).toEqual(['Open app :3000', 'Full screen'])
        // MN2-B: its three ways are one level down, not in the main list
        expect(menuRows()).not.toContain('Open :3000 in your browser')
        expect(menuRows()).not.toContain('Copy link')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open app :3000' }))
        // the level: its name is the way back, then its rows
        expect(menuRows()).toEqual([
            'Open app :3000',
            'On the computer',
            'Open :3000 in your browser',
            'Copy link',
        ])
        expect(openPort).toHaveBeenCalledTimes(0)
        fireEvent.click(screen.getByRole('menuitem', { name: 'On the computer' }))
        await waitFor(() => expect(openPort.mock.calls[0]).toEqual(['s1', 3000]))
        expect(screen.queryByRole('menu')).toBeNull()

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open app :3000' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open :3000 in your browser' }))
        expect(open.mock.calls[0]![0]).toBe('https://3000-sbx1.e2b.dev/')
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open app :3000' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }))
        await waitFor(() => expect(writeText.mock.calls[0]![0]).toBe('https://3000-sbx1.e2b.dev/'))
    })

    it('MN2-B + ZM3-B: ⋯ keeps Full screen and Pop out at the top; Restart holds its own rows; no Zoom', async () => {
        const restart = spyOn(screenAPI, 'restart').mockResolvedValue({ ok: true })
        const open = spyOn(window, 'open').mockImplementation(() => null)
        spies.push(restart, open)
        await live()
        openMenu()
        expect(menuRows()).toEqual([
            'Full screen',
            'Pop out',
            'Copy from computer',
            'Downloads',
            'Keep logins',
            'Restart',
        ])
        // Select area and Save screenshot are icon buttons beside ⋯, not menu rows
        expect(screen.getByRole('button', { name: 'Select area' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Save screenshot to artifacts' })).toBeTruthy()
        // the rows of the two levels are not in the main list
        for (const name of ['Zoom', 'Fit', '100%', 'Restart Chrome', 'Restart screen']) {
            expect(menuRows()).not.toContain(name)
        }

        // ZM3-B: the stream always scales to fit its box
        expect(latest().scaleViewport).toBe(true)
        expect(screen.getByTestId('computer-screen').style.width).toBe('800px')

        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart' }))
        expect(menuRows()).toEqual(['Restart', 'Restart Chrome', 'Restart screen'])
        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart Chrome' }))
        await waitFor(() => expect(restart.mock.calls[0]).toEqual(['s1', 'chromium']))

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Pop out' }))
        expect(open.mock.calls[0]![0]).toBe('/sessions/s1/computer')
    })

    it('MN2-B: a screen that is not connected has no Select area; Pop out is not in the popped out tab', async () => {
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" popout />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        openMenu()
        expect(menuRows()).toEqual(['Full screen', 'Downloads', 'Restart'])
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

    it('SP1 + G2: no picture is made while the stream is live; one is made when it closes, and Connection lost shows it', async () => {
        const proto = HTMLCanvasElement.prototype as any
        const before = proto.toDataURL
        const encoded = mock(() => 'data:image/jpeg;base64,live')
        proto.toDataURL = encoded
        try {
            await live()
            await wait(60)
            expect(lib.getComputerScreen('s1').lastPicture).toBe(null)
            expect(encoded).toHaveBeenCalledTimes(0)
            act(() => latest().close(4003))
            await waitFor(() => expect(screen.getByTestId('computer-lost')).toBeDefined())
            // happy-dom has no 2d context: the picture comes from the live canvas itself
            expect(encoded).toHaveBeenCalledTimes(1)
            expect(lib.getComputerScreen('s1').lastPicture).toBe('data:image/jpeg;base64,live')
            expect(screen.getByText('Connection lost')).toBeDefined()
            expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
                'data:image/jpeg;base64,live'
            )
        } finally {
            proto.toDataURL = before
        }
    })

    it('SP1: the frame is copied to a canvas off the page every 2 s, never encoded; the JPEG comes from the copy', async () => {
        const proto = HTMLCanvasElement.prototype as any
        const before = { toDataURL: proto.toDataURL, getContext: proto.getContext }
        const drawn: HTMLCanvasElement[] = []
        const copies = new Set<HTMLCanvasElement>()
        proto.getContext = function (this: HTMLCanvasElement) {
            copies.add(this)
            return { drawImage: (source: HTMLCanvasElement) => drawn.push(source) }
        }
        const encoded = mock(function (this: HTMLCanvasElement, _type?: string, _quality?: number) {
            return this.isConnected ? 'data:image/jpeg;base64,page' : 'data:image/jpeg;base64,copy'
        })
        proto.toDataURL = encoded
        try {
            FakeRfb.size = { width: 1280, height: 800 }
            await live()
            const liveCanvas = vncHost().querySelector('canvas')!
            expect(drawn.length).toBe(0)
            // the first copy 1.5 s after the stream is up, the next ones every 2 s
            await waitFor(() => expect(drawn.length).toBe(1), { timeout: 2500 })
            await waitFor(() => expect(drawn.length).toBe(2), { timeout: 2500 })
            expect(drawn.every((source) => source === liveCanvas)).toBe(true)
            const [copy] = [...copies]
            expect(copies.size).toBe(1)
            expect(copy!.isConnected).toBe(false)
            expect([copy!.width, copy!.height]).toEqual([1280, 800])
            expect(encoded).toHaveBeenCalledTimes(0)
            expect(lib.getComputerScreen('s1').lastPicture).toBe(null)

            // the stream closes: the newest frame once more, then one JPEG of the copy
            act(() => latest().close(4003))
            await waitFor(() => expect(screen.getByTestId('computer-lost')).toBeDefined())
            expect(drawn.length).toBe(3)
            expect(encoded).toHaveBeenCalledTimes(1)
            expect(encoded.mock.calls[0]).toEqual(['image/jpeg', 0.8])
            expect(lib.getComputerScreen('s1').lastPicture).toBe('data:image/jpeg;base64,copy')
            // no copies after the close
            await wait(2200)
            expect(drawn.length).toBe(3)
        } finally {
            proto.toDataURL = before.toDataURL
            proto.getContext = before.getContext
        }
    }, 12_000)

    it('SP1: a tab that leaves keeps the last picture of its stream', async () => {
        const proto = HTMLCanvasElement.prototype as any
        const before = proto.toDataURL
        proto.toDataURL = () => 'data:image/jpeg;base64,left'
        try {
            const view = await live()
            const rfb = latest()
            view.unmount()
            expect(rfb.disconnected).toBe(true)
            expect(lib.getComputerScreen('s1').lastPicture).toBe('data:image/jpeg;base64,left')
        } finally {
            proto.toDataURL = before
        }
    })

    it('IM1-B: with no linger a hidden page closes the stream; it opens again when the page shows', async () => {
        screenLinger.ms = 0
        screenLinger.tabMs = 0
        computerQuiet.ms = 0
        // TS1: a stream this app closed itself waits longer for its card; not in this test
        computerQuiet.reopenMs = 0
        await live()
        setPageHidden(true)
        await waitFor(() => expect(FakeRfb.all[0]!.disconnected).toBe(true))
        setPageHidden(false)
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        // IM2-B: it was live before
        await waitFor(() => expect(card('computer-connecting').title).toBe('Reconnecting'))
    })

    it('RN1-B: a page hidden for less than the linger keeps its stream: no new ticket on the way back', async () => {
        screenLinger.ms = 300
        screenLinger.tabMs = 300
        await live()
        setPageHidden(true)
        await wait(100)
        expect(latest().disconnected).toBe(false)
        expect(screen.getByTestId('computer-live')).toBeDefined()
        setPageHidden(false)
        // past the time the first hide would have ended at: the return cancelled it
        await wait(350)
        expect(FakeRfb.all.length).toBe(1)
        expect(latest().disconnected).toBe(false)
        expect(ticketCalls()).toBe(1)
        expect(screen.getByTestId('computer-live')).toBeDefined()

        // hidden again: the time starts again from the start
        setPageHidden(true)
        await wait(150)
        expect(latest().disconnected).toBe(false)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(ticketCalls()).toBe(1)
    })

    it('RN1-B: after the linger the stream of a hidden page closes; the way back takes a new ticket', async () => {
        screenLinger.ms = 80
        screenLinger.tabMs = 80
        await live()
        expect(screenLinger.ms).not.toBe(LINGER_MS)
        // the real wait is 2 min
        expect(LINGER_MS).toBe(120_000)
        setPageHidden(true)
        await wait(30)
        expect(latest().disconnected).toBe(false)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(FakeRfb.all.length).toBe(1)
        expect(ticketCalls()).toBe(1)
        setPageHidden(false)
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(ticketCalls()).toBe(2)
    })

    it('RN1-B: another workspace tab is the same: the stream lingers, and closes after the time', async () => {
        screenLinger.ms = 200
        screenLinger.tabMs = 200
        const view = await live()
        const hidden = <DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />
        const shown = <DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />
        view.rerender(hidden)
        await wait(60)
        expect(latest().disconnected).toBe(false)
        view.rerender(shown)
        await wait(250)
        expect(latest().disconnected).toBe(false)
        expect(ticketCalls()).toBe(1)
        expect(screen.getByTestId('computer-live')).toBeDefined()

        view.rerender(hidden)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(ticketCalls()).toBe(1)
        view.rerender(shown)
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(ticketCalls()).toBe(2)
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

    it('G5: while the agent acts, a blue frame on the screen and its step in the line', async () => {
        await live({ isGenerating: true })
        // the turn runs but no step yet
        expect(lineWords()).toBe('Working')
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
        expect(lineWords()).toBe('Clicking Import')
        expect(screen.queryByTestId('computer-caption')).toBeNull()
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
        // CS5-B: Paused, what stays, and one button
        expect(card('desktop-paused').title).toBe('Paused')
        expect(card('desktop-paused').text).toContain('Files and logins are kept.')
        expect(card('desktop-paused').hasDrawing).toBe(false)
        expect(card('desktop-paused').hasButton('Resume')).toBe(true)
        expect(lineWords()).toBe('Paused')
        expect(screen.queryByText('The computer is paused')).toBeNull()

        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
        expect(card('computer-waking').title).toBe('Waking the computer')
        expect(card('computer-waking').isPassing).toBe(true)
        expect(card('computer-waking').hasSpinner).toBe(true)
        expect(card('computer-waking').hasDrawing).toBe(false)
        expect(lineWords()).toBe('Waking the computer')
        fireEvent.click(card('computer-waking').button('Cancel'))
        await waitFor(() => expect(pause.mock.calls[0]).toEqual(['s1']))
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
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
            expect(card('computer-refused').title).toBe(
                'You are out of credits. Add credits to start the computer.'
            )
        )
        expect(card('computer-refused').hasButton('Add credits')).toBe(true)
        expect(card('computer-refused').hasDrawing).toBe(false)
        expect(lineWords()).toBe('No credits left')
        await wait(30)
        expect(resume).toHaveBeenCalledTimes(1)

        resume.mockRejectedValue(
            new ApiError('3 computers are running. Stop another session to start this one.', 409, {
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
        expect(card('computer-refused').hasDrawing).toBe(false)
        expect(lineWords()).toBe('Not started')

        // any other refusal keeps the server's words, with Try again
        resume.mockRejectedValue(new ApiError('The computer did not answer.', 500))
        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() =>
            expect(card('computer-refused').title).toBe('The computer did not answer.')
        )
        resume.mockResolvedValue({ sandboxStatus: 'STARTING' })
        fireEvent.click(card('computer-refused').button('Try again'))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(4))
        expect(card('computer-waking').title).toBe('Waking the computer')
    })

    it('a wake the worker could not do says why, with Try again', async () => {
        const resume = spyOn(workspaceAPI, 'resume').mockResolvedValue({
            sandboxStatus: 'STARTING',
        })
        spies.push(resume)
        const busy = 'All computers are busy. Try again in a few minutes.'
        const tell = (event: Record<string, unknown>) =>
            act(() => {
                for (const listener of [...getSharedSocket().listeners('agent_event')]) {
                    listener(event)
                }
            })
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        fireEvent.click(card('desktop-paused').button('Resume'))
        await waitFor(() => expect(card('computer-waking').title).toBe('Waking the computer'))
        tell({ type: 'SandboxStatus', sandboxStatus: 'PAUSED', error: busy })
        await waitFor(() => expect(card('computer-refused').title).toBe(busy))
        fireEvent.click(card('computer-refused').button('Try again'))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(2))

        // once it ran, a later pause is a plain pause
        tell({ type: 'SandboxStatus', sandboxStatus: 'PAUSED', error: busy })
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
    })

    it('G3 + AS2-B: no computer yet; Start computer really starts one', async () => {
        const start = spyOn(machineAPI, 'start').mockResolvedValue({
            sessionId: 's1',
            sandboxStatus: 'STARTING',
        })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(card('computer-none').title).toBe('No computer yet'))
        expect(card('computer-none').hasDrawing).toBe(false)
        // no picture of a computer that never was: the December wallpaper, dim
        expect(screen.getByTestId('computer-wallpaper').getAttribute('data-tone')).toBe('dim')
        // A12: the card says it, the line under the screen is empty
        expect(lineWords()).toBe('')
        fireEvent.click(card('computer-none').button('Start computer'))
        await waitFor(() => expect(start.mock.calls[0]).toEqual(['s1']))
        // DW-A: no picture yet, so the start screen with the rising sea
        const starting = screen.getByTestId('desktop-starting')
        expect(within(starting).getByText('Starting the computer')).toBeDefined()
        expect(within(starting).getByRole('button', { name: 'Cancel' })).toBeDefined()
    })

    it('G6: a computer that stops while the tab is open says Computer stopped', async () => {
        const start = spyOn(machineAPI, 'start').mockResolvedValue({
            sessionId: 's1',
            sandboxStatus: 'STARTING',
        })
        spies.push(start)
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(card('computer-ended').title).toBe('Computer stopped'))
        expect(card('computer-ended').text).toContain('The session ended.')
        expect(card('computer-ended').hasDrawing).toBe(false)
        expect(lineWords()).toBe('Computer stopped')
        expect(screen.queryByText('Session ended · computer stopped')).toBeNull()
        fireEvent.click(card('computer-ended').button('Start computer'))
        await waitFor(() => expect(start.mock.calls[0]).toEqual(['s1']))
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
        // the words are "repo" in the code and "repository" in the copy pass: both are read here
        fireEvent.click(
            screen.getByRole('menuitem', {
                name: 'Keep logins for this repository? Click again',
            })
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
        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart' }))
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
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('down'))
        spies.push(start)
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
        await waitFor(() => expect(screen.getByText('The screen did not start.')).toBeDefined())
        start.mockResolvedValue({ status: 'starting' })
        view.rerender(<DesktopWorkspace sessionId="s2" machineStatus="ready" />)
        await waitFor(() => expect(screen.queryByText('The screen did not start.')).toBeNull())
        fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
        await waitFor(() => expect(start.mock.calls.map((call) => call[0])).toEqual(['s1', 's2']))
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
            lib.applyScreenEvent('s1', { type: 'ScreenStatus', sessionId: 's2', status: 'live' })
        ).toBe(false)
        expect(lib.getComputerScreen('s1').status).toBe('unknown')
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
        // A2-A: the ports it knows that listen now; none before the computer was asked
        const apps = [{ port: 5173 }, { port: 3000, running: true }, { port: 'x' }]
        expect(lib.runningAppPortsOf(apps, [8080, null, 3000], [22, 3000, 5173])).toEqual([
            3000, 5173,
        ])
        expect(lib.runningAppPortsOf(apps, [3000], [])).toEqual([])
        expect(lib.runningAppPortsOf(apps, [3000], null)).toEqual([])
        expect(lib.runningAppPortsOf('nonsense', [0, -1], [0, -1])).toEqual([])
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

    it('no place yet: the December pill alone in the corner', async () => {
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
    })
})

describe('SZ1-C + ZM1-C: the tab size', () => {
    it('the limits are 800..1600 x 500..1200', () => {
        expect(lib.SCREEN_SIZE_LIMITS).toEqual({
            minWidth: 800,
            maxWidth: 1600,
            minHeight: 500,
            maxHeight: 1200,
            step: 8,
        })
    })

    it("takes the stage's own size, rounded down to 8, so the screen is never larger than the stage", () => {
        expect(lib.tabScreenSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 })
        expect(lib.tabScreenSize({ width: 815, height: 515 })).toEqual({ width: 808, height: 512 })
        expect(lib.tabScreenSize({ width: 1103, height: 903 })).toEqual({
            width: 1096,
            height: 896,
        })
        for (const stage of [
            { width: 801, height: 505 },
            { width: 999, height: 777 },
            { width: 1279, height: 1199 },
        ]) {
            const size = lib.tabScreenSize(stage)!
            expect(size.width).toBeLessThanOrEqual(stage.width)
            expect(size.height).toBeLessThanOrEqual(stage.height)
            expect(size.width % 8).toBe(0)
            expect(size.height % 8).toBe(0)
        }
        // the smallest height is 504: the server takes multiples of 8, and 500 is not one
        expect(lib.tabScreenSize({ width: 801, height: 501 })).toEqual({ width: 800, height: 504 })
        expect(lib.tabScreenSize({ width: 0, height: 0 })).toBe(null)
    })

    it('stays inside 800..1280 x 500..1200; 1600 wide only when asked (SP5-B)', () => {
        // a stage under 800 wide: 800, the height from the stage's shape (the picture scales)
        expect(lib.tabScreenSize({ width: 640, height: 480 })).toEqual({ width: 800, height: 600 })
        expect(lib.tabScreenSize({ width: 900, height: 300 })).toEqual({ width: 896, height: 504 })
        // the tab: 1280 wide at most, the height from the stage's shape
        expect(lib.tabScreenSize({ width: 1400, height: 900 })).toEqual({
            width: 1280,
            height: 816,
        })
        expect(lib.tabScreenSize({ width: 2400, height: 1000 })).toEqual({
            width: 1280,
            height: 528,
        })
        expect(lib.tabScreenSize({ width: 1100, height: 2000 })).toEqual({
            width: 1096,
            height: 1200,
        })
        // full screen: up to the server's limit
        const { maxWidth } = lib.SCREEN_SIZE_LIMITS
        expect(lib.tabScreenSize({ width: 1400, height: 900 }, maxWidth)).toEqual({
            width: 1400,
            height: 896,
        })
        expect(lib.tabScreenSize({ width: 2400, height: 1000 }, maxWidth)).toEqual({
            width: 1600,
            height: 664,
        })
        // never past the server's limits, whatever is asked
        expect(lib.tabScreenSize({ width: 2400, height: 1000 }, 5000)).toEqual({
            width: 1600,
            height: 664,
        })
        expect(lib.tabScreenSize({ width: 2400, height: 1000 }, 500)).toEqual({
            width: 800,
            height: 504,
        })
    })
})

describe('LB1-E: the words of the machine', () => {
    const NOW = Date.parse('2026-12-17T10:12:30Z')
    const machine = {
        os: 'Ubuntu 24.04.1 LTS',
        osId: 'ubuntu',
        cpuCount: 2,
        memoryMb: 1024,
        startedAt: '2026-12-17T10:00:00Z',
    }
    const words = (value: unknown, now = NOW) =>
        lib
            .machineWords(lib.screenMachineOf(value), now)
            .map((word) => word.text)
            .join(' · ')

    it('the short name is read from the name the computer says', () => {
        expect(lib.shortSystemName({ os: 'Ubuntu 24.04.1 LTS', osId: 'ubuntu' })).toBe(
            'Ubuntu 24.04'
        )
        expect(lib.shortSystemName({ os: 'Debian GNU/Linux 12 (bookworm)', osId: 'debian' })).toBe(
            'Debian 12'
        )
        expect(lib.shortSystemName({ os: 'Arch Linux', osId: 'arch' })).toBe('Arch Linux')
        expect(lib.shortSystemName({ os: null, osId: 'ubuntu' })).toBe('Ubuntu')
        expect(lib.shortSystemName({ os: null, osId: null })).toBe('')
    })

    it('memory in a unit that reads well; the time counts from the last start', () => {
        expect(lib.memoryText(1024)).toBe('1 GB')
        // the computer says a little less than it was made with
        expect(lib.memoryText(985)).toBe('1 GB')
        expect(lib.memoryText(941)).toBe('1 GB')
        expect(lib.memoryText(1536)).toBe('1.5 GB')
        expect(lib.memoryText(1968)).toBe('2 GB')
        expect(lib.memoryText(3920)).toBe('4 GB')
        expect(lib.memoryText(7940)).toBe('8 GB')
        expect(lib.memoryText(8192)).toBe('8 GB')
        expect(lib.memoryText(512)).toBe('512 MB')
        expect(lib.memoryText(481)).toBe('512 MB')
        expect(lib.memoryText(null)).toBe('')
        expect(lib.onForText(machine.startedAt, NOW)).toBe('on for 12m')
        expect(lib.onForText(machine.startedAt, NOW + 113 * 60_000)).toBe('on for 2h 05m')
        expect(lib.onForText(machine.startedAt, NOW + 48 * 60_000)).toBe('on for 1h 00m')
        expect(lib.onForText(machine.startedAt, Date.parse(machine.startedAt) + 20_000)).toBe(
            'on for less than 1 min'
        )
        expect(lib.onForText('not a time', NOW)).toBe('')
        expect(lib.onForText(null, NOW)).toBe('')
    })

    it('every part may be missing: it is left out; nothing known is no words', () => {
        expect(words(machine)).toBe('Ubuntu 24.04 · 2 CPU · 1 GB · on for 12m')
        expect(words({ ...machine, memoryMb: null })).toBe('Ubuntu 24.04 · 2 CPU · on for 12m')
        expect(words({ cpuCount: 2 })).toBe('2 CPU')
        expect(words({ os: 'Debian GNU/Linux 12 (bookworm)', osId: 'debian' })).toBe('Debian 12')
        expect(words({ ...machine, cpuCount: 'two', startedAt: 'soon' })).toBe(
            'Ubuntu 24.04 · 1 GB'
        )
        for (const nothing of [undefined, null, 'x', {}, { os: '', cpuCount: 0, memoryMb: -1 }]) {
            expect(lib.screenMachineOf(nothing)).toBe(null)
            expect(words(nothing)).toBe('')
        }
    })

    it('the bar says the machine from GET /screen, with the white mark of its system', async () => {
        const startedAt = new Date(Date.now() - 12 * 60_000 - 5_000).toISOString()
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'live',
            machine: { ...machine, startedAt },
        })
        await live()
        const bar = await screen.findByTestId('computer-machine')
        expect(bar.getAttribute('title')).toBe('Ubuntu 24.04 · 2 CPU · 1 GB · on for 12m')
        expect(
            ['os', 'cpu', 'memory', 'on'].map(
                (id) => screen.getByTestId(`computer-machine-${id}`).textContent
            )
        ).toEqual(['Ubuntu 24.04', '·2 CPU', '·1 GB', '·on for 12m'])
        const mark = screen.getByTestId('computer-system-mark')
        expect(mark.getAttribute('data-system')).toBe('ubuntu')
        expect(mark.getAttribute('class')).toContain('text-[#EDEDEF]')
        expect(mark.getAttribute('class')).toContain('h-3.5 w-3.5')
        // the mark is in the first part, so the words drop from the right
        expect(screen.getByTestId('computer-machine-os').contains(mark)).toBe(true)
        expect(screen.queryByText("December's computer")).toBeNull()
    })

    it('a Debian computer says Debian with its mark; a system with no shape has no mark', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'live',
            machine: { os: 'Debian GNU/Linux 12 (bookworm)', osId: 'debian', cpuCount: 2 },
        })
        await live()
        const bar = await screen.findByTestId('computer-machine')
        expect(bar.getAttribute('title')).toBe('Debian 12 · 2 CPU')
        expect(screen.getByTestId('computer-system-mark').getAttribute('data-system')).toBe(
            'debian'
        )
        act(() =>
            lib.updateComputerScreen('s1', {
                machine: lib.screenMachineOf({ os: 'Fedora Linux 41', osId: 'fedora' }),
            })
        )
        expect(screen.getByTestId('computer-machine').getAttribute('title')).toBe('Fedora Linux 41')
        expect(screen.queryByTestId('computer-system-mark')).toBeNull()
    })

    it('the ScreenMachine event of a screen start gives the facts and keeps the start time', () => {
        lib.updateComputerScreen('s1', { machine: lib.screenMachineOf(machine) })
        expect(
            lib.applyScreenEvent('s1', {
                type: 'ScreenMachine',
                sessionId: 's1',
                os: 'Debian GNU/Linux 12 (bookworm)',
                osId: 'debian',
                cpuCount: 4,
                memoryMb: null,
            })
        ).toBe(true)
        expect(lib.getComputerScreen('s1').machine).toEqual({
            os: 'Debian GNU/Linux 12 (bookworm)',
            osId: 'debian',
            cpuCount: 4,
            memoryMb: null,
            startedAt: machine.startedAt,
        })
        // an event with no fact changes nothing
        expect(lib.applyScreenEvent('s1', { type: 'ScreenMachine', sessionId: 's1' })).toBe(false)
    })
})

describe('LH1-B: the port chips in the bar', () => {
    const withPorts = async (ports: number[]) => {
        ;(sessionAPI.getSessionPreviewPort as any).mockResolvedValue({
            port: ports[0] ?? null,
            ports,
            previewUrl: ports.length > 0 ? `https://${ports[0]}-sbx1.e2b.dev/` : null,
            apps: [
                ...ports.map((port) => ({ port, running: true })),
                { port: 9999, running: false },
            ],
        })
        const open = spyOn(window, 'open').mockImplementation(() => null)
        spies.push(open)
        await live()
        await waitFor(() =>
            expect(useAppStore.getState().previewPorts?.port ?? null).toBe(ports[0] ?? null)
        )
        return open
    }

    it('no app runs: no chip', async () => {
        await withPorts([])
        await wait(30)
        expect(screen.queryByText(/^Port: /)).toBeNull()
        expect(screen.queryByTestId('computer-ports')).toBeNull()
        // a port that does not listen now has no chip
        expect(screen.queryByTestId('computer-port-9999')).toBeNull()
    })

    it('A2-A: a port that is known but does not listen now has no chip and no row', async () => {
        listening = [22, 5432]
        await withPorts([3000])
        await waitFor(() => expect(terminalAPI.getListeningPorts).toHaveBeenCalledWith('s1'))
        await wait(30)
        expect(screen.queryByTestId('computer-ports')).toBeNull()
        openMenu()
        expect(screen.queryByText(/3000/)).toBeNull()
    })

    it('A2-A: the chip goes when the app stops, without a new message of the agent', async () => {
        await withPorts([3000])
        await screen.findByTestId('computer-port-3000')
        listening = [22]
        await waitFor(() => expect(screen.queryByTestId('computer-port-3000')).toBeNull(), {
            timeout: 7_000,
        })
    }, 10_000)

    it('A2-A: the computer is not asked in a session that had no app', async () => {
        ;(sessionAPI.getSessionPreviewPort as any).mockResolvedValue({ port: null, ports: [] })
        await live()
        await wait(30)
        expect(terminalAPI.getListeningPorts).toHaveBeenCalledTimes(0)
    })

    it('one app: "Port: 3000" and an arrow, no green dot; a click opens it in a new browser tab', async () => {
        const open = await withPorts([3000])
        const chip = await screen.findByTestId('computer-port-3000')
        expect(chip.textContent).toBe('Port: 3000')
        // R1-A: the arrow is an icon, not a text character
        expect(chip.querySelector('svg')).not.toBeNull()
        expect(chip.innerHTML).not.toContain('bg-ok')
        expect(chip.querySelector('i')).toBeNull()
        fireEvent.click(chip)
        expect(open.mock.calls[0]).toEqual([
            'https://3000-sbx1.e2b.dev/',
            '_blank',
            'noopener,noreferrer',
        ])
        // the rows of the app stay in ⋯
        openMenu()
        expect(menuRows()[0]).toBe('Open app :3000')
    })

    it('two apps are two chips', async () => {
        const open = await withPorts([3000, 5173])
        await screen.findByTestId('computer-port-5173')
        expect(screen.getByTestId('computer-port-3000').textContent).toBe('Port: 3000')
        expect(screen.getByTestId('computer-port-5173').textContent).toBe('Port: 5173')
        expect(screen.queryByTestId('computer-ports')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-port-5173'))
        expect(open.mock.calls[0]![0]).toBe('https://5173-sbx1.e2b.dev/')
    })

    it('three apps are one chip "Ports: 3" that opens a flat list of the ports', async () => {
        const open = await withPorts([3000, 5173, 8080])
        const chip = await screen.findByTestId('computer-ports')
        expect(chip.textContent).toBe('Ports: 3')
        expect(screen.queryByTestId('computer-port-3000')).toBeNull()
        fireEvent.click(chip)
        const list = screen.getByRole('menu', { name: 'Ports' })
        expect(
            within(list)
                .getAllByRole('menuitem')
                .map((row) => row.textContent)
        ).toEqual(['Port: 3000', 'Port: 5173', 'Port: 8080'])
        // flat: rows only, no headings and no lines
        expect([...list.children].every((child) => child.getAttribute('role') === 'menuitem')).toBe(
            true
        )
        fireEvent.click(within(list).getByTestId('computer-port-8080'))
        expect(open.mock.calls[0]![0]).toBe('https://8080-sbx1.e2b.dev/')
        expect(screen.queryByRole('menu', { name: 'Ports' })).toBeNull()
    })
})

describe('Test the app (CU14-A)', () => {
    it('sends the test prompt to the chat of the session', () => {
        const sent: string[] = []
        const stop = prompts.onPromptSendRequest('s1', (text) => sent.push(text))
        try {
            render(<TestTheAppButton sessionId="s1" />)
            // with the workspace hidden only the button reads the saved ports
            expect(sessionAPI.getSessionPreviewPort).toHaveBeenCalledWith('s1')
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
    it('E #3: the off event of a pause shows Paused at once: no Start, no start by itself', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        const view = await live()
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        act(() => emit({ type: 'ScreenStatus', status: 'off', reason: 'pause' }))
        act(() => latest().close(4001))
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
        // it still pauses: a resume now would find it running
        expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
        expect(latest().afterDisconnect).toEqual([])

        // SandboxStatus PAUSED: Resume
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        expect(screen.getByRole('button', { name: 'Resume' })).toBeDefined()
        // the wake: the machine is ready again and the screen is off; AS1-B: the screen
        // starts when December needs it, or with Start, never by itself
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
    })

    it('E #3: GET /screen says the computer pauses: Paused, nothing starts', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'off',
            reason: 'pause',
        })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
    })

    it('E #1: a start refused because the computer pauses shows Paused, not a failed start', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        const start = spyOn(screenAPI, 'start').mockRejectedValue(
            new ApiError('The computer is paused. Resume it to see this.', 409, { code: 'pausing' })
        )
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
        expect(screen.queryByText('The screen did not start.')).toBeNull()
        expect(lib.getComputerScreen('s1').startError).toBe(null)
    })

    it('E #2: a start error from before the pause is gone after the wake', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'off',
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
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        start.mockResolvedValue({ status: 'starting' })
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        expect(screen.queryByText('The screen did not start.')).toBeNull()
        fireEvent.click(card('computer-off').button('Resume'))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
    })

    it('E #4: nothing is set on the RFB once it disconnected; scale only while connected', async () => {
        await live()
        const first = latest()
        // the server closes it (a pause)
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off' })
        act(() => first.close(4001))
        await wait(30)
        expect(first.afterDisconnect).toEqual([])
    })
})
