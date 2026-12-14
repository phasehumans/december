/**
 * Renders the December desktop wallpapers into assets/ (WP1-E, the calm sea by day, is the
 * default; the calm sea by night, WP-C horse and WP-D snow are in the desktop's Right click >
 * Wallpaper).
 *
 *   bun apps/worker/sandbox-template/render-wallpapers.ts
 *
 * The dither comes from files/bin/december-wallpaper.mjs (the canvas code of the Computer
 * review page: 3 px Bayer dots, #87b2f4 with #0066f5 in the thick parts), the same script
 * the desktop runs for any other screen size (SZ1-C). This file draws the pixel wordmark
 * "december" in blue corner brackets on top (Geist Pixel Square, with the repo's playwright)
 * for 1024x768 and 1280x800, and keeps the wordmark alone (wordmark-dark.png,
 * wordmark-light.png, transparent, 1024 wide) for the desktop to draw on any size: centred,
 * its top at 26% of the height on the calm sea (in the clear sky above the waves, halfway
 * between the old middle place and the top) and
 * at 44% on snow. apps/web/assets/computer-wallpaper.png is the same picture as assets/day.png:
 * the Computer tab shows it before the stream comes.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { PLAYWRIGHT_VERSION } from './template'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const playwrightEntry =
    process.env.PLAYWRIGHT_ENTRY ||
    path.join(
        repoRoot,
        `node_modules/.bun/playwright@${PLAYWRIGHT_VERSION}/node_modules/playwright/index.mjs`
    )
const fontsDir = path.join(repoRoot, 'apps/docs/public/fonts')
const outDir = path.join(here, 'assets')
const generator = path.join(here, 'files/bin/december-wallpaper.mjs')

/**
 * file name, wordmark colour (null: no wordmark) and the wordmark's top as a part of the
 * height (WORDMARK_TOPS in files/bin/december-desktop holds the same numbers)
 */
const WALLPAPERS: Array<{ name: string; ink: string | null; top: number }> = [
    { name: 'day', ink: '#090a0f', top: 0.26 },
    { name: 'night', ink: '#ffffffd0', top: 0.26 },
    { name: 'horse', ink: null, top: 0.44 },
    { name: 'snow', ink: '#ffffffd0', top: 0.44 },
]
/** the web app's copy of the day wallpaper (1024 x 768), behind its start screen and cards */
const WEB_COPY = path.join(repoRoot, 'apps/web/assets/computer-wallpaper.png')
/** the wordmark alone, for the sizes drawn in the sandbox (the desktop picks by wallpaper) */
const WORDMARKS = [
    { name: 'wordmark-dark', ink: '#090a0f' },
    { name: 'wordmark-light', ink: '#ffffffd0' },
]
const WORDMARK_WIDTH = 1024
const SIZES = [
    { suffix: '', width: 1024, height: 768 },
    { suffix: '-1280', width: 1280, height: 800 },
]

const page = (data: {
    width: number
    height: number
    background: string | null
    ink: string | null
    top: number
}) => {
    const { width, height, background, ink, top } = data
    const font = (file: string) =>
        `data:font/woff2;base64,${readFileSync(path.join(fontsDir, file)).toString('base64')}`
    const wordmark = ink ? `<div class="wm"><span class="brk">december</span></div>` : ''
    const picture = background
        ? `<img src="data:image/png;base64,${readFileSync(background).toString('base64')}">`
        : ''
    return `<!DOCTYPE html><html><head><style>
@font-face{font-family:"Geist Pixel Square";src:url(${font('GeistPixel-Square.woff2')}) format("woff2")}
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:transparent}
img{position:absolute;left:0;top:0;width:${width}px;height:${height}px;image-rendering:pixelated}
.wm{position:absolute;left:0;right:0;top:${background ? `${top * 100}%` : '0'};text-align:center;font:400 44px "Geist Pixel Square";color:${ink};will-change:transform}
.brk{position:relative;display:inline-block;padding:10px 24px}
.brk:before,.brk:after{content:"";position:absolute;width:11px;height:11px}
.brk:before{left:0;top:0;border-left:2px solid #87b2f4;border-top:2px solid #87b2f4}
.brk:after{right:0;bottom:0;border-right:2px solid #87b2f4;border-bottom:2px solid #87b2f4}
</style></head><body>${picture}${wordmark}<script>
document.fonts.load('44px "Geist Pixel Square"').then(()=>document.fonts.ready).then(()=>{document.body.dataset.ready='1'});
</script></body></html>`
}

/** the dither alone, from the sandbox's own script */
const drawBackground = (name: string, width: number, height: number, dir: string): string => {
    const file = path.join(dir, `${name}-${width}x${height}.png`)
    execFileSync('node', [generator, name, String(width), String(height), file])
    return file
}

const { chromium } = await import(pathToFileURL(playwrightEntry).href)
mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch()
const work = mkdtempSync(path.join(tmpdir(), 'december-wallpapers-'))
try {
    for (const size of SIZES) {
        const context = await browser.newContext({
            viewport: { width: size.width, height: size.height },
            deviceScaleFactor: 1,
        })
        const tab = await context.newPage()
        tab.on('pageerror', (error: Error) => console.error('page error:', error.message))
        for (const wallpaper of WALLPAPERS) {
            const background = drawBackground(wallpaper.name, size.width, size.height, work)
            await tab.setContent(
                page({ ...size, background, ink: wallpaper.ink, top: wallpaper.top })
            )
            await tab.waitForFunction("document.body.dataset.ready === '1'")
            const file = path.join(outDir, `${wallpaper.name}${size.suffix}.png`)
            await tab.screenshot({ path: file })
            console.log('wrote', path.relative(repoRoot, file))
            if (wallpaper.name === 'day' && size.suffix === '') {
                copyFileSync(file, WEB_COPY)
                console.log('wrote', path.relative(repoRoot, WEB_COPY))
            }
        }
        await context.close()
    }

    const context = await browser.newContext({
        viewport: { width: WORDMARK_WIDTH, height: 200 },
        deviceScaleFactor: 1,
    })
    const tab = await context.newPage()
    for (const wordmark of WORDMARKS) {
        await tab.setContent(
            page({
                width: WORDMARK_WIDTH,
                height: 200,
                background: null,
                ink: wordmark.ink,
                top: 0,
            })
        )
        await tab.waitForFunction("document.body.dataset.ready === '1'")
        const file = path.join(outDir, `${wordmark.name}.png`)
        await tab.locator('.wm').screenshot({ path: file, omitBackground: true })
        console.log('wrote', path.relative(repoRoot, file))
    }
    await context.close()
} finally {
    await browser.close()
    rmSync(work, { recursive: true, force: true })
}
