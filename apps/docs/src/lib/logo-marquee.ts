// The logo rows that move on their own on phones (the hero strip, the tools and the provider tiles
// of the landing page) all move at one speed. A row holds its list two times and moves by one
// list, so the time of one loop comes from the length of the list.

/** The speed of every moving logo row, in px a second */
export const MARQUEE_PX_PER_SECOND = 37

/**
 * The time of one loop, in seconds with one decimal.
 * count: the logos of one copy of the list. pitchPx: the width of one logo and the gap after it.
 */
export const marqueeSeconds = (count: number, pitchPx: number): number =>
    Math.round(((count * pitchPx) / MARQUEE_PX_PER_SECOND) * 10) / 10
