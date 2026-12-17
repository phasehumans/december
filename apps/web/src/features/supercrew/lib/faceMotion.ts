import type { FaceTile } from '../office/crewArt'

/** where the mouse is from a face: -1 is left or above, 1 is right or below, 0 is on it */
export interface Look {
    x: number
    y: number
}

const BLINK_EVERY_S = 3.7
const BLINK_S = 0.13

const LOOKS: FaceTile[][] = [
    ['look-up-left', 'look-up', 'look-up-right'],
    ['look-left', 'rest', 'look-right'],
    ['look-down-left', 'look-down', 'look-down-right'],
]

/**
 * which picture of a face to show (L2, L3, L4): they wave when the mouse is on them, look at the
 * mouse when it moves near, and else breathe, look around and smile now and then.
 * seconds: the time, moved a bit for each person so they do not all do the same
 */
export function faceTile(seconds: number, hover: boolean, look: Look | null): FaceTile {
    if (hover) return Math.floor(seconds / 0.22) % 2 ? 'wave-1' : 'wave-2'
    const blink = seconds % BLINK_EVERY_S < BLINK_S
    if (look) return blink ? 'blink' : LOOKS[look.y + 1][look.x + 1]
    const down = Math.floor(seconds / 1.5) % 2 === 1
    if (blink) return down ? 'bob-blink' : 'blink'
    switch (Math.floor(seconds / 2.2) % 5) {
        case 1:
            return down ? 'bob-right' : 'look-right'
        case 3:
            return down ? 'bob-left' : 'look-left'
        case 4:
            return down ? 'bob-smile' : 'smile'
        default:
            return down ? 'bob' : 'rest'
    }
}
