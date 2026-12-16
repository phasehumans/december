/**
 * The calm sea of the December computer's wallpaper, drawn so that it can move: the Computer
 * tab's start screen (AN-C). The rows rise with the real start steps and drift slowly. With
 * every row up and no drift it is the wallpaper itself, dot for dot, so the live desktop fades
 * in with no jump.
 *
 * The same numbers and dither as apps/worker/sandbox-template/files/bin/december-wallpaper.mjs
 * (test/computer-sea.test.ts compares the two): change both together.
 */

/** one dot is this many pixels of the computer's screen */
export const SEA_DOT = 3

const ROWS = Array.from({ length: 7 }, (_, k) => ({
    base: 0.5 + k * 0.075,
    amp: 0.022 + k * 0.003,
    waves: 2.6 - k * 0.22,
    phase: (k * 0.37) % 1,
    peak: 1.5,
    lean: 0.5,
    rough: 0.02,
    top: 0.42 + k * 0.055,
    bottom: 0.05 + k * 0.03,
}))
export const SEA_ROW_COUNT = ROWS.length

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((b) => (b + 0.5) / 16)

/** RGBA as one little-endian number, for a Uint32Array over the canvas pixels */
const pixel = (r: number, g: number, b: number) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
export const SEA_COLORS = {
    sky: pixel(0xff, 0xff, 0xff),
    tone: pixel(0x87, 0xb2, 0xf4),
    accent: pixel(0x00, 0x66, 0xf5),
}

const makeNoise = () => {
    let seed = 7
    const random = () => {
        seed = (seed * 16807) % 2147483647
        return seed / 2147483647
    }
    const order = Array.from({ length: 256 }, (_, i) => i)
    for (let i = 255; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[order[i], order[j]] = [order[j], order[i]]
    }
    const perm = new Uint8Array(512)
    for (let i = 0; i < 512; i++) perm[i] = order[i & 255]
    const lattice = (x: number, y: number) => perm[perm[x & 255] + (y & 255)] / 255
    const noise = (x: number, y: number) => {
        const xi = Math.floor(x)
        const yi = Math.floor(y)
        const xf = x - xi
        const yf = y - yi
        const u = xf * xf * (3 - 2 * xf)
        const v = yf * yf * (3 - 2 * yf)
        const a = lattice(xi, yi)
        const b = lattice(xi + 1, yi)
        const c = lattice(xi, yi + 1)
        const d = lattice(xi + 1, yi + 1)
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
    }
    return (x: number, y: number) =>
        noise(x, y) * 0.6 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.1
}

export interface SeaFrame {
    /** how far each row is up, back row first: 0 under the bottom edge, 1 at its place */
    rows: number[]
    /** how much the waves drift, 0 (the wallpaper itself) to 1 */
    drift: number
    /** seconds since the sea began to move */
    time: number
}

export interface Sea {
    /** the size of the picture, in dots */
    width: number
    height: number
    draw: (pixels: Uint32Array, frame: SeaFrame) => void
}

/** the sea for a computer screen of this size, in the screen's own pixels */
export const createSea = (screen: { width: number; height: number }): Sea => {
    const W = Math.ceil(screen.width / SEA_DOT)
    const H = Math.ceil(screen.height / SEA_DOT)
    const fbm = makeNoise()
    const rough = ROWS.map((row, k) =>
        Float64Array.from(
            { length: W },
            (_, x) => (fbm((x / W) * 3.2 + k * 11, k * 5.3) - 0.5) * row.rough * 2
        )
    )
    // the grain of a dot never changes, so it is worked out once, when the dot first shows
    const grain = ROWS.map(() => new Float64Array(W * H).fill(NaN))
    const crests = ROWS.map(() => new Float32Array(W))

    const draw = (pixels: Uint32Array, { rows, drift, time }: SeaFrame) => {
        pixels.fill(SEA_COLORS.sky)
        ROWS.forEach((row, k) => {
            const phase = row.phase + drift * 0.075 * Math.sin(time * 0.42 + k * 0.9)
            const amp = row.amp * (1 + drift * 0.35 * Math.sin(time * 0.8 + k * 1.7))
            const down = (1 - (rows[k] ?? 1)) * (1.12 - row.base)
            for (let x = 0; x < W; x++) {
                const turn = 2 * Math.PI * ((x / W) * row.waves + phase)
                const leaning = turn + row.lean * Math.sin(turn)
                const wave = Math.pow((Math.sin(leaning) + 1) / 2, row.peak) * 2 - 1
                crests[k][x] = (row.base + down - amp * wave + rough[k][x]) * H
            }
        })
        for (let x = 0; x < W; x++) {
            // front row first: a row shows from its crest down to the rows in front of it
            let end = H
            for (let k = ROWS.length - 1; k >= 0; k--) {
                const row = ROWS[k]
                const crest = crests[k][x]
                const next = k + 1 < ROWS.length ? Math.min(crests[k + 1][x], H * 1.12) : H * 1.12
                const start = Math.max(0, Math.ceil(crest))
                for (let y = start; y < end; y++) {
                    const at = y * W + x
                    let g = grain[k][at]
                    if (g !== g) {
                        g = fbm((x / W) * 7 + k * 3, (y / H) * 6) - 0.5
                        grain[k][at] = g
                    }
                    const depth = Math.min(1, (y - crest) / Math.max(1, next - crest))
                    let s = row.top + (row.bottom - row.top) * Math.pow(depth, 0.7) + g * 0.1
                    s = Math.max(0, Math.min(0.8, s))
                    if (s > BAYER[(y % 4) * 4 + (x % 4)]) {
                        pixels[at] =
                            s > 0.5 && (x * 7 + y * 3) % 5 === 0
                                ? SEA_COLORS.accent
                                : SEA_COLORS.tone
                    }
                }
                end = Math.min(end, start)
            }
        }
    }
    return { width: W, height: H, draw }
}

const smooth = (value: number) => {
    const x = Math.max(0, Math.min(1, value))
    return x * x * (3 - 2 * x)
}

/**
 * how far each row is up at a level of 0 to 1: the front row first, then one by one to the
 * back, so the sea is the start's progress
 */
export const seaRowsAt = (level: number): number[] => {
    const each = 1 / SEA_ROW_COUNT
    return ROWS.map((_, k) => smooth((level - (SEA_ROW_COUNT - 1 - k) * each) / each))
}
