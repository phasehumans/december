import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { ComputerScreenSnapshot } from '@/features/preview/lib/computerScreen'

import {
    useComputerScreen,
    useComputerScreenState,
} from '@/features/preview/hooks/useComputerScreen'
import { useIsLandscapePhone } from '@/features/preview/hooks/usePinchZoom'
import { useIsPhone } from '@/shared/lib/useIsPhone'

/**
 * RN2-B: one stream per session, held above the workspace tabs. The Computer tab and the
 * small window show the same picture: noVNC draws in one element (the host) that moves into
 * whichever of them is on screen. Changing tabs never opens a new connection, and the sandbox
 * encodes the screen once, not once per view (SP3). IN2-D: the stream opens with the session
 * page (when the screen is live), so the Computer tab shows a live picture at once. It is
 * always view only (TK1-B).
 */

type ComputerViewer = 'tab' | 'mini'

interface Viewers {
    /** the Computer tab is on screen */
    tab: boolean
    /** its stage has a size, so the picture has room */
    tabSized: boolean
    /** the small window is on screen */
    mini: boolean
}

export interface ComputerStreamValue {
    sessionId: string
    screen: ComputerScreenSnapshot
    computer: ReturnType<typeof useComputerScreen>
    /** the element noVNC draws in; a ComputerScreenSlot shows it */
    host: HTMLDivElement | null
    /** MB4-B: the phone layout (a phone, upright or sideways) */
    isPhoneLayout: boolean
    setViewer: (next: Partial<Viewers>) => void
}

const ComputerStreamContext = React.createContext<ComputerStreamValue | null>(null)

const NO_VIEWERS: Viewers = { tab: false, tabSized: false, mini: false }

export const ComputerStreamProvider: React.FC<{
    sessionId: string
    machineStatus: MachineStatus
    children: React.ReactNode
}> = ({ sessionId, machineStatus, children }) => {
    const isPhone = useIsPhone()
    const isLandscapePhone = useIsLandscapePhone()
    const isPhoneLayout = isPhone || isLandscapePhone
    const screen = useComputerScreenState(sessionId)
    const [viewers, setViewers] = React.useState<Viewers>(NO_VIEWERS)
    const setViewer = React.useCallback((next: Partial<Viewers>) => {
        setViewers((prev) => {
            const merged = { ...prev, ...next }
            return merged.tab === prev.tab &&
                merged.tabSized === prev.tabSized &&
                merged.mini === prev.mini
                ? prev
                : merged
        })
    }, [])

    // one element per session; it lives as long as the provider, on or off the page
    const host = React.useMemo(() => {
        if (typeof document === 'undefined') return null
        const element = document.createElement('div')
        // watch only: noVNC hides the pointer over its canvas (an inline `cursor: none`), so the
        // canvas takes the cursor of the view around it: the arrow in the tab, the hand in the
        // mini window.
        // FT1-A: wide windows zoom the page (html zoom, index.css). noVNC measures its box in
        // screen pixels but sizes the canvas in CSS pixels, so under a zoom of 1.1 the canvas
        // came out 10% too big and its box scrolled (the dock was cut). Undoing the zoom here,
        // as the terminal does, makes one CSS pixel one screen pixel inside the host
        element.className =
            'absolute inset-0 [zoom:calc(1/var(--zoom))] [&_canvas]:[cursor:inherit]!'
        element.setAttribute('data-testid', 'computer-vnc-host')
        element.setAttribute('data-session', sessionId)
        return element
    }, [sessionId])

    // AS1-B: nothing here starts or wakes the screen; the stream opens only when it is live
    const computer = useComputerScreen({
        sessionId,
        screen,
        machineStatus,
        active: true,
        watch: (viewers.tab && viewers.tabSized) || viewers.mini,
        watchOnOpen: true,
        container: host,
        isPhone: isPhoneLayout,
    })

    const value = React.useMemo<ComputerStreamValue>(
        () => ({ sessionId, screen, computer, host, isPhoneLayout, setViewer }),
        [sessionId, screen, computer, host, isPhoneLayout, setViewer]
    )
    return <ComputerStreamContext.Provider value={value}>{children}</ComputerStreamContext.Provider>
}

/** the stream of this session held above, or null when there is none for it */
export const useSharedComputerStream = (sessionId: string | null | undefined) => {
    const value = React.useContext(ComputerStreamContext)
    return value && sessionId && value.sessionId === sessionId ? value : null
}

/** the stream of the provider around the caller */
export const useComputerStream = (): ComputerStreamValue => {
    const value = React.useContext(ComputerStreamContext)
    if (!value) throw new Error('useComputerStream needs a ComputerStreamProvider')
    return value
}

/** tells the stream that a view of it is on screen; it closes a while after none is */
export const useComputerViewer = (
    kind: ComputerViewer,
    isShown: boolean,
    /** the tab: its stage has a size */
    isSized: boolean = true
) => {
    const { setViewer } = useComputerStream()
    React.useEffect(() => {
        setViewer(
            kind === 'tab' ? { tab: isShown, tabSized: isShown && isSized } : { mini: isShown }
        )
        return () => setViewer(kind === 'tab' ? { tab: false, tabSized: false } : { mini: false })
    }, [kind, isShown, isSized, setViewer])
}

/**
 * Where the live picture shows. While `isActive` the stream's element sits in this box; the
 * view that shows next takes it over (an element has one place in the page)
 */
export const ComputerScreenSlot: React.FC<{
    host: HTMLDivElement | null
    isActive: boolean
    className?: string
    testId?: string
}> = ({ host, isActive, className, testId }) => {
    const slotRef = React.useRef<HTMLDivElement | null>(null)
    React.useLayoutEffect(() => {
        const slot = slotRef.current
        if (!slot || !host || !isActive) return
        if (host.parentElement !== slot) slot.appendChild(host)
    }, [host, isActive])
    return <div ref={slotRef} data-testid={testId} className={className} />
}

/** wraps a view in a stream of its own when no shared one is held above for its session */
export const WithComputerStream: React.FC<{
    sessionId: string | null | undefined
    machineStatus: MachineStatus
    children: React.ReactNode
}> = ({ sessionId, machineStatus, children }) => {
    const shared = useSharedComputerStream(sessionId)
    if (shared) return <>{children}</>
    return (
        <ComputerStreamProvider sessionId={sessionId ?? ''} machineStatus={machineStatus}>
            {children}
        </ComputerStreamProvider>
    )
}
