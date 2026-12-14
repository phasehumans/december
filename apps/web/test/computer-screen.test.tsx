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
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { sessionAPI } = await import('../src/features/sessions/api/session')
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

/** DL-A: one state card over the screen: its title, its words, its drawing and its buttons */
const card = (testId: string) => {
    const element = screen.getByTestId(testId)
    return {
        title: element.querySelector('h2')?.textContent ?? '',
        text: element.textContent ?? '',
        art: element.getAttribute('data-art'),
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
    it('off: starts by itself once, the wallpaper start screen with its named steps, then live over noVNC', async () => {
        computerQuiet.ms = 0
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" isGenerating />)

        // the state comes from GET /screen: no ticket while the screen is off, a start instead
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        expect(ticketCalls()).toBe(0)
        expect(start.mock.calls.length).toBe(1)
        expect(start.mock.calls[0]![0]).toBe('s1')
        expect(screen.getByText('Starting the computer')).toBeDefined()
        // the December wallpaper in the size of the live screen, no other text
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(screen.queryByText('december')).toBeNull()

        act(() => emit({ type: 'ScreenStatus', status: 'starting', step: 'desktop' }))
        // CS2-B: the three real steps by name
        const dots = screen.getAllByTestId('computer-start-dot')
        expect(dots.map((dot) => dot.textContent)).toEqual(['✓ Screen', '✓ Desktop', 'Ready'])
        expect(dots.map((dot) => dot.getAttribute('data-done'))).toEqual(['true', 'true', 'false'])

        act(() => emit({ type: 'ScreenStatus', status: 'live', step: 'ready' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(latest().url).toBe('ws://localhost:4000/api/v1/session/s1/screen/ws?ticket=t1')
        expect(latest().password).toBe('pw')
        expect(latest().viewOnly).toBe(true)
        // DL-A: the Connecting card, over the grey wallpaper (no picture yet); its doodle moves
        await waitFor(() => expect(card('computer-connecting').title).toBe('Connecting'))
        expect(card('computer-connecting').art).toBe('computerConnecting')
        expect(card('computer-connecting').isPassing).toBe(true)
        expect(backdropTone()).toBe('grey')
        expect(lineWords()).toBe('Connecting')
        expect(screen.getByTestId('computer-not-live').textContent).toBe('Not live')
        act(() => latest().fire('connect'))
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        expect(screen.getByTestId('computer-live').textContent).toBe('Live')
        // BAR1: no status words and no address in the bar
        expect(screen.queryByText('Agent is using the computer')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.queryByTestId('desktop-address-bar')).toBeNull()
    })

    it('DT1-B + TO2-B: Agent | You calls /screen/control; the line says who has the screen, with Give back', async () => {
        await live()
        const you = () => screen.getByRole('button', { name: 'You' })
        fireEvent.click(you())
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('true'))
        expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'user'])
        expect(screen.getByTestId('computer-screen').getAttribute('data-control')).toBe('user')
        // TO2-B: said in the line for as long as the user has control, not in a 3 s note
        expect(lineWords()).toBe(
            'You have the screen · the agent waits · Esc twice to give it back'
        )
        expect(screen.queryByText('Keys go to the computer · Esc twice to leave')).toBeNull()
        expect(screen.queryByText('You have control')).toBeNull()
        expect(latest().viewOnly).toBe(false)

        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('false'))
        expect((screenAPI.control as any).mock.calls[1]).toEqual(['s1', 'agent'])
        expect(latest().viewOnly).toBe(true)
        expect(screen.queryByRole('button', { name: 'Give back' })).toBeNull()

        // Give back in the line does the same as Agent
        fireEvent.click(you())
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('true'))
        fireEvent.click(screen.getByRole('button', { name: 'Give back' }))
        await waitFor(() => expect(you().getAttribute('aria-pressed')).toBe('false'))
        expect((screenAPI.control as any).mock.calls[3]).toEqual(['s1', 'agent'])
        expect(lineWords()).toBe('Ready')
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
        expect(card('computer-lost').art).toBe('computerLost')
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
        expect(card('computer-connecting').art).toBe('computerReconnecting')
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

    it('a 409 on the ticket: the screen is not live, so it is off (Start screen), not lost', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        await live()
        ;(screenAPI.ticket as any).mockRejectedValue(new ApiError('The screen is not live', 409))
        act(() => latest().close(4401))
        await waitFor(() => expect(card('computer-off').title).toBe('The screen is off'))
        expect(card('computer-off').hasButton('Start screen')).toBe(true)
        expect(screen.queryByTestId('computer-lost')).toBeNull()
        expect(lib.getComputerScreen('s1').status).toBe('off')
        // it was live: nothing starts by itself (E #3); the button does
        await wait(30)
        expect(start).toHaveBeenCalledTimes(0)
        fireEvent.click(card('computer-off').button('Start screen'))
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

    it('4001 / 4409: the server says the screen is off now; it was live, so nothing starts by itself (E #3)', async () => {
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        FakeRfb.size = { width: 0, height: 0 }
        await live()
        ;(screenAPI.state as any).mockResolvedValue({ status: 'off', mode: 'agent' })
        act(() => latest().close(4001))
        await waitFor(() => expect(card('computer-off').title).toBe('The screen is off'))
        await wait(30)
        expect(start.mock.calls.length).toBe(0)
        expect(card('computer-off').hasButton('Start screen')).toBe(true)
        expect(card('computer-off').art).toBe('computerStopped')
        expect(screen.queryByText('Connection lost')).toBeNull()
        // DL-A: the card sits on the screen's own box; neither Live nor Not live is said
        expect(screen.getByTestId('computer-screen').getAttribute('data-view')).toBe('off')
        expect(lineWords()).toBe('The screen is off')
        expect(screen.queryByTestId('computer-live')).toBeNull()
        expect(screen.queryByTestId('computer-not-live')).toBeNull()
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

    it('DT10-A + CS3-B: a sleeping screen shows its kept picture and is woken by the tab itself', async () => {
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
        // no click: the wake is on its way, the card says so and has no button
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
        expect(card('desktop-sleeping').title).toBe('Waking the screen')
        expect(card('desktop-sleeping').art).toBe('computerAsleep')
        expect(card('desktop-sleeping').isPassing).toBe(true)
        expect(card('desktop-sleeping').hasButton('Wake')).toBe(false)
        expect(lineWords()).toBe('Waking the screen')
        expect(latest().disconnected).toBe(true)
        await waitFor(() =>
            expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
                'data:image/jpeg;base64,asleep'
            )
        )
        expect(backdropTone()).toBe('grey')
        expect(picture.mock.calls[0]).toEqual(['s1', 'sleep-1'])
        // one wake, not one per render
        await wait(30)
        expect(start).toHaveBeenCalledTimes(1)

        await act(async () => answer({ status: 'live' }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(screen.queryByTestId('desktop-sleeping')).toBeNull()
    })

    it('CS3-B: a wake that failed shows The screen is asleep with Wake and why; no second wake by itself', async () => {
        const start = spyOn(screenAPI, 'start').mockRejectedValue(new Error('The worker is busy'))
        spies.push(start, spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null))
        await live()
        act(() => emit({ type: 'ScreenStatus', status: 'sleeping', stepId: 'sleep-2' }))
        await waitFor(() => expect(card('desktop-sleeping').title).toBe('The screen is asleep'))
        expect(card('desktop-sleeping').text).toContain('The worker is busy')
        expect(card('desktop-sleeping').isPassing).toBe(false)
        expect(backdropTone()).toBe('dim')
        await wait(40)
        expect(start).toHaveBeenCalledTimes(1)

        start.mockResolvedValue({ status: 'live' })
        fireEvent.click(card('desktop-sleeping').button('Wake'))
        await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
    })

    it('GET /screen says sleeping on open: the tab wakes it, no ticket before it is live', async () => {
        ;(screenAPI.state as any).mockResolvedValue({
            status: 'sleeping',
            mode: 'agent',
            stepId: 's9',
        })
        const start = spyOn(screenAPI, 'start').mockImplementation(() => new Promise(() => {}))
        const picture = spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null)
        spies.push(start, picture)
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(card('desktop-sleeping').title).toBe('Waking the screen'))
        expect(ticketCalls()).toBe(0)
        // no kept picture: the grey December wallpaper behind the card
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(card('desktop-sleeping').hasButton('Wake')).toBe(false)
        await wait(30)
        expect(start.mock.calls.map((call) => call[0])).toEqual(['s1'])
    })

    it('CS3-B: a hidden tab does not wake a sleeping screen; it does when it shows', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'sleeping', mode: 'agent' })
        const start = spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' })
        spies.push(start)
        lib.updateComputerScreen('s1', { status: 'sleeping' })
        const view = render(
            <DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />
        )
        await wait(40)
        expect(start).toHaveBeenCalledTimes(0)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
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

    // phone layout is rebuilt, covered by computer-phone.test.tsx
    it.skip('CU10-A / DT13-A: a phone only watches, no Agent | You, no Pop out', async () => {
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

describe('Computer tab round 2: size, bar, steps, take over', () => {
    it('SZ1-C + SP5-B: 1 s after the tab opens its size goes to the server, 1280 wide at most', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({
            width: 1280,
            height: 824,
            source: 'tab',
            applied: true,
        })
        spies.push(setSize)
        await live()
        await wait(500)
        expect(setSize.mock.calls.length).toBe(0)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        // the tab is 1400 wide; the screen it asks for is not (SCREEN_TAB_MAX_WIDTH)
        expect(lib.SCREEN_TAB_MAX_WIDTH).toBe(1280)
        expect(setSize.mock.calls[0]).toEqual(['s1', { width: 1280, height: 824, source: 'tab' }])
        expect(lib.getComputerScreen('s1').size).toEqual({
            width: 1280,
            height: 824,
            source: 'tab',
        })
    })

    it('RN5-B: a stage that changes size sends nothing; full screen sends once more, up to 1600 wide', async () => {
        setStage(2000, 1000)
        const setSize = spyOn(screenAPI, 'setSize').mockImplementation(async (_id, size) => ({
            width: size.width,
            height: size.height,
            source: size.source,
            applied: true,
        }))
        spies.push(setSize)
        await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        expect(setSize.mock.calls[0]![1]).toEqual({ width: 1280, height: 640, source: 'tab' })

        // a divider drag, then the chat opens: the picture only scales
        resizeStage(1500, 1000)
        await wait(300)
        resizeStage(1100, 900)
        await wait(1300)
        expect(setSize.mock.calls.length).toBe(1)
        const frame = screen.getByTestId('computer-screen')
        expect(frame.style.width).toBe('1100px')

        // full screen is a new moment (fitKey): one more size, of the stage as it is then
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
            expect(setSize.mock.calls.length).toBe(1)
            await waitFor(() => expect(setSize.mock.calls.length).toBe(2), { timeout: 2000 })
            expect(setSize.mock.calls[1]![1]).toEqual({
                width: 1600,
                height: 888,
                source: 'tab',
            })
            await wait(1200)
            expect(setSize.mock.calls.length).toBe(2)
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {
                value: null,
                configurable: true,
            })
        }
    }, 12_000)

    it('SZ1-C: a size 16 px away or less is not sent, and that fit moment is over', async () => {
        setStage(1030, 772)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        await live()
        // 1032 x 776 wanted, 1024 x 768 now: inside the slack, nothing is sent
        await wait(1200)
        expect(setSize.mock.calls.length).toBe(0)
        resizeStage(1200, 800)
        await wait(1200)
        expect(setSize.mock.calls.length).toBe(0)
    })

    // the key served ("open:tab") ends when the tab hides, so the way back fits again
    it('RN5-B: a tab that is hidden and shown again takes the shape of the tab once more', async () => {
        setStage(1400, 900)
        const setSize = spyOn(screenAPI, 'setSize').mockResolvedValue({} as any)
        spies.push(setSize)
        const view = await live()
        await waitFor(() => expect(setSize.mock.calls.length).toBe(1), { timeout: 2000 })
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={false} />)
        resizeStage(1100, 900)
        view.rerender(<DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible />)
        await waitFor(() => expect(setSize.mock.calls.length).toBe(2), { timeout: 2000 })
        expect(setSize.mock.calls[1]![1]).toEqual({ width: 1104, height: 904, source: 'tab' })
    }, 10_000)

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

    it('BAR1 + ST1-B: the bar has Agent | You and ⋯ only; the step is said in the line under the screen', async () => {
        await live()
        expect(screen.getByTestId('computer-control-switch')).toBeDefined()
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

        // TO2-B: while the user has control the line says that, not the step
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(lineWords()).toBe(
            'You have the screen · the agent waits · Esc twice to give it back'
        )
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

    it('TO1-B: a press on a screen the agent has takes nothing; the switch flashes and the line says how, for 3 s', async () => {
        await live()
        const control = () => screen.getByTestId('computer-control-switch')
        expect(control().className).not.toContain('computer-nudge')
        const first = control()

        fireEvent.pointerDown(screen.getByTestId('computer-vnc'))
        expect(control().className).toContain('computer-nudge')
        expect(lineWords()).toBe('Click You to use the computer')
        // the flash runs again on each press: the switch is a new element (its key changes)
        const second = control()
        expect(second).not.toBe(first)
        fireEvent.pointerDown(screen.getByTestId('computer-vnc'))
        expect(control()).not.toBe(second)
        // nothing was taken
        expect((screenAPI.control as any).mock.calls.length).toBe(0)
        expect(screen.getByTestId('computer-screen').getAttribute('data-control')).toBe('agent')
        expect(latest().viewOnly).toBe(true)

        await wait(2500)
        expect(lineWords()).toBe('Click You to use the computer')
        await waitFor(() => expect(lineWords()).toBe('Ready'), { timeout: 1500 })
    }, 8000)

    it('TO1-B: the hint ends when You is clicked; no hint while you have the screen or look at a step', async () => {
        ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(twoSteps())
        spies.push(spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockResolvedValue(null))
        await live()
        const press = () => fireEvent.pointerDown(screen.getByTestId('computer-vnc'))
        press()
        expect(lineWords()).toBe('Click You to use the computer')
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() =>
            expect(lineWords()).toBe(
                'You have the screen · the agent waits · Esc twice to give it back'
            )
        )
        // your own press goes to the computer: the switch stays as it was
        const switchNow = screen.getByTestId('computer-control-switch')
        press()
        expect(screen.getByTestId('computer-control-switch')).toBe(switchNow)

        fireEvent.click(screen.getByRole('button', { name: 'Give back' }))
        await waitFor(() => expect(lineWords()).toBe('Ready'))
        // a step's picture is not the live screen: a press on it says nothing
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        fireEvent.change(screen.getByRole('slider', { name: 'Steps' }), { target: { value: '0' } })
        const switchOnStep = screen.getByTestId('computer-control-switch')
        press()
        expect(screen.getByTestId('computer-control-switch')).toBe(switchOnStep)
        expect(screen.queryByText('Click You to use the computer')).toBeNull()
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(lineWords()).toBe('Ready')
    })

    it('TO1-B: a screen that is not live yet has nothing to take: no hint', async () => {
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        fireEvent.pointerDown(screen.getByTestId('computer-vnc'))
        expect(screen.getByTestId('computer-control-switch').className).not.toContain(
            'computer-nudge'
        )
        expect(lineWords()).toBe('')
        // SW1-B: You can not be clicked before the stream is up
        expect((screen.getByRole('button', { name: 'You' }) as HTMLButtonElement).disabled).toBe(
            true
        )
        act(() => latest().fire('connect'))
        expect((screen.getByRole('button', { name: 'You' }) as HTMLButtonElement).disabled).toBe(
            false
        )
    })

    it('SW1-B + BAR2-A + G4 + MN2-B: the app is first in ⋯ with its own rows; no switch', async () => {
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
        expect(menuRows().slice(0, 2)).toEqual(['Open app :3000', 'App :5173 · not running'])
        // MN2-B: its three ways are one level down, not in the main list
        expect(menuRows()).not.toContain('Open :3000 in your browser')
        expect(menuRows()).not.toContain('Copy link')
        // G4: greyed, does nothing
        fireEvent.click(screen.getByRole('menuitem', { name: 'App :5173 · not running' }))
        expect(openPort).toHaveBeenCalledTimes(0)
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

    it('MN2-B: ⋯ keeps Full screen and Pop out at the top; Screen size and Restart hold their own rows', async () => {
        const restart = spyOn(screenAPI, 'restart').mockResolvedValue({ ok: true })
        const open = spyOn(window, 'open').mockImplementation(() => null)
        spies.push(restart, open)
        await live()
        openMenu()
        expect(menuRows()).toEqual([
            'Full screen',
            'Pop out',
            'Select area',
            'Save screenshot to artifacts',
            'Copy from computer',
            'Downloads',
            'Keep logins',
            'Screen size',
            'Restart',
        ])
        // the rows of the two levels are not in the main list
        for (const name of ['Fit', '100%', 'Fit the tab', 'Restart Chromium', 'Restart screen']) {
            expect(menuRows()).not.toContain(name)
        }

        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        expect(menuRows()).toEqual([
            'Screen size',
            'Fit',
            '100%',
            'Fit the tab',
            '1024 x 768',
            '1280 x 800',
        ])
        expect(
            screen.getByRole('menuitemradio', { name: 'Fit' }).getAttribute('aria-checked')
        ).toBe('true')
        // DT6-A: 100% shows real pixels, the box takes the screen's own size
        fireEvent.click(screen.getByRole('menuitemradio', { name: '100%' }))
        expect(latest().scaleViewport).toBe(false)
        expect(screen.getByTestId('computer-screen').style.width).toBe('1024px')
        // the name of a level is the way back to the main list
        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        expect(
            screen.getByRole('menuitemradio', { name: '100%' }).getAttribute('aria-checked')
        ).toBe('true')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        expect(menuRows()).toContain('Full screen')

        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart' }))
        expect(menuRows()).toEqual(['Restart', 'Restart Chromium', 'Restart screen'])
        fireEvent.click(screen.getByRole('menuitem', { name: 'Restart Chromium' }))
        await waitFor(() => expect(restart.mock.calls[0]).toEqual(['s1', 'chromium']))

        openMenu()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Pop out' }))
        expect(open.mock.calls[0]![0]).toBe('/sessions/s1/computer')
    })

    it('MN2-B: a screen that is not connected has no Screen size presets, no Select area; Pop out is not in the popped out tab', async () => {
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" popout />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        openMenu()
        expect(menuRows()).toEqual(['Full screen', 'Downloads', 'Screen size', 'Restart'])
        fireEvent.click(screen.getByRole('menuitem', { name: 'Screen size' }))
        expect(menuRows()).toEqual(['Screen size', 'Fit', '100%'])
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
        // CS5-B: Paused, what stays, and one button
        expect(card('desktop-paused').title).toBe('Paused')
        expect(card('desktop-paused').text).toContain('Files and logins are kept.')
        expect(card('desktop-paused').art).toBe('paused')
        expect(card('desktop-paused').hasButton('Resume')).toBe(true)
        expect(lineWords()).toBe('Paused')
        expect(screen.queryByText('The computer is paused')).toBeNull()

        act(() => startRequest.requestComputerStart('s1'))
        await waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
        expect(card('computer-waking').title).toBe('Waking the computer')
        expect(card('computer-waking').isPassing).toBe(true)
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
        expect(card('computer-refused').art).toBe('payments')
        expect(lineWords()).toBe('No credits left')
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
        expect(card('computer-refused').art).toBe('sandbox')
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

    it('G3 + AS2-B: no computer yet; Start computer really starts one', async () => {
        const start = spyOn(machineAPI, 'start').mockResolvedValue({
            sessionId: 's1',
            sandboxStatus: 'STARTING',
        })
        spies.push(start)
        render(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(card('computer-none').title).toBe('No computer yet'))
        expect(card('computer-none').art).toBe('browser')
        // no picture of a computer that never was: the December wallpaper, dim
        expect(screen.getByTestId('computer-wallpaper').getAttribute('data-tone')).toBe('dim')
        expect(lineWords()).toBe('No computer yet')
        fireEvent.click(card('computer-none').button('Start computer'))
        await waitFor(() => expect(start.mock.calls[0]).toEqual(['s1']))
        // DW-A: no picture yet, so the wallpaper start screen with its three named steps
        const starting = screen.getByTestId('desktop-starting')
        expect(within(starting).getByText('Starting the computer')).toBeDefined()
        expect(
            within(starting)
                .getAllByTestId('computer-start-dot')
                .map((dot) => dot.textContent)
        ).toEqual(['Screen', 'Desktop', 'Ready'])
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
        expect(card('computer-ended').art).toBe('computerStopped')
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
    it('rounds to 8 and stays inside 1024..1280 x 640..1200; 1600 wide only when asked (SP5-B)', () => {
        expect(lib.tabScreenSize({ width: 800, height: 600 })).toEqual({ width: 1024, height: 768 })
        // the tab: 1280 wide at most, the height from the stage's shape
        expect(lib.tabScreenSize({ width: 1400, height: 900 })).toEqual({
            width: 1280,
            height: 824,
        })
        expect(lib.tabScreenSize({ width: 2400, height: 1000 })).toEqual({
            width: 1280,
            height: 640,
        })
        expect(lib.tabScreenSize({ width: 1100, height: 2000 })).toEqual({
            width: 1104,
            height: 1200,
        })
        expect(lib.tabScreenSize({ width: 0, height: 0 })).toBe(null)
        // full screen: up to the server's limit
        const { maxWidth } = lib.SCREEN_SIZE_LIMITS
        expect(lib.tabScreenSize({ width: 1400, height: 900 }, maxWidth)).toEqual({
            width: 1400,
            height: 904,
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
            width: 1024,
            height: 640,
        })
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
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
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
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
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
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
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
