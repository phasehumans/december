// draws the Super Crew people, the bubble icons and the dog into one picture that the app loads:
// assets/crew-atlas.webp. run it after a change to the drawings:
//   node apps/web/scripts/crew-art/build.mjs <path to playwright's index.mjs>
// the places of the pictures are in src/features/supercrew/office/crewArt.ts: keep both the same.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const { chromium } = await import(process.argv[2] ?? 'playwright')
const browser = await chromium.launch()
const page = await browser.newPage()
for (const name of ['people.js', 'bodies.js', 'things.js'])
    await page.addScriptTag({ content: readFileSync(join(here, name), 'utf8') })

const url = await page.evaluate(() => {
    const { ART, BODY, THINGS } = window
    const FACES = [
        {},
        { blink: 1 },
        { smile: 1 },
        { bob: 1 },
        { bob: 1, blink: 1 },
        { bob: 1, smile: 1 },
        { bob: 1, lx: -1 },
        { bob: 1, lx: 1 },
        { lx: -1, ly: -1 },
        { ly: -1 },
        { lx: 1, ly: -1 },
        { lx: -1 },
        { lx: 1 },
        { lx: -1, ly: 1 },
        { ly: 1 },
        { lx: 1, ly: 1 },
        { smile: 1, wave: 1 },
        { smile: 1, wave: 2 },
        { nohands: 1 },
        { nohands: 1, blink: 1 },
    ]
    const BODIES = [
        ...[0, 1, 2, 3].map((step) => ['down', step, false]),
        ['down', 0, true],
        ...[0, 1, 2, 3].map((step) => ['right', step, false]),
        ['right', 0, true],
        ...[0, 1, 2, 3].map((step) => ['up', step, false]),
    ]
    const atlas = ART.cv(1360, 896)
    const g = atlas.getContext('2d')
    ART.ROLES.forEach((role, row) => {
        FACES.forEach((o, i) => g.drawImage(ART.pixel(role, 68, o), i * 68, row * 68))
        BODIES.forEach((args, i) => g.drawImage(BODY(role, ...args), i * 40, 476 + row * 60))
    })
    ;['lock', 'check', 'bug', 'cup', 'idea', 'heart', 'zz'].forEach((icon, i) =>
        g.drawImage(THINGS.BUB(icon), 600 + i * 28, 476)
    )
    g.drawImage(THINGS.DOG(0), 600, 510)
    g.drawImage(THINGS.DOG(900), 652, 510)
    // quality 1 is lossless
    return atlas.toDataURL('image/webp', 1)
})
writeFileSync(join(here, '../../assets/crew-atlas.webp'), Buffer.from(url.split(',')[1], 'base64'))
await browser.close()
