// the slow look around the office in tall frames (PH1-b): the desks, then the server room on the
// right, then the lounge on the left, and back. the camera stops at the walls by itself.
const TOUR_SECONDS = 40
const RIGHT = 108
const LEFT = -115
const MOVES: { start: number; end: number; from: number; to: number }[] = [
    { start: 8, end: 13, from: 0, to: RIGHT },
    { start: 17, end: 26, from: RIGHT, to: LEFT },
    { start: 31, end: 36, from: LEFT, to: 0 },
]

/** how far the camera is from the desks, in office pixels, this many seconds into the tour */
export const tourOffset = (seconds: number): number => {
    const s = seconds % TOUR_SECONDS
    let offset = 0
    for (const { start, end, from, to } of MOVES) {
        if (s < start) break
        const k = Math.min(1, (s - start) / (end - start))
        offset = from + (to - from) * k * k * (3 - 2 * k)
    }
    return offset
}
