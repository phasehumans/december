import React from 'react'

import { cn } from '@/shared/lib/utils'

// the ruler on the right edge of the chat column (review ASad69PiiDBpXN4highqE2, S1-S9), in the
// look of the landing page scrollbar (apps/docs CustomScrollbar.astro), made minimal in review
// Sab6FZFxGMEBwurzRQtehV (M1-M7):
// - one long notch per message the user sent, two short notches between (M1-B, then short
//   notches added back on 2026-12-14). With fewer than 2 or more than 24 messages it is the
//   landing ruler: 17 fixed notches for "how far down"
// - notches 6px (long) and 3px (short); the notch of the message being read is 10x1.5 in
//   #87B2F4 (M2-B, M3-A)
// - shows while the chat scrolls or the pointer is on it, fades out 1.2 s after (M4-B); 60%
//   opacity, full on hover
// - click a notch to jump to that message; drag along it to move between messages (S8-A);
//   hover shows the first line of the message (S2-A, M5-A)
// - centred on the right edge, 8px per notch, 60 to 175 tall (M6-C); 16 wide (M7-B); only when
//   the chat scrolls, the column is at least 360 wide and the area is tall enough (S4-C, S7-A).
//   The parent hides the native bar while it shows (S6-A)

/** the element of each user message carries this, with its first line as the value */
export const USER_MESSAGE_ATTR = 'data-user-message'

const MAX_TURN_NOTCHES = 24
const MIN_COLUMN_WIDTH = 360
const MIN_AREA_HEIGHT = 260
const NOTCH_GAP = 8
const MIN_TRACK_HEIGHT = 60
const MAX_TRACK_HEIGHT = 175
const TRACK_PAD = 12
const TRACK_WIDTH = 16
const LONG_WIDTH = 6
const SHORT_WIDTH = 3
const MINOR_BETWEEN = 2
const ACTIVE_WIDTH = 10
const ACTIVE_HEIGHT = 1.5
const HIDE_AFTER_MS = 1200
// the landing ruler's cadence at the smaller size
const FIXED_WIDTHS = [6, 4, 3, 5, 3, 3, 5, 3, 3, 7, 3, 3, 5, 3, 3, 4, 6]

interface Notch {
    width: number
    major: boolean
    /** 0 at the top of the track, 1 at the bottom */
    at: number
    /** the message this long notch stands for (turn ruler only) */
    turn: number | null
}

interface UserMark {
    top: number
    label: string
}

interface ChatScrollRulerProps {
    scrollRef: React.RefObject<HTMLDivElement | null>
    contentRef: React.RefObject<HTMLDivElement | null>
    /** told when the ruler shows or hides, so the parent can hide the native bar */
    onShownChange?: (shown: boolean) => void
}

/** the top of `element` in the scroll content of `container`, in the px scrollTop uses */
const topIn = (element: HTMLElement, container: HTMLElement): number => {
    let top = 0
    let node: HTMLElement | null = element
    while (node && node !== container && container.contains(node)) {
        top += node.offsetTop
        node = node.offsetParent as HTMLElement | null
    }
    // the container is not the offsetParent: take its own offset away
    if (node !== container) top -= container.offsetTop
    return top
}

const turnNotches = (count: number): Notch[] => {
    const steps = (count - 1) * (MINOR_BETWEEN + 1)
    return Array.from({ length: steps + 1 }, (_, i) => {
        const major = i % (MINOR_BETWEEN + 1) === 0
        return {
            width: major ? LONG_WIDTH : SHORT_WIDTH,
            major,
            at: i / steps,
            turn: major ? i / (MINOR_BETWEEN + 1) : null,
        }
    })
}

const FIXED_NOTCHES: Notch[] = FIXED_WIDTHS.map((width, i) => ({
    width,
    major: width >= 5,
    at: i / (FIXED_WIDTHS.length - 1),
    turn: null,
}))

/**
 * the landing ruler's step with a dead band: the active notch moves only once the scroll is a
 * quarter step past the half-way line, so it does not flicker on a slow scroll
 */
export const steppedIndex = (progress: number, previous: number, total: number): number => {
    const last = total - 1
    if (progress <= 0.015) return 0
    if (progress >= 0.985) return last
    const raw = progress * last
    if (previous < 0) return Math.min(Math.max(Math.round(raw), 0), last)
    const band = 0.25
    if (raw > previous + 0.5 + band) return Math.min(Math.floor(raw - band + 0.5), last)
    if (raw < previous - 0.5 - band) return Math.max(Math.ceil(raw + band - 0.5), 0)
    return previous
}

/** the track grows 8px a notch, from 60 to 175 tall */
export const trackHeight = (notchCount: number): number =>
    Math.min(Math.max(notchCount * NOTCH_GAP, MIN_TRACK_HEIGHT), MAX_TRACK_HEIGHT)

/** the message being read: the last one whose top is above 35% of the view */
export const readingTurn = (
    tops: number[],
    scrollTop: number,
    viewHeight: number,
    atBottom: boolean
): number => {
    if (tops.length === 0) return 0
    if (atBottom) return tops.length - 1
    const line = scrollTop + viewHeight * 0.35
    let turn = 0
    tops.forEach((top, i) => {
        if (top <= line) turn = i
    })
    return turn
}

export const ChatScrollRuler: React.FC<ChatScrollRulerProps> = ({
    scrollRef,
    contentRef,
    onShownChange,
}) => {
    const [shown, setShown] = React.useState(false)
    const [marks, setMarks] = React.useState<UserMark[]>([])
    const [active, setActive] = React.useState(-1)
    const [hover, setHover] = React.useState<number | null>(null)
    // the ruler shows while the chat scrolls or the pointer is on it (M4-B)
    const [awake, setAwake] = React.useState(false)
    const hideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const pointerOnRef = React.useRef(false)
    const trackRef = React.useRef<HTMLDivElement | null>(null)
    const draggingRef = React.useRef(false)
    const activeRef = React.useRef(-1)

    const isTurnRuler = marks.length >= 2 && marks.length <= MAX_TURN_NOTCHES
    const notches = React.useMemo(
        () => (isTurnRuler ? turnNotches(marks.length) : FIXED_NOTCHES),
        [isTurnRuler, marks.length]
    )
    const height = trackHeight(notches.length)

    /** shows the ruler, then hides it 1.2 s after, unless the pointer is on it */
    const wake = React.useCallback(() => {
        setAwake(true)
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        hideTimerRef.current = setTimeout(() => {
            hideTimerRef.current = null
            if (!pointerOnRef.current && !draggingRef.current) setAwake(false)
        }, HIDE_AFTER_MS)
    }, [])

    React.useEffect(
        () => () => {
            if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        },
        []
    )

    const onShownChangeRef = React.useRef(onShownChange)
    onShownChangeRef.current = onShownChange
    React.useEffect(() => {
        onShownChangeRef.current?.(shown)
    }, [shown])

    // reads the messages and the sizes again: on resize and when the chat grows
    const measure = React.useCallback(() => {
        const container = scrollRef.current
        if (!container) return
        const scrolls = container.scrollHeight > container.clientHeight + 4
        const fits =
            container.clientWidth >= MIN_COLUMN_WIDTH && container.clientHeight >= MIN_AREA_HEIGHT
        setShown(scrolls && fits)
        const elements = Array.from(
            container.querySelectorAll(`[${USER_MESSAGE_ATTR}]`)
        ) as HTMLElement[]
        const next = elements.map((el) => ({
            top: topIn(el, container),
            label: el.getAttribute(USER_MESSAGE_ATTR) || '',
        }))
        setMarks((prev) =>
            prev.length === next.length &&
            prev.every((m, i) => m.top === next[i].top && m.label === next[i].label)
                ? prev
                : next
        )
    }, [scrollRef])

    const updateActive = React.useCallback(() => {
        const container = scrollRef.current
        if (!container) return
        const max = container.scrollHeight - container.clientHeight
        let next: number
        if (isTurnRuler) {
            const turn = readingTurn(
                marks.map((m) => m.top),
                container.scrollTop,
                container.clientHeight,
                container.scrollTop >= max - 2
            )
            next = turn * (MINOR_BETWEEN + 1)
        } else {
            const progress = max > 0 ? container.scrollTop / max : 0
            next = steppedIndex(progress, activeRef.current, FIXED_NOTCHES.length)
        }
        activeRef.current = next
        setActive(next)
    }, [scrollRef, isTurnRuler, marks])

    React.useEffect(() => {
        const container = scrollRef.current
        const content = contentRef.current
        if (!container) return
        measure()
        const observer = new ResizeObserver(() => measure())
        observer.observe(container)
        if (content) observer.observe(content)
        return () => observer.disconnect()
    }, [scrollRef, contentRef, measure])

    React.useEffect(() => {
        const container = scrollRef.current
        if (!container) return
        let frame = 0
        const onScroll = () => {
            wake()
            if (frame) return
            frame = requestAnimationFrame(() => {
                frame = 0
                updateActive()
            })
        }
        updateActive()
        container.addEventListener('scroll', onScroll, { passive: true })
        return () => {
            container.removeEventListener('scroll', onScroll)
            if (frame) cancelAnimationFrame(frame)
        }
    }, [scrollRef, updateActive, wake])

    /** the notch under the pointer; on the turn ruler, the nearest long one */
    const notchAt = (clientY: number): number => {
        const track = trackRef.current
        if (!track) return 0
        const rect = track.getBoundingClientRect()
        const scale = rect.height / height || 1
        const usable = rect.height - 2 * TRACK_PAD * scale
        const progress = Math.min(Math.max((clientY - rect.top - TRACK_PAD * scale) / usable, 0), 1)
        const index = Math.round(progress * (notches.length - 1))
        if (!isTurnRuler) return index
        const step = MINOR_BETWEEN + 1
        return Math.round(index / step) * step
    }

    const goTo = (index: number, smooth: boolean) => {
        const container = scrollRef.current
        if (!container) return
        const behavior: ScrollBehavior = smooth ? 'smooth' : 'auto'
        const notch = notches[index]
        if (!notch) return
        if (isTurnRuler && notch.turn !== null) {
            const mark = marks[notch.turn]
            if (mark) container.scrollTo({ top: Math.max(mark.top - 12, 0), behavior })
            return
        }
        const max = container.scrollHeight - container.clientHeight
        container.scrollTo({ top: notch.at * max, behavior })
    }

    if (!shown) return null

    const hoverNotch = hover !== null ? notches[hover] : null
    const hoverLabel =
        isTurnRuler && hoverNotch && hoverNotch.turn !== null ? marks[hoverNotch.turn]?.label : null
    const yOf = (at: number) => TRACK_PAD + at * (height - 2 * TRACK_PAD)

    return (
        <div
            className={cn(
                'pointer-events-none absolute inset-y-0 right-1.5 z-30 flex items-center select-none transition-opacity duration-300 motion-reduce:transition-none',
                awake ? 'opacity-100' : 'opacity-0'
            )}
            aria-hidden="true"
            data-chat-ruler
            data-awake={awake || undefined}
        >
            <div className="relative">
                <div
                    ref={trackRef}
                    className="pointer-events-auto relative cursor-pointer touch-none opacity-60 transition-opacity duration-200 hover:opacity-100 motion-reduce:transition-none"
                    style={{ height, width: TRACK_WIDTH }}
                    onPointerEnter={() => {
                        pointerOnRef.current = true
                        wake()
                    }}
                    onPointerDown={(e) => {
                        draggingRef.current = true
                        e.currentTarget.setPointerCapture(e.pointerId)
                        goTo(notchAt(e.clientY), true)
                    }}
                    onPointerMove={(e) => {
                        const index = notchAt(e.clientY)
                        setHover(index)
                        if (draggingRef.current) goTo(index, false)
                    }}
                    onPointerUp={(e) => {
                        draggingRef.current = false
                        wake()
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId)
                        }
                    }}
                    onPointerCancel={() => {
                        draggingRef.current = false
                        wake()
                    }}
                    onPointerLeave={() => {
                        pointerOnRef.current = false
                        setHover(null)
                        wake()
                    }}
                >
                    {notches.map((notch, i) => {
                        const isActive = i === active
                        return (
                            <span
                                key={i}
                                data-notch={notch.major ? 'major' : 'minor'}
                                data-active={isActive || undefined}
                                className="absolute right-[3px] -translate-y-1/2 rounded-[1px] transition-[width,height,background-color] duration-200 ease-out motion-reduce:transition-none"
                                style={{
                                    top: yOf(notch.at),
                                    width: isActive ? ACTIVE_WIDTH : notch.width,
                                    height: isActive ? ACTIVE_HEIGHT : 1,
                                    backgroundColor: isActive
                                        ? '#87B2F4'
                                        : notch.major
                                          ? '#5A5A5A'
                                          : '#3A3A3A',
                                }}
                            />
                        )
                    })}
                </div>
                {hoverLabel && hoverNotch && (
                    <div
                        className="absolute right-[22px] -translate-y-1/2 max-w-[240px] truncate whitespace-nowrap rounded-lg border border-[#2E2D2C] bg-[#1E1E1E] px-2.5 py-1 text-[12px] text-[#D6D5D4] shadow-lg shadow-black/40"
                        style={{ top: yOf(hoverNotch.at) }}
                    >
                        {hoverLabel}
                    </div>
                )}
            </div>
        </div>
    )
}
