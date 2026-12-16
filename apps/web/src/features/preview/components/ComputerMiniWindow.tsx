import { Maximize2, Minimize2, Minus, ArrowUpRightFromSquare } from 'lucide-react'
import React from 'react'

import { ComputerStartScreen, useFirstStart } from './computer/ComputerStartScreen'
import {
    ComputerScreenSlot,
    WithComputerStream,
    useComputerStream,
    useComputerViewer,
} from './computer/ComputerStream'
import { ComputerLiveDot } from './ComputerLiveDot'

import type { WorkspaceTabId } from './WorkspaceHeaderViewTabs'
import type { MachineStatus } from '@/features/preview/api/workspace'
import type { ComputerStepRef } from '@/features/preview/lib/computerActivity'

import { loadStepPicture } from '@/features/preview/lib/computerActivity'
import { Spinner } from '@/shared/components/ui/Spinner'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cssRect, toCssPx } from '@/shared/lib/pageZoom'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/**
 * DT3-A: while the agent uses the screen and another workspace tab shows, a small live picture
 * of the screen sits over the tab. Read only: a click goes to Computer, a drag moves it.
 * MW3-B: the picture only, the step words on it, and on hover Bigger / Pop out / Fold.
 * MW2-B: two sizes. MW4-B: each tab has its own start place and keeps its own drag.
 * MW5-B: Fold makes it a small pill; a click on the pill opens it again. MW6-B: while the
 * stream is not live the picture goes grey with a small doodle and one word.
 * Desktop only. RN2-B: it shows the session's one stream, the same one as the Computer tab.
 */

const SMALL_WIDTH = 240
const BIG_WIDTH = 420
const MARGIN = 12
// the workspace tab bar (h-8) and a gap: the window never goes over the tabs
const TOP_MIN = 32 + 8
// MW4-B: on Editor it starts left of the minimap and scroll bar
const EDITOR_RIGHT = 84
// a press that moves less than this is a click
const DRAG_START_PX = 4

const placeKey = (tab: string) => `december:computer-mini-place:${tab}`
const BIG_KEY = 'december:computer-mini-big'
const foldedKey = (sessionId: string) => `december:computer-mini-folded:${sessionId}`

/** right, and either top or bottom: where the window hangs from in the pane */
export interface MiniPlace {
    right: number
    top?: number
    bottom?: number
}

const readStorage = (key: string): string | null => {
    try {
        return window.sessionStorage.getItem(key)
    } catch {
        // Intentionally swallowed: storage off (private mode): nothing kept
        return null
    }
}

const writeStorage = (key: string, value: string | null) => {
    try {
        if (value === null) window.sessionStorage.removeItem(key)
        else window.sessionStorage.setItem(key, value)
    } catch {
        // Intentionally swallowed: storage off (private mode): kept for this page only
    }
}

/** MW4-B: where each tab starts: Terminal's new lines are at the bottom, so it starts on top */
export const startPlace = (tab: string): MiniPlace => {
    if (tab === 'shell') return { right: MARGIN, top: TOP_MIN }
    if (tab === 'editor') return { right: EDITOR_RIGHT, bottom: MARGIN }
    return { right: MARGIN, bottom: MARGIN }
}

const readPlace = (tab: string): MiniPlace => {
    const raw = readStorage(placeKey(tab))
    if (raw) {
        try {
            const place = JSON.parse(raw)
            if (Number.isFinite(place?.right) && Number.isFinite(place?.top)) {
                return { right: place.right, top: place.top }
            }
            if (Number.isFinite(place?.right) && Number.isFinite(place?.bottom)) {
                return { right: place.right, bottom: place.bottom }
            }
        } catch {
            // Intentionally swallowed: a broken value falls back to the tab's start place
        }
    }
    return startPlace(tab)
}

/** keeps the window inside the pane and under the tab bar */
const clampPlace = (
    place: MiniPlace,
    pane: { width: number; height: number },
    size: { width: number; height: number }
): MiniPlace => {
    const right = Math.max(MARGIN, Math.min(place.right, pane.width - size.width - MARGIN))
    if (place.top !== undefined) {
        return {
            right,
            top: Math.max(TOP_MIN, Math.min(place.top, pane.height - size.height - MARGIN)),
        }
    }
    return {
        right,
        bottom: Math.max(
            MARGIN,
            Math.min(place.bottom ?? MARGIN, pane.height - size.height - TOP_MIN)
        ),
    }
}

const samePlace = (a: MiniPlace, b: MiniPlace) =>
    a.right === b.right && a.top === b.top && a.bottom === b.bottom

const placeStyle = (place: MiniPlace): React.CSSProperties =>
    place.top !== undefined
        ? { right: place.right, top: place.top }
        : { right: place.right, bottom: place.bottom }

interface ComputerMiniWindowProps {
    sessionId: string
    machineStatus: MachineStatus
    /** the agent's newest screen step: its words and picture until the stream draws */
    lastStep: ComputerStepRef | null
    /** the workspace tab it shows over (MW4-B) */
    tab: WorkspaceTabId
    /** shows the Computer tab */
    onOpen: () => void
}

export const ComputerMiniWindow: React.FC<ComputerMiniWindowProps> = (props) => {
    const { sessionId, machineStatus } = props
    const isPhone = useIsPhone()
    if (isPhone) return null
    return (
        <WithComputerStream sessionId={sessionId} machineStatus={machineStatus}>
            <MiniWindow {...props} />
        </WithComputerStream>
    )
}

/**
 * MW6-B: what the window says while the stream is not live: one word, '' when it is live.
 * isPassing: the state ends by itself, so the word gets the spinner (review C3-A)
 */
const useMiniState = (): { word: string; isPassing: boolean } => {
    const { screen, computer } = useComputerStream()
    const { connection } = computer
    if (connection === 'connected') return { word: '', isPassing: false }
    if (screen.status === 'sleeping') return { word: 'Asleep', isPassing: false }
    if (connection === 'lost') return { word: 'Not live', isPassing: false }
    if (computer.hasConnected) return { word: 'Reconnecting', isPassing: true }
    return { word: 'Connecting', isPassing: true }
}

/** the step's picture until the stream draws, else the screen's last one */
const useMiniPicture = (sessionId: string, lastStep: ComputerStepRef | null) => {
    const { screen } = useComputerStream()
    const stepId = lastStep?.hasPicture ? lastStep.stepId : null
    const [stepPicture, setStepPicture] = React.useState<{ id: string; src: string } | null>(null)
    React.useEffect(() => {
        if (!stepId) return
        let current = true
        void loadStepPicture(sessionId, stepId).then((src) => {
            if (current && src) setStepPicture({ id: stepId, src })
        })
        return () => {
            current = false
        }
    }, [sessionId, stepId])
    return stepPicture?.src ?? screen.lastPicture
}

/** MW3-B: a small round-cornered button over the picture, shown on hover */
const MiniButton: React.FC<{
    label: string
    testId: string
    onClick: () => void
    children: React.ReactNode
}> = ({ label, testId, onClick, children }) => (
    <Tooltip content={label} position="top" usePortal>
        <button
            type="button"
            aria-label={label}
            data-testid={testId}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onClick={(event) => {
                event.stopPropagation()
                onClick()
            }}
            className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border border-white/[0.08] bg-[#191919]/85 text-[#D6D5D4] backdrop-blur-sm transition-colors hover:bg-[#2A2A2A] hover:text-white outline-none focus-visible:bg-[#2A2A2A] focus-visible:text-white cursor-pointer"
        >
            {children}
        </button>
    </Tooltip>
)

const MiniWindow: React.FC<ComputerMiniWindowProps> = ({ sessionId, lastStep, tab, onOpen }) => {
    const boxRef = React.useRef<HTMLElement | null>(null)
    const setBox = React.useCallback((element: HTMLElement | null) => {
        boxRef.current = element
    }, [])
    const [isBig, setIsBig] = React.useState(() => readStorage(BIG_KEY) === '1')
    const [isFolded, setIsFolded] = React.useState(() => readStorage(foldedKey(sessionId)) === '1')
    React.useEffect(() => {
        setIsFolded(readStorage(foldedKey(sessionId)) === '1')
    }, [sessionId])
    const [place, setPlace] = React.useState<MiniPlace>(() => readPlace(tab))
    React.useEffect(() => {
        setPlace(readPlace(tab))
    }, [tab])
    const dragRef = React.useRef<{
        x: number
        y: number
        start: MiniPlace
        last: MiniPlace
        moved: boolean
    } | null>(null)

    // the session's one stream (RN2-B), read only here: the stream takes mouse and keys only
    // from the Computer tab. A folded window shows no stream
    const { screen, computer, host } = useComputerStream()
    useComputerViewer('mini', !isFolded)
    const isStreaming = computer.connection === 'connected'
    const state = useMiniState()
    const picture = useMiniPicture(sessionId, lastStep)
    const words = lastStep?.label || 'Computer'
    // WH1-B: a first start (no picture yet) shows the rising sea, with no words
    const firstStart = useFirstStart({
        isStarting: !picture && screen.status === 'starting',
        isConnecting: !picture && screen.status === 'live' && !isStreaming,
        isConnected: isStreaming,
    })
    const isStarting = !picture && screen.status === 'starting'
    const isSea = isStarting || firstStart.isConnecting || firstStart.isLeaving

    const width = isBig ? BIG_WIDTH : SMALL_WIDTH
    const screenHeight = Math.round((width * 3) / 4)

    const paneSize = () => {
        const pane = boxRef.current?.parentElement
        if (!pane) return { width: 0, height: 0 }
        const rect = cssRect(pane)
        return { width: rect.width, height: rect.height }
    }
    const boxSize = () => {
        if (!boxRef.current) return { width, height: screenHeight }
        const rect = cssRect(boxRef.current)
        return { width: rect.width, height: rect.height }
    }

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        dragRef.current = {
            x: event.clientX,
            y: event.clientY,
            start: place,
            last: place,
            moved: false,
        }
        event.currentTarget.setPointerCapture?.(event.pointerId)
    }

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        if (!drag) return
        const dx = toCssPx(event.clientX - drag.x)
        const dy = toCssPx(event.clientY - drag.y)
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_START_PX) return
        drag.moved = true
        const moved: MiniPlace =
            drag.start.top !== undefined
                ? { right: drag.start.right - dx, top: drag.start.top + dy }
                : { right: drag.start.right - dx, bottom: (drag.start.bottom ?? MARGIN) - dy }
        drag.last = clampPlace(moved, paneSize(), boxSize())
        setPlace(drag.last)
    }

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        dragRef.current = null
        event.currentTarget.releasePointerCapture?.(event.pointerId)
        if (!drag) return
        if (drag.moved) {
            writeStorage(placeKey(tab), JSON.stringify(drag.last))
            return
        }
        onOpen()
    }

    // a smaller pane (the chat grew) or a bigger window keeps it inside the pane
    React.useEffect(() => {
        const box = boxRef.current
        const pane = box?.parentElement
        if (!box || !pane || typeof ResizeObserver === 'undefined') return
        const fit = () => {
            const paneRect = cssRect(pane)
            if (paneRect.width <= 0 || paneRect.height <= 0) return
            const rect = cssRect(box)
            setPlace((current) => {
                const next = clampPlace(current, paneRect, rect)
                return samePlace(next, current) ? current : next
            })
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(pane)
        observer.observe(box)
        return () => observer.disconnect()
    }, [isBig, isFolded, tab])

    const fold = (next: boolean) => {
        writeStorage(foldedKey(sessionId), next ? '1' : null)
        setIsFolded(next)
    }

    if (isFolded) {
        return (
            <button
                ref={setBox}
                type="button"
                aria-label="Show the computer"
                data-testid="computer-mini-pill"
                onClick={() => fold(false)}
                className="absolute z-[30] flex max-w-[260px] items-center gap-2 rounded-full border border-[#333] bg-[#191919] py-1 pl-1 pr-3 text-[11.5px] text-[#D6D5D4] shadow-[0_6px_16px_rgba(0,0,0,0.5)] hover:bg-[#222] outline-none focus-visible:border-[#555] cursor-pointer font-sans"
                style={placeStyle(place)}
            >
                <span className="relative h-[22px] w-[34px] shrink-0 overflow-hidden rounded-full bg-black">
                    {picture && (
                        <img
                            src={picture}
                            alt=""
                            draggable={false}
                            className={cn(
                                'h-full w-full object-cover',
                                state.word && 'grayscale brightness-[0.55]'
                            )}
                        />
                    )}
                </span>
                {!state.word && <ComputerLiveDot />}
                <span className="min-w-0 truncate">{words}</span>
            </button>
        )
    }

    return (
        <div
            ref={setBox}
            role="button"
            tabIndex={0}
            aria-label="Open computer"
            data-testid="computer-mini-window"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
                dragRef.current = null
            }}
            onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpen()
                }
            }}
            className="group absolute z-[30] overflow-hidden rounded-[8px] border border-[#333] bg-black shadow-[0_10px_26px_rgba(0,0,0,0.65)] cursor-pointer select-none touch-none outline-none focus-visible:border-[#555] font-sans"
            style={{ width, height: screenHeight, ...placeStyle(place) }}
        >
            {picture && (
                <img
                    src={picture}
                    alt=""
                    data-testid="computer-mini-picture"
                    draggable={false}
                    className={cn(
                        'absolute inset-0 h-full w-full object-contain',
                        isStreaming && 'invisible',
                        state.word && 'grayscale brightness-[0.55]'
                    )}
                />
            )}
            {/* noVNC draws here; read only, so it takes no mouse */}
            <ComputerScreenSlot
                host={host}
                isActive
                className={cn('absolute inset-0 pointer-events-none', !isStreaming && 'invisible')}
            />
            {/* MW6-B + C3-A: not live: one word in a small dark pill over the grey picture, so
                it reads over a bright page too. No drawing */}
            {isSea && (
                <ComputerStartScreen
                    step={isStarting ? screen.step : 'ready'}
                    size={{ width, height: screenHeight }}
                    screenSize={computer.screenSize}
                    isLeaving={firstStart.isLeaving}
                    onLeft={firstStart.end}
                    hasWords={false}
                    testId="computer-mini-start"
                />
            )}
            {state.word && !isSea && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span
                        data-testid="computer-mini-state"
                        data-passing={state.isPassing || undefined}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#2A2928] bg-[#191919] px-[11px] py-1 text-[11.5px] font-medium text-[#D6D5C9]"
                    >
                        {state.isPassing && (
                            <Spinner className="h-[11px] w-[11px] border-[1.5px] text-[#B9B8B6]" />
                        )}
                        {state.word}
                    </span>
                </div>
            )}
            {/* MW3-B: the step words on the picture */}
            {!isSea && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-4 text-[11px] text-[#EDEDEF]">
                    {!state.word && <ComputerLiveDot />}
                    <span className="min-w-0 truncate">{words}</span>
                </div>
            )}
            <div className="absolute right-1.5 top-1.5 z-[13] flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                <MiniButton
                    label={isBig ? 'Smaller' : 'Bigger'}
                    testId="computer-mini-size"
                    onClick={() => {
                        writeStorage(BIG_KEY, isBig ? null : '1')
                        setIsBig(!isBig)
                    }}
                >
                    {isBig ? (
                        <Minimize2 className="h-3 w-3" strokeWidth={2.25} />
                    ) : (
                        <Maximize2 className="h-3 w-3" strokeWidth={2.25} />
                    )}
                </MiniButton>
                <MiniButton
                    label="Pop out"
                    testId="computer-mini-popout"
                    onClick={() =>
                        void window.open(
                            `/sessions/${encodeURIComponent(sessionId)}/computer`,
                            '_blank',
                            'noopener'
                        )
                    }
                >
                    <ArrowUpRightFromSquare className="h-3 w-3" strokeWidth={2.25} />
                </MiniButton>
                <MiniButton label="Fold" testId="computer-mini-fold" onClick={() => fold(true)}>
                    <Minus className="h-3 w-3" strokeWidth={2.5} />
                </MiniButton>
            </div>
        </div>
    )
}
