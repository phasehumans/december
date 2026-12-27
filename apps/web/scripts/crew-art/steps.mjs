// cuts the people, faces and bubbles that the landing page's steps section uses out of
// assets/crew-atlas.webp, into one small picture: apps/docs/public/illustrations/steps-crew.webp.
// run it after build.mjs:
//   node apps/web/scripts/crew-art/steps.mjs <path to playwright's index.mjs>
// the order of the pictures is in apps/docs/src/lib/steps-crew.ts: keep both the same.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const { chromium } = await import(process.argv[2] ?? 'playwright')
const atlas = readFileSync(join(here, '../../assets/crew-atlas.webp')).toString('base64')
const browser = await chromium.launch()
const page = await browser.newPage()

const url = await page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/webp;base64,${data}`
    await image.decode()
    // rows of the atlas: planner, frontend, tester, reviewer, ops, backend
    const PEOPLE = [0, 2, 4, 3, 5, 1]
    // columns of the atlas: blink, bob, look down, down right, right, left, smile, wave 1, wave 2
    const FACES = [1, 3, 14, 15, 12, 11, 2, 16, 17]
    // idea, check, bug
    const BUBBLES = [4, 1, 2]
    const canvas = document.createElement('canvas')
    canvas.width = FACES.length * 68
    canvas.height = PEOPLE.length * 68 + 27
    const g = canvas.getContext('2d')
    PEOPLE.forEach((from, row) =>
        FACES.forEach((face, i) =>
            g.drawImage(image, face * 68, from * 68, 68, 68, i * 68, row * 68, 68, 68)
        )
    )
    BUBBLES.forEach((from, i) =>
        g.drawImage(image, 600 + from * 28, 476, 28, 27, i * 28, PEOPLE.length * 68, 28, 27)
    )
    // quality 1 is lossless
    return canvas.toDataURL('image/webp', 1)
}, atlas)
writeFileSync(
    join(here, '../../../docs/public/illustrations/steps-crew.webp'),
    Buffer.from(url.split(',')[1], 'base64')
)
await browser.close()
