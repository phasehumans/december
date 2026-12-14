import React from 'react'

import computerWallpaper from '../../../../../assets/computer-wallpaper.png'

import type { BrowserStep } from '@/features/preview/api/workspace'

import {
    SCREEN_START_STEPS,
    isClickStep,
    pointerPlace,
    type ComputerPointer,
    type ScreenStartStep,
} from '@/features/preview/lib/computerScreen'
import { ListArt, type ListArtKind } from '@/features/sessions/components/ListParts'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

/** the wallpaper PNG's own size */
const WALLPAPER_SIZE = { width: 1024, height: 768 }

/** the size of the shown screen box, in CSS pixels */
interface BoxSize {
    width: number
    height: number
}

/**
 * The December computer's own wallpaper (WB-B, the same PNG the sandbox's desktop shows) in
 * the box the live screen takes, so nothing jumps when the stream comes
 */
export const ComputerWallpaperBox: React.FC<{
    size: BoxSize
    testId?: string
    children?: React.ReactNode
}> = ({ size, testId, children }) => {
    // the picture keeps its 4:3 shape and covers a box of the tab's shape (SZ1-C), centred,
    // like the desktop's own wallpaper; the words sit on the picture itself, so they stay
    // under the wordmark at any box shape
    const scale = Math.max(size.width / WALLPAPER_SIZE.width, size.height / WALLPAPER_SIZE.height)
    const picture = {
        width: Math.round(WALLPAPER_SIZE.width * scale),
        height: Math.round(WALLPAPER_SIZE.height * scale),
    }
    return (
        <div
            data-testid={testId}
            className="computer-fade-in absolute inset-0 z-[12] overflow-hidden bg-white font-sans select-none"
        >
            <div
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{ width: picture.width, height: picture.height }}
            >
                <img
                    data-testid="computer-wallpaper"
                    src={computerWallpaper}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 h-full w-full"
                    // pixel-exact at 100% or larger; smooth when smaller, so the wordmark
                    // stays readable
                    style={{
                        imageRendering:
                            picture.width >= WALLPAPER_SIZE.width ? 'pixelated' : 'auto',
                    }}
                />
                {children}
            </div>
        </div>
    )
}

const START_STEP_NAMES: Record<ScreenStartStep, string> = {
    screen: 'Screen',
    desktop: 'Desktop',
    ready: 'Ready',
}
/** CS2-B: past this a slow start shows its seconds, so it does not look stuck */
const START_SECONDS_AFTER_MS = 20_000

/**
 * RC1-A + CS2-B + DW-A: the start screen while the desktop starts for the first time (no
 * picture yet): the wallpaper and the three real steps by name, under the wordmark
 */
export const ComputerStartScreen: React.FC<{
    step: ScreenStartStep | null
    size: BoxSize
    title?: string
    testId?: string
    children?: React.ReactNode
}> = ({
    step,
    size,
    title = 'Starting the computer',
    testId = 'computer-start-screen',
    children,
}) => {
    const done = step ? SCREEN_START_STEPS.indexOf(step) + 1 : 0
    const [seconds, setSeconds] = React.useState(0)
    React.useEffect(() => {
        const startedAt = Date.now()
        const timer = setInterval(() => {
            const passed = Date.now() - startedAt
            if (passed >= START_SECONDS_AFTER_MS) setSeconds(Math.floor(passed / 1000))
        }, 1000)
        return () => clearInterval(timer)
    }, [])
    return (
        <ComputerWallpaperBox size={size} testId={testId}>
            <div className="absolute inset-x-0 top-[38%] flex flex-col items-center gap-2 px-4 text-center">
                <span role="status" className="text-[13.5px] font-medium text-[#111114]">
                    {title}
                    {seconds > 0 && (
                        <span className="font-normal text-[#64748B]"> · {seconds} s</span>
                    )}
                </span>
                <div className="flex items-center gap-2 font-mono text-[11px] whitespace-nowrap">
                    {SCREEN_START_STEPS.map((name, index) => (
                        <React.Fragment key={name}>
                            {index > 0 && (
                                <i
                                    aria-hidden
                                    className={cn(
                                        'block h-[2px] w-6 rounded-full',
                                        index <= done ? 'bg-[#0066F5]' : 'bg-[#CBD5E1]'
                                    )}
                                />
                            )}
                            <span
                                data-testid="computer-start-dot"
                                data-done={index < done}
                                className={cn(
                                    index < done
                                        ? 'text-[#111114]'
                                        : index === done
                                          ? 'text-[#0066F5] motion-safe:animate-pulse'
                                          : 'text-[#94A3B8]'
                                )}
                            >
                                {index < done ? '✓ ' : ''}
                                {START_STEP_NAMES[name]}
                            </span>
                        </React.Fragment>
                    ))}
                </div>
                {children}
            </div>
        </ComputerWallpaperBox>
    )
}

/** a button on the wallpaper: light, like the wallpaper itself */
export const computerWallpaperButtonClass =
    'h-7 px-3 rounded-md border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#111114] hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default'

/** an error line on the wallpaper */
export const computerWallpaperErrorClass = 'text-[12px] text-[#DC2626]'

/** CS7-B: the main button of a state card, the chat's light main button (Retry) */
export const computerCardButtonClass =
    'mt-2 rounded-[8px] border border-[#EDEDED] bg-[#EDEDED] px-3 py-1 text-[12px] font-medium text-[#141414] hover:bg-white transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#87B2F4] disabled:opacity-60 disabled:cursor-default'

/** a small second action in a state card (Try now, Cancel) */
export const computerCardLinkClass =
    'mt-1.5 text-[12.5px] text-[#87B2F4] hover:underline cursor-pointer outline-none focus-visible:underline disabled:opacity-60 disabled:cursor-default'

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

/** DS-B: the drawing of a state card is 84 px wide; 56 px on a phone */
const CARD_ART_PX = 84
const CARD_ART_PHONE_PX = 56

/**
 * DL-A: one card for every state of the Computer, in the middle of the screen's box, on its
 * grey last picture: a hand-drawn doodle (the workspace's own drawings), a title, one grey
 * line, and a button only when there is something to click. The doodles of passing states
 * move a little (DM-B)
 */
export const ComputerStateCard: React.FC<{
    art: ListArtKind
    title: string
    sub?: string
    error?: string | null
    /** a passing state: its doodle moves, in place of a spinner */
    isPassing?: boolean
    isPhone?: boolean
    testId?: string
    children?: React.ReactNode
}> = ({ art, title, sub, error, isPassing = false, isPhone = false, testId, children }) => {
    const artPx = isPhone ? CARD_ART_PHONE_PX : CARD_ART_PX
    return (
        <div className="absolute inset-0 z-[12] flex items-center justify-center p-3 font-sans select-none">
            <div
                data-testid={testId}
                data-art={art}
                data-passing={isPassing || undefined}
                role="status"
                className="computer-card-in flex max-w-full flex-col items-center rounded-xl border border-[#2A2928] bg-[#191919] px-6 pb-4 pt-3.5 text-center shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
                style={{ minWidth: isPhone ? 150 : 190 }}
            >
                <div
                    className="mb-2 text-[#8A8987]"
                    style={{ width: artPx, height: Math.round((artPx * 112) / 128) }}
                >
                    <ListArt kind={art} widthPx={artPx} strokePx={2.2} animated={isPassing} />
                </div>
                <h2 className="text-[14.5px] font-medium text-[#D6D5C9]">{title}</h2>
                {sub && !isPhone && <p className="mt-0.5 text-[12.5px] text-[#8E8D8C]">{sub}</p>}
                {error && <p className="mt-1 max-w-[260px] text-[12px] text-[#F87171]">{error}</p>}
                {children}
            </div>
        </div>
    )
}

/**
 * SW1-B: who has the screen, one click either way. 13 px words in a 28 px box with a thin
 * edge; the lit side slides across (150 ms). `nudge` counts the clicks on a screen the agent
 * has: each one flashes the edge twice (TO1-B)
 */
export const ComputerSwitch: React.FC<{
    hasControl: boolean
    canTake: boolean
    isBusy: boolean
    error?: string | null
    nudge?: number
    onAgent: () => void
    onUser: () => void
}> = ({ hasControl, canTake, isBusy, error, nudge = 0, onAgent, onUser }) => (
    <div
        key={nudge}
        data-testid="computer-control-switch"
        className={cn(
            'relative grid h-7 shrink-0 grid-cols-2 rounded-[8px] bg-[#1E1E1E] p-[3px] text-[13px] font-medium shadow-[inset_0_0_0_1px_#2B2A2D]',
            nudge > 0 && 'computer-nudge'
        )}
    >
        <span
            aria-hidden
            className={cn(
                'absolute bottom-[3px] left-[3px] top-[3px] w-[calc(50%-3px)] rounded-[6px] transition-[transform,background-color] duration-150 motion-reduce:transition-none',
                hasControl ? 'translate-x-full bg-[#24406E]' : 'bg-[#333231]'
            )}
        />
        <button
            type="button"
            aria-pressed={!hasControl}
            disabled={isBusy || !hasControl}
            onClick={onAgent}
            className={cn(
                'relative z-[1] rounded-[6px] px-3.5 outline-none transition-colors cursor-pointer disabled:cursor-default focus-visible:ring-1 focus-visible:ring-[#87B2F4]',
                hasControl ? 'text-[#8E8D8C] hover:text-white' : 'text-white'
            )}
        >
            Agent
        </button>
        <button
            type="button"
            aria-pressed={hasControl}
            title={error ?? undefined}
            disabled={isBusy || hasControl || !canTake}
            onClick={onUser}
            className={cn(
                'relative z-[1] rounded-[6px] px-3.5 outline-none transition-colors cursor-pointer disabled:cursor-default focus-visible:ring-1 focus-visible:ring-[#87B2F4]',
                hasControl ? 'text-[#E2EDFF]' : 'text-[#8E8D8C] hover:text-white',
                !hasControl && !canTake && 'opacity-50',
                error && 'text-[#F87171]'
            )}
        >
            You
        </button>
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

/** a button in the line under the screen (Steps, Give back, Try now) */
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
}> = ({ groups, pictures, index, onPick, onRange }) => {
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
                            isLater && 'opacity-45 hover:opacity-80'
                        )}
                        style={{ width: STEP_PICTURE_PX }}
                    >
                        <span
                            className={cn(
                                'block h-[70px] w-full overflow-hidden rounded-[5px] border bg-[#141414]',
                                isCurrent
                                    ? 'border-[#EDEDEF]'
                                    : 'border-[#333] group-hover:border-[#555] group-focus-visible:border-[#87B2F4]',
                                isLater && 'grayscale'
                            )}
                        >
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

/**
 * CT5-B (back on the user's word, 2026-12-14): pointing at an idle screen shows Take over in
 * the middle; a click anywhere on it takes over. Never while the agent works: a click then
 * only says how to take the screen (TO1-B)
 */
export const ComputerTakeOver: React.FC<{ onTakeOver: () => void; isBusy: boolean }> = ({
    onTakeOver,
    isBusy,
}) => (
    <div
        data-testid="computer-take-over"
        onClick={() => {
            if (!isBusy) onTakeOver()
        }}
        className={cn(
            'group/take absolute inset-0 z-10 flex items-center justify-center',
            !isBusy && 'cursor-pointer'
        )}
    >
        <button
            type="button"
            disabled={isBusy}
            onClick={(event) => {
                event.stopPropagation()
                onTakeOver()
            }}
            className="rounded-md bg-[#0066F5] px-3 py-1.5 text-[12.5px] font-medium text-white shadow-[0_4px_14px_rgba(0,0,0,0.5)] opacity-0 transition-opacity group-hover/take:opacity-100 focus-visible:opacity-100 cursor-pointer outline-none disabled:cursor-default"
        >
            Take over
        </button>
    </div>
)

/** DT7-A: the short hint when control starts, and other short notes over the screen */
export const ComputerNote: React.FC<{ text: string; tone?: 'blue' | 'plain' }> = ({
    text,
    tone = 'plain',
}) => (
    <div
        role="status"
        className={cn(
            'pointer-events-none absolute left-1/2 top-2.5 z-30 -translate-x-1/2 rounded-[7px] px-2.5 py-1 text-[11.5px] whitespace-nowrap',
            tone === 'blue' ? 'bg-[#1F3354] text-[#CFE0FF]' : 'bg-[#262626] text-[#D6D5D4]'
        )}
    >
        {text}
    </div>
)

/** RC12-A: drag a box on the screen; Add to chat sends the picture of it */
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

    return (
        <div
            ref={layerRef}
            data-testid="computer-select-area"
            className="absolute inset-0 z-20 cursor-crosshair bg-black/20"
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
        >
            {box && (
                <div
                    className="absolute border-2 border-[#87B2F4] bg-[#87B2F4]/10"
                    style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                />
            )}
            {box && !isDragging && box.width > 4 && box.height > 4 && (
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
