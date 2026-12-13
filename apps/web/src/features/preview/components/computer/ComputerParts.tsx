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
import { cn } from '@/shared/lib/utils'

/** the wallpaper PNG's own size */
const WALLPAPER_SIZE = { width: 1024, height: 768 }

/** a button on the wallpaper: light, like the wallpaper itself */
export const computerWallpaperButtonClass =
    'h-7 px-3 rounded-md border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#111114] hover:bg-[#F8FAFC] transition-colors disabled:opacity-60 disabled:cursor-default'

/** an error line on the wallpaper */
export const computerWallpaperErrorClass = 'text-[12px] text-[#DC2626]'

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
            className="relative shrink-0 m-auto overflow-hidden bg-white font-sans select-none"
            style={{ width: size.width, height: size.height }}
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

/**
 * RC1-A: the start screen while the desktop starts: the wallpaper, a dot per real step and
 * one line, just under the wallpaper's "december" wordmark
 */
export const ComputerStartScreen: React.FC<{ step: ScreenStartStep | null; size: BoxSize }> = ({
    step,
    size,
}) => {
    const done = step ? SCREEN_START_STEPS.indexOf(step) + 1 : 0
    return (
        <ComputerWallpaperBox size={size} testId="computer-start-screen">
            <div className="absolute left-1/2 top-[58%] flex -translate-x-1/2 flex-col items-center gap-2">
                <div className="flex gap-[5px]" aria-hidden>
                    {SCREEN_START_STEPS.map((name, index) => (
                        <i
                            key={name}
                            data-testid="computer-start-dot"
                            data-done={index < done}
                            className={cn(
                                'block h-[5px] w-[5px] bg-[#87B2F4]',
                                index < done
                                    ? 'opacity-100'
                                    : index === done
                                      ? 'opacity-30 motion-safe:animate-pulse'
                                      : 'opacity-30'
                            )}
                        />
                    ))}
                </div>
                <small className="font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                    Starting the computer
                </small>
            </div>
        </ComputerWallpaperBox>
    )
}

/** an off or asleep screen: the dim wallpaper with one title and a button */
export const ComputerStateBox: React.FC<{
    size: BoxSize
    title?: string
    testId?: string
    children?: React.ReactNode
}> = ({ size, title, testId, children }) => (
    <ComputerWallpaperBox size={size} testId={testId}>
        {/* under the wallpaper's wordmark, where the start line is */}
        <div className="absolute inset-x-0 top-[58%] flex flex-col items-center gap-3 px-6 text-center">
            {title && <h2 className="text-[14px] font-medium text-[#111114]">{title}</h2>}
            {children}
        </div>
    </ComputerWallpaperBox>
)

/** a button on the dark card over the screen (Reconnect, Resume, Start computer) */
export const computerCoverButtonClass =
    'h-7 px-3 rounded-md border border-[#383736] bg-[#262626] text-[12px] font-medium text-white hover:bg-[#2F2F2F] transition-colors cursor-pointer outline-none focus-visible:border-[#87B2F4] disabled:opacity-60 disabled:cursor-default'

/** G1: the small spinner of Connecting */
export const ComputerSpinner: React.FC = () => (
    <span
        data-testid="computer-spinner"
        aria-hidden
        className="block h-4 w-4 rounded-full border-2 border-[#444] border-t-[#DDD] motion-safe:animate-spin"
    />
)

/**
 * G1, G2, G6 and paused: the screen's last picture dimmed (the December wallpaper when there is
 * none) with a small dark card in the middle. With `size` it is a box of the screen's size;
 * without, it covers the box it is in (the live screen's frame)
 */
export const ComputerCover: React.FC<{
    picture: string | null
    size?: BoxSize
    testId?: string
    children?: React.ReactNode
}> = ({ picture, size, testId, children }) => (
    <div
        data-testid={testId}
        className={cn(
            'overflow-hidden bg-black font-sans select-none',
            size ? 'relative shrink-0 m-auto' : 'absolute inset-0 z-[12]'
        )}
        style={size ? { width: size.width, height: size.height } : undefined}
    >
        {picture ? (
            <img
                data-testid="computer-cover-picture"
                src={picture}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full object-contain opacity-40"
            />
        ) : (
            <img
                data-testid="computer-wallpaper"
                src={computerWallpaper}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full object-cover opacity-60"
            />
        )}
        <div className="absolute inset-0 flex items-center justify-center p-4">
            <div
                role="status"
                className="flex max-w-full flex-col items-center gap-2 rounded-lg bg-[#121212]/85 px-4 py-3 text-center text-[13px] text-[#E6E6E6]"
            >
                {children}
            </div>
        </div>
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

/** CT2-B: what the agent does now, at the bottom of the screen; fades 3 s after each step */
export const ComputerCaption: React.FC<{ text: string; isShown: boolean }> = ({
    text,
    isShown,
}) => (
    <div
        data-testid="computer-caption"
        data-shown={isShown}
        role="status"
        className={cn(
            'pointer-events-none absolute bottom-2.5 left-1/2 z-10 max-w-[70%] -translate-x-1/2 truncate rounded-full bg-[#111114]/80 px-2.5 py-[3px] text-[11.5px] text-white whitespace-nowrap transition-opacity duration-500',
            isShown ? 'opacity-100' : 'opacity-0'
        )}
    >
        {text}
    </div>
)

/** CT3-B: "N steps" at the bottom right of the screen opens the strip over it */
export const ComputerStepsButton: React.FC<{
    count: number
    isOpen: boolean
    onClick: () => void
}> = ({ count, isOpen, onClick }) => (
    <button
        type="button"
        data-testid="computer-steps-button"
        aria-expanded={isOpen}
        onClick={onClick}
        className="absolute bottom-2.5 right-2.5 z-20 rounded-[5px] border border-[#333] bg-[#111114]/85 px-2 py-[3px] text-[11.5px] font-medium text-[#EDEDEF] hover:bg-[#1E1E1E] cursor-pointer outline-none focus-visible:border-[#87B2F4]"
    >
        {count === 1 ? '1 step' : `${count} steps`}
    </button>
)

/**
 * CT4-B: a thin line over the strip; dragging it moves through every step picture, Live goes
 * back to the stream. `index` null: live
 */
export const ComputerStepScrub: React.FC<{
    count: number
    index: number | null
    onPick: (index: number) => void
    onLive: () => void
}> = ({ count, index, onPick, onLive }) => {
    const value = index ?? count - 1
    const percent = count > 1 ? (value / (count - 1)) * 100 : 100
    return (
        <div
            data-testid="computer-scrub"
            className="flex h-6 items-center gap-2.5 px-3 text-[11px] text-[#8E8D8C]"
        >
            <span className="relative h-[3px] flex-1 rounded-full bg-[#333]">
                <span
                    className="absolute inset-y-0 left-0 rounded-full bg-[#87B2F4]"
                    style={{ width: `${percent}%` }}
                />
                <span
                    aria-hidden
                    className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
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
            <button
                type="button"
                onClick={onLive}
                aria-pressed={index === null}
                className={cn(
                    'rounded px-1 font-medium cursor-pointer outline-none focus-visible:bg-white/10',
                    index === null ? 'text-[#4ADE80]' : 'text-[#8E8D8C] hover:text-white'
                )}
            >
                Live
            </button>
        </div>
    )
}

/** CT5-B: pointing at an idle screen shows Take over in the middle; a click anywhere on it takes over */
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

/** DT5-A: the agent's last steps as small pictures with the step's name under each */
export const ComputerStepStrip: React.FC<{
    steps: BrowserStep[]
    pictures: Record<string, string | null>
    openStepId: string | null
    onPick: (step: BrowserStep) => void
    /** CT3-B: drawn over the screen (no top line) */
    className?: string
}> = ({ steps, pictures, openStepId, onPick, className }) => {
    const listRef = React.useRef<HTMLDivElement | null>(null)
    const lastId = steps[steps.length - 1]?.id
    // the newest step in view
    React.useEffect(() => {
        const list = listRef.current
        if (list && typeof list.scrollTo === 'function') {
            list.scrollTo({ left: list.scrollWidth })
        }
    }, [lastId])
    return (
        <div
            ref={listRef}
            data-testid="browser-steps"
            className={cn(
                'shrink-0 flex items-start gap-2 px-3 py-2 overflow-x-auto no-scrollbar',
                className ?? 'border-t border-[#222225]'
            )}
        >
            {steps.map((step, index) => {
                const isOpen = openStepId === step.id
                const isLatest = !openStepId && index === steps.length - 1
                const picture = pictures[step.id]
                const name = step.label || step.action
                return (
                    <button
                        key={step.id}
                        type="button"
                        onClick={() => onPick(step)}
                        aria-pressed={isOpen}
                        title={step.url || name}
                        className={cn(
                            'shrink-0 w-[84px] flex flex-col gap-1 text-left cursor-pointer outline-none group',
                            isOpen || isLatest ? 'text-[#EDEDEF]' : 'text-[#8E8D8C]'
                        )}
                    >
                        <span
                            className={cn(
                                'block h-[54px] w-[84px] overflow-hidden rounded-[4px] border bg-[#141414]',
                                isOpen || isLatest
                                    ? 'border-[#EDEDEF]'
                                    : 'border-[#333] group-hover:border-[#555]'
                            )}
                        >
                            {picture && (
                                <img
                                    src={picture}
                                    alt=""
                                    className="h-full w-full object-cover object-top"
                                />
                            )}
                        </span>
                        <span className="block truncate text-[10.5px] leading-tight">{name}</span>
                    </button>
                )
            })}
        </div>
    )
}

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
                        className="rounded-[7px] bg-[#EDEDED] px-2.5 py-1 text-[12px] font-medium text-[#141414] hover:bg-white cursor-pointer disabled:opacity-60"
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
