import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, beforeEach, afterEach, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the tab and its stage report a size, so the screen is watched
const ROOT = { width: 390, height: 700 }
const STAGE = { width: 390, height: 292 }
const setSizes = (root: { width: number; height: number }, stage = root) => {
    Object.assign(ROOT, root)
    Object.assign(STAGE, stage)
}
globalThis.ResizeObserver = class {
    private callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
        this.callback = callback
    }
    observe(element: Element) {
        const isStage = element.getAttribute('data-testid') === 'computer-stage'
        this.callback([{ contentRect: isStage ? STAGE : ROOT } as ResizeObserverEntry], this as any)
    }
    unobserve() {}
    disconnect() {}
} as any

// react-dom after happy-dom registers
const { render, screen, fireEvent, cleanup, waitFor, act } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { screenAPI, browserProfileAPI } = await import('../src/features/preview/api/screen')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { vncLoader } = await import('../src/features/preview/hooks/useComputerScreen')
const { phoneBar, phoneZoom, clampZoomView, centreZoomOn } =
    await import('../src/features/preview/hooks/usePhoneZoom')
const { XK, keysymOfChar, diffTyped } = await import('../src/features/preview/lib/computerKeys')
const lib = await import('../src/features/preview/lib/computerScreen')
const activity = await import('../src/features/preview/lib/computerActivity')
const { DesktopWorkspace } = await import('../src/features/preview/components/DesktopWorkspace')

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

class FakeRfb {
    static all: FakeRfb[] = []
    viewOnly = true
    /** how often noVNC was told to measure its box (each set of scaleViewport does) */
    fits = 0
    private fit = false
    get scaleViewport() {
        return this.fit
    }
    set scaleViewport(value: boolean) {
        this.fit = value
        this.fits += 1
    }
    qualityLevel = 6
    resizeSession = true
    focusOnClick = false
    background = ''
    compressionLevel = 2
    pasted: string[] = []
    keys: Array<[number, string | null, boolean | undefined]> = []
    listeners: Record<string, Array<(event: any) => void>> = {}
    constructor(target: HTMLElement) {
        const canvas = document.createElement('canvas')
        canvas.width = 1024
        canvas.height = 768
        target.appendChild(canvas)
        FakeRfb.all.push(this)
    }
    addEventListener(type: string, listener: (event: any) => void) {
        ;(this.listeners[type] ??= []).push(listener)
    }
    fire(type: string, detail: Record<string, unknown> = {}) {
        for (const listener of this.listeners[type] ?? []) listener({ detail })
    }
    disconnect() {}
    focus() {}
    blur() {}
    sendCredentials() {}
    clipboardPasteFrom(text: string) {
        this.pasted.push(text)
    }
    sendKey(keysym: number, code: string | null, down?: boolean) {
        this.keys.push([keysym, code, down])
    }
}

const latest = () => FakeRfb.all[FakeRfb.all.length - 1]!
/** a key pressed and released, as the fake stream keeps it */
const pressed = (keysym: number, code: string | null) => [
    [keysym, code, true],
    [keysym, code, false],
]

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

// the page's own matchMedia, put back after each test
const realMatchMedia = window.matchMedia
type Device = 'desktop' | 'phone' | 'sideways'
const setDevice = (device: Device) => {
    window.matchMedia = ((query: string) => ({
        matches:
            (device === 'phone' && query.includes('max-width')) ||
            // a phone turned sideways is wider than the phone width
            (device === 'sideways' && query.includes('landscape')),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
    })) as any
}

// step pictures are read once per page: each test has its own step ids
let run = 0
const NOON = new Date(2026, 0, 5, 14, 5).getTime()
const steps = (labels: string[]) => {
    run += 1
    return labels.map((label, at) => ({
        id: `p${run}-${at}`,
        action: 'left_click',
        label,
        url: '',
        title: '',
        at: NOON + at * 60_000,
    }))
}
const withSteps = (labels: string[]) => {
    const list = steps(labels)
    ;(workspaceAPI.getBrowserSteps as any).mockResolvedValue(list)
    return list
}

type Finger = { x: number; y: number }
const touch = (element: Element, type: string, fingers: Finger[]) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'touches', {
        value: fingers.map((finger, identifier) => ({
            identifier,
            clientX: finger.x,
            clientY: finger.y,
        })),
    })
    act(() => {
        element.dispatchEvent(event)
    })
}
const tap = (element: Element, at: Finger) => {
    touch(element, 'touchstart', [at])
    touch(element, 'touchend', [])
}
const frame = () => screen.getByTestId('computer-screen')
/** the box that the watch zoom moves: the parent of the stream's slot */
const zoomed = () => screen.getByTestId('computer-vnc').parentElement as HTMLElement
const rows = () => screen.getAllByTestId('computer-step-row')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
    lib.resetComputerScreens()
    activity.resetComputerActivity()
    eventListeners.clear()
    setSizes({ width: 390, height: 700 }, { width: 390, height: 292 })
    sessionStorage.clear()
    FakeRfb.all = []
    setDevice('phone')
    phoneBar.hideMs = 3_000
    useAppStore.setState({ desktopViewport: null, previewPorts: null })
    spies.push(
        spyOn(sessionAPI, 'getSessionDesktopViewport').mockResolvedValue(null),
        spyOn(sessionAPI, 'getSessionPreviewPort').mockResolvedValue({
            port: null,
            ports: [],
            previewUrl: null,
        }),
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(workspaceAPI, 'getBrowserStepScreenshot').mockImplementation(
            async (_sessionId, stepId) => `data:image/jpeg;base64,${stepId}`
        ),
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
    phoneBar.hideMs = 3_000
})

describe('MB1-B: a phone held upright', () => {
    it('the picture is edge to edge at the top, in the shape of the screen', async () => {
        await live()
        const wrap = screen.getByTestId('computer-stage').parentElement as HTMLElement
        // 390 wide, 1024x768: 293 px, under 55% of the tab
        expect(wrap.style.height).toBe('293px')
        expect(wrap.className).toContain('flex-none')
        // no margin, no round corners
        expect(screen.getByTestId('computer-stage').className).not.toContain('p-4')
        expect(frame().className).not.toContain('rounded')
        expect(frame().style.width).toBe('389px')
    })

    it('the steps are a list: number, words, time; the newest row is lit while live', async () => {
        withSteps(['Opened /import', 'Clicked Import', 'Typed a name'])
        await live()
        await waitFor(() => expect(rows().length).toBe(3))
        expect(rows().map((row) => row.textContent)).toEqual([
            '1Opened /import14:05',
            '2Clicked Import14:06',
            '3Typed a name14:07',
        ])
        expect(rows()[2]!.getAttribute('aria-current')).toBe('true')
        expect(rows()[2]!.className).toContain('bg-[#232323]')
        expect(rows()[0]!.getAttribute('aria-current')).toBeNull()
        // no row of pictures, no Steps button and no slider on a phone
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        expect(screen.queryByTestId('computer-steps-button')).toBeNull()
        expect(screen.queryByTestId('computer-scrub')).toBeNull()
    })

    it('a tap on a row shows that step; later rows are grey; Back to live returns', async () => {
        const list = withSteps(['Opened /import', 'Clicked Import', 'Typed a name'])
        await live()
        await waitFor(() => expect(rows().length).toBe(3))
        fireEvent.click(rows()[0]!)
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,${list[0]!.id}`
            )
        )
        expect(rows()[0]!.getAttribute('aria-current')).toBe('true')
        expect(rows()[1]!.getAttribute('data-later')).toBe('true')
        expect(rows()[1]!.className).toContain('opacity-40')
        expect(rows()[2]!.className).toContain('opacity-40')
        expect(screen.getByTestId('computer-now').textContent).toBe('Step 1 of 3 · Opened /import')

        fireEvent.click(screen.getByTestId('computer-back-live'))
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(rows()[2]!.getAttribute('aria-current')).toBe('true')
        expect(rows()[1]!.getAttribute('data-later')).toBeNull()
    })

    it('steps with the same words in a row are one row with the count (ST4-B)', async () => {
        withSteps(['Scrolled', 'Scrolled', 'Scrolled', 'Clicked Save'])
        await live()
        await waitFor(() => expect(rows().length).toBe(2))
        expect(rows()[0]!.textContent).toBe('3Scrolled ×314:07')
        expect(rows()[1]!.textContent).toBe('4Clicked Save14:08')
    })

    it('a step that comes while live is a new lit row', async () => {
        withSteps(['Opened /import'])
        await live()
        await waitFor(() => expect(rows().length).toBe(1))
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: `new${run}`,
                action: 'type',
                label: 'Typed',
                at: NOON,
            })
        )
        expect(rows().length).toBe(2)
        expect(rows()[1]!.getAttribute('aria-current')).toBe('true')
    })
})

describe('MB2-B: reading a small screen', () => {
    it('a double tap zooms 2.5x on its spot; a second one goes back to 1x', async () => {
        await live()
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(1)')
        tap(frame(), { x: 100, y: 100 })
        // one tap alone does nothing
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(1)')
        tap(frame(), { x: 102, y: 101 })
        // the tapped spot (102, 101) goes to the middle of the 389x292 box: 194.5 - 255
        expect(zoomed().style.transform).toBe('translate(-60.5px, -106.5px) scale(2.5)')
        expect(zoomed().className).toContain('motion-safe:transition-transform')

        tap(frame(), { x: 200, y: 150 })
        tap(frame(), { x: 200, y: 150 })
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(1)')
    })

    it('two taps far from each other, or slow, are not a double tap', async () => {
        await live()
        tap(frame(), { x: 20, y: 20 })
        tap(frame(), { x: 300, y: 200 })
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(1)')
        phoneZoom.doubleTapMs = 20
        try {
            tap(frame(), { x: 20, y: 20 })
            await wait(40)
            tap(frame(), { x: 20, y: 20 })
            expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(1)')
        } finally {
            phoneZoom.doubleTapMs = 300
        }
    })

    it('a pinch still zooms (DT13-A) and the view stays inside the picture', async () => {
        await live()
        touch(frame(), 'touchstart', [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
        ])
        touch(frame(), 'touchmove', [
            { x: 50, y: 100 },
            { x: 250, y: 100 },
        ])
        touch(frame(), 'touchend', [])
        // twice as far apart: 2x around the spot between the fingers (150, 100)
        expect(zoomed().style.transform).toBe('translate(-150px, -100px) scale(2)')
        // one finger moves the zoomed view, never past the picture's edge
        touch(frame(), 'touchstart', [{ x: 100, y: 100 }])
        touch(frame(), 'touchmove', [{ x: 900, y: 900 }])
        touch(frame(), 'touchend', [])
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(2)')
    })

    it('the chip shows only while zoomed; the view follows the pointer until the user drags', async () => {
        await live()
        expect(screen.queryByTestId('computer-follow')).toBeNull()
        tap(frame(), { x: 100, y: 100 })
        tap(frame(), { x: 100, y: 100 })
        const chip = () => screen.getByTestId('computer-follow')
        expect(chip().textContent).toBe('Following December')
        expect(chip().getAttribute('aria-pressed')).toBe('true')

        // the agent clicks at (768, 576) of 1024x768: 75% of the box, (291.75, 219)
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: `f${run}a`,
                action: 'left_click',
                label: 'Clicked',
                x: 768,
                y: 576,
                at: NOON,
            })
        )
        // in the middle: x = 194.5 - 729.375, y = 146 - 547.5
        expect(zoomed().style.transform).toBe('translate(-534.875px, -401.5px) scale(2.5)')
        expect(zoomed().className).toContain('motion-safe:duration-300')

        // a drag of the user's own ends the follow
        touch(frame(), 'touchstart', [{ x: 100, y: 100 }])
        touch(frame(), 'touchmove', [{ x: 160, y: 130 }])
        touch(frame(), 'touchend', [])
        expect(chip().textContent).toBe('Follow')
        expect(chip().getAttribute('aria-pressed')).toBe('false')
        const dragged = zoomed().style.transform
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: `f${run}b`,
                action: 'left_click',
                label: 'Clicked',
                x: 100,
                y: 100,
                at: NOON,
            })
        )
        expect(zoomed().style.transform).toBe(dragged)

        // a tap on the chip follows again, at once
        fireEvent.click(chip())
        expect(chip().textContent).toBe('Following December')
        // (100, 100) is 38 px from the left: the view stops at the picture's edge
        expect(zoomed().style.transform).toBe('translate(0px, 0px) scale(2.5)')
    })

    it('no chip and no follow while a step picture is open', async () => {
        withSteps(['Opened /import', 'Clicked Import'])
        await live()
        await waitFor(() => expect(rows().length).toBe(2))
        tap(frame(), { x: 100, y: 100 })
        tap(frame(), { x: 100, y: 100 })
        expect(screen.getByTestId('computer-follow')).toBeDefined()
        fireEvent.click(rows()[0]!)
        expect(screen.queryByTestId('computer-follow')).toBeNull()
        const before = zoomed().style.transform
        act(() =>
            emit({
                type: 'ComputerStep',
                stepId: `g${run}`,
                action: 'left_click',
                label: 'Clicked',
                x: 900,
                y: 700,
                at: NOON,
            })
        )
        expect(zoomed().style.transform).toBe(before)
    })
})

describe('MB4-B: a phone takes the screen', () => {
    const takeScreen = async () => {
        await live()
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
    }

    it('Agent | You is there on a phone; You asks the server and the stream takes touches', async () => {
        await live()
        expect(screen.getByTestId('computer-control-switch')).toBeDefined()
        expect(latest().viewOnly).toBe(true)
        expect(screen.queryByTestId('computer-key-row')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
        expect((screenAPI.control as any).mock.calls[0]).toEqual(['s1', 'user'])
        expect(frame().getAttribute('data-control')).toBe('user')
        expect(screen.getByTestId('computer-now').textContent).toBe(
            'You have the screen · the agent waits'
        )
        // the browser leaves every touch on the screen to noVNC
        expect(frame().className).toContain('touch-none')
    })

    it("another tab's take over reaches the phone's stream too (no phone rule)", async () => {
        await live()
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        expect(latest().viewOnly).toBe(false)
        expect(screen.getByTestId('computer-key-row')).toBeDefined()
    })

    it('the zoom of a user who has the screen is a larger box, never a transform', async () => {
        await live()
        // a watched screen, zoomed with a transform
        tap(frame(), { x: 100, y: 100 })
        tap(frame(), { x: 100, y: 100 })
        expect(zoomed().style.transform).toContain('scale(2.5)')
        // while it only watches, the canvas fills its box whatever noVNC measured under that
        expect(screen.getByTestId('computer-vnc').className).toContain('[&_canvas]:w-full!')
        const fitsBefore = latest().fits

        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
        // noVNC reads a touch from the canvas's place on the page and its own scale: no
        // transform may sit between them
        expect(zoomed().style.transform).toBe('')
        expect(zoomed().getAttribute('style')).toBeNull()
        // and its canvas has the size noVNC gives it, measured again with the transform gone
        expect(screen.getByTestId('computer-vnc').className).not.toContain('canvas')
        expect(latest().fits).toBe(fitsBefore + 1)
        // 2x of the fitted 389x292 box, in the stage that scrolls
        expect(frame().style.width).toBe('778px')
        expect(frame().style.height).toBe('584px')
        expect(screen.getByTestId('computer-stage').className).toContain('overflow-auto')
        // it starts where the watched view looked: (100, 100), now (200, 200), in the middle
        // of the 390x292 stage
        expect(screen.getByTestId('computer-stage').scrollLeft).toBe(5)
        expect(screen.getByTestId('computer-stage').scrollTop).toBe(54)
        // touches are the computer's: the watch zoom's own handlers are gone
        tap(frame(), { x: 100, y: 100 })
        tap(frame(), { x: 100, y: 100 })
        expect(zoomed().getAttribute('style')).toBeNull()
        expect(screen.queryByTestId('computer-follow')).toBeNull()
        expect(screen.queryByTestId('computer-turn')).toBeNull()
    })

    it('the view moves with arrows at its edges; 2× in the key row shows all of it', async () => {
        await takeScreen()
        const stage = screen.getByTestId('computer-stage')
        // the middle of the 778x584 box in the 390x292 stage
        expect(stage.scrollLeft).toBe(194)
        expect(stage.scrollTop).toBe(146)
        for (const name of ['left', 'right', 'up', 'down']) {
            expect(screen.getByTestId(`computer-pan-${name}`)).toBeDefined()
        }
        fireEvent.click(screen.getByTestId('computer-pan-left'))
        expect(stage.scrollLeft).toBe(0)
        expect(screen.queryByTestId('computer-pan-left')).toBeNull()
        expect(screen.getByTestId('computer-pan-right')).toBeDefined()

        // in the key row, so nothing but the arrows sits on a screen the user works on
        const zoomKey = screen.getByTestId('computer-control-zoom')
        expect(screen.getByTestId('computer-key-row').contains(zoomKey)).toBe(true)
        expect(zoomKey.getAttribute('aria-pressed')).toBe('true')
        fireEvent.click(zoomKey)
        expect(frame().style.width).toBe('389px')
        expect(zoomKey.getAttribute('aria-pressed')).toBe('false')
        expect(screen.queryByTestId('computer-pan-right')).toBeNull()
        fireEvent.click(zoomKey)
        expect(frame().style.width).toBe('778px')
    })

    it('the key row sends Esc, Tab, Enter and the arrows as keysyms', async () => {
        await takeScreen()
        const row = screen.getByTestId('computer-key-row')
        expect(Array.from(row.querySelectorAll('button')).map((key) => key.textContent)).toEqual([
            '⌨',
            'Paste',
            'Esc',
            'Tab',
            'Enter',
            '◀',
            '▲',
            '▼',
            '▶',
            '2×',
        ])
        const keys: Array<[string, number, string]> = [
            ['Esc', 0xff1b, 'Escape'],
            ['Tab', 0xff09, 'Tab'],
            ['Enter', 0xff0d, 'Enter'],
            ['Left', 0xff51, 'ArrowLeft'],
            ['Up', 0xff52, 'ArrowUp'],
            ['Down', 0xff54, 'ArrowDown'],
            ['Right', 0xff53, 'ArrowRight'],
        ]
        for (const [name, keysym, code] of keys) {
            latest().keys = []
            fireEvent.click(screen.getByRole('button', { name }))
            expect(latest().keys).toEqual(pressed(keysym, code) as any)
        }
    })

    it('⌨ opens the keyboard on a hidden 16 px field; what is typed goes as keys', async () => {
        await takeScreen()
        const input = screen.getByTestId('computer-keyboard-input') as HTMLInputElement
        // 16 px: iOS does not zoom the page for it
        expect(input.style.fontSize).toBe('16px')
        expect(input.className).toContain('opacity-0')
        expect(latest().focusOnClick).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Keyboard' }))
        expect(document.activeElement).toBe(input)
        // a tap on the screen keeps the phone's keyboard: noVNC does not take the focus
        expect(latest().focusOnClick).toBe(false)
        expect(screen.getByRole('button', { name: 'Keyboard' }).getAttribute('aria-pressed')).toBe(
            'true'
        )

        const base = input.value
        latest().keys = []
        fireEvent.input(input, { target: { value: `${base}Hi é` } })
        expect(latest().keys).toEqual([
            ...pressed(0x48, null),
            ...pressed(0x69, null),
            ...pressed(0x20, null),
            ...pressed(0xe9, null),
        ] as any)
        // the field is as before after each send
        expect(input.value).toBe(base)

        // Backspace takes a character of the field away
        latest().keys = []
        fireEvent.input(input, { target: { value: base.slice(0, -1) } })
        expect(latest().keys).toEqual(pressed(XK.BackSpace, 'Backspace') as any)
        expect(input.value).toBe(base)

        // Enter and Backspace of a keyboard that names its keys
        latest().keys = []
        fireEvent.keyDown(input, { key: 'Enter' })
        fireEvent.keyDown(input, { key: 'Backspace' })
        fireEvent.keyDown(input, { key: 'Unidentified' })
        expect(latest().keys).toEqual([
            ...pressed(XK.Return, 'Enter'),
            ...pressed(XK.BackSpace, 'Backspace'),
        ] as any)

        // the same button closes it; noVNC takes the focus on a touch again
        fireEvent.click(screen.getByRole('button', { name: 'Keyboard' }))
        expect(document.activeElement).not.toBe(input)
        expect(latest().focusOnClick).toBe(true)
    })

    it('a word the keyboard still writes sends only its changes (Android)', async () => {
        await takeScreen()
        const input = screen.getByTestId('computer-keyboard-input') as HTMLInputElement
        const base = input.value
        latest().keys = []
        fireEvent.compositionStart(input)
        fireEvent.input(input, { target: { value: `${base}t` } })
        fireEvent.input(input, { target: { value: `${base}te` } })
        // the keyboard corrects the word: one character back, two new
        fireEvent.input(input, { target: { value: `${base}that` } })
        expect(latest().keys).toEqual([
            ...pressed(0x74, null),
            ...pressed(0x65, null),
            ...pressed(XK.BackSpace, 'Backspace'),
            ...pressed(0x68, null),
            ...pressed(0x61, null),
            ...pressed(0x74, null),
        ] as any)
        expect(input.value).toBe(`${base}that`)
        fireEvent.compositionEnd(input)
        await waitFor(() => expect(input.value).toBe(base))
    })

    it("Paste puts the phone's clipboard on the computer, then ctrl+v", async () => {
        const readText = async () => 'from the phone'
        const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
        Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true })
        try {
            await takeScreen()
            latest().keys = []
            fireEvent.click(screen.getByRole('button', { name: 'Paste' }))
            await waitFor(() => expect(latest().pasted).toEqual(['from the phone']))
            expect(latest().keys.map(([keysym, , down]) => [keysym, down])).toEqual([
                [0xffe3, true],
                [0x76, true],
                [0x76, false],
                [0xffe3, false],
            ])
        } finally {
            if (before) Object.defineProperty(navigator, 'clipboard', before)
            else delete (navigator as any).clipboard
        }
    })

    it('Give back in the line and Agent in the switch return the screen', async () => {
        await takeScreen()
        fireEvent.click(screen.getByRole('button', { name: 'Give back' }))
        await waitFor(() => expect(latest().viewOnly).toBe(true))
        expect((screenAPI.control as any).mock.calls[1]).toEqual(['s1', 'agent'])
        expect(screen.queryByTestId('computer-key-row')).toBeNull()
        expect(frame().style.width).toBe('389px')

        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        await waitFor(() => expect(latest().viewOnly).toBe(true))
    })

    it('Esc twice is the desktop only: on a phone it gives nothing back', async () => {
        await takeScreen()
        const calls = (screenAPI.control as any).mock.calls.length
        fireEvent.keyDown(frame(), { key: 'Escape' })
        fireEvent.keyDown(frame(), { key: 'Escape' })
        await wait(20)
        expect((screenAPI.control as any).mock.calls.length).toBe(calls)
    })

    it('nothing is sent while the agent has the screen', async () => {
        await live()
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        const row = screen.getByTestId('computer-key-row')
        expect(row).toBeDefined()
        act(() => emit({ type: 'ScreenControl', mode: 'agent' }))
        expect(screen.queryByTestId('computer-key-row')).toBeNull()
        expect(latest().viewOnly).toBe(true)
    })
})

describe('MB3-B: a phone turned sideways', () => {
    beforeEach(() => {
        setDevice('sideways')
        setSizes({ width: 844, height: 390 })
    })

    it('the screen is alone and full, with one floating bar: words, Steps, the switch, ⋯', async () => {
        withSteps(['Opened /import', 'Clicked Import'])
        await live()
        await waitFor(() =>
            expect(screen.getByTestId('computer-floating-steps').textContent).toBe('Steps 2')
        )
        const wrap = screen.getByTestId('computer-stage').parentElement as HTMLElement
        expect(wrap.className).toContain('fixed')
        expect(wrap.getAttribute('data-turned')).toBeNull()
        // nothing else: no line, no list, no pictures, no top bar
        expect(screen.queryByTestId('computer-line')).toBeNull()
        expect(screen.queryByTestId('computer-step-list')).toBeNull()
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        const bar = screen.getByTestId('computer-floating-bar')
        expect(bar.querySelector('[data-testid="computer-control-switch"]')).not.toBeNull()
        expect(bar.querySelector('[aria-label="More for the computer"]')).not.toBeNull()
        expect(screen.getAllByRole('button', { name: 'More for the computer' }).length).toBe(1)
        expect(screen.getByTestId('computer-floating-words').textContent).toBe('Ready')
        expect(screen.queryByTestId('computer-turn-leave')).toBeNull()
    })

    it('Steps opens the list over the right third; a tap shows the step; Back to live', async () => {
        const list = withSteps(['Opened /import', 'Clicked Import'])
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-floating-steps')).toBeDefined())
        const panel = screen.getByTestId('computer-steps-panel')
        expect(panel.getAttribute('data-open')).toBeNull()
        expect(panel.className).toContain('translate-x-full')
        expect(screen.queryByTestId('computer-step-row')).toBeNull()

        fireEvent.click(screen.getByTestId('computer-floating-steps'))
        expect(panel.getAttribute('data-open')).toBe('true')
        expect(panel.className).toContain('w-1/3')
        expect(rows().length).toBe(2)
        expect(screen.queryByTestId('computer-floating-live')).toBeNull()

        fireEvent.click(rows()[0]!)
        await waitFor(() =>
            expect(screen.getByTestId('desktop-screenshot-image').getAttribute('src')).toBe(
                `data:image/jpeg;base64,${list[0]!.id}`
            )
        )
        expect(screen.getByTestId('computer-floating-words').textContent).toBe(
            'Step 1 of 2 · Opened /import'
        )
        fireEvent.click(screen.getByTestId('computer-floating-live'))
        expect(screen.queryByTestId('desktop-screenshot-image')).toBeNull()
        expect(screen.queryByTestId('computer-floating-live')).toBeNull()
    })

    it('the bar hides after a while with no touch; a touch on the screen brings it back', async () => {
        phoneBar.hideMs = 40
        withSteps(['Opened /import'])
        await live()
        const bar = screen.getByTestId('computer-floating-bar')
        expect(bar.getAttribute('data-hidden')).toBeNull()
        await waitFor(() => expect(bar.getAttribute('data-hidden')).toBe('true'))
        expect(bar.className).toContain('opacity-0')
        fireEvent.pointerDown(frame())
        expect(bar.getAttribute('data-hidden')).toBeNull()
        await waitFor(() => expect(bar.getAttribute('data-hidden')).toBe('true'))

        // not while the step list is open
        fireEvent.pointerDown(frame())
        fireEvent.click(screen.getByTestId('computer-floating-steps'))
        await wait(120)
        expect(bar.getAttribute('data-hidden')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-floating-steps'))
        await waitFor(() => expect(bar.getAttribute('data-hidden')).toBe('true'))

        // not while the ⋯ menu is open (it opens up from the bar, not as a sheet)
        fireEvent.pointerDown(frame())
        fireEvent.click(screen.getByRole('button', { name: 'More for the computer' }))
        expect(screen.getByRole('menu').className).toContain('bottom-8')
        await wait(120)
        expect(bar.getAttribute('data-hidden')).toBeNull()
    })

    it('You in the floating bar takes the screen; the keys float over the bar', async () => {
        phoneBar.hideMs = 40
        await live()
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
        const bar = screen.getByTestId('computer-floating-bar')
        expect(bar.querySelector('[data-testid="computer-key-row"]')).not.toBeNull()
        expect(zoomed().getAttribute('style')).toBeNull()
        // it holds the switch and the keys: it stays
        await wait(120)
        expect(bar.getAttribute('data-hidden')).toBeNull()
    })
})

describe('MB3-C: the sideways view on a phone held upright', () => {
    it('⤢ turns the view with CSS; it only watches; ✕ leaves', async () => {
        withSteps(['Opened /import'])
        await live()
        const wrap = () => screen.getByTestId('computer-stage').parentElement as HTMLElement
        expect(wrap().getAttribute('data-turned')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-turn'))
        expect(wrap().getAttribute('data-turned')).toBe('true')
        // as wide as the phone is tall (100dvh x 100dvw; happy-dom keeps no dvh), turned
        // from its top left corner to fill the phone
        expect(wrap().style.transform).toBe('rotate(90deg) translateY(-100%)')
        expect(wrap().className).toContain('origin-top-left')
        expect(wrap().className).toContain('fixed')
        // the same bar as sideways, with no Agent | You
        const bar = screen.getByTestId('computer-floating-bar')
        expect(screen.queryByTestId('computer-control-switch')).toBeNull()
        expect(screen.queryByRole('button', { name: 'You' })).toBeNull()
        expect(bar.querySelector('[data-testid="computer-floating-steps"]')).not.toBeNull()
        expect(screen.queryByTestId('computer-line')).toBeNull()
        expect(screen.queryByTestId('computer-step-list')).toBeNull()
        expect(latest().viewOnly).toBe(true)

        fireEvent.click(screen.getByTestId('computer-turn-leave'))
        expect(wrap().getAttribute('data-turned')).toBeNull()
        expect(screen.getByTestId('computer-control-switch')).toBeDefined()
        expect(screen.getByTestId('computer-line')).toBeDefined()
    })

    it('a take over from another tab ends the turned view before touches go anywhere', async () => {
        await live()
        fireEvent.click(screen.getByTestId('computer-turn'))
        act(() => emit({ type: 'ScreenControl', mode: 'user' }))
        const wrap = screen.getByTestId('computer-stage').parentElement as HTMLElement
        expect(wrap.getAttribute('data-turned')).toBeNull()
        expect(latest().viewOnly).toBe(false)
        // and there is no way into it while the user has the screen
        expect(screen.queryByTestId('computer-turn')).toBeNull()
    })

    it('a double tap in the turned view reads the touch along the turned axes', async () => {
        await live()
        fireEvent.click(screen.getByTestId('computer-turn'))
        // the page's y is the box's x; the page's x counts back from the box's right edge
        tap(frame(), { x: -50, y: 100 })
        tap(frame(), { x: -50, y: 100 })
        // the spot (100, 50) of the box in the middle: 194.5 - 250, 146 - 125
        expect(zoomed().style.transform).toBe('translate(-55.5px, 0px) scale(2.5)')
    })
})

describe('MB6: every state on a phone', () => {
    it('upright: no computer, paused, connecting and lost show their card in the picture', async () => {
        const first = render(<DesktopWorkspace sessionId="s1" machineStatus="none" />)
        await waitFor(() => expect(screen.getByTestId('computer-none')).toBeDefined())
        expect(screen.getByTestId('computer-step-list')).toBeDefined()
        expect(screen.getByTestId('computer-now').textContent).toBe('No computer yet')
        // nothing to turn, nothing to take
        expect(screen.queryByTestId('computer-turn')).toBeNull()
        first.unmount()

        const second = render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        await waitFor(() => expect(screen.getByTestId('desktop-paused')).toBeDefined())
        expect(screen.getByRole('button', { name: 'Resume' })).toBeDefined()
        expect(frame().style.width).toBe('389px')
        second.unmount()

        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(FakeRfb.all.length).toBe(1))
        await waitFor(() => expect(screen.getByTestId('computer-connecting')).toBeDefined(), {
            timeout: 3000,
        })
        expect(screen.getByRole('button', { name: 'You' }).hasAttribute('disabled')).toBe(true)
    })

    it('upright: a screen that starts for the first time shows the wallpaper', async () => {
        ;(screenAPI.state as any).mockResolvedValue({ status: 'starting', mode: 'agent' })
        render(<DesktopWorkspace sessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(screen.getByTestId('computer-start-screen')).toBeDefined())
        expect(screen.getByTestId('computer-wallpaper')).toBeDefined()
        expect(screen.getByTestId('computer-step-list')).toBeDefined()
    })

    it('sideways: a paused computer keeps the tab (bar, picture, line); a live one is full', async () => {
        setDevice('sideways')
        setSizes({ width: 844, height: 390 })
        const view = render(<DesktopWorkspace sessionId="s1" machineStatus="paused" />)
        await waitFor(() => expect(screen.getByTestId('desktop-paused')).toBeDefined())
        expect(screen.getByTestId('computer-line')).toBeDefined()
        expect(screen.queryByTestId('computer-floating-bar')).toBeNull()
        const wrap = screen.getByTestId('computer-stage').parentElement as HTMLElement
        expect(wrap.className).not.toContain('fixed')
        view.unmount()

        await live()
        expect(screen.getByTestId('computer-floating-bar')).toBeDefined()
    })
})

describe('a desktop width is as it was', () => {
    beforeEach(() => {
        setDevice('desktop')
        setSizes({ width: 800, height: 600 })
    })

    it('the row of pictures under Steps, no list, no phone parts', async () => {
        withSteps(['Opened /import', 'Clicked Import'])
        await live()
        await waitFor(() => expect(screen.getByTestId('computer-steps-button')).toBeDefined())
        expect(screen.queryByTestId('computer-step-list')).toBeNull()
        expect(screen.queryByTestId('browser-steps')).toBeNull()
        fireEvent.click(screen.getByTestId('computer-steps-button'))
        expect(screen.getByTestId('browser-steps')).toBeDefined()
        expect(screen.getByTestId('computer-scrub')).toBeDefined()
        expect(screen.queryByTestId('computer-step-list')).toBeNull()
        expect(screen.queryByTestId('computer-step-row')).toBeNull()
        expect(screen.queryByTestId('computer-turn')).toBeNull()
        expect(screen.queryByTestId('computer-floating-bar')).toBeNull()

        // the stage fills the tab; the frame has no touch rule and no transform
        const wrap = screen.getByTestId('computer-stage').parentElement as HTMLElement
        expect(wrap.className).toBe('flex-1 relative min-h-0')
        expect(wrap.getAttribute('style')).toBeNull()
        expect(frame().className).toBe('relative shrink-0 m-auto bg-black overflow-hidden')
        expect(frame().style.width).toBe('800px')
        expect(zoomed().className).toBe('absolute inset-0')
        expect(zoomed().getAttribute('style')).toBeNull()
        // touches do nothing of the phone's there
        tap(frame(), { x: 100, y: 100 })
        tap(frame(), { x: 100, y: 100 })
        expect(zoomed().getAttribute('style')).toBeNull()
    })

    it('You: the same box, no key row, no zoom chip, Esc twice in the line', async () => {
        await live()
        fireEvent.click(screen.getByRole('button', { name: 'You' }))
        await waitFor(() => expect(latest().viewOnly).toBe(false))
        expect(frame().style.width).toBe('800px')
        expect(screen.queryByTestId('computer-key-row')).toBeNull()
        expect(screen.queryByTestId('computer-control-zoom')).toBeNull()
        expect(screen.queryByTestId('computer-pan-right')).toBeNull()
        expect(screen.getByTestId('computer-now').textContent).toBe(
            'You have the screen · the agent waits · Esc twice to give it back'
        )
        expect(latest().focusOnClick).toBe(true)
    })
})

describe('the keys and the zoom, by themselves', () => {
    it('keysymOfChar: Latin-1 is its own code, the rest is 0x01000000 + the code point', () => {
        expect(keysymOfChar('a')).toBe(0x61)
        expect(keysymOfChar('A')).toBe(0x41)
        expect(keysymOfChar(' ')).toBe(0x20)
        expect(keysymOfChar('é')).toBe(0xe9)
        expect(keysymOfChar('€')).toBe(0x010020ac)
        expect(keysymOfChar('😀')).toBe(0x0101f600)
        expect(keysymOfChar('\n')).toBe(XK.Return)
        expect(keysymOfChar('\t')).toBe(XK.Tab)
        expect(keysymOfChar('\u0007')).toBeNull()
    })

    it('diffTyped: what was taken from the end and what was put there', () => {
        expect(diffTyped('____', '____a')).toEqual({ backspaces: 0, text: 'a' })
        expect(diffTyped('____', '___')).toEqual({ backspaces: 1, text: '' })
        expect(diffTyped('____teh', '____the ')).toEqual({ backspaces: 2, text: 'he ' })
        expect(diffTyped('____', '____')).toEqual({ backspaces: 0, text: '' })
        // one Backspace for one emoji
        expect(diffTyped('____😀', '____')).toEqual({ backspaces: 1, text: '' })
    })

    it('the zoomed view stays between 1x and 4x and inside the picture', () => {
        const box = { width: 400, height: 300 }
        expect(clampZoomView({ scale: 0.5, x: -10, y: -10 }, box)).toEqual({ scale: 1, x: 0, y: 0 })
        expect(clampZoomView({ scale: 9, x: 50, y: -5000 }, box)).toEqual({
            scale: 4,
            x: 0,
            y: -900,
        })
        expect(centreZoomOn({ x: 200, y: 150 }, 2, box)).toEqual({ scale: 2, x: -200, y: -150 })
        // a point in a corner: as near the middle as the edges allow
        expect(centreZoomOn({ x: 0, y: 300 }, 2, box)).toEqual({ scale: 2, x: 0, y: -300 })
    })
})

describe('what noVNC 1.7.0 does with a touch (why the user never zooms with a transform)', () => {
    const core = join(import.meta.dir, '../../../node_modules/@novnc/novnc/core')
    const read = (file: string) => readFileSync(join(core, file), 'utf8')

    it('a point of the page is read against the canvas as it is on the page', async () => {
        const elementUtil: string = join(core, 'util/element.js')
        const { clientToElement } = await import(elementUtil)
        // a 400 px canvas that an ancestor's scale(2) shows 800 px wide at (0, 0)
        const canvas = {
            getBoundingClientRect: () => ({
                left: 0,
                top: 0,
                right: 800,
                bottom: 600,
                width: 800,
                height: 600,
            }),
        }
        // a touch in the middle of what the user sees: 400 px of the page
        expect(clientToElement(400, 300, canvas)).toEqual({ x: 400, y: 300 })
    })

    it('and then divided by the canvas own scale only: under scale(2) it lands twice as far', () => {
        const display = read('display.js')
        expect(display).toContain('return toSigned32bit(x / this._scale + this._viewportLoc.x);')
        expect(display).toContain('return toSigned32bit(y / this._scale + this._viewportLoc.y);')
        // that scale is the canvas's layout size in its container, nothing of a transform
        expect(display).toMatch(/autoscale\(containerWidth, containerHeight\)/)
        const rfb = read('rfb.js')
        expect(rfb).toContain('this._display.autoscale(size.w, size.h);')
        // measured from the box's rect on the page, and only when noVNC is told to (a layout
        // change, a new remote size, scaleViewport): a transform that comes later is not seen,
        // one that is there at that moment gives the canvas the wrong size
        expect(rfb).toMatch(
            /_screenSize\(\) \{\s+let r = this\._screen\.getBoundingClientRect\(\);\s+return \{ w: r\.width, h: r\.height \};/
        )
        expect(rfb).not.toMatch(/getComputedStyle|DOMMatrix|\.transform\b/)
        // a 400 px canvas of an 800 px screen has scale 0.5: the middle (200) is x 400. The
        // same touch under an ancestor's scale(2) reads 400 px: 400 / 0.5 = 800, the far edge
        expect(400 / 0.5).toBe(800)
    })

    it('every touch on the canvas is taken, also in view-only mode', () => {
        const gestures = read('input/gesturehandler.js')
        expect(gestures).toMatch(
            /_eventHandler\(e\) \{\s+let fn;\s+e\.stopPropagation\(\);\s+e\.preventDefault\(\);/
        )
        const rfb = read('rfb.js')
        // attached with the canvas, whatever viewOnly says; only the sending looks at it
        expect(rfb).toContain('this._gestures.attach(this._canvas);')
        expect(rfb).toContain('if (this._viewOnly) { return; } // View only, skip mouse events')
        // two fingers are the computer's: a scroll there, and a pinch is ctrl + scroll
        expect(rfb).toContain("case 'twodrag':")
        expect(rfb).toContain('this._handleKeyEvent(KeyTable.XK_Control_L, "ControlLeft", true);')
    })
})
