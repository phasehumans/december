import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the wallpaper PNG is a plain link here, as it is in the built page (Bun's transpiler cache
// reads a picture as code on the second run of a large test file)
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
const realResizeObserver = globalThis.ResizeObserver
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
const { terminalAPI } = await import('../src/features/preview/api/terminal')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { vncLoader, screenRetry, screenLinger } =
    await import('../src/features/preview/hooks/useComputerScreen')
const { screenFitRetry } = await import('../src/features/preview/hooks/useScreenFit')
const lib = await import('../src/features/preview/lib/computerScreen')
const activity = await import('../src/features/preview/lib/computerActivity')
const startRequest = await import('../src/features/preview/lib/computerStartRequest')
const { DesktopWorkspace, computerQuiet } =
    await import('../src/features/preview/components/DesktopWorkspace')
const { ComputerStreamProvider } =
    await import('../src/features/preview/components/computer/ComputerStream')
const { ComputerMiniWindow } = await import('../src/features/preview/components/ComputerMiniWindow')
const { groupSteps } = await import('../src/features/preview/components/computer/ComputerParts')

// the knobs as the app ships them, put back after each test
const RETRY = { ...screenRetry, delaysMs: [...screenRetry.delaysMs] }
const LINGER_MS = screenLinger.ms
const LINGER_TAB_MS = screenLinger.tabMs
const QUIET = { ...computerQuiet }
const FIT_WAITS_MS = [...screenFitRetry.waitsMs]

class FakeSocket {
    url: string
    listeners: Array<(event: { code: number }) => void> = []
    constructor(url: string) {
        this.url = url
    }
    addEventListener(_type: 'close', listener: (event: { code: number }) => void) {
        this.listeners.push(listener)
    }
}

/** the part of noVNC's RFB that the tab uses; it draws one canvas in the element it gets */
class FakeRfb {
    static all: FakeRfb[] = []
    static size = { width: 1024, height: 768 }
    viewOnly = true
    scaleViewport = false
    resizeSession = true
    focusOnClick = false
    background = ''
    qualityLevel = 6
    compressionLevel = 2
    target: HTMLElement
    socket: FakeSocket
    disconnected = false
    listeners: Record<string, Array<(event: any) => void>> = {}
    constructor(target: HTMLElement, socket: FakeSocket) {
        this.target = target
        this.socket = socket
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
        this.disconnected = true
    }
    /** the server closes the socket with a code, then noVNC says disconnect */
    close(code: number) {
        for (const listener of this.socket.listeners) listener({ code })
        this.fire('disconnect', { clean: false })
    }
    focus() {}
    blur() {}
    sendCredentials() {}
}

const latest = () => FakeRfb.all[FakeRfb.all.length - 1]!
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const ticket = { ticket: 't1', password: 'pw', wsPath: '/api/v1/session/s1/screen/ws?ticket=t1' }

/** every server call of the tab, faked; each test changes the answers it needs */
const fakeApi = () => ({
    viewport: spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
    ports: spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
        port: null,
        ports: [],
        previewUrl: null,
    }),
    listening: spyOn(terminalAPI, 'getListeningPorts').mockResolvedValue([3000]),
    steps: spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
    stepPicture: spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
        async (_sessionId: string, stepId: string) => `data:image/jpeg;base64,${stepId}`
    ),
    resume: spyOn(workspaceAPI, 'resume').mockResolvedValue({ sandboxStatus: 'STARTING' }),
    listen: spyOn(lib.screenEvents, 'listen').mockImplementation(() => () => {}),
    state: spyOn(screenAPI, 'state').mockResolvedValue({ status: 'live' }),
    ticket: spyOn(screenAPI, 'ticket').mockResolvedValue(ticket),
    start: spyOn(screenAPI, 'start').mockResolvedValue({ status: 'starting' }),
    setSize: spyOn(screenAPI, 'setSize').mockImplementation(async (_id, size) => ({
        width: size.width,
        height: size.height,
        applied: true,
    })),
    restart: spyOn(screenAPI, 'restart').mockResolvedValue({ ok: true }),
    openPort: spyOn(screenAPI, 'openPort').mockResolvedValue({ ok: true }),
    machineStart: spyOn(machineAPI, 'start').mockResolvedValue({
        sessionId: 's1',
        sandboxStatus: 'STARTING',
    }),
    profile: spyOn(browserProfileAPI, 'get').mockResolvedValue({ saved: false, savedAt: null }),
    load: spyOn(vncLoader, 'load').mockResolvedValue(FakeRfb as any),
    openSocket: spyOn(vncLoader, 'openSocket').mockImplementation(
        (url: string) => new FakeSocket(url) as unknown as WebSocket
    ),
})
let api: ReturnType<typeof fakeApi>
const extraSpies: Array<{ mockRestore: () => void }> = []

type TabProps = Partial<React.ComponentProps<typeof DesktopWorkspace>>
const tab = (props: TabProps = {}) => (
    <DesktopWorkspace sessionId="s1" machineStatus="ready" {...props} />
)
/** the tab on a running computer whose stream is up */
const live = async (props: TabProps = {}) => {
    const view = render(tab(props))
    await waitFor(() => expect(FakeRfb.all.length).toBe(1))
    act(() => latest().fire('connect'))
    return view
}

/** one state card over the screen: its title, its grey line and its buttons */
const card = (testId: string) => {
    const element = screen.getByTestId(testId)
    return {
        title: element.querySelector('h2')?.textContent ?? '',
        lines: Array.from(element.querySelectorAll('p')).map((line) => line.textContent),
        text: element.textContent ?? '',
        button: (name: string) => within(element).getByRole('button', { name }),
        hasButton: (name: string) => within(element).queryByRole('button', { name }) !== null,
    }
}
const hasCard = (testId: string) => screen.queryByTestId(testId) !== null
/** the words of the line under the screen */
const lineWords = () => screen.getByTestId('computer-now').textContent
/** plain: as it was (the quiet time); grey: a passing state; dim: a state that needs a click */
const backdropTone = () =>
    (
        screen.queryByTestId('computer-cover-picture') ?? screen.getByTestId('computer-wallpaper')
    ).getAttribute('data-tone')
/** the element noVNC draws in: one per session, moved between the views (RN2-B) */
const vncHosts = () => Array.from(document.querySelectorAll('[data-testid="computer-vnc-host"]'))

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

// step pictures are read once per page: each test has its own step ids
let stepRun = 0
const savedSteps = (labels: string[]) => {
    stepRun += 1
    return labels.map((label, index) => ({
        id: `ctn${stepRun}-${index + 1}`,
        action: 'left_click',
        label,
        url: '',
        title: '',
        at: index + 1,
    }))
}
/** a new step as the agent's event leaves it in the store: the pointer (SP2) */
const pushStep = (stepId: string, label: string, at: number) =>
    act(() =>
        lib.updateComputerScreen('s1', {
            pointer: { stepId, action: 'left_click', label, at, x: 10, y: 10 },
        })
    )
const stepsButton = () => screen.getByTestId('computer-steps-button')
const stepPlace = () => screen.getByTestId('computer-step-place').textContent
const slider = () => screen.getByRole('slider', { name: 'Steps' }) as HTMLInputElement
const stepBefore = () => screen.getByRole('button', { name: 'Step before' }) as HTMLButtonElement
const nextStep = () => screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement
/** the live tab with these saved steps, and the steps open */
const liveWithSteps = async (labels: string[]) => {
    api.steps.mockResolvedValue(savedSteps(labels))
    const view = await live()
    await waitFor(() => expect(stepsButton().textContent).toBe(`Steps ${labels.length}`))
    fireEvent.click(stepsButton())
    return view
}

const openMenu = () =>
    fireEvent.click(screen.getByRole('button', { name: 'More for the computer' }))
/** the rows of the open ⋯ menu (or of its open level), top to bottom */
const menuRows = () =>
    Array.from(screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')).map(
        (row) => row.textContent
    )
const menuRow = (name: string) => screen.getByRole('menuitem', { name })

// a desktop width; the page's own matchMedia is put back after each test
const realMatchMedia = window.matchMedia
const setDesktop = () => {
    window.matchMedia = ((query: string) => ({
        matches: false,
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
    startRequest.resetComputerStartRequest()
    setStage(800, 600)
    sessionStorage.clear()
    FakeRfb.all = []
    FakeRfb.size = { width: 1024, height: 768 }
    setDesktop()
    useAppStore.setState({ desktopViewport: null, previewPorts: null })
    // short waits between the tries; they still go on for 2 min (RN4-B)
    screenRetry.delaysMs = [0, 10, 10]
    screenRetry.everyMs = 10
    screenRetry.upstreamFirstMs = 40
    screenRetry.stateMs = 10
    screenLinger.ms = 80
    screenLinger.tabMs = 80
    computerQuiet.ms = 60
    computerQuiet.tryNowMs = 120
    screenFitRetry.waitsMs = [40, 40]
    api = fakeApi()
})

afterEach(() => {
    cleanup()
    Object.assign(screenRetry, RETRY, { delaysMs: [...RETRY.delaysMs] })
    screenLinger.ms = LINGER_MS
    screenLinger.tabMs = LINGER_TAB_MS
    Object.assign(computerQuiet, QUIET)
    screenFitRetry.waitsMs = [...FIT_WAITS_MS]
    stageObservers.clear()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    // the next test file shares the screen store: nothing of these tests stays in it
    lib.resetComputerScreens()
    Object.values(api).forEach((spy) => spy.mockRestore())
    extraSpies.splice(0).forEach((spy) => spy.mockRestore())
    window.matchMedia = realMatchMedia
    delete (navigator as any).clipboard
})

afterAll(() => {
    globalThis.ResizeObserver = realResizeObserver
})

describe('the knobs for tests', () => {
    it('a refused screen size is sent again after 3 s and after 10 s more', () => {
        expect(FIT_WAITS_MS).toEqual([3_000, 10_000])
    })

    it('ship with the real waits: 2 min of tries, 2 min of linger, 1.5 s of quiet', () => {
        // the waits between the tries are not read here: another test file of the same run
        // may have shortened them before this one loads
        expect(RETRY.forMs).toBe(120_000)
        expect(LINGER_MS).toBe(120_000)
        expect(LINGER_TAB_MS).toBe(600_000)
        expect(QUIET).toEqual({ ms: 1_500, tryNowMs: 10_000, reopenMs: 6_000 })
    })
})

describe('RN1-B: the stream lingers after nothing shows it', () => {
    it('a hidden tab keeps the stream open until the time is over, then closes it', async () => {
        const view = await live()
        const hiddenAt = performance.now()
        view.rerender(tab({ isVisible: false }))
        expect(latest().disconnected).toBe(false)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(performance.now() - hiddenAt).toBeGreaterThanOrEqual(75)
        expect(FakeRfb.all.length).toBe(1)
    })

    it('a tab shown again inside the time opens no new ticket', async () => {
        screenLinger.ms = 200
        screenLinger.tabMs = 200
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        await wait(30)
        expect(latest().disconnected).toBe(false)
        view.rerender(tab({ isVisible: true }))
        // past the time the hide would have ended at: the return cancelled it
        await wait(260)
        expect(latest().disconnected).toBe(false)
        expect(FakeRfb.all.length).toBe(1)
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('a tab shown after the time takes a new ticket', async () => {
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(api.ticket).toHaveBeenCalledTimes(1)
        view.rerender(tab({ isVisible: true }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(api.ticket).toHaveBeenCalledTimes(2)
    })

    it('TS2: a workspace tab switch holds the stream for the longer time, a hidden browser tab for the shorter one', async () => {
        screenLinger.ms = 60
        screenLinger.tabMs = 400
        const view = await live()
        const hiddenAt = performance.now()
        view.rerender(tab({ isVisible: false }))
        // well past the short time: the page is still in front, so the long one counts
        await wait(180)
        expect(latest().disconnected).toBe(false)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(performance.now() - hiddenAt).toBeGreaterThanOrEqual(390)
    })

    it('TS1: the stream this app closed itself opens again with no card: the line says Reconnecting', async () => {
        computerQuiet.ms = 30
        computerQuiet.reopenMs = 5_000
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        // away for much longer than the quiet time of a drop
        await wait(120)
        view.rerender(tab({ isVisible: true }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(lineWords()).toBe('Reconnecting')
        expect(backdropTone()).toBe('plain')
        await wait(150)
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        act(() => latest().fire('connect'))
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
    })

    it('TS1: a reopen that takes longer than its quiet time shows the card after all', async () => {
        computerQuiet.ms = 30
        computerQuiet.reopenMs = 200
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        view.rerender(tab({ isVisible: true }))
        const backAt = performance.now()
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        await wait(80)
        expect(screen.queryByTestId('computer-connecting')).toBeNull()
        await waitFor(() => expect(screen.getByTestId('computer-connecting')).toBeDefined())
        expect(performance.now() - backAt).toBeGreaterThanOrEqual(190)
        expect(card('computer-connecting').title).toBe('Reconnecting')
    })

    it('TS1: a real drop keeps the short quiet time', async () => {
        computerQuiet.ms = 40
        computerQuiet.reopenMs = 5_000
        await live()
        act(() => latest().fire('disconnect', { clean: false }))
        await waitFor(() => expect(screen.getByTestId('computer-connecting')).toBeDefined(), {
            timeout: 1500,
        })
        expect(card('computer-connecting').title).toBe('Reconnecting')
    })

    it('a second hide starts the time again from the start', async () => {
        screenLinger.ms = 150
        screenLinger.tabMs = 150
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        await wait(60)
        view.rerender(tab({ isVisible: true }))
        const hiddenAt = performance.now()
        view.rerender(tab({ isVisible: false }))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(performance.now() - hiddenAt).toBeGreaterThanOrEqual(140)
    })

    it('a hidden browser tab keeps the stream open until the time is over, then closes it', async () => {
        await live()
        const hiddenAt = performance.now()
        setPageHidden(true)
        expect(latest().disconnected).toBe(false)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(performance.now() - hiddenAt).toBeGreaterThanOrEqual(75)
    })

    it('a browser tab shown again inside the time opens no new ticket', async () => {
        screenLinger.ms = 200
        screenLinger.tabMs = 200
        await live()
        setPageHidden(true)
        await wait(30)
        setPageHidden(false)
        await wait(260)
        expect(latest().disconnected).toBe(false)
        expect(FakeRfb.all.length).toBe(1)
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('a browser tab shown after the time takes a new ticket', async () => {
        await live()
        setPageHidden(true)
        await waitFor(() => expect(latest().disconnected).toBe(true))
        setPageHidden(false)
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(api.ticket).toHaveBeenCalledTimes(2)
    })

    it('with no linger the stream of a hidden tab closes at once', async () => {
        screenLinger.ms = 0
        screenLinger.tabMs = 0
        const view = await live()
        view.rerender(tab({ isVisible: false }))
        expect(latest().disconnected).toBe(true)
    })
})

describe('RN4-B: the retry rule', () => {
    it('the first try after a drop is at once', async () => {
        screenRetry.delaysMs = [0, 5_000]
        screenRetry.everyMs = 5_000
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(api.ticket).toHaveBeenCalledTimes(2)
    })

    it('the second try waits delaysMs[1]', async () => {
        screenRetry.delaysMs = [0, 120]
        screenRetry.everyMs = 5_000
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(3))
        expect(performance.now() - droppedAt).toBeGreaterThanOrEqual(110)
    })

    it('past the listed waits a try comes every everyMs', async () => {
        screenRetry.delaysMs = [0, 10]
        screenRetry.everyMs = 150
        await live()
        for (const count of [2, 3]) {
            act(() => latest().close(1006))
            await waitFor(() => expect(FakeRfb.all.length).toBe(count))
        }
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(4))
        expect(performance.now() - droppedAt).toBeGreaterThanOrEqual(140)
        const againAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(5))
        expect(performance.now() - againAt).toBeGreaterThanOrEqual(140)
    })

    it('a stream that comes back is live again, with no card', async () => {
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(hasCard('computer-lost')).toBe(false)
        expect(hasCard('computer-connecting')).toBe(false)
    })

    it('forMs after the first drop the next drop is Connection lost, with Reconnect', async () => {
        screenRetry.forMs = 150
        await live()
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(hasCard('computer-lost')).toBe(false)
        await wait(Math.max(0, 170 - (performance.now() - droppedAt)))
        act(() => latest().close(1006))
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
        expect(card('computer-lost').lines).toEqual(['Tried for 2 min.'])
        expect(card('computer-lost').hasButton('Reconnect')).toBe(true)
        expect(lineWords()).toBe('Not connected')
        // no try after it
        await wait(40)
        expect(FakeRfb.all.length).toBe(2)
    })

    it('the time counts from the first drop, not from the last short reconnect', async () => {
        screenRetry.forMs = 150
        await live()
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        // up again for a moment (less than the 30 s that earn the tries again)
        act(() => latest().fire('connect'))
        await wait(Math.max(0, 170 - (performance.now() - droppedAt)))
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-lost')).toBe(true))
    })

    it('Reconnect on the lost card reads the state and takes a new ticket', async () => {
        await live()
        act(() => latest().close(4003))
        await waitFor(() => expect(hasCard('computer-lost')).toBe(true))
        const reads = api.state.mock.calls.length
        fireEvent.click(card('computer-lost').button('Reconnect'))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(api.state.mock.calls.length).toBe(reads + 1)
        expect(api.ticket).toHaveBeenCalledTimes(2)
        act(() => latest().fire('connect'))
        expect(hasCard('computer-lost')).toBe(false)
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('Reconnect starts the 2 min again', async () => {
        screenRetry.forMs = 100
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        await wait(120)
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-lost')).toBe(true))
        fireEvent.click(card('computer-lost').button('Reconnect'))
        await waitFor(() => expect(FakeRfb.all.length).toBe(3))
        act(() => latest().fire('connect'))
        // a drop now is the first of a new 2 min: a try, not the card
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(4))
        expect(hasCard('computer-lost')).toBe(false)
    })

    for (const code of [4008, 1001, 1006]) {
        it(`close ${code} gets a new ticket, never Connection lost`, async () => {
            await live()
            act(() => latest().close(code))
            await waitFor(() => expect(FakeRfb.all.length).toBe(2))
            expect(api.ticket).toHaveBeenCalledTimes(2)
            expect(hasCard('computer-lost')).toBe(false)
        })
    }

    it('close 4002 gets a new ticket after upstreamFirstMs, never Connection lost', async () => {
        screenRetry.upstreamFirstMs = 120
        await live()
        const droppedAt = performance.now()
        act(() => latest().close(4002))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        expect(performance.now() - droppedAt).toBeGreaterThanOrEqual(110)
        expect(api.ticket).toHaveBeenCalledTimes(2)
        expect(hasCard('computer-lost')).toBe(false)
    })

    for (const code of [4403, 4003, 4004]) {
        it(`close ${code} is Connection lost at once: no state read, no ticket`, async () => {
            await live()
            const reads = api.state.mock.calls.length
            act(() => latest().close(code))
            await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
            // it did not try for 2 min: the card does not say so
            expect(card('computer-lost').lines).toEqual([])
            expect(card('computer-lost').hasButton('Reconnect')).toBe(true)
            await wait(40)
            expect(api.state.mock.calls.length).toBe(reads)
            expect(api.ticket).toHaveBeenCalledTimes(1)
            expect(FakeRfb.all.length).toBe(1)
        })
    }

    it('a 500 on the ticket is asked again', async () => {
        api.ticket.mockRejectedValueOnce(new ApiError('The server restarts', 500))
        render(tab())
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(api.ticket).toHaveBeenCalledTimes(2)
        expect(hasCard('computer-lost')).toBe(false)
    })

    it('a network error on the ticket is asked again', async () => {
        api.ticket.mockRejectedValueOnce(new TypeError('Failed to fetch'))
        render(tab())
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(api.ticket).toHaveBeenCalledTimes(2)
        expect(hasCard('computer-lost')).toBe(false)
    })

    it('a ticket that fails with 500 for forMs is Connection lost, "Tried for 2 min."', async () => {
        screenRetry.forMs = 100
        api.ticket.mockRejectedValue(new ApiError('The server restarts', 500))
        render(tab())
        await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'), {
            timeout: 2000,
        })
        expect(card('computer-lost').lines).toEqual(['Tried for 2 min.'])
        const asked = api.ticket.mock.calls.length
        expect(asked).toBeGreaterThan(2)
        await wait(50)
        expect(api.ticket.mock.calls.length).toBe(asked)
    })

    for (const status of [401, 404]) {
        it(`a ${status} on the ticket is Connection lost at once, no second ask`, async () => {
            api.ticket.mockRejectedValue(new ApiError('no', status))
            render(tab())
            await waitFor(() => expect(card('computer-lost').title).toBe('Connection lost'))
            expect(card('computer-lost').lines).toEqual([])
            await wait(40)
            expect(api.ticket).toHaveBeenCalledTimes(1)
            expect(FakeRfb.all.length).toBe(0)
        })
    }

    it('a 409 on the ticket means the screen is off: Start, not lost', async () => {
        api.ticket.mockRejectedValue(new ApiError('The screen is not live', 409))
        render(tab())
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        expect(lib.getComputerScreen('s1').status).toBe('off')
        expect(hasCard('computer-lost')).toBe(false)
        expect(card('computer-off').hasButton('Resume')).toBe(true)
        await wait(30)
        expect(api.ticket).toHaveBeenCalledTimes(1)
    })

    it('a 409 after a drop is off too', async () => {
        await live()
        api.ticket.mockRejectedValue(new ApiError('The screen is not live', 409))
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-off')).toBe(true))
        expect(hasCard('computer-lost')).toBe(false)
    })
})

describe('RN3 + CS1-B: the quiet time', () => {
    it('a drop shows no card before the quiet time, then Reconnecting', async () => {
        await live()
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        expect(hasCard('computer-connecting')).toBe(false)
        await waitFor(() => expect(card('computer-connecting').title).toBe('Reconnecting'))
        expect(performance.now() - droppedAt).toBeGreaterThanOrEqual(55)
        expect(hasCard('computer-lost')).toBe(false)
    })

    it('a long quiet time: the retry is on its way and still nothing is said', async () => {
        computerQuiet.ms = 5_000
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        await wait(60)
        expect(hasCard('computer-connecting')).toBe(false)
        expect(hasCard('computer-lost')).toBe(false)
        // the line under the screen says nothing either, and the picture is not greyed
        expect(lineWords()).toBe('')
        expect(backdropTone()).toBe('plain')
    })

    it('a drop that ends inside the quiet time is never said', async () => {
        computerQuiet.ms = 5_000
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        expect(hasCard('computer-connecting')).toBe(false)
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(lineWords()).toBe('Ready')
    })

    it('the first connect says Connecting, after the quiet time', async () => {
        const openedAt = performance.now()
        render(tab())
        await waitFor(() => expect(card('computer-connecting').title).toBe('Connecting'))
        expect(performance.now() - openedAt).toBeGreaterThanOrEqual(55)
        // C2-A: a passing state is a pill with the spinner, and no drawing
        const pill = screen.getByTestId('computer-connecting')
        expect(pill.getAttribute('data-passing')).toBe('true')
        expect(pill.querySelector('.animate-spin')).not.toBeNull()
        expect(pill.querySelector('svg')).toBeNull()
        expect(lineWords()).toBe('Connecting')
    })

    it('after the quiet time the line says Reconnecting and the picture is grey', async () => {
        computerQuiet.ms = 0
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-connecting')).toBe(true))
        expect(lineWords()).toBe('Reconnecting')
        expect(screen.getByTestId('computer-connecting').getAttribute('data-passing')).toBe('true')
        expect(screen.getByTestId('computer-connecting').querySelector('svg')).toBeNull()
        expect(backdropTone()).toBe('grey')
        expect(screen.getByTestId('computer-not-live').textContent).toBe('Not live')
    })

    it('the card goes when the stream is up', async () => {
        computerQuiet.ms = 0
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-connecting')).toBe(true))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        act(() => latest().fire('connect'))
        expect(hasCard('computer-connecting')).toBe(false)
    })

    it('"Try now" shows after tryNowMs of waiting, not before', async () => {
        computerQuiet.ms = 0
        screenRetry.delaysMs = [0, 5_000]
        screenRetry.everyMs = 5_000
        await live()
        const droppedAt = performance.now()
        act(() => latest().close(1006))
        await waitFor(() => expect(hasCard('computer-connecting')).toBe(true))
        expect(card('computer-connecting').hasButton('Try now')).toBe(false)
        await waitFor(() => expect(card('computer-connecting').hasButton('Try now')).toBe(true))
        expect(performance.now() - droppedAt).toBeGreaterThanOrEqual(115)
    })

    it('"Try now" makes a new try at once, long before the next one is due', async () => {
        computerQuiet.ms = 0
        screenRetry.delaysMs = [0, 5_000]
        screenRetry.everyMs = 5_000
        await live()
        act(() => latest().close(1006))
        await waitFor(() => expect(FakeRfb.all.length).toBe(2))
        // the second try fails too: the next one is 5 s away
        act(() => latest().close(1006))
        await waitFor(() => expect(card('computer-connecting').hasButton('Try now')).toBe(true))
        expect(api.ticket).toHaveBeenCalledTimes(2)
        fireEvent.click(card('computer-connecting').button('Try now'))
        await waitFor(() => expect(FakeRfb.all.length).toBe(3))
        expect(api.ticket).toHaveBeenCalledTimes(3)
        act(() => latest().fire('connect'))
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('the first connect has no "Try now": nothing dropped', async () => {
        computerQuiet.ms = 0
        computerQuiet.tryNowMs = 30
        render(tab())
        await waitFor(() => expect(hasCard('computer-connecting')).toBe(true))
        await wait(80)
        expect(card('computer-connecting').hasButton('Try now')).toBe(false)
    })
})

describe('RN2-B: one stream for the tab and the small window', () => {
    const onOpen = mock(() => {})
    const Both: React.FC<{ tabVisible: boolean; mini?: boolean }> = ({
        tabVisible,
        mini = true,
    }) => (
        <ComputerStreamProvider sessionId="s1" machineStatus="ready">
            <div>
                {mini && (
                    <ComputerMiniWindow
                        sessionId="s1"
                        machineStatus="ready"
                        lastStep={null}
                        tab="changes"
                        onOpen={onOpen}
                    />
                )}
                <DesktopWorkspace sessionId="s1" machineStatus="ready" isVisible={tabVisible} />
            </div>
        </ComputerStreamProvider>
    )
    const bothLive = async () => {
        const view = render(<Both tabVisible={false} />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        act(() => latest().fire('connect'))
        return view
    }

    beforeEach(() => {
        screenLinger.ms = 5_000
        screenLinger.tabMs = 5_000
    })

    it('the hidden tab and the small window take exactly one ticket and one RFB', async () => {
        await bothLive()
        await wait(40)
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(api.state).toHaveBeenCalledTimes(1)
        expect(FakeRfb.all.length).toBe(1)
        expect(vncHosts().length).toBe(1)
    })

    it("the noVNC host sits in the small window's slot while the tab is hidden", async () => {
        await bothLive()
        const host = vncHosts()[0]!
        expect(latest().target).toBe(host as HTMLElement)
        expect(screen.getByTestId('computer-mini-window').contains(host)).toBe(true)
        expect(screen.getByTestId('computer-vnc').contains(host)).toBe(false)
        expect(host.querySelectorAll('canvas').length).toBe(1)
    })

    it('the tab becomes visible: the host moves into computer-vnc, still one ticket', async () => {
        const view = await bothLive()
        const host = vncHosts()[0]!
        view.rerender(<Both tabVisible />)
        expect(screen.getByTestId('computer-vnc').contains(host)).toBe(true)
        expect(screen.getByTestId('computer-mini-window').contains(host)).toBe(false)
        await wait(40)
        expect(vncHosts()).toEqual([host])
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(FakeRfb.all.length).toBe(1)
        expect(latest().disconnected).toBe(false)
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('the small window goes as the tab shows (as in the workspace): the same stream', async () => {
        const view = await bothLive()
        const host = vncHosts()[0]!
        view.rerender(<Both tabVisible mini={false} />)
        expect(screen.queryByTestId('computer-mini-window')).toBeNull()
        expect(screen.getByTestId('computer-vnc').contains(host)).toBe(true)
        await wait(40)
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(FakeRfb.all.length).toBe(1)
        expect(latest().disconnected).toBe(false)
    })

    it('back to another tab: the host returns to the small window, no new ticket', async () => {
        const view = await bothLive()
        const host = vncHosts()[0]!
        view.rerender(<Both tabVisible mini={false} />)
        view.rerender(<Both tabVisible={false} />)
        expect(screen.getByTestId('computer-mini-window').contains(host)).toBe(true)
        await wait(40)
        expect(api.ticket).toHaveBeenCalledTimes(1)
        expect(FakeRfb.all.length).toBe(1)
        expect(latest().disconnected).toBe(false)
    })

    it('TK1-B: the stream only watches: view only, and it takes no focus', async () => {
        await bothLive()
        expect(latest().viewOnly).toBe(true)
        expect(latest().focusOnClick).toBe(false)
    })

    it('IN2-D: the stream opens with the page, before the tab or the small window shows', async () => {
        render(<Both tabVisible={false} mini={false} />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(api.state).toHaveBeenCalledTimes(1)
        expect(api.ticket).toHaveBeenCalledTimes(1)
    })

    it('IN2-D: with nothing on screen it lingers as a view would, then closes', async () => {
        screenLinger.tabMs = 60
        render(<Both tabVisible={false} mini={false} />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        act(() => latest().fire('connect'))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        expect(api.ticket).toHaveBeenCalledTimes(1)
    })

    it('IN2-D: the page never starts or wakes the screen; an off screen opens no stream', async () => {
        api.state.mockResolvedValue({ status: 'off' })
        render(<Both tabVisible={false} mini={false} />)
        await wait(60)
        expect(api.state).toHaveBeenCalledTimes(1)
        expect(api.start).toHaveBeenCalledTimes(0)
        expect(api.ticket).toHaveBeenCalledTimes(0)
    })
})

describe('SP2: the steps are read once, new ones come from the pointer', () => {
    it('getBrowserSteps is called once when the tab shows, for up to 300 steps', async () => {
        api.steps.mockResolvedValue(savedSteps(['Opened /', 'Clicked Import']))
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 2'))
        await wait(30)
        expect(api.steps).toHaveBeenCalledTimes(1)
        expect(api.steps.mock.calls[0]).toEqual(['s1', 300])
    })

    it('a hidden tab does not read the steps; it reads them once when it shows', async () => {
        api.steps.mockResolvedValue(savedSteps(['Opened /']))
        const view = render(tab({ isVisible: false }))
        await wait(40)
        expect(api.steps).toHaveBeenCalledTimes(0)
        view.rerender(tab({ isVisible: true }))
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 1'))
        expect(api.steps).toHaveBeenCalledTimes(1)
    })

    it('a new step in the pointer appends a step, with no second call', async () => {
        api.steps.mockResolvedValue(savedSteps(['Opened /', 'Clicked Import']))
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 2'))
        pushStep(`ctn${stepRun}-new1`, 'Typed a name', 10)
        expect(stepsButton().textContent).toBe('Steps 3')
        pushStep(`ctn${stepRun}-new2`, 'Clicked Save', 11)
        expect(stepsButton().textContent).toBe('Steps 4')
        await wait(30)
        expect(api.steps).toHaveBeenCalledTimes(1)
    })

    it('the first step of a session shows the Steps button', async () => {
        await live()
        expect(screen.queryByTestId('computer-steps-button')).toBeNull()
        pushStep(`ctn-first-${++stepRun}`, 'Opened /', 1)
        expect(stepsButton().textContent).toBe('Steps 1')
    })

    it('a step the list already has is not there twice', async () => {
        const saved = savedSteps(['Opened /', 'Clicked Import'])
        api.steps.mockResolvedValue(saved)
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 2'))
        pushStep(saved[1]!.id, 'Clicked Import', 2)
        expect(stepsButton().textContent).toBe('Steps 2')
    })

    it('the pushed step is the last picture of the row, with its place and words', async () => {
        await liveWithSteps(['Opened /', 'Clicked Import'])
        pushStep(`ctn${stepRun}-new`, 'Typed a name', 10)
        const pictures = within(screen.getByTestId('browser-steps')).getAllByRole('button')
        expect(pictures.map((button) => button.textContent)).toEqual([
            '1 Opened /',
            '2 Clicked Import',
            '3 Typed a name',
        ])
    })

    it('the line under the live screen says the newest step', async () => {
        await live()
        expect(lineWords()).toBe('Ready')
        pushStep(`ctn-line-${++stepRun}`, 'Clicking Import', 5)
        expect(lineWords()).toBe('Clicking Import')
    })
})

describe('ST4-B: steps with the same words share one picture', () => {
    it('three steps in a row with the same label are one picture button with ×3', async () => {
        await liveWithSteps(['Clicked Next', 'Clicked Next', 'Clicked Next'])
        expect(stepsButton().textContent).toBe('Steps 3')
        const pictures = within(screen.getByTestId('browser-steps')).getAllByRole('button')
        expect(pictures.length).toBe(1)
        expect(pictures[0]!.textContent).toBe('3 Clicked Next ×3')
    })

    it('other words between them start a new picture', async () => {
        await liveWithSteps(['Clicked Next', 'Clicked Next', 'Typed a name', 'Clicked Next'])
        const pictures = within(screen.getByTestId('browser-steps')).getAllByRole('button')
        expect(pictures.map((button) => button.textContent)).toEqual([
            '2 Clicked Next ×2',
            '3 Typed a name',
            '4 Clicked Next',
        ])
    })

    it('a pushed step with the same words joins the last picture', async () => {
        await liveWithSteps(['Opened /', 'Clicked Next', 'Clicked Next'])
        pushStep(`ctn${stepRun}-more`, 'Clicked Next', 10)
        const pictures = within(screen.getByTestId('browser-steps')).getAllByRole('button')
        expect(pictures.map((button) => button.textContent)).toEqual([
            '1 Opened /',
            '4 Clicked Next ×3',
        ])
    })

    it('one picture is read for the group: the one of its last step', async () => {
        await liveWithSteps(['Clicked Next', 'Clicked Next', 'Clicked Next'])
        const last = `ctn${stepRun}-3`
        await waitFor(() =>
            expect(
                screen.getByTestId('browser-steps').querySelector('img')?.getAttribute('src')
            ).toBe(`data:image/jpeg;base64,${last}`)
        )
        expect(api.stepPicture.mock.calls.map((call) => call[1])).toEqual([last])
    })

    it('the slider still moves through every step of a group', async () => {
        await liveWithSteps(['Clicked Next', 'Clicked Next', 'Clicked Next'])
        expect([slider().min, slider().max]).toEqual(['0', '2'])
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('2 / 3 · Clicked Next'))
    })
})

describe('ST2-G: the slider in the line under the screen', () => {
    const LABELS = ['Opened /', 'Clicked Import', 'Typed a name']

    it('Steps shows computer-scrub and computer-step-place in place of the words', async () => {
        await liveWithSteps(LABELS)
        const line = screen.getByTestId('computer-line')
        expect(within(line).getByTestId('computer-scrub')).toBeDefined()
        expect(within(line).getByTestId('computer-step-place').textContent).toBe(
            '3 / 3 · Typed a name'
        )
        expect(screen.queryByTestId('computer-now')).toBeNull()
        expect(stepsButton().getAttribute('aria-expanded')).toBe('true')
        expect(screen.getByTestId('browser-steps')).toBeDefined()
    })

    it('the steps are closed until the button is clicked; a second click closes them', async () => {
        api.steps.mockResolvedValue(savedSteps(LABELS))
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 3'))
        expect(screen.queryByTestId('computer-scrub')).toBeNull()
        expect(stepsButton().getAttribute('aria-expanded')).toBe('false')
        fireEvent.click(stepsButton())
        expect(screen.getByTestId('computer-scrub')).toBeDefined()
        fireEvent.click(stepsButton())
        expect(screen.queryByTestId('computer-scrub')).toBeNull()
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(screen.getByTestId('computer-now')).toBeDefined()
    })

    it('live: the handle is at the end, Next step is off, the screen is live', async () => {
        await liveWithSteps(LABELS)
        expect([slider().min, slider().max, slider().value]).toEqual(['0', '2', '2'])
        expect(nextStep().disabled).toBe(true)
        expect(stepBefore().disabled).toBe(false)
        expect(screen.getByTestId('computer-live')).toBeDefined()
    })

    it('"Step before" opens the step before: its place, its words and its picture', async () => {
        await liveWithSteps(LABELS)
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('2 / 3 · Clicked Import'))
        expect(slider().value).toBe('1')
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,ctn${stepRun}-2`
            )
        )
        // the live stream is hidden behind the step
        expect(screen.getByTestId('computer-vnc').className).toContain('invisible')
        expect(screen.queryByTestId('computer-live')).toBeNull()
    })

    it('"Step before" twice reaches the first step, where it is off', async () => {
        await liveWithSteps(LABELS)
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('2 / 3 · Clicked Import'))
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('1 / 3 · Opened /'))
        expect(stepBefore().disabled).toBe(true)
        expect(nextStep().disabled).toBe(false)
    })

    it('S1-A: steps with no picture are left out, and the way back goes to step 1', async () => {
        const all = savedSteps(['Opened /', 'Waited', 'Clicked Import', 'Checked', 'Typed', 'Done'])
        api.steps.mockResolvedValue(
            all.map((step, index) => ({ ...step, hasPicture: index !== 1 && index !== 3 }))
        )
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 4'))
        fireEvent.click(stepsButton())
        for (const place of ['3 / 4 · Typed', '2 / 4 · Clicked Import', '1 / 4 · Opened /']) {
            fireEvent.click(stepBefore())
            await waitFor(() => expect(stepPlace()).toBe(place))
            // the answer of the picture does not move it
            await wait(10)
            expect(stepPlace()).toBe(place)
        }
        expect(stepBefore().disabled).toBe(true)
        // a wait the agent does now is no step to look at either
        act(() =>
            lib.updateComputerScreen('s1', {
                pointer: {
                    stepId: 'now-wait',
                    action: 'wait',
                    label: 'Waited 2 s',
                    at: 99,
                    hasPicture: false,
                },
            })
        )
        expect(stepPlace()).toBe('1 / 4 · Opened /')
    })

    it('S1-A: a picture that can not be read says so, and the step stays open', async () => {
        const missing = `ctn${stepRun + 1}-1`
        api.stepPicture.mockImplementation(async (_sessionId: string, stepId: string) =>
            stepId === missing ? null : `data:image/jpeg;base64,${stepId}`
        )
        await liveWithSteps(LABELS)
        fireEvent.click(stepBefore())
        await waitFor(() => expect(screen.getByTestId('desktop-screenshot-image')).toBeDefined())
        expect(screen.queryByText('No picture for this step')).toBeNull()
        fireEvent.click(stepBefore())
        await waitFor(() => expect(screen.getByText('No picture for this step')).toBeDefined())
        expect(stepPlace()).toBe('1 / 3 · Opened /')
        expect(screen.queryByTestId('computer-live')).toBeNull()
        // the picture of the step before is not passed off as this one
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        // on to a step that has one: the words go
        fireEvent.click(nextStep())
        await waitFor(() => expect(screen.queryByText('No picture for this step')).toBeNull())
        expect(stepPlace()).toBe('2 / 3 · Clicked Import')
    })

    it('"Next step" past the end goes back to live', async () => {
        await liveWithSteps(LABELS)
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('2 / 3 · Clicked Import'))
        fireEvent.click(nextStep())
        await waitFor(() => expect(screen.getByTestId('computer-live')).toBeDefined())
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        expect(screen.getByTestId('computer-vnc').className).not.toContain('invisible')
        expect(nextStep().disabled).toBe(true)
    })

    it('changing the range input picks that step', async () => {
        await liveWithSteps(LABELS)
        fireEvent.change(slider(), { target: { value: '0' } })
        await waitFor(() => expect(stepPlace()).toBe('1 / 3 · Opened /'))
        expect(screen.queryByTestId('computer-live')).toBeNull()
        fireEvent.change(slider(), { target: { value: '1' } })
        await waitFor(() => expect(stepPlace()).toBe('2 / 3 · Clicked Import'))
    })

    it('the end of the range input is live', async () => {
        await liveWithSteps(LABELS)
        fireEvent.change(slider(), { target: { value: '0' } })
        await waitFor(() => expect(stepPlace()).toBe('1 / 3 · Opened /'))
        fireEvent.change(slider(), { target: { value: '2' } })
        await waitFor(() => expect(screen.getByTestId('computer-live')).toBeDefined())
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
    })

    it('a step with no words shows its action', async () => {
        stepRun += 1
        api.steps.mockResolvedValue([
            { id: `ctn${stepRun}-1`, action: 'navigate', label: '', url: '', title: '', at: 1 },
            { id: `ctn${stepRun}-2`, action: 'left_click', label: '', url: '', title: '', at: 2 },
        ])
        await live()
        await waitFor(() => expect(stepsButton().textContent).toBe('Steps 2'))
        fireEvent.click(stepsButton())
        expect(stepPlace()).toBe('2 / 2 · left_click')
        fireEvent.click(stepBefore())
        await waitFor(() => expect(stepPlace()).toBe('1 / 2 · navigate'))
    })
})

describe('ST3-B: the way back to live', () => {
    const LABELS = ['Opened /', 'Clicked Import', 'Typed a name']
    const backLive = () => screen.getByTestId('computer-back-live')
    const openFirstStep = async () => {
        await liveWithSteps(LABELS)
        fireEvent.change(slider(), { target: { value: '0' } })
        await waitFor(() => expect(stepPlace()).toBe('1 / 3 · Opened /'))
    }

    it('while a step is open the button reads "Back to live"; live has no such button', async () => {
        await liveWithSteps(LABELS)
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        fireEvent.click(stepBefore())
        await waitFor(() => expect(backLive().textContent).toBe('Back to live'))
    })

    it('two more steps arrive: "Back to live · 2 new"', async () => {
        await openFirstStep()
        pushStep(`ctn${stepRun}-new1`, 'Clicked Save', 20)
        expect(backLive().textContent).toBe('Back to live · 1 new')
        pushStep(`ctn${stepRun}-new2`, 'Clicked Close', 21)
        expect(backLive().textContent).toBe('Back to live · 2 new')
        // the place stays on the step you look at; the count grows
        expect(stepPlace()).toBe('1 / 5 · Opened /')
    })

    it('another step picked keeps the count since the look back began', async () => {
        await openFirstStep()
        pushStep(`ctn${stepRun}-new1`, 'Clicked Save', 20)
        pushStep(`ctn${stepRun}-new2`, 'Clicked Close', 21)
        fireEvent.click(nextStep())
        await waitFor(() => expect(stepPlace()).toBe('2 / 5 · Clicked Import'))
        expect(backLive().textContent).toBe('Back to live · 2 new')
    })

    it('a click on it goes live and keeps the steps open', async () => {
        await openFirstStep()
        fireEvent.click(backLive())
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        expect(screen.getByTestId('computer-live').textContent).toBe('Live')
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(screen.getByTestId('computer-scrub')).toBeDefined()
    })

    it('a new look back starts its own count', async () => {
        await openFirstStep()
        pushStep(`ctn${stepRun}-new1`, 'Clicked Save', 20)
        expect(backLive().textContent).toBe('Back to live · 1 new')
        fireEvent.click(backLive())
        fireEvent.click(stepBefore())
        await waitFor(() => expect(backLive().textContent).toBe('Back to live'))
    })

    it('Esc goes live too, and closes the steps', async () => {
        await openFirstStep()
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(screen.queryByTestId('computer-scrub')).toBeNull()
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(stepsButton().getAttribute('aria-expanded')).toBe('false')
    })

    it('a click on Steps while a step is open closes the steps and goes live', async () => {
        await openFirstStep()
        fireEvent.click(stepsButton())
        expect(screen.queryByTestId('computer-back-live')).toBeNull()
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(screen.getByTestId('computer-live')).toBeDefined()
        expect(lineWords()).toBe('Ready')
    })
})

describe('the state cards', () => {
    it('paused: "Paused", "Files and logins are kept."', async () => {
        render(tab({ machineStatus: 'paused' }))
        await waitFor(() => expect(card('desktop-paused').title).toBe('Paused'))
        expect(card('desktop-paused').lines).toEqual(['Files and logins are kept.'])
        expect(lineWords()).toBe('Paused')
        expect(api.ticket).toHaveBeenCalledTimes(0)
    })

    it('paused: Resume wakes the computer', async () => {
        render(tab({ machineStatus: 'paused' }))
        await wait(20)
        // a page load on a paused computer wakes nothing
        expect(api.resume).toHaveBeenCalledTimes(0)
        fireEvent.click(card('desktop-paused').button('Resume'))
        await waitFor(() => expect(api.resume.mock.calls[0]).toEqual(['s1']))
        expect(api.machineStart).toHaveBeenCalledTimes(0)
        expect(card('computer-waking').title).toBe('Waking the computer')
    })

    it('no machine: "No computer yet", no grey line', async () => {
        render(tab({ machineStatus: 'none' }))
        await waitFor(() => expect(card('computer-none').title).toBe('No computer yet'))
        expect(card('computer-none').lines).toEqual([])
        // A12: the words show once, on the card
        expect(lineWords()).toBe('')
        expect(hasCard('computer-ended')).toBe(false)
    })

    it('no machine: Start computer starts one', async () => {
        render(tab({ machineStatus: 'none' }))
        await wait(20)
        expect(api.machineStart).toHaveBeenCalledTimes(0)
        fireEvent.click(card('computer-none').button('Start computer'))
        await waitFor(() => expect(api.machineStart.mock.calls[0]).toEqual(['s1']))
        expect(api.resume).toHaveBeenCalledTimes(0)
        expect(screen.getByTestId('desktop-starting')).toBeDefined()
    })

    it('ended: "Computer stopped", "The session ended."', async () => {
        const view = render(tab({ machineStatus: 'paused' }))
        view.rerender(tab({ machineStatus: 'none' }))
        await waitFor(() => expect(card('computer-ended').title).toBe('Computer stopped'))
        expect(card('computer-ended').lines).toEqual(['The session ended.'])
        expect(lineWords()).toBe('Computer stopped')
        expect(hasCard('computer-none')).toBe(false)
    })

    it('ended: Start computer starts one', async () => {
        const view = render(tab({ machineStatus: 'paused' }))
        view.rerender(tab({ machineStatus: 'none' }))
        fireEvent.click(card('computer-ended').button('Start computer'))
        await waitFor(() => expect(api.machineStart.mock.calls[0]).toEqual(['s1']))
        expect(api.resume).toHaveBeenCalledTimes(0)
    })

    it('ended: a session with a last picture had a computer', async () => {
        lib.updateComputerScreen('s1', { lastPicture: 'data:image/jpeg;base64,last' })
        render(tab({ machineStatus: 'none' }))
        await waitFor(() => expect(card('computer-ended').title).toBe('Computer stopped'))
        expect(screen.getByTestId('computer-cover-picture').getAttribute('src')).toBe(
            'data:image/jpeg;base64,last'
        )
    })

    it('ended: a session with saved steps had a computer', async () => {
        api.steps.mockResolvedValue(savedSteps(['Opened /']))
        render(tab({ machineStatus: 'none' }))
        await waitFor(() => expect(card('computer-ended').title).toBe('Computer stopped'))
    })

    it('AS1-B: screen off: "Computer is off", "It starts when December needs it", nothing starts by itself', async () => {
        await live()
        act(() => lib.updateComputerScreen('s1', { status: 'off' }))
        expect(card('computer-off').title).toBe('Computer is off')
        expect(card('computer-off').lines).toEqual(['It starts when December needs it'])
        expect(lineWords()).toBe('Computer is off')
        expect(screen.getByTestId('computer-screen').getAttribute('data-view')).toBe('off')
        await wait(30)
        expect(api.start).toHaveBeenCalledTimes(0)
    })

    it('AS1-B: an off screen when the tab opens is not started either', async () => {
        api.state.mockResolvedValue({ status: 'off' })
        render(tab())
        await waitFor(() => expect(card('computer-off').title).toBe('Computer is off'))
        await wait(30)
        expect(api.start).toHaveBeenCalledTimes(0)
    })

    it('screen off: Start starts the screen', async () => {
        await live()
        act(() => lib.updateComputerScreen('s1', { status: 'off' }))
        fireEvent.click(card('computer-off').button('Resume'))
        await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1))
        expect(api.start.mock.calls[0]![0]).toBe('s1')
        expect(api.machineStart).toHaveBeenCalledTimes(0)
        await waitFor(() => expect(lib.getComputerScreen('s1').status).toBe('starting'))
    })

    it('the cards are on the screen box, one at a time', async () => {
        render(tab({ machineStatus: 'paused' }))
        await waitFor(() => expect(hasCard('desktop-paused')).toBe(true))
        const frame = screen.getByTestId('computer-screen')
        expect(frame.contains(screen.getByTestId('desktop-paused'))).toBe(true)
        expect(frame.querySelectorAll('[role="status"].computer-card-in').length).toBe(1)
        // D1: no drawing in the Computer tab
        expect(frame.querySelector('svg[data-art]')).toBeNull()
    })
})

describe('AS1-B: a sleeping screen waits for Wake', () => {
    it('GET /screen says sleeping: "Asleep", "No step for 10 min", Wake; nothing wakes it by itself', async () => {
        api.state.mockResolvedValue({ status: 'sleeping' })
        render(tab())
        await waitFor(() => expect(card('desktop-sleeping').title).toBe('Asleep'))
        expect(card('desktop-sleeping').lines).toEqual(['No step for 10 min'])
        expect(card('desktop-sleeping').hasButton('Resume')).toBe(true)
        expect(lineWords()).toBe('Asleep')
        await wait(40)
        expect(api.start).toHaveBeenCalledTimes(0)
        expect(api.ticket).toHaveBeenCalledTimes(0)
    })

    it('a live screen that goes to sleep while the tab shows is not woken', async () => {
        await live()
        act(() => lib.updateComputerScreen('s1', { status: 'sleeping' }))
        await waitFor(() => expect(latest().disconnected).toBe(true))
        await wait(30)
        expect(api.start).toHaveBeenCalledTimes(0)
        expect(card('desktop-sleeping').title).toBe('Asleep')
    })

    it('Wake that answers live opens the stream', async () => {
        api.state.mockResolvedValue({ status: 'sleeping' })
        api.start.mockResolvedValue({ status: 'live' })
        render(tab())
        await waitFor(() => expect(card('desktop-sleeping').hasButton('Resume')).toBe(true))
        fireEvent.click(card('desktop-sleeping').button('Resume'))
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        expect(api.start).toHaveBeenCalledTimes(1)
        expect(hasCard('desktop-sleeping')).toBe(false)
    })

    it('a Wake that fails says why, and Wake tries again', async () => {
        api.state.mockResolvedValue({ status: 'sleeping' })
        api.start.mockRejectedValue(new Error('The worker is busy'))
        render(tab())
        await waitFor(() => expect(card('desktop-sleeping').hasButton('Resume')).toBe(true))
        fireEvent.click(card('desktop-sleeping').button('Resume'))
        await waitFor(() =>
            expect(card('desktop-sleeping').lines).toEqual([
                'No step for 10 min',
                'The worker is busy',
            ])
        )
        // no second wake by itself
        await wait(40)
        expect(api.start).toHaveBeenCalledTimes(1)
        api.start.mockResolvedValue({ status: 'live' })
        fireEvent.click(card('desktop-sleeping').button('Resume'))
        await waitFor(() => expect(api.start).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
    })

    it('a paused computer is not woken by a sleeping screen', async () => {
        lib.updateComputerScreen('s1', { status: 'sleeping' })
        render(tab({ machineStatus: 'paused' }))
        await wait(40)
        expect(api.start).toHaveBeenCalledTimes(0)
        expect(api.resume).toHaveBeenCalledTimes(0)
    })
})

describe('ZM1-C + ZM2-B + SP5-B: the screen takes the size of the tab', () => {
    it('one size is sent about 1 s after the tab opens, 1280 wide at most', async () => {
        setStage(1400, 900)
        await live()
        const connectedAt = performance.now()
        await wait(500)
        expect(api.setSize).toHaveBeenCalledTimes(0)
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        expect(performance.now() - connectedAt).toBeGreaterThanOrEqual(950)
        const [sessionId, size] = api.setSize.mock.calls[0]!
        expect(sessionId).toBe('s1')
        expect(size.width).toBeLessThanOrEqual(lib.SCREEN_TAB_MAX_WIDTH)
        expect(size).toEqual({ width: 1280, height: 816 })
    }, 8_000)

    it('one size is sent about 1 s after a hidden tab becomes visible', async () => {
        setStage(1400, 900)
        const view = render(tab({ isVisible: false }))
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(0)
        // IN2-D: the stream the page opened has closed by now (its linger is short here)
        const before = FakeRfb.all.length
        view.rerender(tab({ isVisible: true }))
        await waitFor(() => expect(FakeRfb.all.length).toBe(before + 1))
        act(() => latest().fire('connect'))
        const shownAt = performance.now()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        expect(performance.now() - shownAt).toBeGreaterThanOrEqual(950)
        expect(api.setSize.mock.calls[0]![1]).toEqual({ width: 1280, height: 816 })
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(1)
    }, 10_000)

    it('a stage that changes size sends nothing while it changes, then its size once', async () => {
        setStage(1400, 900)
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        // a divider drag: the picture only scales
        resizeStage(1200, 900)
        await wait(300)
        resizeStage(1100, 700)
        await wait(700)
        expect(api.setSize).toHaveBeenCalledTimes(1)
        // 1 s after it stops: the new size, once
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(2), { timeout: 2_000 })
        expect(api.setSize.mock.calls[1]![1]).toEqual({ width: 1096, height: 696 })
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(2)
    }, 10_000)

    it('the size sent is the one of the stage when the wait ends', async () => {
        setStage(1400, 900)
        await live()
        await wait(300)
        resizeStage(1100, 900)
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        expect(api.setSize.mock.calls[0]![1]).toEqual({ width: 1096, height: 896 })
    }, 8_000)

    it('a stage of the size of the screen sends nothing', async () => {
        setStage(1030, 772)
        await live()
        // 1024 x 768 wanted, 1024 x 768 now
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(0)
        // 1040 x 784: 16 px away, inside the slack
        resizeStage(1040, 784)
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(0)
    }, 8_000)

    it('nothing is sent before the stream is up', async () => {
        setStage(1400, 900)
        render(tab())
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        await wait(1_200)
        expect(api.setSize).toHaveBeenCalledTimes(0)
    }, 8_000)

    it("the size the server answers is kept as the tab's", async () => {
        setStage(1400, 900)
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        await waitFor(() =>
            expect(lib.getComputerScreen('s1').size).toEqual({ width: 1280, height: 816 })
        )
    })

    // #681: a size the server did not take left the screen in the wrong shape (black bars)
    it('a size the server did not take is sent again, and the answer is kept', async () => {
        setStage(1400, 900)
        api.setSize.mockRejectedValueOnce(
            new ApiError('Could not change the screen size. Try again.', 502)
        )
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(2), { timeout: 3_000 })
        expect(api.setSize.mock.calls[1]![1]).toEqual({ width: 1280, height: 816 })
        await waitFor(() =>
            expect(lib.getComputerScreen('s1').size).toEqual({ width: 1280, height: 816 })
        )
        // the server took it: nothing more is sent
        await wait(200)
        expect(api.setSize).toHaveBeenCalledTimes(2)
    }, 8_000)

    it('a size the server never takes is sent three times, then no more', async () => {
        setStage(1400, 900)
        api.setSize.mockRejectedValue(new ApiError('The screen is off.', 409))
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(3), { timeout: 3_000 })
        await wait(300)
        expect(api.setSize).toHaveBeenCalledTimes(3)
    }, 8_000)

    it('a size that is outside the limits of the server is not sent again', async () => {
        setStage(1400, 900)
        api.setSize.mockRejectedValue(new ApiError('Width 800-1600 and height 500-1200', 400))
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        await wait(300)
        expect(api.setSize).toHaveBeenCalledTimes(1)
    }, 8_000)

    it('a stage that changes while a refused size waits sends only its new size', async () => {
        screenFitRetry.waitsMs = [600, 600]
        setStage(1400, 900)
        api.setSize.mockRejectedValueOnce(new ApiError('Bad gateway', 502))
        await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        resizeStage(1100, 900)
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(2), { timeout: 2_000 })
        expect(api.setSize.mock.calls[1]![1]).toEqual({ width: 1096, height: 896 })
        await wait(800)
        expect(api.setSize).toHaveBeenCalledTimes(2)
    }, 10_000)

    it('a tab that was fitted, hidden and shown again at another size is fitted once more', async () => {
        setStage(1400, 900)
        const view = await live()
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(1), { timeout: 2_000 })
        view.rerender(tab({ isVisible: false }))
        resizeStage(1100, 900)
        view.rerender(tab({ isVisible: true }))
        await waitFor(() => expect(api.setSize).toHaveBeenCalledTimes(2), { timeout: 2_000 })
        expect(api.setSize.mock.calls[1]![1]).toEqual({ width: 1096, height: 896 })
    }, 10_000)
})

describe('tabScreenSize (SZ1-C, ZM1-C, SP5-B)', () => {
    const { tabScreenSize } = lib

    it('the widest screen the tab asks for is 1280', () => {
        expect(lib.SCREEN_TAB_MAX_WIDTH).toBe(1280)
    })

    it('no stage size: null', () => {
        expect(tabScreenSize({ width: 0, height: 0 })).toBeNull()
        expect(tabScreenSize({ width: 800, height: 0 })).toBeNull()
        expect(tabScreenSize({ width: 0, height: 600 })).toBeNull()
        expect(tabScreenSize({ width: -5, height: 600 })).toBeNull()
    })

    it('a wide stage is 1280 wide at most by default', () => {
        expect(tabScreenSize({ width: 1400, height: 900 })).toEqual({ width: 1280, height: 816 })
        expect(tabScreenSize({ width: 2400, height: 1200 })!.width).toBe(1280)
    })

    it('tabScreenSize(stage, 1600) gives up to 1600', () => {
        expect(tabScreenSize({ width: 1500, height: 900 }, 1600)).toEqual({
            width: 1496,
            height: 896,
        })
        expect(tabScreenSize({ width: 1800, height: 1000 }, 1600)).toEqual({
            width: 1600,
            height: 888,
        })
        expect(tabScreenSize({ width: 3000, height: 1500 }, 1600)!.width).toBe(1600)
    })

    it("a `widest` over the server's limit is still 1600", () => {
        expect(tabScreenSize({ width: 3000, height: 1500 }, 4000)!.width).toBe(1600)
    })

    it('a `widest` under 800 is still 800', () => {
        expect(tabScreenSize({ width: 3000, height: 1500 }, 500)!.width).toBe(800)
    })

    it("ZM1-C: a stage of 800 x 504 or more is the screen's size, nothing to scale", () => {
        expect(tabScreenSize({ width: 800, height: 504 })).toEqual({ width: 800, height: 504 })
        expect(tabScreenSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 })
        expect(tabScreenSize({ width: 1000, height: 700 })).toEqual({ width: 1000, height: 696 })
    })

    it('a stage under 800 wide is 800 wide, the height from its shape', () => {
        expect(tabScreenSize({ width: 500, height: 500 })).toEqual({ width: 800, height: 800 })
        expect(tabScreenSize({ width: 640, height: 480 })).toEqual({ width: 800, height: 600 })
    })

    it('the width and the height are rounded down to 8', () => {
        const size = tabScreenSize({ width: 1103, height: 903 })!
        expect(size).toEqual({ width: 1096, height: 896 })
        expect(size.width % 8).toBe(0)
        expect(size.height % 8).toBe(0)
    })

    it('the height stays inside 504..1200 (the first multiple of 8 from 500 up)', () => {
        expect(tabScreenSize({ width: 2000, height: 400 })!.height).toBe(504)
        expect(tabScreenSize({ width: 600, height: 2000 })!.height).toBe(1200)
    })
})

describe('MN2-B: the ⋯ menu', () => {
    it('has the row "Restart" and no "Zoom" (ZM3-B); its own rows are one level down', async () => {
        await live()
        openMenu()
        expect(menuRows()).not.toContain('Zoom')
        expect(menuRows()).toContain('Restart')
        // TK1-B: nothing for a user at the keys
        expect(menuRows()).not.toContain('Screen size')
        for (const name of ['Fit', '100%', 'Restart Chrome', 'Restart screen']) {
            expect(menuRows()).not.toContain(name)
        }
        expect(menuRows().length).toBeLessThanOrEqual(10)
    })

    it('ZM3-B: the stream always scales to fit its box', async () => {
        await live()
        expect(latest().scaleViewport).toBe(true)
        expect(screen.getByTestId('computer-screen').style.width).toBe('800px')
    })

    it('"Restart" opens "Restart Chrome" and "Restart screen"', async () => {
        await live()
        openMenu()
        fireEvent.click(menuRow('Restart'))
        expect(menuRows()).toEqual(['Restart', 'Restart Chrome', 'Restart screen'])
    })

    it('the name of a level is the way back to the main list', async () => {
        await live()
        openMenu()
        const main = menuRows()
        fireEvent.click(menuRow('Restart'))
        fireEvent.click(menuRow('Restart'))
        expect(menuRows()).toEqual(main)
    })

    it('a menu opened again starts at the main list', async () => {
        await live()
        openMenu()
        fireEvent.click(menuRow('Restart'))
        openMenu()
        expect(screen.queryByRole('menu')).toBeNull()
        openMenu()
        expect(menuRows()).toContain('Restart')
    })

    it('"Restart Chrome" calls the restart of chromium', async () => {
        await live()
        openMenu()
        fireEvent.click(menuRow('Restart'))
        fireEvent.click(menuRow('Restart Chrome'))
        await waitFor(() => expect(api.restart.mock.calls[0]).toEqual(['s1', 'chromium']))
        expect(screen.queryByRole('menu')).toBeNull()
        expect(lib.getComputerScreen('s1').status).toBe('live')
    })

    it('"Restart screen" says starting at once and calls the restart of the screen', async () => {
        await live()
        openMenu()
        fireEvent.click(menuRow('Restart'))
        fireEvent.click(menuRow('Restart screen'))
        expect(lib.getComputerScreen('s1').status).toBe('starting')
        await waitFor(() => expect(api.restart.mock.calls[0]).toEqual(['s1', 'screen']))
    })

    it('a screen that is not connected has no Zoom either', async () => {
        render(tab())
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        openMenu()
        expect(menuRows()).not.toContain('Zoom')
    })

    describe('with an app on port 3000', () => {
        const APP_URL = 'https://session-abc-3000.preview.example.test/'
        const liveWithApp = async () => {
            api.ports.mockResolvedValue({
                port: 3000,
                ports: [3000],
                previewUrl: APP_URL,
            })
            await live()
            await waitFor(() => expect(useAppStore.getState().previewPorts?.port).toBe(3000))
            openMenu()
            await waitFor(() => expect(menuRow('Open app :3000')).toBeDefined())
        }

        it('"Open app :3000" is the first row; its three ways are one level down', async () => {
            await liveWithApp()
            expect(menuRows()[0]).toBe('Open app :3000')
            expect(menuRows()).not.toContain('On the computer')
            expect(menuRows()).not.toContain('Open :3000 in your browser')
            expect(menuRows()).not.toContain('Copy link')
        })

        it('"Open app :3000" opens "On the computer", "Open :3000 in your browser", "Copy link"', async () => {
            await liveWithApp()
            fireEvent.click(menuRow('Open app :3000'))
            expect(menuRows()).toEqual([
                'Open app :3000',
                'On the computer',
                'Open :3000 in your browser',
                'Copy link',
            ])
            expect(api.openPort).toHaveBeenCalledTimes(0)
        })

        it('"On the computer" opens the port in the computer\'s Chromium', async () => {
            await liveWithApp()
            fireEvent.click(menuRow('Open app :3000'))
            fireEvent.click(menuRow('On the computer'))
            await waitFor(() => expect(api.openPort.mock.calls[0]).toEqual(['s1', 3000]))
            expect(screen.queryByRole('menu')).toBeNull()
        })

        it('"Open :3000 in your browser" opens the public link in a new tab', async () => {
            const open = spyOn(window, 'open').mockImplementation(() => null)
            extraSpies.push(open)
            await liveWithApp()
            fireEvent.click(menuRow('Open app :3000'))
            fireEvent.click(menuRow('Open :3000 in your browser'))
            expect(open.mock.calls[0]![0]).toBe(APP_URL)
            expect(api.openPort).toHaveBeenCalledTimes(0)
        })

        it('"Copy link" puts the public link on the clipboard', async () => {
            const writeText = mock(async (_text: string) => {})
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText, readText: async () => '' },
                configurable: true,
            })
            await liveWithApp()
            fireEvent.click(menuRow('Open app :3000'))
            fireEvent.click(menuRow('Copy link'))
            await waitFor(() => expect(writeText.mock.calls[0]![0]).toBe(APP_URL))
        })
    })

    it('with no app port there is no "Open app" row', async () => {
        await live()
        openMenu()
        expect(menuRows().some((row) => row?.startsWith('Open app'))).toBe(false)
    })
})

describe('groupSteps (ST4-B)', () => {
    const step = (id: string, label: string, action = 'left_click') => ({
        id,
        action,
        label,
        url: '',
        title: '',
        at: 1,
    })

    it('no steps: no groups', () => {
        expect(groupSteps([])).toEqual([])
    })

    it('one step is one group of itself', () => {
        const only = step('a', 'Opened /')
        expect(groupSteps([only])).toEqual([{ start: 0, end: 0, step: only, name: 'Opened /' }])
    })

    it('steps with other words are one group each, in order', () => {
        const groups = groupSteps([step('a', 'One'), step('b', 'Two'), step('c', 'Three')])
        expect(groups.map((group) => [group.start, group.end, group.name])).toEqual([
            [0, 0, 'One'],
            [1, 1, 'Two'],
            [2, 2, 'Three'],
        ])
    })

    it('three steps in a row with the same words are one group', () => {
        const groups = groupSteps([step('a', 'Next'), step('b', 'Next'), step('c', 'Next')])
        expect(groups.length).toBe(1)
        expect([groups[0]!.start, groups[0]!.end]).toEqual([0, 2])
    })

    it('the group shows its last step', () => {
        const groups = groupSteps([step('a', 'Next'), step('b', 'Next'), step('c', 'Next')])
        expect(groups[0]!.step.id).toBe('c')
    })

    it('the same words apart from each other are not one group', () => {
        const groups = groupSteps([
            step('a', 'Next'),
            step('b', 'Next'),
            step('c', 'Typed'),
            step('d', 'Next'),
        ])
        expect(groups.map((group) => [group.start, group.end, group.step.id])).toEqual([
            [0, 1, 'b'],
            [2, 2, 'c'],
            [3, 3, 'd'],
        ])
    })

    it('a step with no words is named by its action', () => {
        const groups = groupSteps([
            step('a', '', 'navigate'),
            step('b', '', 'navigate'),
            step('c', '', 'type'),
        ])
        expect(groups.map((group) => [group.name, group.start, group.end])).toEqual([
            ['navigate', 0, 1],
            ['type', 2, 2],
        ])
    })

    it('words that match an action of the step before join its group', () => {
        const groups = groupSteps([step('a', '', 'navigate'), step('b', 'navigate', 'other')])
        expect(groups.length).toBe(1)
    })

    it('the groups cover every step once, with no gap', () => {
        const labels = ['A', 'A', 'B', 'A', 'C', 'C', 'C', 'B']
        const groups = groupSteps(labels.map((label, index) => step(`s${index}`, label)))
        let next = 0
        for (const group of groups) {
            expect(group.start).toBe(next)
            expect(group.end).toBeGreaterThanOrEqual(group.start)
            next = group.end + 1
        }
        expect(next).toBe(labels.length)
    })

    it('does not change the list it is given', () => {
        const list = [step('a', 'Next'), step('b', 'Next')]
        const copy = [...list]
        groupSteps(list)
        expect(list).toEqual(copy)
    })
})
