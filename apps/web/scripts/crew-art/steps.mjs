// cuts the people, faces and bubbles that the landing page's steps section uses out of
// assets/crew-atlas.webp, into one small picture: apps/docs/public/illustrations/steps-crew.webp.
// the last row is drawn with people.js: the reviewer without the right hand, and that hand alone,
// so that the hand can hold the magnifier and move with it.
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
await page.addScriptTag({ path: join(here, 'people.js') })

const url = await page.evaluate(async (data) => {
    const { ART } = window
    const image = new Image()
    image.src = `data:image/webp;base64,${data}`
    await image.decode()
    // rows of the atlas: planner, frontend, tester, reviewer, ops, backend
    const PEOPLE = [0, 2, 4, 3, 5, 1]
    // columns of the atlas: blink, bob, look down, down right, right, left, smile, wave 1, wave 2
    const FACES = [1, 3, 14, 15, 12, 11, 2, 16, 17]
    // idea, check, bug
    const BUBBLES = [4, 1, 2]
    // the reviewer who holds the magnifier: blink, down left, down, down right, right, left, smile
    const REVIEWER = ART.ROLES[3]
    const HOLDING = [
        { blink: 1 },
        { lx: -1, ly: 1 },
        { ly: 1 },
        { lx: 1, ly: 1 },
        { lx: 1 },
        { lx: -1 },
        { smile: 1 },
    ]
    const canvas = document.createElement('canvas')
    canvas.width = FACES.length * 68
    canvas.height = PEOPLE.length * 68 + 27 + 68
    const g = canvas.getContext('2d')
    PEOPLE.forEach((from, row) =>
        FACES.forEach((face, i) =>
            g.drawImage(image, face * 68, from * 68, 68, 68, i * 68, row * 68, 68, 68)
        )
    )
    BUBBLES.forEach((from, i) =>
        g.drawImage(image, 600 + from * 28, 476, 28, 27, i * 28, PEOPLE.length * 68, 28, 27)
    )
    const top = PEOPLE.length * 68 + 27
    HOLDING.forEach((face, i) => {
        // no hands, then the left half again with its hand
        g.drawImage(ART.pixel(REVIEWER, 68, { ...face, nohands: 1 }), i * 68, top)
        g.clearRect(i * 68, top, 34, 68)
        g.drawImage(ART.pixel(REVIEWER, 68, face), 0, 0, 34, 68, i * 68, top, 34, 68)
    })
    // the right hand alone: what differs between the drawings with and without hands
    const pixels = (options) =>
        ART.pixel(REVIEWER, 68, options).getContext('2d').getImageData(0, 0, 68, 68).data
    const withHands = pixels({})
    const without = pixels({ nohands: 1 })
    const hand = g.createImageData(68, 68)
    for (let i = 0; i < withHands.length; i += 4) {
        const isRight = (i / 4) % 68 > 40
        const isHand = [0, 1, 2, 3].some((part) => withHands[i + part] !== without[i + part])
        if (!isRight || !isHand) continue
        for (let part = 0; part < 4; part++) hand.data[i + part] = withHands[i + part]
    }
    g.putImageData(hand, HOLDING.length * 68, top)
    // quality 1 is lossless
    return canvas.toDataURL('image/webp', 1)
}, atlas)
writeFileSync(
    join(here, '../../../docs/public/illustrations/steps-crew.webp'),
    Buffer.from(url.split(',')[1], 'base64')
)
await browser.close()
