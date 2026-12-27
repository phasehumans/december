import { THEME } from '../theme'

import type { TextSegment } from './views/markdown'

/**
 * One-shot motion for the TUI. A change on screen is drawn in a brighter color for a few
 * frames and then settles to its normal color. Nothing here loops, moves text or changes the
 * height of a row. The colors are the theme tokens, so no terminal needs more than it has.
 *
 * A view asks `settle()` for the color of this frame. While a settle is still running, the
 * call notes that one more frame is needed; the app reads that with `takeMotionRequest()`
 * after each render and draws again one frame later. When nothing settles, nothing redraws.
 */

/** One frame of the animation timer (the same step as the activity line) */
export const MOTION_FRAME_MS = 120
/** A settle is 3 frames at most */
export const SETTLE_FRAMES = 3

let reduced = Boolean(process.env.NO_COLOR || process.env.DECEMBER_REDUCE_MOTION)
let requested = false

export function isMotionReduced(): boolean {
    return reduced
}

/** Tests switch motion on and off; the app follows the env vars */
export function setMotionReduced(value: boolean): void {
    reduced = value
}

/** A view drew something that changes on the next frame */
export function requestMotion(): void {
    if (!reduced) requested = true
}

/** True when the last render asked for another frame. Clears the request. */
export function takeMotionRequest(): boolean {
    const value = requested
    requested = false
    return value
}

/** True for `frames` frames after `since` */
export function isSettling(
    since: number | undefined,
    now: number,
    frames: number = SETTLE_FRAMES
): boolean {
    if (since === undefined || reduced) return false
    const frame = Math.floor((now - since) / MOTION_FRAME_MS)
    return frame >= 0 && frame < frames
}

/**
 * The value for this frame: `steps[n]` on frame n after `since`, then `rest`. With reduced
 * motion, or with no start time, it is `rest` at once.
 */
export function settle<T>(since: number | undefined, now: number, steps: readonly T[], rest: T): T {
    if (!isSettling(since, now, steps.length)) return rest
    requestMotion()
    return steps[Math.floor((now - since!) / MOTION_FRAME_MS)]!
}

const { highlight, text, muted, dim } = THEME.colors

/** A finished step or line: white, text, muted, then grey */
export const SETTLE_TO_DIM = [highlight, text, muted] as const
/** A line that starts as normal text and goes grey */
export const TEXT_TO_DIM = [text, text, muted] as const
/** A short white flash before the normal color */
export const FLASH = [highlight, highlight] as const

/**
 * One white band sweeping across the text (L3). `elapsed` is the time since the text
 * appeared, so the sweep starts at the first letter.
 */
export function shimmer(
    value: string,
    elapsed: number,
    base: string,
    reduceMotion?: boolean
): TextSegment[] {
    if (reduceMotion || reduced) return [{ text: value, style: { fg: base } }]
    // By characters, not UTF-16 units: a thought can hold an emoji
    const chars = [...value]
    const n = chars.length
    const pos = (Math.floor(Math.max(0, elapsed) / 60) % (n + 14)) - 3
    const segments: TextSegment[] = []
    let run = ''
    let runColor = base
    for (let i = 0; i < n; i++) {
        const d = Math.abs(i - pos)
        const color = d === 0 ? highlight : d === 1 ? text : base
        if (color !== runColor && run) {
            segments.push({ text: run, style: { fg: runColor } })
            run = ''
        }
        runColor = color
        run += chars[i]
    }
    if (run) segments.push({ text: run, style: { fg: runColor } })
    return segments
}

let frameId = 0

/** The app calls this at the start of each frame it draws */
export function beginMotionFrame(): void {
    frameId++
}

const changeSeen = new Map<string, { value: string; at?: number; frame: number }>()

/**
 * The color of a value that the user can change (N1): white for two frames after it
 * changed, then `rest`. `key` names the row. Only a row that was also drawn in the frame
 * before can flash, so a menu that opens with new values stays still.
 */
export function flashOnChange(key: string, value: string, now: number, rest: string): string {
    const seen = changeSeen.get(key)
    if (!seen || (seen.frame !== frameId - 1 && seen.frame !== frameId)) {
        changeSeen.set(key, { value, frame: frameId })
        return rest
    }
    if (seen.value !== value && seen.frame === frameId - 1) {
        seen.at = now
    }
    seen.value = value
    seen.frame = frameId
    return settle(seen.at, now, FLASH, rest)
}

/** A loading line shows as still text for this long, so a fast load has no motion */
const LOADING_DELAY_MS = 400
/** A loading line that was not drawn for this long starts again */
const LOADING_STALE_MS = 1000
const loadingSeen = new Map<string, { since: number; last: number }>()

/**
 * A "Loading…" line: grey text, and after 400 ms the shimmer of the activity line. `key`
 * names the place that loads, so each place keeps its own start time.
 */
export function loadingSegments(
    key: string,
    value: string,
    now: number = Date.now()
): TextSegment[] {
    let seen = loadingSeen.get(key)
    if (!seen || now - seen.last > LOADING_STALE_MS) {
        seen = { since: now, last: now }
        loadingSeen.set(key, seen)
    }
    seen.last = now
    if (reduced) return [{ text: value, style: { fg: dim } }]
    requestMotion()
    const elapsed = now - seen.since - LOADING_DELAY_MS
    if (elapsed < 0) return [{ text: value, style: { fg: dim } }]
    return shimmer(value, elapsed, dim)
}

/**
 * The soft edge of a reply while it streams: the newest `count` characters of the line are
 * `edge`, the `count` before them `mid`. Returns a new line; the given one is not changed.
 */
export function softEdge(
    line: TextSegment[],
    count: number,
    edge: string,
    mid?: string
): TextSegment[] {
    const out: TextSegment[] = []
    let left = count
    let leftMid = mid ? count : 0
    for (let i = line.length - 1; i >= 0; i--) {
        const seg = line[i]!
        if (left + leftMid === 0) {
            out.push(seg)
            continue
        }
        const chars = [...seg.text]
        const edgeChars = Math.min(left, chars.length)
        const midChars = Math.min(leftMid, chars.length - edgeChars)
        const keep = chars.length - edgeChars - midChars
        // The parts of the segment, from its end to its start
        const parts: TextSegment[] = []
        if (edgeChars > 0) {
            parts.push({
                text: chars.slice(keep + midChars).join(''),
                style: { ...seg.style, fg: edge },
            })
        }
        if (midChars > 0) {
            parts.push({
                text: chars.slice(keep, keep + midChars).join(''),
                style: { ...seg.style, fg: mid },
            })
        }
        if (keep > 0) parts.push({ text: chars.slice(0, keep).join(''), style: seg.style })
        // What a mouse selection reads from the segment stays on its first part
        const first = parts[parts.length - 1]
        if (first && seg.wrap !== undefined) first.wrap = seg.wrap
        if (first && seg.copy !== undefined) {
            for (const part of parts) part.copy = ''
            first.copy = seg.copy
        }
        out.push(...parts)
        left -= edgeChars
        leftMid -= midChars
    }
    return out.reverse()
}
