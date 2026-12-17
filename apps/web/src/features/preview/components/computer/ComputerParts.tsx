import React from 'react'

import computerWallpaper from '../../../../../assets/computer-wallpaper.png'

import type { ScreenMachine } from '@/features/preview/api/screen'
import type { BrowserStep } from '@/features/preview/api/workspace'

import {
    isClickStep,
    machineWords,
    pointerPlace,
    type ComputerPointer,
} from '@/features/preview/lib/computerScreen'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Spinner } from '@/shared/components/ui/Spinner'
import { cn } from '@/shared/lib/utils'

/** a button on the wallpaper: light, like the wallpaper itself */
export const computerWallpaperButtonClass =
    'h-7 px-3 rounded-md border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#111114] hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default'

/** an error line on the wallpaper */
export const computerWallpaperErrorClass = 'text-[12px] text-[#DC2626]'

/** CS7-B: the main button of a state card, the chat's light main button (Retry) */
export const computerCardButtonClass =
    'mt-2 rounded-[8px] border border-[#EDEDED] bg-[#EDEDED] px-3 py-1 text-[12px] font-medium text-[#141414] hover:bg-white transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#87B2F4] disabled:opacity-60 disabled:cursor-default'

/** the small action inside a state pill (Try now, Cancel) */
export const computerPillLinkClass =
    'shrink-0 text-[12.5px] text-[#87B2F4] hover:underline cursor-pointer outline-none focus-visible:underline disabled:opacity-60 disabled:cursor-default'

/**
 * what is behind a state card: the screen's last picture, or the December wallpaper when
 * there is none. plain: as it was (a drop's first 1.5 s, RN3); grey: a passing state, so a
 * frozen frame is not taken for live (CS6-B); dim: a state that needs a click
 */
export type ComputerBackdropTone = 'plain' | 'grey' | 'dim'

export const ComputerBackdrop: React.FC<{
    picture: string | null
    tone: ComputerBackdropTone
    testId?: string
}> = ({ picture, tone, testId }) => (
    <div className="absolute inset-0 bg-black">
        <img
            data-testid={testId ?? (picture ? 'computer-cover-picture' : 'computer-wallpaper')}
            data-tone={tone}
            src={picture ?? computerWallpaper}
            alt=""
            draggable={false}
            className={cn(
                'absolute inset-0 h-full w-full transition-[filter,opacity] duration-200',
                picture ? 'object-contain' : 'object-cover',
                tone === 'grey' && 'grayscale opacity-80',
                tone === 'dim' && 'grayscale brightness-[.45]'
            )}
        />
    </div>
)

/**
 * A state of the Computer that waits for a click (paused, lost, asleep, stopped, refused):
 * one card in the middle of the screen's box, on its dim last picture. A title, one grey
 * line, and the button. No drawing (review C1-A)
 */
export const ComputerStateCard: React.FC<{
    title: string
    sub?: string
    error?: string | null
    isPhone?: boolean
    testId?: string
    children?: React.ReactNode
}> = ({ title, sub, error, isPhone = false, testId, children }) => (
    <div className="absolute inset-0 z-[12] flex items-center justify-center p-3 font-sans select-none">
        <div
            data-testid={testId}
            role="status"
            className="computer-card-in flex max-w-full flex-col items-center rounded-xl border border-[#2A2928] bg-[#191919] px-6 pb-4 pt-[15px] text-center shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
            style={{ minWidth: isPhone ? 150 : 190 }}
        >
            <h2 className="text-[14.5px] font-medium text-[#D6D5C9]">{title}</h2>
            {sub && !isPhone && <p className="mt-0.5 text-[12.5px] text-[#8E8D8C]">{sub}</p>}
            {error && <p className="mt-1 max-w-[260px] text-[12px] text-[#F87171]">{error}</p>}
            {children}
        </div>
    </div>
)

/**
 * A state of the Computer that passes without a click (connecting, reconnecting, waking,
 * starting): one small pill in the middle of the screen's box, on its grey last picture.
 * The app's spinner, one word, and a small action behind a thin line (Try now, Cancel).
 * No drawing (review C2-A). An error gets its own line under the pill
 */
export const ComputerStatePill: React.FC<{
    title: string
    error?: string | null
    testId?: string
    children?: React.ReactNode
}> = ({ title, error, testId, children }) => (
    <div className="absolute inset-0 z-[12] flex flex-col items-center justify-center gap-2 p-3 font-sans select-none">
        <div
            data-testid={testId}
            data-passing="true"
            role="status"
            className="computer-card-in flex max-w-full items-center gap-[9px] rounded-full border border-[#2A2928] bg-[#191919] py-[7px] pl-[11px] pr-[15px] shadow-[0_8px_22px_rgba(0,0,0,0.45)]"
        >
            <Spinner className="text-[#B9B8B6]" />
            <h2 className="min-w-0 truncate text-[13px] font-medium text-[#D6D5C9]">{title}</h2>
            {children && (
                <span className="ml-0.5 flex shrink-0 items-center border-l border-[#333] pl-[11px]">
                    {children}
                </span>
            )}
        </div>
        {error && (
            <p className="max-w-[260px] rounded-lg border border-[#2A2928] bg-[#191919] px-2.5 py-1 text-center text-[12px] text-[#F87171]">
                {error}
            </p>
        )}
    </div>
)

/**
 * RC2-A: the agent's pointer, drawn over the stream at its last mouse place, with a ring on
 * a click. The ring is keyed by the step, so each click draws it again.
 */
export const ComputerPointerMark: React.FC<{
    pointer: ComputerPointer | null
    screenSize: { width: number; height: number }
}> = ({ pointer, screenSize }) => {
    const place = pointerPlace(pointer, screenSize)
    if (!pointer || !place) return null
    return (
        <div
            data-testid="computer-agent-pointer"
            aria-hidden
            className="pointer-events-none absolute z-10 transition-[left,top] duration-300 ease-out"
            style={{ left: `${place.left}%`, top: `${place.top}%` }}
        >
            {isClickStep(pointer.action) && (
                <span
                    key={pointer.stepId}
                    data-testid="computer-pointer-ring"
                    className="absolute -left-3 -top-3 h-6 w-6 rounded-full border-2 border-[#F97316] motion-safe:animate-ping"
                    style={{ animationIterationCount: 1 }}
                />
            )}
            <svg
                viewBox="0 0 16 20"
                className="h-5 w-4 drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]"
                fill="#F97316"
                stroke="#fff"
                strokeWidth="1.2"
                strokeLinejoin="round"
            >
                <path d="M1 1 L1 16 L5 12.5 L8 19 L10.5 18 L7.5 11.5 L13 11.5 Z" />
            </svg>
            <span className="absolute left-3.5 top-4 rounded-[4px] bg-[#F97316] px-1.5 py-[1px] text-[10.5px] font-medium text-white whitespace-nowrap">
                December
            </span>
        </div>
    )
}

/**
 * The agent's pointer has no place yet (a navigate, a screenshot): the "December" pill alone
 * in the bottom-left corner, so the user still sees that December works on the screen
 */
export const ComputerPresencePill: React.FC = () => (
    <div
        data-testid="computer-agent-presence"
        aria-hidden
        className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 inline-flex items-center gap-1.5 rounded-[4px] bg-[#F97316] px-1.5 py-[1px] text-[10.5px] font-medium text-white whitespace-nowrap"
    >
        <i className="block h-1.5 w-1.5 rounded-full bg-white/90" />
        December
    </div>
)

/** a button in the line under the screen (Steps, Try now) */
export const computerLineButtonClass =
    'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#383736] bg-[#262626] px-2.5 text-[12px] font-medium text-white hover:bg-[#2F2F2F] transition-colors cursor-pointer outline-none focus-visible:border-[#87B2F4] disabled:opacity-60 disabled:cursor-default'

/**
 * ST2-G: the open steps in the line under the screen: two arrows and one plain line with a
 * handle. Dragging it moves through every step; the big picture follows. `index` null: live
 */
export const ComputerStepSlider: React.FC<{
    count: number
    index: number | null
    onPick: (index: number) => void
}> = ({ count, index, onPick }) => {
    const value = index ?? count - 1
    const percent = count > 1 ? (value / (count - 1)) * 100 : 100
    const arrowClass =
        'grid h-6 w-6 shrink-0 place-items-center rounded-[6px] border border-[#383736] bg-[#262626] text-[9px] text-[#EDEDEF] hover:bg-[#2F2F2F] cursor-pointer outline-none focus-visible:border-[#87B2F4] disabled:opacity-40 disabled:cursor-default'
    return (
        <div
            data-testid="computer-scrub"
            className="flex min-w-0 flex-[0_1_260px] items-center gap-1.5"
        >
            <button
                type="button"
                aria-label="Step before"
                disabled={value <= 0}
                onClick={() => onPick(value - 1)}
                className={arrowClass}
            >
                ◀
            </button>
            <button
                type="button"
                aria-label="Next step"
                disabled={index === null}
                onClick={() => onPick(value + 1)}
                className={arrowClass}
            >
                ▶
            </button>
            <span className="relative ml-1.5 h-[3px] min-w-[60px] flex-1 rounded-full bg-[#333]">
                <span
                    className="absolute inset-y-0 left-0 rounded-full bg-[#87B2F4]"
                    style={{ width: `${percent}%` }}
                />
                <span
                    aria-hidden
                    className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_rgba(255,255,255,0.12)]"
                    style={{ left: `${percent}%` }}
                />
                <input
                    type="range"
                    aria-label="Steps"
                    min={0}
                    max={Math.max(0, count - 1)}
                    step={1}
                    value={value}
                    onChange={(event) => onPick(Number(event.target.value))}
                    className="absolute inset-x-0 -top-2 h-[19px] w-full cursor-pointer opacity-0"
                />
            </span>
        </div>
    )
}

/** ST4-B: steps with the same words in a row share one picture */
export interface StepGroup {
    /** the place of its first and last step in the whole list */
    start: number
    end: number
    /** the step whose picture and words the group shows: its last one */
    step: BrowserStep
    name: string
}

export const groupSteps = (steps: BrowserStep[]): StepGroup[] => {
    const groups: StepGroup[] = []
    steps.forEach((step, index) => {
        const name = step.label || step.action
        const last = groups[groups.length - 1]
        if (last && last.name === name) {
            last.end = index
            last.step = step
            return
        }
        groups.push({ start: index, end: index, step, name })
    })
    return groups
}

/** the width of one picture of the row and the gap after it, in px */
export const STEP_PICTURE_PX = 112
const STEP_PICTURE_GAP_PX = 8

/**
 * ST2-G + ST4-B: the row of step pictures under the line, 112 px each with the step's number
 * and words. The one you look at has a white edge, later ones are grey. It scrolls sideways;
 * `onRange` says which groups are in view, so only their pictures are read
 */
export const ComputerStepPictures: React.FC<{
    groups: StepGroup[]
    pictures: Record<string, string | null>
    /** the step shown now, as a place in the whole list; null: live (the last one) */
    index: number | null
    onPick: (group: StepGroup) => void
    onRange: (first: number, last: number) => void
    /** UC1-B: the groups with a step of the chat row that opened the steps: a blue edge */
    markedGroups?: ReadonlySet<string>
    /** MO10: the step a chat link just landed on: its picture has a blue tint for 800 ms */
    landedStep?: string | null
}> = ({ groups, pictures, index, onPick, onRange, markedGroups, landedStep }) => {
    const listRef = React.useRef<HTMLDivElement | null>(null)
    const onRangeRef = React.useRef(onRange)
    React.useEffect(() => {
        onRangeRef.current = onRange
    }, [onRange])
    const shownAt = index ?? groups[groups.length - 1]?.end ?? -1
    const current = groups.findIndex((group) => shownAt >= group.start && shownAt <= group.end)

    const readRange = React.useCallback(() => {
        const list = listRef.current
        if (!list) return
        const each = STEP_PICTURE_PX + STEP_PICTURE_GAP_PX
        const width = list.clientWidth || each * 8
        const first = Math.max(0, Math.floor(list.scrollLeft / each) - 1)
        onRangeRef.current(first, first + Math.ceil(width / each) + 2)
    }, [])

    // the picture you look at stays in view
    React.useEffect(() => {
        const list = listRef.current
        if (!list || current < 0) return
        const each = STEP_PICTURE_PX + STEP_PICTURE_GAP_PX
        const target = current * each - (list.clientWidth - STEP_PICTURE_PX) / 2
        if (typeof list.scrollTo === 'function') list.scrollTo({ left: Math.max(0, target) })
        readRange()
    }, [current, groups.length, readRange])

    return (
        <div
            ref={listRef}
            data-testid="browser-steps"
            onScroll={readRange}
            className="flex shrink-0 items-start gap-2 overflow-x-auto bg-[var(--ws-bg,#191919)] px-3 pb-2.5 pt-2 no-scrollbar"
        >
            {groups.map((group, at) => {
                const isCurrent = at === current
                const isLater = current >= 0 && at > current
                const picture = pictures[group.step.id]
                const times = group.end - group.start + 1
                const isMarked = markedGroups?.has(group.step.id) ?? false
                const hasLanded = isCurrent && Boolean(landedStep)
                return (
                    <button
                        key={group.step.id}
                        type="button"
                        onClick={() => onPick(group)}
                        aria-pressed={isCurrent}
                        title={group.step.url || group.name}
                        className={cn(
                            'group flex shrink-0 flex-col gap-1 text-left outline-none cursor-pointer transition-opacity',
                            isCurrent ? 'text-[#EDEDEF]' : 'text-[#8E8D8C]',
                            isLater && !isMarked && 'opacity-45 hover:opacity-80'
                        )}
                        style={{ width: STEP_PICTURE_PX }}
                    >
                        <span
                            className={cn(
                                'relative block h-[70px] w-full overflow-hidden rounded-[5px] border bg-[#141414]',
                                isCurrent
                                    ? 'border-[#EDEDEF]'
                                    : isMarked
                                      ? 'border-[#0066F5]'
                                      : 'border-[#333] group-hover:border-[#555] group-focus-visible:border-[#87B2F4]',
                                isLater && !isMarked && 'grayscale'
                            )}
                            data-marked={isMarked ? 'true' : undefined}
                        >
                            {hasLanded && (
                                <span
                                    aria-hidden
                                    data-testid="step-landed"
                                    className="pointer-events-none absolute inset-0 land-tint"
                                />
                            )}
                            {picture && (
                                <img
                                    src={picture}
                                    alt=""
                                    draggable={false}
                                    className="h-full w-full object-cover object-top"
                                />
                            )}
                        </span>
                        <span className="block truncate text-[10.5px] leading-tight">
                            <span className="font-mono text-[#5E5D5C]">{group.end + 1}</span>{' '}
                            {group.name}
                            {times > 1 && <span className="text-[#5E5D5C]"> ×{times}</span>}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}

/** a short note over the screen (Copied, Saved to Artifacts, an error) */
export const ComputerNote: React.FC<{ text: string }> = ({ text }) => (
    <div
        role="status"
        className="pointer-events-none absolute left-1/2 top-2.5 z-30 -translate-x-1/2 rounded-[7px] bg-[#262626] px-2.5 py-1 text-[11.5px] whitespace-nowrap text-[#D6D5D4]"
    >
        {text}
    </div>
)

/**
 * RC12-A: drag a box on the screen; Add to chat sends the picture of it. Until there is a box,
 * a bar at the top says what to do and has Cancel (phones have no Esc)
 */
export const SelectAreaLayer: React.FC<{
    onDone: (drag: { x1: number; y1: number; x2: number; y2: number }) => void
    onCancel: () => void
    isBusy: boolean
}> = ({ onDone, onCancel, isBusy }) => {
    const layerRef = React.useRef<HTMLDivElement | null>(null)
    const [drag, setDrag] = React.useState<{
        x1: number
        y1: number
        x2: number
        y2: number
    } | null>(null)
    const [isDragging, setIsDragging] = React.useState(false)

    React.useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            // the workspace's Focus listens on window: this Esc is only the select's
            event.preventDefault()
            onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [onCancel])

    const pointAt = (event: React.PointerEvent) => {
        const rect = layerRef.current!.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const box = drag
        ? {
              left: Math.min(drag.x1, drag.x2),
              top: Math.min(drag.y1, drag.y2),
              width: Math.abs(drag.x2 - drag.x1),
              height: Math.abs(drag.y2 - drag.y1),
          }
        : null

    const hasBox = Boolean(box && box.width > 4 && box.height > 4)

    return (
        <div
            ref={layerRef}
            data-testid="computer-select-area"
            className="absolute inset-0 z-20 cursor-crosshair touch-none bg-black/20"
            onPointerDown={(event) => {
                if ((event.target as HTMLElement).closest('button')) return
                const at = pointAt(event)
                setDrag({ x1: at.x, y1: at.y, x2: at.x, y2: at.y })
                setIsDragging(true)
                ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
            }}
            onPointerMove={(event) => {
                if (!isDragging) return
                const at = pointAt(event)
                setDrag((prev) => (prev ? { ...prev, x2: at.x, y2: at.y } : prev))
            }}
            onPointerUp={() => setIsDragging(false)}
            onPointerCancel={() => setIsDragging(false)}
        >
            {!isDragging && !hasBox && (
                // a drag can start on the words; only Cancel takes the click
                <div
                    data-testid="select-area-bar"
                    className="pointer-events-none absolute left-1/2 top-2.5 flex -translate-x-1/2 items-center gap-2 rounded-[7px] bg-[#262626] py-1 pl-2.5 pr-1 text-[12px] whitespace-nowrap text-[#D6D5D4] select-none"
                >
                    Drag to select an area
                    <button
                        type="button"
                        onClick={onCancel}
                        className="pointer-events-auto rounded-[5px] px-2 py-0.5 font-medium text-white hover:bg-white/[0.08] outline-none focus-visible:bg-white/[0.08] cursor-pointer"
                    >
                        Cancel
                    </button>
                </div>
            )}
            {box && (
                <div
                    className="absolute border-2 border-[#87B2F4] bg-[#87B2F4]/10"
                    style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                />
            )}
            {box && !isDragging && hasBox && (
                <div
                    className="absolute flex gap-1.5"
                    style={{ left: box.left, top: box.top + box.height + 6 }}
                >
                    <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => drag && onDone(drag)}
                        className={primaryButtonClass}
                    >
                        Add to chat
                    </button>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="rounded-[7px] border border-[#383736] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#D6D5D4] hover:bg-[#2A2A2A] cursor-pointer"
                    >
                        Cancel
                    </button>
                </div>
            )}
        </div>
    )
}

/** LB3: the official shapes of the system marks (simple-icons, 24 x 24), by the system's id */
const SYSTEM_MARK_PATHS: Record<string, string> = {
    ubuntu: 'M17.61.455a3.41 3.41 0 0 0-3.41 3.41 3.41 3.41 0 0 0 3.41 3.41 3.41 3.41 0 0 0 3.41-3.41 3.41 3.41 0 0 0-3.41-3.41zM12.92.8C8.923.777 5.137 2.941 3.148 6.451a4.5 4.5 0 0 1 .26-.007 4.92 4.92 0 0 1 2.585.737A8.316 8.316 0 0 1 12.688 3.6 4.944 4.944 0 0 1 13.723.834 11.008 11.008 0 0 0 12.92.8zm9.226 4.994a4.915 4.915 0 0 1-1.918 2.246 8.36 8.36 0 0 1-.273 8.303 4.89 4.89 0 0 1 1.632 2.54 11.156 11.156 0 0 0 .559-13.089zM3.41 7.932A3.41 3.41 0 0 0 0 11.342a3.41 3.41 0 0 0 3.41 3.409 3.41 3.41 0 0 0 3.41-3.41 3.41 3.41 0 0 0-3.41-3.41zm2.027 7.866a4.908 4.908 0 0 1-2.915.358 11.1 11.1 0 0 0 7.991 6.698 11.234 11.234 0 0 0 2.422.249 4.879 4.879 0 0 1-.999-2.85 8.484 8.484 0 0 1-.836-.136 8.304 8.304 0 0 1-5.663-4.32zm11.405.928a3.41 3.41 0 0 0-3.41 3.41 3.41 3.41 0 0 0 3.41 3.41 3.41 3.41 0 0 0 3.41-3.41 3.41 3.41 0 0 0-3.41-3.41z',
    debian: 'M13.88 12.685c-.4 0 .08.2.601.28.14-.1.27-.22.39-.33a3.001 3.001 0 01-.99.05m2.14-.53c.23-.33.4-.69.47-1.06-.06.27-.2.5-.33.73-.75.47-.07-.27 0-.56-.8 1.01-.11.6-.14.89m.781-2.05c.05-.721-.14-.501-.2-.221.07.04.13.5.2.22M12.38.31c.2.04.45.07.42.12.23-.05.28-.1-.43-.12m.43.12l-.15.03.14-.01V.43m6.633 9.944c.02.64-.2.95-.38 1.5l-.35.181c-.28.54.03.35-.17.78-.44.39-1.34 1.22-1.62 1.301-.201 0 .14-.25.19-.34-.591.4-.481.6-1.371.85l-.03-.06c-2.221 1.04-5.303-1.02-5.253-3.842-.03.17-.07.13-.12.2a3.551 3.552 0 012.001-3.501 3.361 3.362 0 013.732.48 3.341 3.342 0 00-2.721-1.3c-1.18.01-2.281.76-2.651 1.57-.6.38-.67 1.47-.93 1.661-.361 2.601.66 3.722 2.38 5.042.27.19.08.21.12.35a4.702 4.702 0 01-1.53-1.16c.23.33.47.66.8.91-.55-.18-1.27-1.3-1.48-1.35.93 1.66 3.78 2.921 5.261 2.3a6.203 6.203 0 01-2.33-.28c-.33-.16-.77-.51-.7-.57a5.802 5.803 0 005.902-.84c.44-.35.93-.94 1.07-.95-.2.32.04.16-.12.44.44-.72-.2-.3.46-1.24l.24.33c-.09-.6.74-1.321.66-2.262.19-.3.2.3 0 .97.29-.74.08-.85.15-1.46.08.2.18.42.23.63-.18-.7.2-1.2.28-1.6-.09-.05-.28.3-.32-.53 0-.37.1-.2.14-.28-.08-.05-.26-.32-.38-.861.08-.13.22.33.34.34-.08-.42-.2-.75-.2-1.08-.34-.68-.12.1-.4-.3-.34-1.091.3-.25.34-.74.54.77.84 1.96.981 2.46-.1-.6-.28-1.2-.49-1.76.16.07-.26-1.241.21-.37A7.823 7.824 0 0017.702 1.6c.18.17.42.39.33.42-.75-.45-.62-.48-.73-.67-.61-.25-.65.02-1.06 0C15.082.73 14.862.8 13.8.4l.05.23c-.77-.25-.9.1-1.73 0-.05-.04.27-.14.53-.18-.741.1-.701-.14-1.431.03.17-.13.36-.21.55-.32-.6.04-1.44.35-1.18.07C9.6.68 7.847 1.3 6.867 2.22L6.838 2c-.45.54-1.96 1.611-2.08 2.311l-.131.03c-.23.4-.38.85-.57 1.261-.3.52-.45.2-.4.28-.6 1.22-.9 2.251-1.16 3.102.18.27 0 1.65.07 2.76-.3 5.463 3.84 10.776 8.363 12.006.67.23 1.65.23 2.49.25-.99-.28-1.12-.15-2.08-.49-.7-.32-.85-.7-1.34-1.13l.2.35c-.971-.34-.57-.42-1.361-.67l.21-.27c-.31-.03-.83-.53-.97-.81l-.34.01c-.41-.501-.63-.871-.61-1.161l-.111.2c-.13-.21-1.52-1.901-.8-1.511-.13-.12-.31-.2-.5-.55l.14-.17c-.35-.44-.64-1.02-.62-1.2.2.24.32.3.45.33-.88-2.172-.93-.12-1.601-2.202l.15-.02c-.1-.16-.18-.34-.26-.51l.06-.6c-.63-.74-.18-3.102-.09-4.402.07-.54.53-1.1.88-1.981l-.21-.04c.4-.71 2.341-2.872 3.241-2.761.43-.55-.09 0-.18-.14.96-.991 1.26-.7 1.901-.88.7-.401-.6.16-.27-.151 1.2-.3.85-.7 2.421-.85.16.1-.39.14-.52.26 1-.49 3.151-.37 4.562.27 1.63.77 3.461 3.011 3.531 5.132l.08.02c-.04.85.13 1.821-.17 2.711l.2-.42M9.54 13.236l-.05.28c.26.35.47.73.8 1.01-.24-.47-.42-.66-.75-1.3m.62-.02c-.14-.15-.22-.34-.31-.52.08.32.26.6.43.88l-.12-.36m10.945-2.382l-.07.15c-.1.76-.34 1.511-.69 2.212.4-.73.65-1.541.75-2.362M12.45.12c.27-.1.66-.05.95-.12-.37.03-.74.05-1.1.1l.15.02M3.006 5.142c.07.57-.43.8.11.42.3-.66-.11-.18-.1-.42m-.64 2.661c.12-.39.15-.62.2-.84-.35.44-.17.53-.2.83',
}

/** LB3-C: the system's mark, white, 14 px. A system with no shape here has no mark */
export const SystemMark: React.FC<{ osId: string | null }> = ({ osId }) => {
    const path = osId ? SYSTEM_MARK_PATHS[osId] : undefined
    if (!path) return null
    return (
        <svg
            aria-hidden
            data-testid="computer-system-mark"
            data-system={osId}
            viewBox="0 0 24 24"
            className="h-3.5 w-3.5 shrink-0 text-[#EDEDEF]"
        >
            <path fill="currentColor" d={path} />
        </svg>
    )
}

/** the time now, read again each minute (the "on for" words count live) */
const useMinuteClock = (isOn: boolean) => {
    const [now, setNow] = React.useState(() => Date.now())
    React.useEffect(() => {
        if (!isOn) return undefined
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 60_000)
        return () => clearInterval(timer)
    }, [isOn])
    return now
}

/**
 * LB1-E: the words of the Computer bar: the system's mark, then "Ubuntu 24.04 · 2 CPU · 1 GB ·
 * on for 12 min", all read from the computer. A part that is not known is left out. The row
 * wraps and hides what wraps, so on a narrow bar the words drop from the right: first "on
 * for", then the memory. It always takes the room before the buttons, with words or not
 */
export const ComputerMachineWords: React.FC<{ machine: ScreenMachine | null }> = ({ machine }) => {
    const now = useMinuteClock(Boolean(machine?.startedAt))
    const words = machineWords(machine, now)
    if (words.length === 0) return <span className="flex-1" />
    return (
        <span
            data-testid="computer-machine"
            title={words.map((word) => word.text).join(' · ')}
            className="flex h-9 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden text-[12px] text-[#8E8D8C]"
        >
            {words.map((word, at) => (
                <span
                    key={word.id}
                    data-testid={`computer-machine-${word.id}`}
                    className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap"
                >
                    {at > 0 && <span aria-hidden>·</span>}
                    {word.id === 'os' && <SystemMark osId={machine?.osId ?? null} />}
                    {word.text}
                </span>
            ))}
        </span>
    )
}
