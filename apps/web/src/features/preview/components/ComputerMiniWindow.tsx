import { Minus, Monitor } from 'lucide-react'
import React from 'react'

import { ComputerStartScreen, useFirstStart } from './computer/ComputerStartScreen'
import {
    ComputerScreenSlot,
    WithComputerStream,
    useComputerStream,
    useComputerViewer,
} from './computer/ComputerStream'
import { ComputerLiveDot } from './ComputerLiveDot'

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
 * MW3-B: the picture only, the step words on it, and on hover Fold.
 * One size, in the shape of the computer screen (no empty sides). It starts at the bottom right
 * on every tab, as on Artifacts, and a drag moves it on all tabs.
 * MW5-B: Fold makes it a small pill; a click on the pill opens it again. MW6-B: while the
 * stream is not live the picture goes grey with a small doodle and one word.
 * RN2-B: it shows the session's one stream, the same one as the Computer tab.
 * C1-A (2026-12-21): phones get it too, 132 px wide over the tabs below the phone tab row, with
 * Fold always shown (no hover on a phone) and a drag place of its own.
 * D3-A (2026-12-26): on a phone it stays above the iPhone home bar, as the prompt box does.
 */

const WIDTH = 420
const PHONE_WIDTH = 132
const BORDER = 1
const MARGIN = 12
// the workspace tab bar (h-8) and a gap: the window never goes over the tabs
const TOP_MIN = 32 + 8
// a press that moves less than this is a click
const DRAG_START_PX = 4

const PLACE_KEY = 'december:computer-mini-place'
const PHONE_PLACE_KEY = 'december:computer-mini-place:phone'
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

/** where it starts on every tab: the bottom right, as on Artifacts */
export const START_PLACE: MiniPlace = { right: MARGIN, bottom: MARGIN }

const readPlace = (key: string): MiniPlace => {
    const raw = readStorage(key)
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
            // Intentionally swallowed: a broken value falls back to the start place
        }
    }
    return START_PLACE
}

// env() is not readable from code: the box carries it as a variable, which computes to pixels
const SAFE_BOTTOM_VAR = '--mini-safe-bottom'
const SAFE_BOTTOM_STYLE = {
    [SAFE_BOTTOM_VAR]: 'env(safe-area-inset-bottom, 0px)',
} as React.CSSProperties

/** the least space under the window: the margin, or the home bar when that is higher (D3-A) */
const bottomMinOf = (box: HTMLElement | null): number => {
    if (!box) return MARGIN
    const inset = parseFloat(window.getComputedStyle(box).getPropertyValue(SAFE_BOTTOM_VAR))
    return Number.isFinite(inset) ? Math.max(MARGIN, inset) : MARGIN
}

/** keeps the window inside the pane, under the tab bar and above the home bar */
const clampPlace = (
    place: MiniPlace,
    pane: { width: number; height: number },
    size: { width: number; height: number },
    topMin: number = TOP_MIN,
    bottomMin: number = MARGIN
): MiniPlace => {
    const right = Math.max(MARGIN, Math.min(place.right, pane.width - size.width - MARGIN))
    if (place.top !== undefined) {
        return {
            right,
            top: Math.max(topMin, Math.min(place.top, pane.height - size.height - bottomMin)),
        }
    }
    return {
        right,
        bottom: Math.max(
            bottomMin,
            Math.min(place.bottom ?? MARGIN, pane.height - size.height - topMin)
        ),
    }
}

/**
 * The window's size: the picture inside the border has the exact shape of the computer screen,
 * so it has no empty sides. Always WIDTH wide, smaller only when the pane has no room for it.
 * `pane` is null until it is measured
 */
export const miniSize = (
    screenSize: { width: number; height: number },
    pane: { width: number; height: number } | null,
    isPhone: boolean = false
): { width: number; height: number } => {
    const shape = screenSize.width / screenSize.height
    const width = isPhone ? PHONE_WIDTH : WIDTH
    const topMin = isPhone ? MARGIN : TOP_MIN
    const maxWidth = pane ? Math.min(width, Math.max(1, pane.width - 2 * MARGIN)) : width
    const maxHeight = pane ? Math.max(1, pane.height - topMin - MARGIN) : Infinity
    const border = 2 * BORDER
    const inner = Math.max(1, Math.min(maxWidth - border, (maxHeight - border) * shape))
    return {
        width: Math.round(inner) + border,
        height: Math.round(inner / shape) + border,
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
    /** shows the Computer tab */
    onOpen: () => void
}

export const ComputerMiniWindow: React.FC<ComputerMiniWindowProps> = (props) => {
    const { sessionId, machineStatus } = props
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
            className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border border-white/[0.08] bg-[#191919]/85 text-[#D6D5D4] backdrop-blur-sm transition-colors hover:bg-[#2A2A2A] active:bg-[#2A2A2A] hover:text-white outline-none focus-visible:bg-[#2A2A2A] focus-visible:text-white cursor-pointer"
        >
            {children}
        </button>
    </Tooltip>
)

const MiniWindow: React.FC<ComputerMiniWindowProps> = ({ sessionId, lastStep, onOpen }) => {
    const isPhone = useIsPhone()
    const placeKey = isPhone ? PHONE_PLACE_KEY : PLACE_KEY
    // the phone's window sits under the phone tab row, which is outside its pane
    const topMin = isPhone ? MARGIN : TOP_MIN
    const boxRef = React.useRef<HTMLElement | null>(null)
    const setBox = React.useCallback((element: HTMLElement | null) => {
        boxRef.current = element
    }, [])
    const [pane, setPane] = React.useState<{ width: number; height: number } | null>(null)
    const [isFolded, setIsFolded] = React.useState(() => readStorage(foldedKey(sessionId)) === '1')
    React.useEffect(() => {
        setIsFolded(readStorage(foldedKey(sessionId)) === '1')
    }, [sessionId])
    const [place, setPlace] = React.useState<MiniPlace>(() => readPlace(placeKey))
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

    const { width, height } = miniSize(computer.screenSize, pane, isPhone)

    const paneSize = () => {
        const pane = boxRef.current?.parentElement
        if (!pane) return { width: 0, height: 0 }
        const rect = cssRect(pane)
        return { width: rect.width, height: rect.height }
    }
    const boxSize = () => {
        if (!boxRef.current) return { width, height }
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
        drag.last = clampPlace(moved, paneSize(), boxSize(), topMin, bottomMinOf(boxRef.current))
        setPlace(drag.last)
    }

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        dragRef.current = null
        event.currentTarget.releasePointerCapture?.(event.pointerId)
        if (!drag) return
        if (drag.moved) {
            writeStorage(placeKey, JSON.stringify(drag.last))
            return
        }
        onOpen()
    }

    // the pane's size sets the window's size, and a smaller pane (the chat grew) or a new screen
    // shape keeps it inside the pane. A layout effect: the first paint has the right size
    React.useLayoutEffect(() => {
        const box = boxRef.current
        const pane = box?.parentElement
        if (!box || !pane || typeof ResizeObserver === 'undefined') return
        const fit = () => {
            const paneRect = cssRect(pane)
            if (paneRect.width <= 0 || paneRect.height <= 0) return
            setPane((current) =>
                current?.width === paneRect.width && current.height === paneRect.height
                    ? current
                    : { width: paneRect.width, height: paneRect.height }
            )
            const rect = cssRect(box)
            setPlace((current) => {
                const next = clampPlace(current, paneRect, rect, topMin, bottomMinOf(box))
                return samePlace(next, current) ? current : next
            })
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(pane)
        observer.observe(box)
        return () => observer.disconnect()
    }, [isFolded, topMin])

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
                className="absolute z-[30] flex max-w-[260px] items-center gap-2 rounded-full border border-[#313131] bg-[#1F1F1F] py-1 pl-1 pr-3 text-[11.5px] text-[#D6D5D4] shadow-[0_6px_16px_rgba(0,0,0,0.35)] transition-colors hover:bg-[#262626] active:bg-[#262626] hover:text-[#EDEDEF] outline-none focus-visible:border-white/15 cursor-pointer font-sans"
                style={{ ...(isPhone && SAFE_BOTTOM_STYLE), ...placeStyle(place) }}
            >
                {/* the screen's last picture; with none yet, a grey screen mark (not a black blot) */}
                <span className="relative flex h-[22px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#2A2A2A] text-[#8E8D8C]">
                    {picture ? (
                        <img
                            src={picture}
                            alt=""
                            draggable={false}
                            className={cn(
                                'h-full w-full object-cover',
                                state.word && 'grayscale brightness-[0.55]'
                            )}
                        />
                    ) : (
                        <Monitor
                            className="h-3 w-3"
                            strokeWidth={2}
                            aria-hidden="true"
                            data-testid="computer-mini-pill-mark"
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
            style={{ width, height, ...(isPhone && SAFE_BOTTOM_STYLE), ...placeStyle(place) }}
        >
            {picture && (
                <img
                    src={picture}
                    alt=""
                    data-testid="computer-mini-picture"
                    draggable={false}
                    className={cn(
                        // an old picture of another shape fills the box too
                        'absolute inset-0 h-full w-full object-cover object-top',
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
                    size={{ width, height }}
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
            {/* no hover on a phone: Fold is always there */}
            <div
                className={cn(
                    'absolute right-1.5 top-1.5 z-[13] flex gap-1 transition-opacity',
                    isPhone
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                )}
            >
                <MiniButton label="Fold" testId="computer-mini-fold" onClick={() => fold(true)}>
                    <Minus className="h-3 w-3" strokeWidth={2.5} />
                </MiniButton>
            </div>
        </div>
    )
}
