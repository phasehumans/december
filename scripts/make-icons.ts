/**
 * Makes every icon file of the app and the site from one source: apps/web/assets/favicon.svg.
 * That file gives the mark, the ground colour and the round corner. Run this after a change to it:
 *
 *   bun scripts/make-icons.ts
 *
 * Chromium draws the pictures (the one of @playwright/test: bunx playwright install chromium).
 * A file whose picture did not change stays as it is.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

import { chromium } from '@playwright/test'

import type { Browser } from '@playwright/test'

const root = path.resolve(import.meta.dir, '..')
const appAssets = path.join(root, 'apps/web/assets')
const sitePublic = path.join(root, 'apps/docs/public')

const source = fs.readFileSync(path.join(appAssets, 'favicon.svg'), 'utf8')
const mark = source.match(/<g[\s\S]*<\/g>/)?.[0]
const box = source.match(/<rect[^>]*>/)?.[0]
const ground = box?.match(/fill="(#[0-9a-fA-F]{6})"/)?.[1]
const corner = box?.match(/rx="([\d.]+)"/)?.[1]
if (!mark || !ground || !corner) {
    throw new Error('favicon.svg must have a <rect> with fill and rx, and a <g> with the mark')
}

// The mark is 13.4 units from tip to tip. favicon.svg draws it at scale 1.25 in a 32 unit icon,
// which is 52% of the width.
const MARK_SPAN = 13.4
const scaleOf = (share: number) => (share * 32) / MARK_SPAN
/** phones cut the icon to their own shape, so its mark is smaller than on a computer: 60% */
const PHONE_SCALE = scaleOf(0.6)
/** a computer shows the icon at 24 to 48 px: a larger mark, 67% */
const COMPUTER_SCALE = 1.6
/** the badge of a notification is very small: the largest mark and a heavier line */
const BADGE_SCALE = 2
const BADGE_LINE = 1.5

// The loader of apps/web/src/index.html: a 48 px grey mark on the ground of the page. The launch
// pictures of the installed app on iPhone show the same, so launch and loader look the same.
const LOADER_GROUND = '#141414'
const LOADER_MARK = '#3a3a3a'
const LOADER_SIZE = 48
/**
 * Android draws the start screen of the installed app itself: the maskable icon at 288 dp, of
 * which a circle of 192 dp shows. Chrome takes the maskable icon that fits the size it needs: at
 * most 332 px for the home screen, 384 px or more for the start screen. So the home screen gets
 * the 360 px file, and the start screen this one: the mark of the loader at the size of the loader.
 *
 * An installed app keeps the start picture it was installed with. Chrome looks for a new one only
 * when the home screen icon also changed (WebApkUpdateManager, read 2 Jan 2027), and updates only
 * while the phone charges on Wi-Fi with the app closed. So a change to the start picture alone
 * reaches new installs only: change app-icon-maskable-360.png with it, under a new file name.
 */
const START_SIZE = 1024
const START_SHOWN_AT = 288
/** [css width, css height, pixel ratio, height of the status bar in pt] for each iPhone screen */
const PHONES = [
    [320, 568, 2, 20],
    [375, 667, 2, 20],
    [414, 736, 3, 20],
    [375, 812, 3, 47],
    [414, 896, 2, 48],
    [414, 896, 3, 44],
    [390, 844, 3, 47],
    [428, 926, 3, 47],
    [393, 852, 3, 59],
    [430, 932, 3, 59],
    [402, 874, 3, 62],
    [440, 956, 3, 62],
    [420, 912, 3, 68],
] as const

const swap = (text: string, from: string, to: string) => {
    if (!text.includes(from)) throw new Error(`favicon.svg: "${from}" not found in the mark`)
    return text.replace(from, to)
}
const markAt = (scale: number, line = 1.2) =>
    swap(
        swap(mark, 'scale(1.25)', `scale(${scale})`),
        'stroke-width="1.2"',
        `stroke-width="${line}"`
    )

/** one icon as SVG: a ground (or none) with a corner radius, and the mark */
const icon = (fill: string | null, rx: string | number, lines: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%" style="display:block">${
        fill ? `<rect width="32" height="32" rx="${rx}" fill="${fill}"/>` : ''
    }${lines}</svg>`

// ---- PNG: the small part of the format that this script needs ----

type Picture = { width: number; height: number; rgba: Uint8Array }

/** PNG to pixels. Reads what Chromium and this script write: 8 bits a channel, or a colour list */
const readPng = (bytes: Buffer): Picture => {
    const width = bytes.readUInt32BE(16)
    const height = bytes.readUInt32BE(20)
    const depth = bytes[24] ?? 0
    const kind = bytes[25] ?? 0
    const channels = [1, 0, 3, 1, 2, 0, 4][kind] ?? 0
    if (!channels || bytes[28] !== 0 || (depth !== 8 && kind !== 3)) {
        throw new Error('this kind of PNG is not supported')
    }
    let colours: Buffer | undefined
    const packed: Buffer[] = []
    for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
        const name = bytes.toString('latin1', at + 4, at + 8)
        const data = bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at))
        if (name === 'PLTE') colours = data
        if (name === 'IDAT') packed.push(data)
        if (name === 'tRNS') throw new Error('a PNG with a tRNS part is not supported')
    }
    // each line starts with the number of its filter; a filter adds bytes on the left and above
    const step = Math.max(1, (channels * depth) >> 3)
    const stride = Math.ceil((width * channels * depth) / 8)
    const raw = zlib.inflateSync(Buffer.concat(packed))
    const lines = new Uint8Array(stride * height)
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)]
        const from = y * (stride + 1) + 1
        const to = y * stride
        for (let x = 0; x < stride; x++) {
            const left = x >= step ? lines[to + x - step]! : 0
            const up = y > 0 ? lines[to + x - stride]! : 0
            let add = 0
            if (filter === 1) add = left
            else if (filter === 2) add = up
            else if (filter === 3) add = (left + up) >> 1
            else if (filter === 4) {
                const upLeft = x >= step && y > 0 ? lines[to + x - stride - step]! : 0
                const guess = left + up - upLeft
                const [toLeft, toUp, toUpLeft] = [left, up, upLeft].map((v) => Math.abs(guess - v))
                add =
                    toLeft! <= toUp! && toLeft! <= toUpLeft!
                        ? left
                        : toUp! <= toUpLeft!
                          ? up
                          : upLeft
            }
            lines[to + x] = raw[from + x]! + add
        }
    }
    const rgba = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const out = (y * width + x) * 4
            const at = y * stride + x * channels
            if (kind === 3) {
                const byte = lines[y * stride + ((x * depth) >> 3)]!
                const index = (byte >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1)
                rgba.set(colours!.subarray(index * 3, index * 3 + 3), out)
            } else if (kind === 2 || kind === 6) {
                rgba.set(lines.subarray(at, at + 3), out)
            } else {
                rgba.fill(lines[at]!, out, out + 3)
            }
            rgba[out + 3] = kind === 4 ? lines[at + 1]! : kind === 6 ? lines[at + 3]! : 255
        }
    }
    return { width, height, rgba }
}

const part = (name: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4)
    return out
}

/** pixels to PNG. `lines` holds the packed lines with no filter, `colours` is the colour list */
const writePng = (
    size: { width: number; height: number },
    kind: number,
    depth: number,
    lines: Uint8Array,
    colours?: Uint8Array
) => {
    const head = Buffer.alloc(13)
    head.writeUInt32BE(size.width, 0)
    head.writeUInt32BE(size.height, 4)
    head[8] = depth
    head[9] = kind
    const stride = lines.length / size.height
    const raw = Buffer.alloc((stride + 1) * size.height)
    for (let y = 0; y < size.height; y++) {
        raw.set(lines.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        part('IHDR', head),
        ...(colours ? [part('PLTE', colours)] : []),
        part('IDAT', zlib.deflateSync(raw, { level: 9 })),
        part('IEND', new Uint8Array(0)),
    ])
}

/** the one-colour icon: white with the alpha of the drawing, 2 bytes a pixel */
const toWhiteWithAlpha = (bytes: Buffer) => {
    const { width, height, rgba } = readPng(bytes)
    const lines = new Uint8Array(width * height * 2).fill(255)
    for (let i = 0; i < width * height; i++) lines[i * 2 + 1] = rgba[i * 4 + 3]!
    return writePng({ width, height }, 4, 8, lines)
}

/** a launch picture: 16 greys from the ground to the mark, 4 bits a pixel. the ground is first */
const toSixteenGreys = (bytes: Buffer, first: number, last: number) => {
    const { width, height, rgba } = readPng(bytes)
    const greys = Array.from({ length: 16 }, (_, i) =>
        Math.round(first + ((last - first) * i) / 15)
    )
    const nearest = Array.from({ length: 256 }, (_, value) =>
        greys.reduce((best, grey, i) => {
            return Math.abs(grey - value) < Math.abs(greys[best]! - value) ? i : best
        }, 0)
    )
    const stride = Math.ceil(width / 2)
    const lines = new Uint8Array(stride * height)
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = nearest[rgba[(y * width + x) * 4]!]!
            const at = y * stride + (x >> 1)
            lines[at] = lines[at]! | (x % 2 ? index : index << 4)
        }
    }
    return writePng(
        { width, height },
        3,
        4,
        lines,
        Uint8Array.from(greys.flatMap((g) => [g, g, g]))
    )
}

/** .ico: a list of PNG pictures, for browsers that do not read favicon.svg */
const toIco = (pictures: { size: number; bytes: Buffer }[]) => {
    const head = Buffer.alloc(6 + 16 * pictures.length)
    head.writeUInt16LE(1, 2)
    head.writeUInt16LE(pictures.length, 4)
    let offset = head.length
    pictures.forEach(({ size, bytes }, i) => {
        const at = 6 + 16 * i
        head[at] = size
        head[at + 1] = size
        head.writeUInt16LE(1, at + 4)
        head.writeUInt16LE(32, at + 6)
        head.writeUInt32LE(bytes.length, at + 8)
        head.writeUInt32LE(offset, at + 12)
        offset += bytes.length
    })
    return Buffer.concat([head, ...pictures.map((picture) => picture.bytes)])
}

// ---- files ----

/**
 * Chromium does not draw the edge of a line the same each time: some pixels can be a little
 * different in the next run. So a picture is the same when at most 1 pixel in 10,000 is different.
 * A change to the mark or to the ground changes many more than that.
 */
const samePixels = (old: Buffer, next: Buffer) => {
    try {
        const [a, b] = [readPng(old), readPng(next)]
        if (a.width !== b.width || a.height !== b.height) return false
        let different = 0
        for (let at = 0; at < a.rgba.length; at += 4) {
            if (a.rgba.subarray(at, at + 4).some((value, i) => value !== b.rgba[at + i]))
                different++
        }
        return different * 10_000 <= a.width * a.height
    } catch {
        // a file that this script cannot read is not the same: it is written again
        return false
    }
}

const changed: string[] = []
/** writes the file, but a file with the same bytes (or a PNG with the same pixels) stays */
const put = (dir: string, name: string, bytes: Buffer) => {
    const file = path.join(dir, name)
    const shown = path.relative(root, file)
    const old = fs.existsSync(file) ? fs.readFileSync(file) : null
    if (old && (old.equals(bytes) || (name.endsWith('.png') && samePixels(old, bytes)))) {
        console.log(`same     ${shown}`)
        return
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes)
    changed.push(shown)
    console.log(`${old ? 'changed' : 'new    '}  ${shown}`)
}

const draw = async (browser: Browser, size: number, svg: string) => {
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    await page.setContent(`<body style="margin:0;width:${size}px;height:${size}px">${svg}`)
    const bytes = await page.screenshot({ omitBackground: true })
    await page.close()
    return bytes
}

/** the mark of the loader, as apps/web/src/index.html draws it */
const loaderMark = (style: string) => {
    const arms = mark.replace(/<g[^>]*>/, '').replace('</g>', '')
    return `<svg style="position:absolute;${style};color:${LOADER_MARK}" viewBox="5 4 14 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${arms}</svg>`
}

const drawLaunch = async (
    browser: Browser,
    [width, height, ratio, top]: (typeof PHONES)[number]
) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio })
    // the centre of the screen below the status bar, where the loader is
    const left = width / 2 - LOADER_SIZE / 2
    const down = top + (height - top) / 2 - LOADER_SIZE / 2
    await page.setContent(
        `<body style="margin:0;background:${LOADER_GROUND}">${loaderMark(`left:${left}px;top:${down}px;width:${LOADER_SIZE}px;height:${LOADER_SIZE}px`)}`
    )
    const bytes = await page.screenshot()
    await page.close()
    return bytes
}

const browser = await chromium.launch()
try {
    const tab = icon(ground, corner, mark)
    const computer = icon(ground, corner, markAt(COMPUTER_SCALE))
    // no corner: the phone cuts the shape. the mark stays in the safe circle (80% of the width)
    const phone = icon(ground, 0, markAt(PHONE_SCALE))

    // the browser tab, app and site
    const tabSizes = [16, 32, 48]
    const tabPictures = []
    for (const size of tabSizes) tabPictures.push({ size, bytes: await draw(browser, size, tab) })
    for (const dir of [appAssets, sitePublic]) {
        put(dir, 'favicon.svg', Buffer.from(source))
        put(dir, 'favicon.ico', toIco(tabPictures))
    }
    // the logo that the site gives to search engines
    put(sitePublic, 'logo.png', await draw(browser, 512, tab))

    // the installed app
    put(appAssets, 'app-icon-192.png', await draw(browser, 192, computer))
    put(appAssets, 'app-icon-512.png', await draw(browser, 512, computer))
    put(appAssets, 'app-icon-maskable-360.png', await draw(browser, 360, phone))
    const startMark = (START_SIZE * LOADER_SIZE) / START_SHOWN_AT
    const startEdge = (START_SIZE - startMark) / 2
    put(
        appAssets,
        `app-icon-start-${START_SIZE}.png`,
        await draw(
            browser,
            START_SIZE,
            `<div style="position:absolute;inset:0;background:${LOADER_GROUND}"></div>${loaderMark(`left:${startEdge}px;top:${startEdge}px;width:${startMark}px;height:${startMark}px`)}`
        )
    )
    const apple = await draw(browser, 180, phone)
    put(appAssets, 'app-icon-apple-180.png', apple)
    put(sitePublic, 'apple-touch-icon.png', apple)
    put(
        appAssets,
        'app-icon-mono-512.png',
        toWhiteWithAlpha(await draw(browser, 512, icon(null, 0, mark)))
    )
    put(
        appAssets,
        'app-badge-96.png',
        await draw(browser, 96, icon(null, 0, markAt(BADGE_SCALE, BADGE_LINE)))
    )

    // iPhone launch pictures. apps/web/src/index.html has one <link> for each of them
    const [first, last] = [LOADER_GROUND, LOADER_MARK].map((colour) =>
        parseInt(colour.slice(1, 3), 16)
    )
    for (const phoneScreen of PHONES) {
        const [width, height, ratio] = phoneScreen
        const picture = toSixteenGreys(await drawLaunch(browser, phoneScreen), first!, last!)
        put(
            path.join(appAssets, 'launch'),
            `launch-${width * ratio}x${height * ratio}.png`,
            picture
        )
    }
} finally {
    await browser.close()
}

console.log(changed.length ? `\n${changed.length} files written` : '\nno file changed')
