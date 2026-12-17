// the Super Crew office: rooms around the crew's desks, seen from above at an angle, in evening light.
// places are in a world of 360 x 190, in steps of a half: the picture is 720 x 380 fine pixels, the
// same size of pixel as the faces. furniture goes through the evening tone; people, screens and lamps
// keep their own colours. what does not move is drawn once and kept, so a frame is cheap.
// drawOffice paints one frame; OfficeCanvas is the camera.

import { HANDS, drawBody, drawBubble, drawDog, type CrewRole, type Dir, type Icon } from './crewArt'

export const OFFICE_W = 360
export const OFFICE_H = 190
/** fine pixels for one step of the world */
export const OFFICE_FINE = 2
/** the middle of the desks: what small and tall frames look at */
export const DESKS_X = 183

export type LabelRole = CrewRole | 'dog' | 'you'

/** where a name tag goes: the middle of the person, just above the head */
export interface OfficeLabel {
    role: LabelRole
    x: number
    y: number
}

interface Bubble {
    x: number
    y: number
    icon: Icon
}

interface DeskOptions {
    /** a second screen next to the laptop */
    mon?: boolean
    mug?: string
    icon?: Icon | null
}

type Paint = (x: number, y: number, w: number, h: number, c: string) => void

interface Brush {
    /** the colour as it is */
    raw: Paint
    /** the colour in evening light */
    r: Paint
    /** a solid thing: dark edge with cut corners, light on the top and left, shade on the right and below */
    box: (
        x: number,
        y: number,
        w: number,
        h: number,
        c: string,
        o?: { top?: number; side?: number }
    ) => void
    /** a soft shadow on the floor */
    soft: (x: number, y: number, w: number, h?: number) => void
    /** cx, cy: the middle. own: the colour as it is, without evening light */
    disc: (cx: number, cy: number, rx: number, ry: number, c: string, own?: boolean) => void
}

export const LABEL_TEXT: Record<LabelRole, string> = {
    plan: 'planner',
    backend: 'backend',
    frontend: 'frontend',
    review: 'reviewer',
    test: 'tester',
    ops: 'ops',
    security: 'security',
    dog: 'biscuit',
    you: 'your desk',
}

const SHADE = 'rgba(8,4,16,.26)'
/** one fine pixel */
const H = 0.5

// the december logo, from the app's own icon (Icons.DecemberLogo)
const LOGO_LINES: [number, number, number, number][] = [
    [12, 12, 12, 5.3],
    [12, 7.5, 13.9, 6.4],
    [12, 7.5, 10.1, 6.4],
    [12, 12, 17.8, 8.65],
    [15.9, 9.75, 17.8, 10.85],
    [15.9, 9.75, 15.9, 7.55],
    [12, 12, 17.8, 15.35],
    [15.9, 14.25, 15.9, 16.45],
    [15.9, 14.25, 17.8, 13.15],
    [12, 12, 12, 18.7],
    [12, 16.5, 10.1, 17.6],
    [12, 16.5, 13.9, 17.6],
    [12, 12, 6.2, 15.35],
    [8.1, 14.25, 6.2, 13.15],
    [8.1, 14.25, 8.1, 16.45],
    [12, 12, 6.2, 8.65],
    [8.1, 9.75, 8.1, 7.55],
    [8.1, 9.75, 6.2, 10.85],
]

const channels = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))

const toneCache = new Map<string, string>()

/** evening light: darker and a little warmer. colours with alpha stay as they are */
function evening(c: string): string {
    if (c[0] !== '#') return c
    const hit = toneCache.get(c)
    if (hit) return hit
    const [r, g, b] = channels(c)
    const out = `rgb(${Math.round(r * 0.6 + 6)},${Math.round(g * 0.54 + 7)},${Math.round(b * 0.49 + 14)})`
    toneCache.set(c, out)
    return out
}

const mix = (c: string, to: string, k: number) => {
    const end = channels(to)
    return `#${channels(c)
        .map((v, i) =>
            Math.round(v + (end[i] - v) * k)
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`
}
const lt = (c: string, k = 0.28) => mix(c, '#fff2d8', k)
const dk = (c: string, k = 0.28) => mix(c, '#1a1030', k)

/** always the same number from 0 to 1 for the same n, so the wood and the city never change */
const noise = (n: number) => {
    const x = Math.sin(n * 127.1 + 11.7) * 43758.5453
    return x - Math.floor(x)
}

/** fill paints in fine pixels */
function brush(fill: Paint): Brush {
    const raw: Paint = (x, y, w, h, c) =>
        fill(
            Math.round(x * OFFICE_FINE),
            Math.round(y * OFFICE_FINE),
            Math.max(1, Math.round(w * OFFICE_FINE)),
            Math.max(1, Math.round(h * OFFICE_FINE)),
            c
        )
    const r: Paint = (x, y, w, h, c) => raw(x, y, w, h, evening(c))
    // a solid thing: dark edge with cut corners, light on the top and left, shade on the right and below
    const box: Brush['box'] = (x, y, w, h, c, o = {}) => {
        const e = dk(c, 0.62),
            side = o.side ?? 0
        r(x + H, y, w - 1, h, e)
        r(x, y + H, w, h - 1, e)
        r(x + H, y + H, w - 1, h - 1, c)
        r(x + H, y + H, w - 1, o.top ?? H, lt(c))
        r(x + H, y + H, H, h - 1, lt(c, 0.14))
        r(x + w - 1 - side, y + 1, H + side, h - 1.5, dk(c, 0.2))
        r(x + H, y + h - 1, w - 1, H, dk(c, 0.3))
    }
    const soft: Brush['soft'] = (x, y, w, h = 2.5) => {
        raw(x + 1, y, w - 2, h, SHADE)
        raw(x, y + H, w, h - 1, SHADE)
    }

    const disc: Brush['disc'] = (cx, cy, rx, ry, c, own = false) => {
        for (let y = -ry; y < ry; y += H) {
            const w = Math.round(Math.sqrt(Math.max(0, 1 - ((y + 0.25) / ry) ** 2)) * rx * 2) / 2
            ;(own ? raw : r)(cx - w, cy + y, w * 2, H, c)
        }
    }
    return { raw, r, box, soft, disc }
}

interface Piece {
    picture: HTMLCanvasElement
    x: number
    y: number
}
const pieces = new Map<string, Piece>()

/** draws something once on its own canvas, only as big as it is, and keeps it under its key */
function makePiece(key: string, draw: (p: Brush) => void): Piece {
    const hit = pieces.get(key)
    if (hit) return hit
    const fills: Parameters<Paint>[] = []
    draw(brush((...fill) => fills.push(fill)))
    let [left, top, right, bottom] = [Infinity, Infinity, 0, 0]
    for (const [x, y, w, h] of fills) {
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x + w)
        bottom = Math.max(bottom, y + h)
    }
    const picture = document.createElement('canvas')
    picture.width = right - left
    picture.height = bottom - top
    const g = picture.getContext('2d')
    if (g)
        for (const [x, y, w, h, c] of fills) {
            g.fillStyle = c
            g.fillRect(x - left, y - top, w, h)
        }
    const made = { picture, x: left, y: top }
    pieces.set(key, made)
    return made
}

interface Stop {
    x: number
    y: number
    wait?: number
    dir?: Dir
    icon?: Icon
}

/** walks a loop of stops at `speed` pixels a second, waiting where a stop says so */
function walk(stops: Stop[], speed: number) {
    const legs = stops.flatMap((from, i) => {
        const to = stops[(i + 1) % stops.length]
        const move = { from, to, seconds: Math.hypot(to.x - from.x, to.y - from.y) / speed }
        return from.wait ? [{ from, to: from, seconds: from.wait }, move] : [move]
    })
    const total = legs.reduce((sum, leg) => sum + leg.seconds, 0)
    return (seconds: number) => {
        let left = seconds % total
        for (const { from, to, seconds: length } of legs) {
            if (left >= length) {
                left -= length
                continue
            }
            const k = left / length
            if (from === to) {
                const icon = k > 0.12 && k < 0.85 ? (from.icon ?? null) : null
                return { x: from.x, y: from.y, dir: from.dir ?? 'down', walking: false, icon }
            }
            const dx = to.x - from.x
            const dy = to.y - from.y
            let dir: Dir = dy > 0 ? 'down' : 'up'
            if (Math.abs(dx) > Math.abs(dy)) dir = dx > 0 ? 'right' : 'left'
            return { x: from.x + dx * k, y: from.y + dy * k, dir, walking: true, icon: null }
        }
        return { x: stops[0].x, y: stops[0].y, dir: 'down' as Dir, walking: false, icon: null }
    }
}

// from the meeting table, through the lounge, to the reviewer's desk and back
const planner = walk(
    [
        { x: 70, y: 60, wait: 5, dir: 'down', icon: 'idea' },
        { x: 76, y: 60 },
        { x: 76, y: 120 },
        { x: 106, y: 124 },
        { x: 110, y: 140, wait: 2.6, dir: 'right', icon: 'check' },
        { x: 106, y: 124 },
        { x: 76, y: 120 },
        { x: 76, y: 60 },
    ],
    22
)

/** floors, walls, windows and rugs: everything that nobody walks behind */
function rooms(p: Brush) {
    const { r, raw, box, disc } = p

    // wood: boards of three tones, with grain
    for (let j = 0, y = 38; y < 190; y += 6, j++) {
        let x = -((j * 17) % 40)
        for (let i = 0; x < 360; i++) {
            const w = 34 + Math.round(noise(j * 9 + i) * 14),
                q = noise(j * 31 + i * 7),
                c = q < 0.33 ? '#c39465' : q < 0.7 ? '#cb9e6e' : '#bd8d5f'
            r(x, y, w, 6, c)
            r(x, y, w, H, lt(c, 0.22))
            r(x, y + 5.5, w, H, '#96683f')
            r(x + w - H, y, H, 6, '#96683f')
            for (let k = 0; k < 3; k++) {
                const a = x + 3 + noise(j + i * 5 + k) * (w - 14)
                r(a, y + 1.5 + k * 1.5, 4 + noise(i + k * 3) * 8, H, dk(c, 0.12))
            }
            if (q > 0.86) {
                r(x + w / 2, y + 2, 2, 1.5, dk(c, 0.22))
                r(x + w / 2 + H, y + 2.5, 1, H, dk(c, 0.4))
            }
            r(x + 1.5, y + 1.5, H, H, '#8a5e38')
            r(x + w - 2.5, y + 1.5, H, H, '#8a5e38')
            x += w
        }
    }
    const carpet = (x: number, y: number, w: number, h: number, c: string) => {
        r(x, y, w, h, c)
        for (let j = 0; j < h; j += 1)
            for (let i = 0; i < w; i += 2)
                if (noise(i * 3 + j * 57 + x) < 0.32)
                    r(
                        x + i + (j % 2),
                        y + j,
                        H,
                        H,
                        noise(i + j * 13) < 0.5 ? lt(c, 0.13) : dk(c, 0.12)
                    )
        for (let j = 4; j < h - 3; j += 8)
            for (let i = 4 + (j % 16 > 7 ? 4 : 0); i < w - 3; i += 8) {
                r(x + i, y + j - H, H, 1.5, lt(c, 0.2))
                r(x + i - H, y + j, 1.5, H, lt(c, 0.2))
            }
    }
    carpet(0, 38, 98, 58, '#6f86a8')
    for (let j = 0; j < 60; j += 10)
        for (let i = 0; i < 96; i += 10) {
            const c = ((i + j) / 10) % 2 ? '#cbcfcd' : '#e2e3df',
                w = Math.min(10, 96 - i)
            r(264 + i, 38 + j, w, 10, c)
            r(264 + i, 38 + j, w, H, lt(c, 0.5))
            r(264 + i, 38 + j, H, 10, lt(c, 0.35))
            r(264 + i, 38 + j + 9.5, w, H, '#a9aeae')
            r(264 + i + w - H, 38 + j, H, 10, '#b3b8b8')
            if (noise(i * 7 + j) < 0.35) {
                r(264 + i + 3, 41 + j, 2.5, H, dk(c, 0.08))
                r(264 + i + 5, 41.5 + j, 1.5, H, dk(c, 0.08))
            }
        }
    carpet(264, 112, 96, 78, '#59607a')
    carpet(116, 52, 134, 92, '#7d8aa3')
    {
        const q = 1.5
        r(116 + q, 52 + q, 134 - q * 2, H, '#b4bfd3')
        r(116 + q, 144 - q - H, 134 - q * 2, H, '#b4bfd3')
        r(116 + q, 52 + q, H, 92 - q * 2, '#b4bfd3')
        r(250 - q - H, 52 + q, H, 92 - q * 2, '#b4bfd3')
    }
    r(116, 144, 134, H, '#4f5a70')
    // back wall, with panels below
    r(0, 0, 360, 38, '#e6d9c7')
    for (let i = 0; i < 360; i += 6) r(i, 3.5, H, 23, '#dfd0bc')
    r(0, 0, 360, 3, '#5a4b45')
    r(0, 2.5, 360, H, '#80706a')
    r(0, 3, 360, H, '#b7a591')
    r(0, 26.5, 360, 11, '#d5c5b0')
    r(0, 26.5, 360, H, '#f6ecdc')
    r(0, 27, 360, H, '#b39f89')
    for (let i = 2; i < 360; i += 14) {
        r(i, 29, 11, 5, '#c8b69f')
        r(i, 29, 11, H, '#ab9781')
        r(i, 29, H, 5, '#ab9781')
        r(i + H, 33.5, 10.5, H, '#ecdfcc')
    }
    r(0, 35, 360, 2.5, '#bda993')
    r(0, 35, 360, H, '#e4d6c2')
    r(0, 37.5, 360, H, '#6d5c4f')
    raw(0, 38, 360, 1, 'rgba(8,4,16,.3)')
    raw(0, 39, 360, 1.5, 'rgba(8,4,16,.14)')
    // windows: night sky, two rows of houses, the moon
    for (const x of [110, 163, 216]) {
        const y = 8,
            w = 38,
            h = 20
        raw(x, y, w, h, '#17224a')
        ;['#1b2856', '#212f63', '#2b3a72', '#3a457f', '#4d4f8a'].forEach((c, i) =>
            raw(x, y + i * 3 + 2, w, 3.5, c)
        )
        for (let i = 0; i < 13; i++)
            raw(
                x + 1 + noise(i + x) * 36,
                y + 1 + noise(i * 5 + x) * 7,
                H,
                H,
                i % 3 ? '#8fa0d8' : '#f3ecd2'
            )
        if (x === 216) {
            disc(x + 30, y + 5, 3, 3, '#f3ecd2', true)
            disc(x + 31.2, y + 4.4, 2.2, 2.2, '#212f63', true)
        }
        for (let i = 0, b = 0; b < w; i++) {
            const bw = 3 + noise(i + x) * 4,
                bh = 6 + noise(i * 3 + x) * 6
            raw(x + b, y + h - bh, Math.min(bw, w - b), bh, '#2b2f60')
            b += bw
        }
        for (let i = 0, b = 0; b < w; i++) {
            const bw = Math.min(w - b, 5 + Math.round(noise(i * 7 + x) * 3)),
                bh = 3.5 + Math.round(noise(i * 11 + x) * 6)
            raw(x + b, y + h - bh, bw, bh, '#10152f')
            raw(x + b, y + h - bh, bw, H, '#2a3160')
            for (let a = 1; a < bw - 1; a += 1.5)
                for (let q = 1; q < bh - 1; q += 1.5)
                    if (noise(a * 5 + q * 17 + i + x) < 0.4)
                        raw(
                            x + b + a,
                            y + h - bh + q,
                            H + 0.2,
                            H + 0.2,
                            noise(a + q) < 0.7 ? '#f7cf7a' : '#ffe9b8'
                        )
            b += bw
        }
        for (let q = 0; q < 7; q++) raw(x + 4 + q, y + 15 - q * 2, H, 2, 'rgba(200,215,255,.10)')
        r(x - 2, y - 2, w + 4, 2, '#f7f1e6')
        r(x - 2, y - 2, 2, h + 4, '#f7f1e6')
        r(x + w, y - 2, 2, h + 4, '#e2d7c6')
        r(x - 2, y - 2, w + 4, H, '#fffaf0')
        r(x - H, y - H, w + 1, H, '#94836f')
        r(x - H, y - H, H, h + 1, '#94836f')
        r(x + w / 2 - 0.75, y, 1.5, h, '#f4ece0')
        r(x + w / 2 + 0.5, y, H, h, '#a99883')
        r(x, y + 9, w, 1, '#f4ece0')
        r(x, y + 10, w, H, '#a99883')
        r(x - 3, y + h, w + 6, 2, '#fbf5ea')
        r(x - 3, y + h + 1.5, w + 6, H, '#b5a38d')
        raw(x - 2, y + h + 2, w + 4, 1, 'rgba(8,4,16,.2)')
    }
    // picture over the kitchen: hills at dusk
    box(273, 9, 13, 16, '#4a3f4c')
    r(274.5, 10.5, 10, 13, '#8ecae6')
    r(274.5, 10.5, 10, 4, '#f3b98a')
    r(274.5, 13.5, 10, 2, '#f4d35e')
    disc(281, 15.5, 1.8, 1.8, '#fff0c9')
    r(274.5, 17, 10, 6.5, '#5f9c79')
    r(276, 16, 3, 1, '#5f9c79')
    r(274.5, 19.5, 10, 4, '#3f7a5c')
    r(279, 18.5, 4, 1, '#3f7a5c')
    // lounge rug, with a weave and fringe
    {
        const x = 8,
            y = 128,
            w = 78,
            h = 54,
            c = '#b4645a',
            c2 = '#e6cfa8'
        for (let i = 1; i < h - 1; i += 1.5) {
            r(x - 1.5, y + i, 1.5, H, c2)
            r(x + w, y + i, 1.5, H, c2)
        }
        r(x, y, w, h, '#7c3d40')
        r(x + 1, y + 1, w - 2, h - 2, c)
        for (let j = 2; j < h - 2; j += 1.5) r(x + 1, y + j, w - 2, H, '#ad5c54')
        for (const [a, q] of [
            [3, c2],
            [4, '#8c4348'],
            [9, c2],
        ] as [number, string][]) {
            r(x + a, y + a, w - a * 2, H, q)
            r(x + a, y + h - a - H, w - a * 2, H, q)
            r(x + a, y + a, H, h - a * 2, q)
            r(x + w - a - H, y + a, H, h - a * 2, q)
        }
        for (let i = 8; i < w - 7; i += 5)
            for (const b of [6.25, h - 7]) {
                r(x + i, y + b - H, H * 2, 2, '#e9ae4f')
                r(x + i - H, y + b, 2, 1, '#e9ae4f')
            }
    }
    // december rug
    {
        const x = 146,
            y = 146,
            w = 76,
            h = 38
        for (let i = 1; i < h - 1; i += 1.5) {
            r(x - 1.5, y + i, 1.5, H, '#9fb0dc')
            r(x + w, y + i, 1.5, H, '#9fb0dc')
        }
        r(x, y, w, h, '#222d50')
        r(x + 1, y + 1, w - 2, h - 2, '#3f5288')
        r(x + 3, y + 3, w - 6, h - 6, '#32437a')
        for (let j = 3.5; j < h - 3; j += 1.5) r(x + 3, y + j, w - 6, H, '#2f3f72')
        for (const a of [2, 4.5]) {
            r(x + a, y + a, w - a * 2, H, '#8ea4e0')
            r(x + a, y + h - a - H, w - a * 2, H, '#8ea4e0')
            r(x + a, y + a, H, h - a * 2, '#8ea4e0')
            r(x + w - a - H, y + a, H, h - a * 2, '#8ea4e0')
        }
        for (const a of [12, w - 12]) {
            const b = h / 2
            for (let q = -2; q <= 2; q += H)
                r(x + a - (2 - Math.abs(q)), y + b + q, (2 - Math.abs(q)) * 2 + H, H, '#5f78c0')
        }
        for (const [c, o] of [
            ['#1e2950', 1],
            ['#e6eeff', 0],
        ] as [string, number][])
            for (const [a, b, e, f] of LOGO_LINES) {
                const n = Math.ceil(Math.hypot(e - a, f - b) * 8)
                for (let i = 0; i <= n; i++)
                    r(
                        x + w / 2 + (a + ((e - a) * i) / n - 12) * 2.15 - H + o / 2,
                        y + h / 2 + (b + ((f - b) * i) / n - 12) * 2.15 - H + o / 2,
                        1,
                        1,
                        c
                    )
            }
    }
}

/** one leaf, from its stem at x, y to its tip */
function leaf({ r }: Brush, x: number, y: number, dx: number, dy: number, c: string, wide: number) {
    const n = Math.max(Math.abs(dx), Math.abs(dy)) * 2
    for (let i = 0; i <= n; i++) {
        const k = i / n,
            w = Math.max(H, Math.sin(Math.PI * (k * 0.85 + 0.12)) * wide),
            bx = x + dx * k,
            by = y + dy * (1 - (1 - k) * (1 - k) * 0.4 - 0.6 * (1 - k))
        r(bx - w / 2, by, w, 1, c)
        if (w > 1.5) {
            r(bx - w / 2, by, H, H, lt(c, 0.3))
            r(bx, by, H, H, dk(c, 0.25))
        }
    }
}

/** draws one frame of the office at time t (ms) and returns where the name tags go */
export function drawOffice(g: CanvasRenderingContext2D, t: number): OfficeLabel[] {
    const now = brush((x, y, w, h, c) => {
        g.fillStyle = c
        g.fillRect(x, y, w, h)
    })
    const labels: OfficeLabel[] = []
    const bubbles: Bubble[] = []
    const glows: { x: number; y: number; radius: number; color: string; alpha: number }[] = []
    // things that stand on the floor, drawn from the back of the room to the front
    const standing: { y: number; draw: () => void }[] = []
    const at = (y: number, draw: () => void) => standing.push({ y, draw })
    const piece = (key: string, draw: (p: Brush) => void) => {
        const { picture, x, y } = makePiece(key, draw)
        g.drawImage(picture, x, y)
    }
    const fixed = (y: number, key: string, draw: (p: Brush) => void) =>
        at(y, () => piece(key, draw))
    const glow = (x: number, y: number, radius: number, color: string, alpha: number) =>
        glows.push({ x, y, radius, color, alpha })
    const emote = (offset: number, first: Icon, second: Icon | null): Icon | null => {
        const s = (t / 1000 + offset) % 11
        if (s < 1.8) return first
        return s > 5.5 && s < 7 ? second : null
    }
    const person = (role: CrewRole, x: number, y: number, dir: Dir, step: number) =>
        drawBody(
            g,
            role,
            { dir, step, blink: (t / 1000 + role.length * 0.7) % 3.6 < 0.12 },
            Math.round((x - 10) * OFFICE_FINE),
            Math.round((y - 27) * OFFICE_FINE)
        )

    // ---- furniture
    const wallEnd = (x: number, y: number, h: number) =>
        piece(`wall-end ${x} ${y}`, ({ r, raw }) => {
            r(x, y, 5, h, '#5a4b45')
            r(x, y, H, h, '#8a7970')
            r(x + 1, y, H, h, '#695952')
            r(x + 4.5, y, H, h, '#3c302e')
            r(x, y + h, 5, 9, '#d8cab7')
            r(x, y + h, 5, H, '#f3e8d7')
            r(x, y + h, H, 9, '#efe3d1')
            r(x + 4.5, y + h, H, 9, '#b09d88')
            r(x, y + h + 6.5, 5, 2, '#b9a58f')
            r(x, y + h + 8.5, 5, H, '#5f4f45')
            raw(x - H, y + h + 9, 6, 1.5, SHADE)
        })
    const wallRun = (x: number, y: number, w: number) =>
        fixed(y + 12, `wall ${x} ${y}`, ({ r, raw }) => {
            r(x, y, w, 4, '#5a4b45')
            r(x, y, w, H, '#8a7970')
            r(x, y + 3.5, w, H, '#3c302e')
            r(x, y + 4, w, 9, '#dccfbc')
            r(x, y + 4, w, H, '#f6ecdc')
            for (let i = 2; i < w - 6; i += 10) {
                r(x + i, y + 5.5, 7.5, 4, '#cfbfa9')
                r(x + i, y + 5.5, 7.5, H, '#b3a08a')
            }
            r(x, y + 10.5, w, 2, '#b9a58f')
            r(x, y + 10.5, w, H, '#e2d4c0')
            r(x, y + 12.5, w, H, '#5f4f45')
            raw(x, y + 13, w, 2, SHADE)
        })
    const laptop = ({ r, raw, box }: Brush, cx: number, y: number) => {
        box(cx - 7, y + 1.5, 14, 7.5, '#b3bbc9')
        r(cx - 6, y + 7.5, 12, H, '#8c95a6')
        r(cx - 8, y + 9, 16, 1, '#8e97a8')
        r(cx - 8, y + 9.5, 16, H, '#59616f')
        raw(cx - 1, y + 4, 2, 2, '#dbe8ff')
        raw(cx - H, y + 3.5, 1, 3, '#dbe8ff')
    }
    // the hands of the person who types, just above the laptop's edge
    const typing = (role: CrewRole, cx: number, y: number) => {
        const up = (Math.floor(t / 150) + role.length * 3) % 2,
            [light, dark] = HANDS[role]
        for (const [dx, lift] of [
            [-5, 1 - up],
            [2.5, up],
        ]) {
            now.raw(cx + dx, y + 1 - lift * H, 3, H + lift * H, dark)
            now.raw(cx + dx, y - lift * H, 3, 1, light)
        }
    }
    const mug = ({ r, box }: Brush, x: number, y: number, c: string) => {
        box(x, y, 4.5, 4.5, c)
        r(x + 1, y + H, 2.5, 1, '#4a2d1c')
        r(x + 4.5, y + 1.5, 1, H, c)
        r(x + 5, y + 1.5, H, 2, c)
        r(x + 4.5, y + 3, 1, H, c)
    }
    const steam = (x: number, y: number) => {
        if (Math.floor(t / 420 + x) % 3)
            now.raw(x + 1.5 + (Math.floor(t / 420) % 2) * H, y - 1.5, H, 1, 'rgba(255,255,255,.35)')
    }
    const paper = ({ r }: Brush, x: number, y: number) => {
        r(x, y, 7, 5, '#c9bda9')
        r(x, y, 6.5, 4.5, '#fbf8f0')
        for (const d of [1, 2, 3]) r(x + 1, y + d, d === 3 ? 2.5 : 4.5, H, '#98a3b5')
    }
    const desk = (role: CrewRole | null, x: number, y: number, o: DeskOptions = {}) => {
        const w = 46,
            cx = x + 23 - (o.mon ? 5 : 0)

        at(y + 16, () => {
            piece(`desk chair ${x} ${y}`, ({ r, box }) => {
                box(cx - 9, y - 10, 18, 14, '#4b5676', { top: 1 })
                r(cx - 6, y - 7.5, 12, H, '#39425c')
            })
            if (role) person(role, cx, y + 7, 'down', 0)
            piece(`desk ${x} ${y}`, (p) => {
                const { r, box, soft } = p
                soft(x + 1, y + 16.5, w - 2, 3.5)
                box(x + 1, y + 11.5, 3.5, 7, '#8d6b4b')
                box(x + w - 4.5, y + 11.5, 3.5, 7, '#8d6b4b')
                r(x + 4.5, y + 12, w - 9, 4, '#7f6142')
                r(x + 4.5, y + 15.5, w - 9, H, '#5b4330')
                r(x + 8, y + 12.5, 11, 2.5, '#94724f')
                r(x + w - 19, y + 12.5, 11, 2.5, '#94724f')
                for (const a of [13, w - 14]) r(x + a, y + 13.5, 1.5, H, '#e2c48f')
                r(x + H, y - H, w - 1, H, '#6b4f37')
                r(x - H, y, w + 1, 9, '#eadbc4')
                r(x - H, y, w + 1, H, '#fff6e6')
                for (const [a, b, c] of [
                    [4, 2, 9],
                    [18, 5.5, 14],
                    [30, 2.5, 11],
                    [8, 7, 7],
                ])
                    r(x + a, y + b, c, H, '#dccab0')
                r(x - H, y + 8.5, w + 1, H, '#c6b093')
                r(x - H, y + 9, w + 1, 2.5, '#b08a63')
                r(x - H, y + 9, w + 1, H, '#c9a37a')
                r(x - H, y + 11.5, w + 1, H, '#5f4632')
                r(x - 1, y + H, H, 11, '#6b4f37')
                r(x + w + H, y + H, H, 11, '#6b4f37')
                laptop(p, cx, y)
                if (o.mon) {
                    r(cx + 12, y + 4, 9, 1.5, '#262b38')
                    r(cx + 15, y + 1.5, 3, 3, '#2c3240')
                    box(cx + 9, y - 9, 15, 11, '#424a5b')
                    r(cx + 10.5, y - 7.5, 12, 7.5, '#343b4a')
                    for (const d of [-6.5, -5, -3.5]) r(cx + 14, y + d, 5, H, '#272d39')
                }
                mug(p, x + 3, y + 2.5, o.mug || '#d05c58')
                if (!o.mon) {
                    paper(p, x + w - 10, y + 2)
                    r(x + w - 13, y + 3, H, 3.5, '#e9ae4f')
                    r(x + w - 13, y + 6.5, H, H, '#34303c')
                } else r(x + w - 7, y + 6.5, 5, 1, '#f4d35e')
            })
            if (role) {
                typing(role, cx, y)
                steam(x + 3, y + 2.5)
            }
        })
        if (role) {
            glow(cx, y - 3, 19, '#a9c9ff', 0.12)
            labels.push({ role, x: cx, y: y - 20 })
            if (o.icon) bubbles.push({ x: cx, y: y - 34, icon: o.icon })
        }
    }
    const plant = (x: number, y: number) =>
        fixed(y, `plant ${x} ${y}`, (p) => {
            const { r, box, soft } = p
            soft(x - 1, y - H, 14)
            box(x + 1.5, y - 8.5, 9, 8.5, '#c8704c', { side: 1 })
            box(x + H, y - 10, 11, 2.5, '#dd8660')
            r(x + 2, y - 8, 8, H, '#8c432c')
            for (const [a, b, c, w] of [
                [-5, -12, '#2f7043', 4],
                [5.5, -11, '#2f7043', 4],
                [-3, -16, '#3d8a51', 4.5],
                [4, -15, '#3d8a51', 4.5],
                [-6, -7, '#4b9a5d', 3.5],
                [6.5, -6.5, '#3d8a51', 3.5],
                [0, -17, '#58a868', 4.5],
                [-2, -9, '#6cb87b', 3.5],
                [2.5, -8, '#58a868', 3.5],
            ] as [number, number, string, number][])
                leaf(p, x + 6, y - 9.5, a, b, c, w)
        })
    const shelf = (x: number, y: number, w: number) =>
        fixed(y, `shelf ${x} ${y}`, (p) => {
            const { r, box, soft, disc } = p
            const C = ['#d05c58', '#5688df', '#e9ae4f', '#43a877', '#f1ebdf', '#9474d4', '#e08a4f']
            soft(x - 1, y - H, w + 2)
            box(x, y - 28, w, 28, '#94704e', { top: 1 })
            for (let q = 0; q < 2; q++) {
                const a = y - 26 + q * 12.5
                r(x + 2, a, w - 4, 11, '#4a3426')
                r(x + 2, a, w - 4, 1, '#33221a')
                r(x + 1.5, a + 11, w - 3, H, '#c79a6b')
                for (let i = 0, l = x + 3; l < x + w - 5; i++) {
                    const v = (i * 5 + q * 3) % 11,
                        tk = v % 3 ? 2 : 3
                    if (v < 9) {
                        const h = 7 + (v % 3),
                            c = C[(i + q * 4) % 7]
                        r(l, a + 11 - h, tk, h, c)
                        r(l, a + 11 - h, H, h, lt(c, 0.35))
                        r(l + tk - H, a + 11 - h, H, h, dk(c, 0.35))
                        r(l + H, a + 12.5 - h, tk - 1, H, lt(c, 0.6))
                        if (tk > 2) r(l + H, a + 9, tk - 1, H, lt(c, 0.6))
                    } else if (v === 10) {
                        r(l + H, a + 7, 1.5, 4, '#e9ae4f')
                        r(l + H, a + 7, 1.5, H, '#ffe0a0')
                    }
                    l += tk
                }
            }
            box(x + 4, y - 32.5, 6, 4.5, '#c8704c')
            for (const [a, b] of [
                [-3, -4],
                [3, -4],
                [0, -6],
                [-1.5, -5],
                [2, -5.5],
            ])
                leaf(p, x + 7, y - 32.5, a, b, a % 2 ? '#58a868' : '#3d8a51', 2.5)
            disc(x + w - 8.5, y - 31.5, 3.2, 3.2, '#2f5ba8')
            disc(x + w - 8.7, y - 31.8, 2.8, 2.8, '#5688df')
            r(x + w - 10.5, y - 33, 2, 1.5, '#58a868')
            r(x + w - 8.5, y - 31, 1.5, 1.5, '#58a868')
            r(x + w - 9, y - 28.5, 1, H, '#c9a24b')
            r(x + w - 11, y - 28, 5, H, '#c9a24b')
        })
    const meet = (x: number, y: number, w: number, h: number) =>
        fixed(y + h, `meet ${x} ${y}`, (p) => {
            const { r, box, soft } = p
            soft(x + 1, y + h + 6, w - 2, 3)
            for (const a of [3, w - 6]) box(x + a, y + h + 2, 3, 6, '#6b452b')
            r(x + H, y - H, w - 1, H, '#59371f')
            r(x - H, y, w + 1, h, '#b07a4e')
            r(x - H, y, w + 1, H, '#d9a674')
            for (const [a, b, c] of [
                [6, 2, 18],
                [26, 4, 16],
                [10, 9, 12],
                [30, 12, 15],
                [5, 14.5, 14],
            ])
                r(x + a, y + b, c, H, '#9d6a42')
            r(x - H, y + h, w + 1, 3.5, '#80562f')
            r(x - H, y + h, w + 1, H, '#c08a5a')
            r(x - H, y + h + 3.5, w + 1, H, '#472c18')
            r(x - 1, y, H, h + 3, '#59371f')
            r(x + w + H, y, H, h + 3, '#59371f')
            paper(p, x + w - 14, y + 4)
            paper(p, x + 21, y + 10)
            mug(p, x + 23, y + 2.5, '#43a877')
        })
    const chair = (x: number, y: number, up = false) =>
        fixed(y, `chair ${x} ${y}`, ({ r, box, soft }) => {
            soft(x - H, y - H, 12)
            r(x + 5, y - 4, 1.5, 3, '#2a2f3f')
            r(x + 2, y - 1.5, 7.5, 1, '#2a2f3f')
            for (const a of [1.5, 9]) r(x + a, y - H, 1, 1, '#15181f')
            if (up) box(x, y - 12, 11.5, 9.5, '#4b5676', { top: 1 })
            else {
                box(x + H, y - 7, 10.5, 4, '#5f6b8c')
                box(x, y - 15, 11.5, 9, '#4b5676', { top: 1 })
                r(x + 2, y - 12, 7, H, '#39425c')
            }
        })
    const rack = (x: number, y: number) => {
        at(y, () => {
            piece(`rack ${x} ${y}`, ({ r, box, soft }) => {
                soft(x - 1, y - H, 18)
                box(x - H, y - 35, 17, 35, '#4b5365', { top: 1 })
                r(x + 1, y - 32.5, 14, 31, '#1c202b')
                for (let k = 0; k < 7; k++) {
                    const b = y - 32 + k * 4.3
                    r(x + 1.5, b, 13, 3.5, '#3e4658')
                    r(x + 1.5, b, 13, H, '#59637a')
                    r(x + 1.5, b + 3, 13, H, '#2a3040')
                    for (let i = 0; i < 4; i++) r(x + 6 + i, b + 1, H, 1.5, '#262b38')
                }
            })
            for (let k = 0; k < 7; k++) {
                const b = y - 32 + k * 4.3,
                    q = (Math.floor(t / 260) + k * 3 + x) % 7
                now.raw(x + 2.5, b + 1.25, 1, 1, q === 0 ? '#f0b85c' : '#4ade80')
                now.raw(x + 4, b + 1.25, 1, 1, q % 3 ? '#4ade80' : '#1d4a30')
                now.raw(x + 10.5, b + 1, 3, H, (q + k) % 2 ? '#9cc2ff' : '#34507c')
                now.raw(x + 10.5, b + 2, 2, H, (q + k) % 3 ? '#87b2f4' : '#34507c')
            }
        })
        glow(x + 8, y - 16, 18, '#4ade80', 0.1)
    }
    const sofa = (x: number, y: number, w: number, c: string) =>
        fixed(y, `sofa ${x} ${y}`, ({ r, box, soft }) => {
            soft(x - 1, y - H, w + 2, 3)
            for (const a of [3, w - 5]) r(x + a, y - 1, 2, 1.5, '#3a2a22')
            box(x + 1, y - 18, w - 2, 12, c, { top: 1 })
            r(x + w / 2 - H, y - 16.5, H, 7, dk(c, 0.3))
            for (const a of [13, w - 13]) r(x + a, y - 13.5, 1, 1, dk(c, 0.35))
            box(x + 4, y - 10, w / 2 - 4, 6, lt(c, 0.16), { top: 1 })
            box(x + w / 2, y - 10, w / 2 - 4, 6, lt(c, 0.16), { top: 1 })
            box(x + 3.5, y - 4.5, w - 7, 3.5, dk(c, 0.18))
            box(x - H, y - 13, 5.5, 12, c, { top: 1.5 })
            box(x + w - 5, y - 13, 5.5, 12, c, { top: 1.5 })
            box(x + 6.5, y - 15, 8, 7.5, '#e9ae4f')
            r(x + 8.5, y - 12.5, 4, H, '#c98a35')
            r(x + 8.5, y - 11, 4, H, '#c98a35')
            box(x + w - 14, y - 14.5, 7, 7, '#f1ebdf')
        })
    const low = (x: number, y: number, w: number) =>
        fixed(y, `low ${x} ${y}`, (p) => {
            const { r, box, soft } = p
            soft(x - H, y - H, w + 1)
            for (const a of [1, w - 3]) r(x + a, y - 3, 2, 3, '#59371f')
            r(x - H, y - 10, w + 1, 6.5, '#b07a4e')
            r(x - H, y - 10, w + 1, H, '#d9a674')
            r(x + 3, y - 5, 12, H, '#9d6a42')
            r(x - H, y - 3.5, w + 1, 1.5, '#80562f')
            r(x - H, y - 2, w + 1, H, '#472c18')
            r(x + 3, y - 8.5, 6, 3.5, '#f7f3ea')
            r(x + 6, y - 8.5, H, 3.5, '#b8ae9c')
            r(x + 4, y - 7.5, 1.5, H, '#98a3b5')
            r(x + 7, y - 7.5, 1.5, H, '#98a3b5')
            mug(p, x + w - 8, y - 9, '#5688df')
        })
    const lamp = (x: number, y: number) => {
        fixed(y, `lamp ${x} ${y}`, ({ r, raw, soft }) => {
            soft(x - H, y - H, 9)
            r(x + H, y - 1.5, 7, 1.5, '#3c3844')
            r(x + H, y - 1.5, 7, H, '#6b6578')
            r(x + 3.5, y - 25, 1, 24, '#4a4554')
            r(x + 3.5, y - 25, H, 24, '#7a7488')
            for (let i = 0; i < 8; i += H) {
                const w = 6 + i * 0.6
                raw(
                    x + 4 - w / 2,
                    y - 32 + i,
                    w,
                    H,
                    i < 1 ? '#fff6dc' : i > 7 ? '#e8b665' : '#ffe2a6'
                )
                raw(x + 4 - w / 2, y - 32 + i, H, H, '#e8b665')
                raw(x + 4 + w / 2 - 1, y - 32 + i, 1, H, '#f0c67c')
            }
        })
        glow(x + 4, y - 24, 42, '#ffbf66', 0.3)
    }
    const counter = (x: number, y: number, w: number) =>
        at(y, () => {
            piece(`counter ${x} ${y}`, ({ r, raw, box, soft, disc }) => {
                soft(x - H, y - H, w + 1)
                r(x, y - 12, w, 12, '#3f5960')
                for (let k = 0; k < w - 4; k += 14) {
                    box(x + k + H, y - 11, 13, 9, '#6f929a')
                    r(x + k + 2, y - 9, 10, H, '#5f7f86')
                    r(x + k + 5, y - 8, 4, H, '#eef3f3')
                    r(x + k + 2, y - 3.5, 10, H, '#587880')
                }
                r(x, y - 1.5, w, 1.5, '#2e444a')
                r(x - H, y - 18.5, w + 1, 6, '#f4eee2')
                r(x - H, y - 18.5, w + 1, H, '#fffaf0')
                for (const [a, b] of [
                    [17, -16],
                    [30, -14.5],
                    [38, -17],
                ])
                    r(x + a, y + b, 3, H, '#dcd1bf')
                r(x - H, y - 13, w + 1, 1, '#c9bba5')
                r(x - H, y - 12, w + 1, H, '#2e444a')
                box(x + 3, y - 30, 13, 15, '#3a3644', { top: 1 })
                r(x + 4.5, y - 28, 10, 3, '#1f1c26')
                raw(x + 12.5, y - 27, 1, 1, '#4ade80')
                raw(x + 10.5, y - 27, 1, 1, '#f0b85c')
                raw(x + 5.5, y - 27, 3, H, '#87b2f4')
                r(x + 5.5, y - 23.5, 8, 6.5, '#17151c')
                r(x + 8.5, y - 24, 2, 1.5, '#8e97a8')
                box(x + 7.5, y - 20.5, 4, 3.5, '#f7f3ea')
                r(x + 5, y - 16.5, 9, H, '#8e97a8')
                box(x + 19, y - 17.5, 12, 4, '#8e9ca2')
                r(x + 20, y - 16.5, 10, 2, '#5f6c72')
                r(x + 24.5, y - 22, 1, 5, '#d3dbdf')
                r(x + 24.5, y - 22, 3, H * 2, '#d3dbdf')
                r(x + 27, y - 21.5, H, 1.5, '#d3dbdf')
                box(x + 33, y - 18, 6.5, 4, '#c98a4b')
                disc(x + 34.6, y - 18.5, 1.6, 1.6, '#d05c58')
                disc(x + 37.4, y - 18.5, 1.6, 1.6, '#e9ae4f')
                disc(x + 36, y - 19.5, 1.5, 1.5, '#7cb45a')
            })
            if (Math.floor(t / 300) % 3)
                for (const d of [0, 1.5])
                    now.raw(
                        x + 8.5 + d + (Math.floor(t / 300) % 2) * H,
                        y - 23,
                        H,
                        1.5,
                        'rgba(255,255,255,.5)'
                    )
        })
    const fridge = (x: number, y: number) =>
        fixed(y, `fridge ${x} ${y}`, (p) => {
            const { r, box, soft } = p
            soft(x - H, y - H, 17)
            box(x - H, y - 35, 17, 35, '#e6ebef', { side: 1.5 })
            r(x, y - 22.5, 16, 1, '#a3adb7')
            r(x, y - 21.5, 16, H, '#fff')
            r(x + 2, y - 30, 1, 6, '#8793a0')
            r(x + 2, y - 30, H, 6, '#f7fafc')
            r(x + 2, y - 19, 1, 8, '#8793a0')
            r(x + 2, y - 19, H, 8, '#f7fafc')
            r(x + 6.5, y - 31, 4, 4, '#f4d35e')
            r(x + 7, y - 30, 3, H, '#b99a2e')
            r(x + 7, y - 29, 2, H, '#b99a2e')
            r(x + 11, y - 28.5, 2.5, 2.5, '#f29bb2')
            r(x + 6, y - 18, 6.5, 7, '#fbf8f0')
            r(x + 6.5, y - 17.5, 5.5, 4, '#8ecae6')
            r(x + 6.5, y - 15, 5.5, 1.5, '#58a868')
            r(x + 8.5, y - 18.5, 1, 1, '#d05c58')
        })
    const round = (x: number, y: number) => {
        at(y, () => {
            piece(`table ${x} ${y}`, (p) => {
                const { r, raw, disc } = p
                raw(x - 12, y - 1, 24, 3, SHADE)
                r(x - 2, y - 8, 4, 7, '#7f6142')
                r(x - 2, y - 8, 1, 7, '#a98560')
                r(x - 5, y - 1.5, 10, 1.5, '#6b4f37')
                disc(x, y - 10.5, 12, 5, '#6b4f37')
                disc(x, y - 11, 11.7, 4.7, '#b08a63')
                disc(x, y - 12, 12, 4.8, '#6b4f37')
                disc(x, y - 12, 11.5, 4.4, '#eadbc4')
                r(x - 7, y - 15.5, 14, H, '#fff6e6')
                r(x - 6, y - 10, 12, H, '#dccab0')
                disc(x + 3.5, y - 12, 3, 1.6, '#c9c6d4')
                disc(x + 3.5, y - 12.2, 2.4, 1.2, '#fbf8f0')
                r(x + 2.5, y - 13, 2, 1, '#c98a4b')
                mug(p, x - 6, y - 15, '#d05c58')
            })
            steam(x - 6, y - 15)
        })
        for (const side of [-1, 1])
            fixed(y - 3, `table chair ${x} ${side}`, ({ r, box }) => {
                const a = x + side * 16 - 4
                for (const d of [1, 6]) r(a + d, y - 4, 1, 4.5, '#59371f')
                box(a, y - 14, 8.5, 10.5, '#e08a4f', { top: 1 })
                r(a + 2, y - 11, 4.5, H, '#b56a37')
                r(a + 2, y - 9, 4.5, H, '#b56a37')
            })
    }
    const cooler = (x: number, y: number) =>
        at(y, () => {
            piece(`cooler ${x} ${y}`, ({ r, box, soft }) => {
                soft(x - H, y - H, 10)
                box(x, y - 15.5, 9, 15.5, '#eef1f3', { side: 1 })
                r(x + 1.5, y - 12, 5.5, 4, '#b9c2ca')
                r(x + 2.5, y - 11.5, 1, 1.5, '#5688df')
                r(x + 5, y - 11.5, 1, 1.5, '#d05c58')
                box(x + 1, y - 26, 7, 10.5, '#7fbdea')
                r(x + 2, y - 24.5, 1, 7, '#d9effc')
                r(x + 2, y - 20, 5, H, '#5c9fd2')
            })
            now.r(x + 4.5, y - 17.5 - (Math.floor(t / 500) % 6), 1, 1, '#d9effc')
        })
    const printer = (x: number, y: number) =>
        fixed(y, `printer ${x} ${y}`, (p) => {
            const { r, raw, box, soft } = p
            soft(x - H, y - H, 18)
            box(x - H, y - 10.5, 18, 10.5, '#94704e')
            r(x + 8, y - 9, H, 8, '#59371f')
            for (const a of [6.5, 9]) r(x + a, y - 6, 1, H, '#e2c48f')
            box(x + H, y - 20, 16, 10.5, '#e3e7eb', { top: 1 })
            r(x + 2.5, y - 15, 12, 2, '#343b4a')
            r(x + 4, y - 14, 9, 4.5, '#fbf8f0')
            for (const d of [-13, -12, -11]) r(x + 5, y + d, d === -11 ? 4 : 7, H, '#98a3b5')
            raw(x + 13, y - 17.5, 1, 1, '#4ade80')
            r(x + 3, y - 17.5, 5, H, '#aab4bd')
        })
    const bed = (x: number, y: number) =>
        fixed(y - 3, `bed ${x} ${y}`, (p) => {
            const { r, box, soft } = p
            soft(x - H, y - 1, 27)
            box(x - H, y - 10, 27, 10, '#7a6bb0', { top: 1 })
            r(x + 3, y - 7.5, 20, 5.5, '#4f4480')
            r(x + 3.5, y - 7, 19, 5, '#cfc6ee')
            r(x + 3.5, y - 7, 19, H, '#a99cd8')
        })

    // ---- the rooms
    piece('rooms', rooms)
    piece('clock', ({ r, disc }) => {
        const x = 291.5,
            y = 10.5
        disc(x + 5, y + 5, 5.2, 5.2, '#3c3743')
        disc(x + 5, y + 5, 4.4, 4.4, '#fbf8f0')
        for (const [a, b] of [
            [5, 1.2],
            [5, 8.3],
            [1.2, 5],
            [8.3, 5],
        ])
            r(x + a - 0.25, y + b - 0.25, H, H, '#8e97a8')
    })
    now.r(296.25, 13, H, 2.5, '#2b2730')
    now.r(296.25, 15.25, Math.floor(t / 3000) % 2 ? 2.5 : 2, H, '#2b2730')
    now.r(296, 15, 1, 1, '#d05c58')
    shelf(12, 50, 46)
    meet(18, 66, 50, 17)
    chair(24, 64)
    chair(44, 64)
    at(70, () => person('test', 30, 73, 'down', 0))
    at(84, () => {
        piece('meeting laptop', (p) => laptop(p, 30, 67))
        typing('test', 30, 67)
    })
    glow(30, 63, 19, '#a9c9ff', 0.12)
    labels.push({ role: 'test', x: 30, y: 46 })
    const testIcon = emote(6, 'bug', 'check')
    if (testIcon) bubbles.push({ x: 30, y: 32, icon: testIcon })
    chair(34, 97, true)
    plant(84, 62)
    wallRun(0, 97, 66)
    wallRun(86, 97, 12)
    wallEnd(96, 0, 48)
    wallEnd(96, 97, 18)
    wallEnd(96, 160, 30)
    wallRun(264, 97, 16)
    wallRun(300, 97, 60)
    wallEnd(262, 0, 48)
    wallEnd(262, 97, 20)
    wallEnd(262, 160, 30)
    desk('backend', 124, 70, { icon: emote(0, 'bug', 'check'), mug: '#43a877' })
    desk('frontend', 196, 70, { mon: true, icon: emote(4, 'heart', 'idea') })
    desk('review', 124, 120, { mon: true, icon: emote(8, 'check', null), mug: '#9474d4' })
    desk(null, 196, 120, { mug: '#5688df' })
    labels.push({ role: 'you', x: 219, y: 116 })
    plant(104, 188)
    plant(250, 188)
    counter(270, 64, 42)
    fridge(316, 64)
    cooler(342, 62)
    round(306, 94)
    for (const x of [288, 306, 324, 342]) rack(x, 142)
    printer(340, 186)
    desk('security', 294, 162, { mug: '#e9ae4f', icon: emote(10, 'lock', 'check') })
    const stand = (
        role: CrewRole,
        x: number,
        y: number,
        dir: Dir,
        walking: boolean,
        icon: Icon | null
    ) => {
        at(y, () => {
            now.disc(x, y + H, 7, 1.75, SHADE, true)
            person(role, x, y, dir, walking ? Math.floor(t / 130) % 4 : 0)
        })
        labels.push({ role, x, y: y - 28 })
        if (icon) bubbles.push({ x, y: y - 41, icon })
    }
    stand('ops', 283, 162, 'right', false, emote(2, 'check', 'cup'))
    sofa(18, 146, 54, '#5aa0a4')
    low(60, 172, 22)
    lamp(1, 146)
    bed(20, 180)
    at(178, () => drawDog(g, Math.floor(t / 900) % 2, 40, 328))
    labels.push({ role: 'dog', x: 33, y: 167 })
    if ((t / 1000) % 8 < 4) bubbles.push({ x: 39, y: 154, icon: 'zz' })
    const spot = planner(t / 1000)
    stand('plan', spot.x, spot.y, spot.dir, spot.walking, spot.icon)

    standing.sort((a, b) => a.y - b.y).forEach((item) => item.draw())

    g.globalCompositeOperation = 'screen'
    for (const glowing of glows) {
        const x = glowing.x * OFFICE_FINE,
            y = glowing.y * OFFICE_FINE,
            radius = glowing.radius * OFFICE_FINE
        const rgb = channels(glowing.color).join()
        const light = g.createRadialGradient(x, y, 0, x, y, radius)
        light.addColorStop(0, `rgba(${rgb},${glowing.alpha})`)
        light.addColorStop(1, `rgba(${rgb},0)`)
        g.fillStyle = light
        g.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
    g.globalCompositeOperation = 'source-over'
    for (const { x, y, icon } of bubbles)
        drawBubble(g, icon, Math.round((x - 7) * OFFICE_FINE), Math.round((y - 12.5) * OFFICE_FINE))
    return labels
}
