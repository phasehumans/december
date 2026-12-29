// The Super Crew people at work on the pictures of "From a task to a merged pull request".
// Decided on the review page TMj3koUcsABQWrejG3X39u (27 Dec 2026): A they sit on the top edge of each
// window, V2 one or two people by what the step needs, S-C the first one hands the task card to the
// second one, T-A the name above the head, X-A no dog. On the review page AJYytbio33189ijZFLxtZ2 (28 Dec
// 2026): B-B one small tool and no boards (ops has none), W-B the window below works with them, one time.
//
// This file has who is in each step, when each one works and the drawings. steps-window.ts moves the
// window, HowItWorksCrew.astro runs the clock of both. The times here and the data-at times in
// HowItWorksMock.astro belong together.
// The people come from /illustrations/steps-crew.webp, made by apps/web/scripts/crew-art/steps.mjs:
// keep the order of PEOPLE, FACES, BUBBLES and HOLDING_FACES the same there. The last row is the
// reviewer without the right hand: that hand holds the magnifier and moves with it (29 Dec 2026).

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
const HOLDING_FACES = [
    'blink',
    'look-down-left',
    'look-down',
    'look-down-right',
    'look-right',
    'look-left',
    'smile',
] as const

type Face = (typeof FACES)[number]
type Bubble = (typeof BUBBLES)[number]
type HoldingFace = (typeof HOLDING_FACES)[number]

/** the size of the drawing, in art pixels. its bottom is the top edge of the window */
export const STAGE_W = 262
export const STAGE_H = 104
const FACE = 68
/** where the face starts, so that the hands are on the edge */
const FACE_Y = STAGE_H - 66
/** the middle of a head, from the left of its face */
export const HEAD_X = 33
/** where the row of the reviewer who holds the magnifier starts: after the people and the bubbles */
const HOLDING_Y = PEOPLE.length * FACE + 27

/** when the people of a step work, in seconds. `end`: the work is over and the picture is complete */
export const STEP_TIME: Record<
    CrewStep,
    {
        done: number
        end: number
        /** the first one is ready, then the second one starts */ handOver?: [number, number]
    }
> = {
    plan: { done: 6.4, end: 7.4 },
    code: { handOver: [3.9, 4.9], done: 7.9, end: 9.9 },
    review: { done: 5.2, end: 6.6 },
    fix: { handOver: [2.8, 3.8], done: 7.6, end: 8.4 },
}

/** who does each step, from left to right. x: the left side of the face */
export const STEP_CREW: Record<CrewStep, { name: Person; x: number }[]> = {
    plan: [{ name: 'planner', x: 156 }],
    // the picture creates FilterBar.tsx, then runs the app and the tests
    code: [
        { name: 'frontend', x: 50 },
        { name: 'tester', x: 156 },
    ],
    review: [{ name: 'reviewer', x: 156 }],
    // ops sees the failed check, backend pushes the fix
    fix: [
        { name: 'ops', x: 50 },
        { name: 'backend', x: 156 },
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

/** the work of each person in a step, and how far the task card is on its way to the second one */
export const workAt = (step: CrewStep, seconds: number): { works: Work[]; card: number | null } => {
    const { done: doneAt, handOver } = STEP_TIME[step]
    const done = seconds >= doneAt
    if (!handOver) {
        return {
            works: [{ progress: part(seconds, 0, doneAt), done, active: true, idle: 'smile' }],
            card: null,
        }
    }
    const [ready, start] = handOver
    return {
        works: [
            {
                progress: part(seconds, 0, ready),
                done: seconds > ready,
                active: seconds < start,
                idle: done ? 'smile' : 'look-right',
            },
            {
                progress: part(seconds, start, doneAt - start),
                done,
                active: seconds >= start,
                idle: 'look-left',
            },
        ],
        card: seconds >= ready && seconds < start ? part(seconds, ready, start - ready) : null,
    }
}

const INK = '#1b2233'
const PALE = '#dbe8fd'
const BLUE = '#0b63f6'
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

/** the back of a laptop on the edge of the window */
const drawLaptop = (g: G, x: number, lid: string, shine: string, mark: string) => {
    const y = STAGE_H
    box(g, x, y - 18, 34, 17, INK, lid)
    rect(g, x + 2, y - 17, 30, 1, shine)
    flake(g, x + 14, y - 13, mark)
    rect(g, x - 3, y - 2, 40, 2, INK)
}

const drawCard = (g: G, x: number, y: number) => {
    box(g, x, y, 17, 13, INK, WHITE)
    rect(g, x + 3, y + 4, 11, 2, BLUE)
    rect(g, x + 3, y + 8, 7, 1, GREY)
}

/** the small tool in the hands of each person. x: the left side of the face */
const TOOL: Partial<Record<Person, (g: G, x: number, seconds: number, work: Work) => void>> = {
    // a clipboard, and a pencil that writes
    planner: (g, x, seconds, { done }) => {
        const y = STAGE_H
        box(g, x + 19, y - 20, 27, 20, INK, '#c98a4b')
        rect(g, x + 28, y - 22, 9, 4, INK)
        rect(g, x + 29, y - 21, 7, 2, '#c7d2e5')
        if (done) return
        const tip = x + 34 + (tick(seconds, 160) % 4) * 2
        rect(g, tip + 3, y - 30, 3, 3, INK)
        rect(g, tip + 2, y - 27, 3, 3, '#f2b632')
        rect(g, tip + 1, y - 24, 3, 3, '#f2b632')
        rect(g, tip, y - 22, 2, 2, INK)
    },
    frontend: (g, x) => drawLaptop(g, x + 17, '#3a4661', '#5b6a8a', WHITE),
    backend: (g, x) => drawLaptop(g, x + 17, '#3a4661', '#5b6a8a', WHITE),
    tester: (g, x) => drawLaptop(g, x + 17, PALE, WHITE, BLUE),
}

const drawMagnifier = (g: G, x: number, y: number) => {
    rect(g, x + 2, y, 10, 14, INK)
    rect(g, x, y + 2, 14, 10, INK)
    rect(g, x + 2, y + 2, 10, 10, '#bcd5fb')
    rect(g, x + 3, y + 3, 4, 1, WHITE)
    rect(g, x + 3, y + 3, 1, 3, WHITE)
    rect(g, x + 12, y + 12, 4, 4, INK)
    rect(g, x + 15, y + 15, 4, 4, INK)
}

/** how far the magnifier is from the middle, in art pixels: it goes from side to side over the lines */
const magnifierAt = (seconds: number, done: boolean) =>
    done ? 10 : Math.round(Math.sin(seconds * 2.1) * 9)

/** the reviewer: the right hand holds the magnifier, the sleeve follows it and the eyes look at it */
const drawReviewer = (g: G, art: CanvasImageSource, x: number, seconds: number, work: Work) => {
    const at = magnifierAt(seconds, work.done)
    let face: HoldingFace = at < -3 ? 'look-down-left' : at < 4 ? 'look-down' : 'look-down-right'
    const other = faceOf('reviewer', work, seconds, false)
    if (other === 'blink' || work.done) face = other as HoldingFace
    const column = HOLDING_FACES.indexOf(face)
    g.drawImage(art, column * FACE, HOLDING_Y, FACE, FACE, x, FACE_Y, FACE, FACE)

    const lens = x + 25 + at
    drawMagnifier(g, lens, STAGE_H - 24)
    const hand = lens + 13
    const top = STAGE_H - 10
    // the sleeve, from the hand to the arm
    const arm = x + 59
    if (arm > hand + 9) {
        rect(g, hand + 8, top, arm - hand - 8, 9, '#2a1a4a')
        rect(g, hand + 8, top + 1, arm - hand - 9, 7, '#6a4ba6')
    }
    const from = HOLDING_FACES.length * FACE
    g.drawImage(art, from + 47, HOLDING_Y + 56, 14, 11, hand - 1, top - 1, 14, 11)
}

const HAS_LAPTOP = new Set<Person>(['frontend', 'tester', 'backend'])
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
    if (work.done || !work.active) {
        // now and then a person who is ready looks around
        const glance = (seconds + PEOPLE.indexOf(name) * 2.3) % 9
        if (work.done && glance < 1.1) return glance < 0.6 ? 'look-left' : 'look-right'
        return work.active ? 'smile' : work.idle
    }
    if (HAS_LAPTOP.has(name)) return tick(seconds, 240) % 2 ? 'bob' : 'look-down'
    return 'look-down-right'
}

const bubbleOf = (name: Person, work: Work): Bubble | undefined => {
    if (name === 'ops') return work.active && work.progress > 0.36 ? 'bug' : undefined
    return work.done ? DONE_BUBBLE[name] : undefined
}

export interface Scene {
    step: CrewStep
    /** the time in the work of the step: it stops at the end */
    seconds: number
    /** a time that does not stop: the people blink and look around after the work */
    alive: number
    /** where the mouse is, in art pixels, or null when it is not on the drawing */
    mouseX: number | null
    /** half of the width of each name label, in art pixels: the bubble starts after it */
    labelHalf: number[]
}

/** draws one moment of a step */
export function drawStep(g: G, art: CanvasImageSource, scene: Scene) {
    const { step, seconds, alive, mouseX, labelHalf } = scene
    const crew = STEP_CREW[step]
    const { works, card } = workAt(step, seconds)
    g.clearRect(0, 0, STAGE_W, STAGE_H)

    crew.forEach(({ name, x }, i) => {
        const work = works[i]
        const waves = mouseX !== null && mouseX > x && mouseX < x + FACE
        if (name === 'reviewer' && !waves) {
            drawReviewer(g, art, x, alive, work)
        } else {
            const face = FACES.indexOf(faceOf(name, work, alive, waves))
            const row = PEOPLE.indexOf(name) * FACE
            g.drawImage(art, face * FACE, row, FACE, FACE, x, FACE_Y, FACE, FACE)
            // the hand that waves puts the magnifier down
            if (name === 'reviewer') drawMagnifier(g, x + 26, STAGE_H - 21)
            TOOL[name]?.(g, x, alive, work)
        }

        const bubble = bubbleOf(name, work)
        if (!bubble) return
        const from = BUBBLES.indexOf(bubble) * 28
        const left = Math.round(x + HEAD_X + labelHalf[i] + 4)
        g.drawImage(art, from, PEOPLE.length * FACE, 28, 27, left, FACE_Y - 26, 28, 27)
    })

    if (card !== null) {
        const [from, to] = [crew[0].x + 50, crew[1].x - 4]
        drawCard(g, from + (to - from) * card, STAGE_H - 14 - Math.sin(card * Math.PI) * 20)
    }
}
