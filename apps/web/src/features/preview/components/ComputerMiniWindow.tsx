import React from 'react'

import {
    ComputerScreenSlot,
    WithComputerStream,
    useComputerStream,
    useComputerViewer,
} from './computer/ComputerStream'
import { ComputerLiveDot } from './ComputerLiveDot'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { ComputerStepRef } from '@/features/preview/lib/computerActivity'

import { useAppStore } from '@/app/store'
import { loadStepPicture } from '@/features/preview/lib/computerActivity'
import { CloseButton } from '@/shared/components/ui/CloseButton'
import { cssRect, toCssPx } from '@/shared/lib/pageZoom'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/**
 * DT3-A: while the agent uses the screen and another workspace tab shows, a small live picture
 * of the screen sits in the corner of the workspace pane. Read only. A click goes to Computer,
 * a drag moves it (kept for the browser tab), x hides it until the next message of the user.
 * Desktop only. RN2-B: it shows the session's one stream, the same one as the Computer tab, so
 * going to another tab and back opens no new connection.
 */

const WIDTH = 240
const SCREEN_HEIGHT = 180
const MARGIN = 12
// a press that moves less than this is a click
const DRAG_START_PX = 4

const PLACE_KEY = 'december:computer-mini-place'
const hiddenKey = (sessionId: string) => `december:computer-mini-hidden:${sessionId}`

interface Place {
    right: number
    bottom: number
}

const readStorage = (key: string): string | null => {
    try {
        return window.sessionStorage.getItem(key)
    } catch {
        // Intentionally swallowed: storage off (private mode): nothing kept
        return null
    }
}

const writeStorage = (key: string, value: string) => {
    try {
        window.sessionStorage.setItem(key, value)
    } catch {
        // Intentionally swallowed: storage off (private mode): kept for this page only
    }
}

const readPlace = (): Place => {
    const raw = readStorage(PLACE_KEY)
    if (raw) {
        try {
            const place = JSON.parse(raw)
            if (Number.isFinite(place?.right) && Number.isFinite(place?.bottom)) {
                return { right: place.right, bottom: place.bottom }
            }
        } catch {
            // Intentionally swallowed: a broken value falls back to the corner
        }
    }
    return { right: MARGIN, bottom: MARGIN }
}

/** keeps the window inside the pane */
const clampPlace = (place: Place, pane: { width: number; height: number }, height: number) => ({
    right: Math.max(MARGIN, Math.min(place.right, pane.width - WIDTH - MARGIN)),
    bottom: Math.max(MARGIN, Math.min(place.bottom, pane.height - height - MARGIN)),
})

/** the id of the user's last message: x hides the window until it changes */
const useLastUserMessageId = () =>
    useAppStore((state) => {
        for (let index = state.messages.length - 1; index >= 0; index--) {
            const message = state.messages[index]!
            if (message.role === 'user') return message.id
        }
        return ''
    })

interface ComputerMiniWindowProps {
    sessionId: string
    machineStatus: MachineStatus
    /** the agent's newest screen step: its words and picture until the stream draws */
    lastStep: ComputerStepRef | null
    /** shows the Computer tab */
    onOpen: () => void
}

export const ComputerMiniWindow: React.FC<ComputerMiniWindowProps> = ({
    sessionId,
    machineStatus,
    lastStep,
    onOpen,
}) => {
    const isPhone = useIsPhone()
    const lastUserMessageId = useLastUserMessageId()
    const [hiddenFor, setHiddenFor] = React.useState(() => readStorage(hiddenKey(sessionId)))
    React.useEffect(() => {
        setHiddenFor(readStorage(hiddenKey(sessionId)))
    }, [sessionId])
    const isHidden = hiddenFor !== null && hiddenFor === lastUserMessageId

    if (isPhone || isHidden) return null
    return (
        <WithComputerStream sessionId={sessionId} machineStatus={machineStatus}>
            <MiniWindow
                sessionId={sessionId}
                machineStatus={machineStatus}
                lastStep={lastStep}
                onOpen={onOpen}
                onHide={() => {
                    writeStorage(hiddenKey(sessionId), lastUserMessageId)
                    setHiddenFor(lastUserMessageId)
                }}
            />
        </WithComputerStream>
    )
}

const MiniWindow: React.FC<ComputerMiniWindowProps & { onHide: () => void }> = ({
    sessionId,
    lastStep,
    onOpen,
    onHide,
}) => {
    const boxRef = React.useRef<HTMLDivElement | null>(null)
    const [place, setPlace] = React.useState<Place>(readPlace)
    const dragRef = React.useRef<{
        x: number
        y: number
        start: Place
        last: Place
        moved: boolean
    } | null>(null)

    // the session's one stream (RN2-B), read only here: the stream takes mouse and keys only
    // from the Computer tab
    const { screen, computer, host } = useComputerStream()
    useComputerViewer('mini', true)
    const { connection } = computer

    // until the stream draws: the newest step's picture, else the screen's last one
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
    const picture = stepPicture?.src ?? screen.lastPicture
    const isStreaming = connection === 'connected'

    const paneSize = () => {
        const pane = boxRef.current?.parentElement
        if (!pane) return { width: 0, height: 0 }
        const rect = cssRect(pane)
        return { width: rect.width, height: rect.height }
    }
    const boxHeight = () => (boxRef.current ? cssRect(boxRef.current).height : 0)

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
        drag.last = clampPlace(
            { right: drag.start.right - dx, bottom: drag.start.bottom - dy },
            paneSize(),
            boxHeight()
        )
        setPlace(drag.last)
    }

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        dragRef.current = null
        event.currentTarget.releasePointerCapture?.(event.pointerId)
        if (!drag) return
        if (drag.moved) {
            writeStorage(PLACE_KEY, JSON.stringify(drag.last))
            return
        }
        onOpen()
    }

    // a smaller pane (the chat grew) keeps the window inside it
    React.useEffect(() => {
        const box = boxRef.current
        const pane = box?.parentElement
        if (!box || !pane || typeof ResizeObserver === 'undefined') return
        const fit = () => {
            const paneRect = cssRect(pane)
            if (paneRect.width <= 0 || paneRect.height <= 0) return
            const height = cssRect(box).height
            setPlace((current) => {
                const next = clampPlace(current, paneRect, height)
                return next.right === current.right && next.bottom === current.bottom
                    ? current
                    : next
            })
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(pane)
        return () => observer.disconnect()
    }, [])

    return (
        <div
            ref={boxRef}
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
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpen()
                }
            }}
            className="absolute z-[30] overflow-hidden rounded-[8px] border border-[#333] bg-[#191919] shadow-[0_10px_26px_rgba(0,0,0,0.65)] cursor-pointer select-none touch-none outline-none font-sans"
            style={{ width: WIDTH, right: place.right, bottom: place.bottom }}
        >
            <div className="flex items-center gap-1.5 py-1 pl-2 pr-1 text-[11px] text-[#B9B8B6]">
                <ComputerLiveDot />
                <span className="shrink-0">Computer</span>
                <span className="ml-auto min-w-0 truncate text-[#8E8D8C]">
                    {/* Q2: a passing state is said here, in the line, not on a card */}
                    {!isStreaming && connection === 'connecting'
                        ? computer.hasConnected
                            ? 'Reconnecting'
                            : 'Connecting'
                        : (lastStep?.label ?? '')}
                </span>
                <CloseButton
                    label="Hide"
                    data-testid="computer-mini-hide"
                    onPointerDown={(event) => event.stopPropagation()}
                    onPointerUp={(event) => event.stopPropagation()}
                    onClick={(event) => {
                        event.stopPropagation()
                        onHide()
                    }}
                    className="w-5 h-5"
                />
            </div>
            <div className="relative bg-black" style={{ height: SCREEN_HEIGHT }}>
                {picture && (
                    <img
                        src={picture}
                        alt=""
                        data-testid="computer-mini-picture"
                        draggable={false}
                        className={cn(
                            'absolute inset-0 h-full w-full object-contain',
                            isStreaming && 'invisible'
                        )}
                    />
                )}
                {/* noVNC draws here; read only, so it takes no mouse */}
                <ComputerScreenSlot
                    host={host}
                    isActive
                    className={cn(
                        'absolute inset-0 pointer-events-none',
                        !isStreaming && 'invisible'
                    )}
                />
            </div>
        </div>
    )
}
