import React from 'react'
import { createPortal } from 'react-dom'

import { Collapse, ROW, TrailingChevron } from './StepRows'

import { computerStepWords } from '@/features/chat/lib/computerSteps'
import { parseToolInput, stepFailed, type CommandBlock } from '@/features/chat/lib/toolSteps'
import { useComputerStepOf } from '@/features/preview/hooks/useComputerActivity'
import {
    getComputerActivity,
    loadComputerSteps,
    stepClock,
    stepOfToolCall,
    subscribeComputerActivity,
} from '@/features/preview/lib/computerActivity'
import { requestComputerStep } from '@/features/preview/lib/computerScreen'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

/**
 * DT2-B and UC1-D: a turn's computer and browser steps under one row, "Used the computer ·
 * 4 steps". The words open the Computer tab with Steps open on the row's first step, and
 * the row's steps are marked there. Under the row the steps show as small pictures (PO1-A:
 * always, the arrow folds one row); a picture shows large on hover and opens its step in
 * the Computer tab on a click. The tab never changes by itself.
 *
 * WT1-B + WT2-B: only steps with a picture are in the row and its count. A wait never has
 * one, and neither does a step whose screenshot failed or a browser step that took none.
 */

type StepState = 'done' | 'failed' | 'live'

const stateOf = (block: CommandBlock): StepState =>
    block.status === 'running' ? 'live' : stepFailed(block) ? 'failed' : 'done'

const Dot: React.FC<{ state: StepState }> = ({ state }) => (
    <span
        aria-hidden="true"
        data-step-state={state}
        className={cn(
            'h-[6px] w-[6px] shrink-0 rounded-full transition-colors duration-300 motion-reduce:transition-none',
            state === 'live' && 'bg-[#87B2F4]',
            state === 'failed' && 'bg-[#F87171]',
            state === 'done' && 'bg-[#5E5D5C]'
        )}
    />
)

/** the step ids the tool calls of a row made, as far as they are known here */
const stepIdsOf = (sessionId: string, toolCallIds: string[]): string[] => {
    const activity = getComputerActivity(sessionId)
    return toolCallIds
        .map((toolCallId) => stepOfToolCall(activity, toolCallId)?.stepId)
        .filter((stepId): stepId is string => Boolean(stepId))
}

/**
 * Opens the Computer tab on the step one tool call made, with the row's steps marked
 * (UC1-B). A step the page does not know yet is read from the saved list first.
 */
const openComputerOnStep = (
    sessionId: string | null | undefined,
    toolCallId: string,
    rowToolCallIds: string[]
) => {
    requestWorkspaceTab('desktop')
    if (!sessionId) return
    const ask = () => {
        const step = stepOfToolCall(getComputerActivity(sessionId), toolCallId)
        if (step) requestComputerStep(sessionId, step.stepId, stepIdsOf(sessionId, rowToolCallIds))
        return Boolean(step)
    }
    if (!ask()) void loadComputerSteps(sessionId).then(ask)
}

/** WT1-B: a wait takes no screenshot, so it never has a picture */
export const isWaitStep = (block: CommandBlock): boolean =>
    (block.toolName || '').toLowerCase() === 'computer' &&
    String(parseToolInput(block.toolInput).action || '') === 'wait'

type PictureState = 'yes' | 'no' | 'pending'

/**
 * WT1-B + WT2-B: whether one step of a row has a picture. `yes` once its step says so, or
 * while it runs; `no` for a wait, a step that says it has none, a failed call (it saves no
 * step), and a finished call the saved list has no step for; `pending` until that is known.
 * `listRead`: the saved list was read after the row's turn ended
 */
export const pictureStateOf = (
    block: CommandBlock,
    step: { hasPicture: boolean } | null,
    turnLive: boolean,
    listRead: boolean
): PictureState => {
    if (isWaitStep(block)) return 'no'
    if (step) return step.hasPicture ? 'yes' : 'no'
    if (block.status === 'running') return 'yes'
    if (stepFailed(block)) return 'no'
    // a live turn's step event may come a moment after its tool call ends
    return listRead && !turnLive ? 'no' : 'pending'
}

/**
 * The steps of a row that have a picture (WT1-B + WT2-B), and whether some are not known
 * yet. A finished row whose steps the page did not see reads the saved list once
 */
const usePictureSteps = (
    blocks: CommandBlock[],
    sessionId: string | null | undefined,
    turnLive: boolean
) => {
    const [, setVersion] = React.useState(0)
    React.useEffect(() => {
        if (!sessionId) return undefined
        return subscribeComputerActivity(sessionId, () => setVersion((value) => value + 1))
    }, [sessionId])
    const [listRead, setListRead] = React.useState(false)
    const activity = sessionId ? getComputerActivity(sessionId) : null
    const states = blocks.map((block) =>
        pictureStateOf(
            block,
            activity ? stepOfToolCall(activity, block.toolCallId) : null,
            turnLive,
            listRead || !sessionId
        )
    )
    const isPending = states.includes('pending')
    React.useEffect(() => {
        if (!sessionId || turnLive || !isPending || listRead) return undefined
        let current = true
        void loadComputerSteps(sessionId).then(() => {
            if (current) setListRead(true)
        })
        return () => {
            current = false
        }
    }, [sessionId, turnLive, isPending, listRead])
    const shown = blocks.filter((_, index) => states[index] !== 'no')
    return { shown, isPending }
}

/** H1-B: as wide as the small Computer window */
const POPOVER_WIDTH = 420
/** the border and padding on both sides of the picture */
const POPOVER_FRAME = 12
/** the frame and the line of words under the picture */
const POPOVER_EXTRA = 34
const POPOVER_GAP = 4
const WINDOW_EDGE = 8
const HOVER_DELAY_MS = 120

/**
 * Where the large picture goes: under the small one, or over it when there is more room. In a
 * low or narrow window it gets smaller, so it never covers the small picture under the mouse.
 */
export const stepPicturePlace = (
    rect: { top: number; bottom: number; left: number },
    viewport: { width: number; height: number }
) => {
    const width = Math.min(POPOVER_WIDTH, viewport.width - 2 * WINDOW_EDGE)
    const fullHeight = ((width - POPOVER_FRAME) * 3) / 4
    const roomBelow = viewport.height - rect.bottom - POPOVER_GAP - WINDOW_EDGE
    const roomAbove = rect.top - POPOVER_GAP - WINDOW_EDGE
    const isBelow = roomBelow >= fullHeight + POPOVER_EXTRA || roomBelow >= roomAbove
    const room = (isBelow ? roomBelow : roomAbove) - POPOVER_EXTRA
    const pictureHeight = Math.round(Math.max(0, Math.min(fullHeight, room)))
    const shownWidth = Math.round((pictureHeight * 4) / 3) + POPOVER_FRAME
    return {
        top: isBelow
            ? rect.bottom + POPOVER_GAP
            : rect.top - POPOVER_GAP - POPOVER_EXTRA - pictureHeight,
        left: Math.max(WINDOW_EDGE, Math.min(rect.left, viewport.width - shownWidth - WINDOW_EDGE)),
        width: shownWidth,
        pictureHeight,
    }
}

/** the large picture of one step and its time, beside the hovered small one */
const StepPicturePopover: React.FC<{
    anchor: HTMLElement
    sessionId: string
    toolCallId: string
}> = ({ anchor, sessionId, toolCallId }) => {
    const { step, picture, isUnknown } = useComputerStepOf(sessionId, toolCallId, true)
    const [place] = React.useState(() => stepPicturePlace(cssRect(anchor), viewportSize()))
    if (isUnknown || typeof document === 'undefined') return null
    return createPortal(
        <div
            role="tooltip"
            data-testid="computer-step-popover"
            // MO6: the picture fades in and rises 6 px in 120 ms
            className="fixed z-[200] rounded-[8px] border border-[#333] bg-[#1E1E1E] p-[5px] shadow-[0_10px_24px_rgba(0,0,0,0.65)] pointer-events-none font-sans animate-step-picture-in"
            style={{ top: place.top, left: place.left, width: place.width }}
        >
            {picture ? (
                <img
                    src={picture}
                    alt=""
                    data-testid="computer-step-picture"
                    className="block w-full rounded-[5px] bg-white object-contain"
                    style={{ height: place.pictureHeight }}
                />
            ) : picture === undefined ? (
                <div
                    className="w-full rounded-[5px] bg-[#262626] motion-safe:animate-pulse"
                    style={{ height: place.pictureHeight }}
                />
            ) : null}
            <div className="px-[2px] pt-[4px] text-[11px] text-[#8E8D8C]">
                {step ? `${stepClock(step.at)} · ` : ''}click to open in Computer
            </div>
        </div>,
        document.body
    )
}

/** UC3-A: a picture in the chat is 112 x 84 px */
const TILE_WIDTH = 112
const TILE_GAP = 8

/**
 * One step as a small picture with its number and words. Its picture is read once the tile
 * nears the window. Hover shows the large picture, a click opens the step in Computer.
 */
const StepTile: React.FC<{
    block: CommandBlock
    number: number
    sessionId?: string | null
    onOpen: () => void
    /** the click ended a drag of the row: it opens nothing */
    wasDragged: () => boolean
}> = ({ block, number, sessionId, onOpen, wasDragged }) => {
    const { verb, target } = computerStepWords(block)
    const words = target ? `${verb} ${target}` : verb
    const state = stateOf(block)
    const tileRef = React.useRef<HTMLButtonElement | null>(null)
    const [inView, setInView] = React.useState(typeof IntersectionObserver === 'undefined')
    React.useEffect(() => {
        const tile = tileRef.current
        if (!tile || inView || typeof IntersectionObserver === 'undefined') return undefined
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) setInView(true)
            },
            // PO1-A: every row is open, so a tile reads its picture once it nears the
            // window, not when its row mounts far up the chat
            { root: null, rootMargin: '300px 0px' }
        )
        observer.observe(tile)
        return () => observer.disconnect()
    }, [inView])
    const { picture } = useComputerStepOf(sessionId, block.toolCallId, inView)

    // the hovered tile, once the mouse rests on it
    const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)
    const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const stopTimer = () => {
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = null
    }
    React.useEffect(() => stopTimer, [])
    // a mouse only: a tap on a phone opens the step, with no large picture first
    const handleEnter = (event: React.PointerEvent) => {
        if (event.pointerType && event.pointerType !== 'mouse') return
        stopTimer()
        timerRef.current = setTimeout(() => setAnchor(tileRef.current), HOVER_DELAY_MS)
    }
    const handleLeave = () => {
        stopTimer()
        setAnchor(null)
    }
    const handleClick = () => {
        handleLeave()
        if (wasDragged()) return
        onOpen()
    }

    const failure = state === 'failed' ? block.output?.trim() : ''
    return (
        <div className="shrink-0" onPointerEnter={handleEnter} onPointerLeave={handleLeave}>
            <button
                ref={tileRef}
                type="button"
                data-testid="computer-step-row"
                onClick={handleClick}
                title={failure || words}
                className="group/tile flex flex-col gap-[3px] text-left outline-none cursor-pointer"
                style={{ width: TILE_WIDTH }}
            >
                <span
                    className={cn(
                        'block h-[84px] w-full overflow-hidden rounded-[5px] border bg-[#222222] transition-colors',
                        state === 'failed'
                            ? 'border-[#F87171]/60'
                            : 'border-[#333] group-hover/tile:border-[#555] group-focus-visible/tile:border-[#87B2F4]',
                        picture === undefined && inView && 'motion-safe:animate-pulse'
                    )}
                >
                    {picture && (
                        <img
                            src={picture}
                            alt=""
                            draggable={false}
                            className="h-full w-full object-cover object-top animate-chat-row-in"
                        />
                    )}
                </span>
                <span className="flex min-w-0 items-center gap-[5px] text-[11px] leading-tight text-[#8E8D8C] group-hover/tile:text-[#C4C3C2]">
                    {state !== 'done' && <Dot state={state} />}
                    <span className="truncate">
                        <span className="font-mono text-[#5E5D5C]">{number}</span> {words}
                    </span>
                </span>
            </button>
            {anchor && sessionId && (
                <StepPicturePopover
                    anchor={anchor}
                    sessionId={sessionId}
                    toolCallId={block.toolCallId}
                />
            )}
        </div>
    )
}

/** the fade of the row's edges: the right one while there is more, the left once moved */
export const filmMask = (edges: { left: boolean; right: boolean }): string | undefined => {
    if (!edges.left && !edges.right) return undefined
    const start = edges.left ? 'transparent 0, #000 28px' : '#000 0'
    const end = edges.right ? '#000 84%, transparent 100%' : '#000 100%'
    return `linear-gradient(to right, ${start}, ${end})`
}

/** one line of a wheel that counts in lines */
const WHEEL_LINE_PX = 40

/** a drag shorter than this is a click */
const DRAG_SLOP_PX = 4

/**
 * UC2-B: the row of pictures has no scroll bar. It fades out at the right edge while there
 * is more, and at the left once it has moved. The wheel, a drag and the arrow keys move it;
 * a plain wheel turn moves it sideways too, until the row is at its end.
 */
const StepFilm: React.FC<{ blocks: CommandBlock[]; sessionId?: string | null }> = ({
    blocks,
    sessionId,
}) => {
    const [film, setFilm] = React.useState<HTMLDivElement | null>(null)
    const [edges, setEdges] = React.useState({ left: false, right: false })
    const measure = React.useCallback(() => {
        if (!film) return
        const left = film.scrollLeft > 2
        const right = film.scrollWidth - film.scrollLeft - film.clientWidth > 2
        setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
    }, [film])
    React.useLayoutEffect(() => {
        measure()
        if (!film || typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(measure)
        observer.observe(film)
        return () => observer.disconnect()
    }, [film, measure, blocks.length])

    // a plain wheel turn moves the row sideways. React's wheel listener cannot stop the
    // page from scrolling, so this one is added by hand
    React.useEffect(() => {
        if (!film) return undefined
        const onWheel = (event: WheelEvent) => {
            if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
            const room =
                event.deltaY > 0
                    ? film.scrollWidth - film.scrollLeft - film.clientWidth
                    : film.scrollLeft
            // at its end the row lets the chat scroll
            if (room <= 1) return
            event.preventDefault()
            // a mouse may count the wheel in lines or pages, not pixels
            const unit =
                event.deltaMode === 1 ? WHEEL_LINE_PX : event.deltaMode === 2 ? film.clientWidth : 1
            film.scrollLeft += event.deltaY * unit
        }
        film.addEventListener('wheel', onWheel, { passive: false })
        return () => film.removeEventListener('wheel', onWheel)
    }, [film])

    // a drag with the mouse moves the row; the click that ends a drag opens nothing
    const dragRef = React.useRef<{ x: number; left: number; moved: boolean } | null>(null)
    const draggedRef = React.useRef(false)
    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'mouse' || event.button !== 0 || !film) return
        dragRef.current = { x: event.clientX, left: film.scrollLeft, moved: false }
        draggedRef.current = false
    }
    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        if (!drag || !film) return
        const delta = event.clientX - drag.x
        if (!drag.moved && Math.abs(delta) < DRAG_SLOP_PX) return
        drag.moved = true
        draggedRef.current = true
        film.scrollLeft = drag.left - delta
    }
    const endDrag = () => {
        dragRef.current = null
    }
    const wasDragged = React.useCallback(() => {
        const dragged = draggedRef.current
        draggedRef.current = false
        return dragged
    }, [])

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!film || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return
        event.preventDefault()
        const step = (TILE_WIDTH + TILE_GAP) * (event.key === 'ArrowRight' ? 1 : -1)
        film.scrollLeft += step
    }

    const toolCallIds = React.useMemo(() => blocks.map((block) => block.toolCallId), [blocks])
    const mask = filmMask(edges)
    return (
        <div
            ref={setFilm}
            data-testid="computer-step-film"
            role="group"
            aria-label="Computer steps"
            onScroll={measure}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerLeave={endDrag}
            onKeyDown={handleKeyDown}
            className="my-[3px] ml-[2px] flex items-start overflow-x-auto pl-[13px] no-scrollbar select-none"
            style={{ gap: TILE_GAP, maskImage: mask, WebkitMaskImage: mask }}
        >
            {blocks.map((block, index) => (
                <StepTile
                    key={block.toolCallId}
                    block={block}
                    number={index + 1}
                    sessionId={sessionId}
                    wasDragged={wasDragged}
                    onOpen={() => openComputerOnStep(sessionId, block.toolCallId, toolCallIds)}
                />
            ))}
        </div>
    )
}

/**
 * "Used the computer · 4 steps": the words open the Computer tab on the row's first step
 * (UC1-B), the pictures show under it (UC1-C). PO1-A: open live, after the turn and after a
 * reload; the arrow folds this row until the page loads again. A row with no picture at all
 * shows nothing (WT1-B + WT2-B)
 */
export const ComputerStepsRow: React.FC<{
    blocks: CommandBlock[]
    active: boolean
    sessionId?: string | null
}> = React.memo(({ blocks, active, sessionId }) => {
    const [open, setOpen] = React.useState(true)
    const { shown, isPending } = usePictureSteps(blocks, sessionId, active)

    const states = shown.map(stateOf)
    const state: StepState = states.includes('live')
        ? 'live'
        : states.every((s) => s === 'failed')
          ? 'failed'
          : 'done'
    const count = shown.length
    const openRow = () => {
        const first = shown[0]
        if (!first) return
        openComputerOnStep(
            sessionId,
            first.toolCallId,
            shown.map((block) => block.toolCallId)
        )
    }
    if (count === 0 && !isPending) return null

    return (
        <div className="min-w-0" data-testid="computer-steps">
            <div className={ROW}>
                <button
                    type="button"
                    onClick={openRow}
                    data-testid="computer-steps-open"
                    className="flex min-w-0 items-center gap-[7px] cursor-pointer hover:text-[#C4C3C2]"
                >
                    <Dot state={state} />
                    <span className="truncate">
                        {state === 'live' ? 'Using the computer' : 'Used the computer'}
                        <span className="text-[#5E5D5C]"> · </span>
                        {count} {count === 1 ? 'step' : 'steps'}
                    </span>
                </button>
                <button
                    type="button"
                    onClick={() => setOpen(!open)}
                    aria-expanded={open}
                    aria-label={open ? 'Hide steps' : 'Show steps'}
                    className="flex items-center px-1 cursor-pointer outline-none"
                >
                    <TrailingChevron open={open} />
                </button>
            </div>
            <Collapse open={open}>
                <StepFilm blocks={shown} sessionId={sessionId} />
            </Collapse>
        </div>
    )
})
ComputerStepsRow.displayName = 'ComputerStepsRow'
