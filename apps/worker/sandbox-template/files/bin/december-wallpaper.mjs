#!/usr/bin/env node
/**
 * The December wallpapers drawn for any screen size (SZ1-C): the dither of the Computer
 * review page (3 px Bayer dots, #87b2f4 with #0066f5 in the thick parts), without the
 * wordmark. Day and night are the calm sea (WP1-E): seven low rows of waves across the
 * whole width, from the middle of the screen down. Without the wordmark (the desktop draws it on top, from /usr/share/backgrounds/december/wordmark-*.png).
 *
 *   december-wallpaper.mjs <day|night|horse|snow> <width> <height> <out.png>
 *
 * The desktop runs it when the screen takes a size it has no picture for. The template's
 * render-wallpapers.ts runs it too, so every size looks the same.
 */
import { renameSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

/** dot size in screen pixels */
const DOT = 3

const MODES = { day: 'daysea', night: 'nightsea', horse: 'horse', snow: 'snow' }

/**
 * WP1-E, the calm sea: seven rows of waves, back to front. base: the crest's height (0 top,
 * 1 bottom); amp: how tall; waves: how many across the screen; lean: how far a crest leans;
 * top and bottom: how thick the dots are at the crest and just above the next row
 */
const SEA_ROWS = Array.from({ length: 7 }, (_, k) => ({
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

const HORSE = [
    '....................#+...........',
    '....................##...........',
    '...................###...........',
    '.................=###............',
    '................+####=....=##....',
    '................++#.=#=.#######..',
    '................++++###########..',
    '...........======#++###########=.',
    '...################+############.',
    '...#####=#########++######...=##.',
    '........#################=....##.',
    '........#################........',
    '........#################=.......',
    '........#####=....==#######......',
    '.......###.##...........##==.....',
    '......##..=#=............##......',
    '.....=#...##..............#=.....',
    '.....#....##..............##.....',
    '....#=.....#................#=...',
    '....#......=#................#=..',
    '............##...................',
]
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((b) => (b + 0.5) / 16)

const hex = (h) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
]

/** the dot grid (W x H dots, RGB) of one wallpaper: the review page's canvas code */
export const drawDots = (mode, W, H) => {
    let seed = 7
    const rnd = () => {
        seed = (seed * 16807) % 2147483647
        return seed / 2147483647
    }
    const perm = new Uint8Array(512)
    {
        const q = Array.from({ length: 256 }, (_, i) => i)
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1))
            ;[q[i], q[j]] = [q[j], q[i]]
        }
        for (let i = 0; i < 512; i++) perm[i] = q[i & 255]
    }
    const lat = (x, y) => perm[perm[x & 255] + (y & 255)] / 255
    const noise = (x, y) => {
        const xi = Math.floor(x)
        const yi = Math.floor(y)
        const xf = x - xi
        const yf = y - yi
        const u = xf * xf * (3 - 2 * xf)
        const v = yf * yf * (3 - 2 * yf)
        const a = lat(xi, yi)
        const b = lat(xi + 1, yi)
        const c = lat(xi, yi + 1)
        const d = lat(xi + 1, yi + 1)
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
    }
    const fbm = (x, y) =>
        noise(x, y) * 0.6 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.1

    const out = new Uint8Array(W * H * 3)
    const bg = hex(
        mode.startsWith('day')
            ? '#ffffff'
            : mode === 'snow'
              ? '#0b1222'
              : mode === 'horse'
                ? '#050506'
                : '#090a0f'
    )
    const tone = hex('#87b2f4')
    const acc = hex('#0066f5')
    const snow = hex('#dbe5f5')
    // the crest of each sea row at each column: peaked crests that lean, wide troughs
    const crests =
        mode === 'daysea' || mode === 'nightsea'
            ? SEA_ROWS.map((row, k) => {
                  const line = new Float32Array(W)
                  for (let x = 0; x < W; x++) {
                      const nx = x / W
                      const turn = 2 * Math.PI * (nx * row.waves + row.phase)
                      const leaning = turn + row.lean * Math.sin(turn)
                      const wave = Math.pow((Math.sin(leaning) + 1) / 2, row.peak) * 2 - 1
                      const rough = (fbm(nx * 3.2 + k * 11, k * 5.3) - 0.5) * row.rough * 2
                      line[x] = (row.base - row.amp * wave + rough) * H
                  }
                  return line
              })
            : null
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let c = bg
            const t = BAYER[(y % 4) * 4 + (x % 4)]
            const nx = x / W
            const ny = y / H
            if (crests) {
                let k = -1
                for (let i = SEA_ROWS.length - 1; i >= 0; i--) {
                    if (y >= crests[i][x]) {
                        k = i
                        break
                    }
                }
                if (k >= 0) {
                    // thick at the crest, thinner down to the next row, so each row stands out
                    const row = SEA_ROWS[k]
                    const next = k + 1 < SEA_ROWS.length ? crests[k + 1][x] : H * 1.12
                    const depth = Math.min(1, (y - crests[k][x]) / Math.max(1, next - crests[k][x]))
                    const grain = fbm(nx * 7 + k * 3, ny * 6) - 0.5
                    let s = row.top + (row.bottom - row.top) * Math.pow(depth, 0.7) + grain * 0.1
                    s = Math.max(0, Math.min(0.8, s))
                    if (s > t) c = s > 0.5 && (x * 7 + y * 3) % 5 === 0 ? acc : tone
                }
            } else if (mode === 'snow') {
                const h1 = 0.72 + Math.sin(nx * 6.0) * 0.05 + (fbm(nx * 3, 1) - 0.5) * 0.12
                const h2 = 0.84 + Math.sin(nx * 4 + 1) * 0.04 + (fbm(nx * 5, 3) - 0.5) * 0.08
                if (ny > h2) {
                    if (0.55 + (ny - h2) * 1.2 > t) c = snow
                } else if (ny > h1) {
                    if (0.25 + (ny - h1) * 1.5 > t) c = tone
                } else if (rnd() < 0.004) c = snow
            } else if (mode === 'horse') {
                const gy = Math.floor(H * 0.68)
                if (y === gy && x % 3 === 0) c = [70, 70, 74]
            }
            const i = (y * W + x) * 3
            out[i] = c[0]
            out[i + 1] = c[1]
            out[i + 2] = c[2]
        }
    }
    if (mode === 'horse') drawHorse(out, W, H)
    return out
}

/** the horse's round dots, with soft edges like the page's canvas arcs (4x4 samples) */
const drawHorse = (out, W, H) => {
    const rows = HORSE.length
    const cols = HORSE[0].length
    const sz = Math.max(2, Math.floor((H * 0.42) / rows))
    const ox = Math.floor(W * 0.5 - (cols * sz) / 2)
    const oy = Math.floor(H * 0.68) - rows * sz + sz * 3
    const colours = { '#': hex('#e5e7eb'), '=': hex('#8b9099'), '+': hex('#4b5060') }
    const r = sz * 0.42
    for (let row = 0; row < rows; row++) {
        for (let k = 0; k < cols; k++) {
            const ch = HORSE[row][k]
            if (ch === '.') continue
            const fill = colours[ch]
            const cx = ox + k * sz + sz / 2
            const cy = oy + row * sz + sz / 2
            for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
                for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
                    if (x < 0 || y < 0 || x >= W || y >= H) continue
                    let hits = 0
                    for (let sy = 0; sy < 4; sy++) {
                        for (let sx = 0; sx < 4; sx++) {
                            const dx = x + (sx + 0.5) / 4 - cx
                            const dy = y + (sy + 0.5) / 4 - cy
                            if (dx * dx + dy * dy <= r * r) hits++
                        }
                    }
                    if (!hits) continue
                    const a = hits / 16
                    const i = (y * W + x) * 3
                    for (let ch3 = 0; ch3 < 3; ch3++) {
                        out[i + ch3] = Math.round(out[i + ch3] * (1 - a) + fill[ch3] * a)
                    }
                }
            }
        }
    }
}

/** the wallpaper at `width` x `height` screen pixels (RGB): each dot is DOT x DOT pixels */
export const drawWallpaper = (name, width, height) => {
    const mode = MODES[name]
    if (!mode) throw new Error(`unknown wallpaper ${name}`)
    const W = Math.ceil(width / DOT)
    const H = Math.ceil(height / DOT)
    const dots = drawDots(mode, W, H)
    const pixels = new Uint8Array(width * height * 3)
    for (let y = 0; y < height; y++) {
        const dy = Math.floor(y / DOT)
        for (let x = 0; x < width; x++) {
            const from = (dy * W + Math.floor(x / DOT)) * 3
            const to = (y * width + x) * 3
            pixels[to] = dots[from]
            pixels[to + 1] = dots[from + 1]
            pixels[to + 2] = dots[from + 2]
        }
    }
    return pixels
}

const CRC_TABLE = (() => {
    const table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        table[n] = c >>> 0
    }
    return table
})()

const crc32 = (bytes) => {
    let c = 0xffffffff
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
}

const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
}

/** an 8-bit RGB PNG */
export const encodePng = (pixels, width, height) => {
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header[8] = 8
    header[9] = 2
    const raw = Buffer.alloc((width * 3 + 1) * height)
    for (let y = 0; y < height; y++) {
        raw[y * (width * 3 + 1)] = 0
        Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 3, width * 3).copy(
            raw,
            y * (width * 3 + 1) + 1
        )
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(raw, { level: 6 })),
        chunk('IEND', Buffer.alloc(0)),
    ])
}

const main = () => {
    const [name, w, h, out] = process.argv.slice(2)
    const width = Number(w)
    const height = Number(h)
    const sizeOk = (value) => Number.isInteger(value) && value >= 320 && value <= 4096
    if (!MODES[name] || !sizeOk(width) || !sizeOk(height) || !out) {
        console.error(
            'usage: december-wallpaper.mjs <day|night|horse|snow> <width> <height> <out.png>'
        )
        process.exit(2)
    }
    const png = encodePng(drawWallpaper(name, width, height), width, height)
    // written whole, then moved: the desktop never reads half a file
    const tmp = `${out}.${process.pid}.tmp`
    writeFileSync(tmp, png)
    renameSync(tmp, out)
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main()
