// The Super Crew people at work on the pictures of "From a task to a merged pull request".
// Decided on the review page TMj3koUcsABQWrejG3X39u (27 Dec 2026): A they sit on the top edge of each
// window, V2 one or two people by what the step needs, S-C the first one hands the task card to the
// second one, T-A the name above the head, M-A always in slow motion, X-A no dog.
//
// This file has who is in each step and the drawings. HowItWorksCrew.astro runs the clock.
// The people come from /illustrations/steps-crew.webp, made by apps/web/scripts/crew-art/steps.mjs:
// keep the order of PEOPLE, FACES and BUBBLES the same there.

export type CrewStep = 'plan' | 'code' | 'review' | 'fix'
export type Person = (typeof PEOPLE)[number]

const PEOPLE = ['planner', 'frontend', 'tester', 'reviewer', 'ops', 'backend'] as const
const FACES = [
    'blink',
    'bob',
    'look-down',
    'look-down-right',
    'look-right',
    'look-left',
    'smile',
    'wave-1',
    'wave-2',
] as const
const BUBBLES = ['idea', 'check', 'bug'] as const

type Face = (typeof FACES)[number]
type Bubble = (typeof BUBBLES)[number]

/** the size of the drawing, in art pixels. its bottom is the top edge of the window */
export const STAGE_W = 262
export const STAGE_H = 104
const FACE = 68
/** where the face starts, so that the hands are on the edge */
const FACE_Y = STAGE_H - 66
/** the middle of a head, from the left of its face */
export const HEAD_X = 33

/** one round of the work, in seconds */
export const LOOP_S = 9
/** the moment to show without motion: the work is done */
export const STILL_S = 7.4

/** who does each step, from left to right. x: the left side of the face */
export const STEP_CREW: Record<CrewStep, { name: Person; x: number }[]> = {
    plan: [{ name: 'planner', x: 126 }],
    // the picture creates FilterBar.tsx, then runs the app and the tests
    code: [
        { name: 'frontend', x: 8 },
        { name: 'tester', x: 136 },
    ],
    review: [{ name: 'reviewer', x: 126 }],
    // ops sees the failed check, backend pushes the fix
    fix: [
        { name: 'ops', x: 8 },
        { name: 'backend', x: 136 },
    ],
}

/** how the work of one person is at a moment */
export interface Work {
    /** how far the work is, 0 to 1 */
    progress: number
    done: boolean
    /** it is this person's turn */
    active: boolean
    /** where the person looks when it is not their turn */
    idle: Face
}

const part = (seconds: number, from: number, length: number) =>
    Math.max(0, Math.min(1, (seconds - from) / length))

/** one person: works, then is done until the round starts again */
export const soloWork = (seconds: number): Work => ({
    progress: part(seconds, 0, 5.2),
    done: seconds >= 5.2 && seconds < 8.5,
    active: true,
    idle: 'smile',
})

/** two people: the first one works, the card goes over, the second one works */
export const pairWork = (seconds: number): { first: Work; second: Work; card: number | null } => {
    const finished = seconds >= 7.1
    return {
        first: {
            progress: part(seconds, 0, 3),
            done: seconds > 3,
            active: seconds < 4.4,
            idle: finished ? 'smile' : 'look-right',
        },
        second: {
            progress: part(seconds, 4.4, 2.7),
            done: finished,
            active: seconds >= 4.4,
            idle: 'look-left',
        },
        card: seconds >= 3.1 && seconds < 4.6 ? part(seconds, 3.3, 1) : null,
    }
}

const INK = '#1b2233'
const PALE = '#dbe8fd'
const MID = '#87b2f4'
const BLUE = '#0b63f6'
const GREEN = '#22a559'
const RED = '#e5534b'
const GREY = '#9aa7bd'
const WHITE = '#fff'

type G = CanvasRenderingContext2D

/** a number that goes up by one every `ms` */
const tick = (seconds: number, ms: number) => Math.floor((seconds * 1000) / ms)

const rect = (g: G, x: number, y: number, w: number, h: number, color: string) => {
    g.fillStyle = color
    g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
}

/** a box with a 1 px line and open corners */
const box = (g: G, x: number, y: number, w: number, h: number, line: string, fill: string) => {
    rect(g, x + 1, y, w - 2, h, line)
    rect(g, x, y + 1, w, h - 2, line)
    rect(g, x + 1, y + 1, w - 2, h - 2, fill)
}

/** the December snowflake, 7 px */
const flake = (g: G, x: number, y: number, color: string) => {
    rect(g, x + 3, y, 1, 7, color)
    rect(g, x, y + 3, 7, 1, color)
    for (const [dx, dy] of [
        [1, 1],
        [5, 1],
        [1, 5],
        [5, 5],
    ])
        rect(g, x + dx, y + dy, 1, 1, color)
}

const drawLaptop = (g: G, x: number) => {
    const y = STAGE_H
    box(g, x, y - 18, 34, 17, INK, '#3a4661')
    rect(g, x + 2, y - 17, 30, 1, '#5b6a8a')
    flake(g, x + 14, y - 13, WHITE)
    rect(g, x - 3, y - 2, 40, 2, INK)
}

const drawCard = (g: G, x: number, y: number) => {
    box(g, x, y, 17, 13, INK, WHITE)
    rect(g, x + 3, y + 4, 11, 2, BLUE)
    rect(g, x + 3, y + 8, 7, 1, GREY)
}

interface Side {
    x: number
    work: Work
    seconds: number
    /** the failed check is green again (step 4) */
    fixed: boolean
}

/** what stands beside each person: their work */
const SIDE: Record<Person, (g: G, side: Side) => void> = {
    // the plan: four lines, then blue boxes
    planner: (g, { x, work }) => {
        const y = STAGE_H - 46
        box(g, x, y, 42, 45, INK, WHITE)
        ;[26, 19, 23, 16].forEach((width, i) => {
            const written = part(work.progress * 4, i, 1)
            if (written === 0) return
            const top = y + 5 + i * 9
            rect(g, x + 4, top, 4, 4, work.done ? BLUE : MID)
            if (!work.done) rect(g, x + 5, top + 1, 2, 2, WHITE)
            rect(g, x + 11, top + 1, width * written, 2, i === 0 ? INK : GREY)
        })
    },
    // the filter bar, then the cards of the board
    frontend: (g, { x, work }) => {
        const y = STAGE_H - 40
        box(g, x, y, 46, 39, INK, WHITE)
        rect(g, x + 1, y + 1, 44, 6, PALE)
        rect(g, x + 3, y + 3, 2, 2, MID)
        rect(g, x + 7, y + 3, 2, 2, MID)
        const built = Math.floor(work.progress * 7.99)
        for (let i = 0; i < Math.min(3, built); i++)
            box(g, x + 4 + i * 13, y + 10, 11, 6, work.done ? BLUE : INK, i === 0 ? MID : WHITE)
        for (let i = 0; i < built - 3; i++) {
            const left = x + 4 + (i % 2) * 20
            const top = y + 19 + Math.floor(i / 2) * 9
            rect(g, left, top, 17, 7, PALE)
            rect(g, left + 2, top + 3, 10, 2, GREY)
        }
    },
    // the app in Chrome: the mouse clicks three places, and each one gets a check
    tester: (g, { x, work }) => {
        const y = STAGE_H - 40
        box(g, x, y, 46, 39, INK, WHITE)
        rect(g, x + 1, y + 1, 44, 6, PALE)
        rect(g, x + 3, y + 3, 2, 2, RED)
        rect(g, x + 7, y + 3, 2, 2, GREEN)
        const at = work.progress * 3
        ;[24, 19, 14].forEach((width, i) => {
            const ok = work.done || at > i + 0.8
            const top = y + 10 + i * 9
            box(g, x + 4, top, 6, 6, ok ? GREEN : INK, ok ? GREEN : WHITE)
            rect(g, x + 14, top + 2, width, 2, ok ? INK : GREY)
        })
        if (work.done || work.progress === 0) return
        const row = Math.min(2, Math.floor(at))
        const way = Math.min(1, (at - row) * 1.6)
        const mouseX = x + 34 - way * 26
        const mouseY = y + 12 + (row - 1 + way) * 9
        rect(g, mouseX, mouseY, 2, 9, INK)
        rect(g, mouseX + 2, mouseY + 2, 2, 6, INK)
        rect(g, mouseX + 4, mouseY + 4, 2, 3, INK)
    },
    // the diff: a magnifier goes down the lines, then a comment is on one of them
    reviewer: (g, { x, work }) => {
        const y = STAGE_H - 46
        box(g, x, y, 46, 45, INK, WHITE)
        const lines: [width: number, change: '' | '+' | '-'][] = [
            [19, ''],
            [26, '-'],
            [30, '+'],
            [16, '+'],
            [22, ''],
            [19, ''],
        ]
        lines.forEach(([width, change], i) => {
            const top = y + 4 + i * 6
            if (change) rect(g, x + 2, top - 1, 42, 5, change === '-' ? '#fbd9d6' : '#cdeed9')
            rect(g, x + 5, top + 1, width, 2, change === '-' ? RED : change === '+' ? GREEN : GREY)
        })
        if (work.done) {
            box(g, x + 17, y + 19, 27, 10, INK, MID)
            rect(g, x + 20, y + 23, 18, 2, WHITE)
        } else if (work.progress > 0) {
            const glassX = x + 14 + Math.sin(work.progress * 9) * 7
            const glassY = y + 1 + work.progress * 29
            box(g, glassX, glassY, 12, 12, INK, INK)
            rect(g, glassX + 2, glassY + 2, 8, 8, '#e9f2ff')
            rect(g, glassX + 3, glassY + 3, 3, 1, WHITE)
            rect(g, glassX + 11, glassY + 11, 3, 3, INK)
            rect(g, glassX + 13, glassY + 13, 3, 3, INK)
        }
    },
    // the checks of the pull request: one is red until the fix is there
    ops: (g, { x, seconds, fixed }) => {
        const y = STAGE_H - 32
        box(g, x, y, 46, 31, INK, WHITE)
        ;[22, 16, 25].forEach((width, i) => {
            const failed = i === 1 && !fixed
            const light = tick(seconds, 300) % 2 ? RED : '#f3a7a2'
            rect(g, x + 5, y + 5 + i * 9, 5, 5, failed ? light : GREEN)
            rect(g, x + 14, y + 6 + i * 9, width, 2, failed ? RED : GREY)
        })
    },
    // a mug: the work is on the laptop
    backend: (g, { x, seconds }) => {
        const y = STAGE_H
        box(g, x, y - 13, 13, 13, INK, WHITE)
        rect(g, x + 1, y - 12, 11, 2, '#7c4a2a')
        rect(g, x + 13, y - 10, 3, 1, INK)
        rect(g, x + 15, y - 9, 1, 4, INK)
        rect(g, x + 13, y - 5, 3, 1, INK)
        flake(g, x + 3, y - 9, BLUE)
        const steam = tick(seconds, 400) % 3
        rect(g, x + 4, y - 17 - steam, 1, 3, INK)
        rect(g, x + 8, y - (steam === 1 ? 18 : 19), 1, 3, INK)
    },
}

const HAS_LAPTOP = new Set<Person>(['frontend', 'backend'])
const DONE_BUBBLE: Partial<Record<Person, Bubble>> = {
    planner: 'idea',
    tester: 'check',
    reviewer: 'bug',
    backend: 'check',
}

const faceOf = (name: Person, work: Work, seconds: number, waves: boolean): Face => {
    if (waves) return tick(seconds, 220) % 2 ? 'wave-1' : 'wave-2'
    // not everybody blinks at the same moment
    if ((seconds + PEOPLE.indexOf(name) * 1.3) % 3.7 < 0.13) return 'blink'
    if (!work.active) return work.idle
    // ops is never done alone: ops waits for the fix
    if (work.done && name !== 'ops') return name === 'reviewer' ? 'look-right' : 'smile'
    if (HAS_LAPTOP.has(name)) return tick(seconds, 240) % 2 ? 'bob' : 'look-down'
    return 'look-down-right'
}

const bubbleOf = (name: Person, work: Work): Bubble | undefined => {
    if (name === 'ops') return work.active && work.progress > 0.25 ? 'bug' : undefined
    return work.done ? DONE_BUBBLE[name] : undefined
}

export interface Scene {
    step: CrewStep
    /** the time in the round, 0 to LOOP_S */
    seconds: number
    /** where the mouse is, in art pixels, or null when it is not on the drawing */
    mouseX: number | null
    /** half of the width of each name label, in art pixels: the bubble starts after it */
    labelHalf: number[]
}

/** draws one moment of a step */
export function drawStep(g: G, art: CanvasImageSource, scene: Scene) {
    const { step, seconds, mouseX, labelHalf } = scene
    const crew = STEP_CREW[step]
    const pair = crew.length === 2 ? pairWork(seconds) : null
    const works = pair ? [pair.first, pair.second] : [soloWork(seconds)]
    g.clearRect(0, 0, STAGE_W, STAGE_H)

    crew.forEach(({ name, x }, i) => {
        const work = works[i]
        const waves = mouseX !== null && mouseX > x && mouseX < x + FACE
        const face = FACES.indexOf(faceOf(name, work, seconds, waves))
        const row = PEOPLE.indexOf(name)
        g.drawImage(art, face * FACE, row * FACE, FACE, FACE, x, FACE_Y, FACE, FACE)
        SIDE[name](g, { x: x + 72, work, seconds, fixed: pair?.second.done ?? true })
        if (HAS_LAPTOP.has(name)) drawLaptop(g, x + 17)

        const bubble = bubbleOf(name, work)
        if (!bubble) return
        const from = BUBBLES.indexOf(bubble) * 28
        const left = Math.round(x + HEAD_X + labelHalf[i] + 4)
        g.drawImage(art, from, PEOPLE.length * FACE, 28, 27, left, FACE_Y - 26, 28, 27)
    })

    if (pair?.card != null) {
        const [from, to] = [crew[0].x + 50, crew[1].x - 8]
        const jump = Math.sin(pair.card * Math.PI) * 16
        drawCard(g, from + (to - from) * pair.card, STAGE_H - 14 - jump)
    }
}
