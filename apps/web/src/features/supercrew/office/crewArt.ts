// the Super Crew people in fine pixels: one picture with all of them, and where each one is in it.
// the picture is made by apps/web/scripts/crew-art/build.mjs, so keep the places here the same.
// the office shows them whole (drawBody); cards and rows show their faces (drawFace, drawHead).

import atlasUrl from '../../../../assets/crew-atlas.webp'

export type CrewRole = 'plan' | 'backend' | 'frontend' | 'review' | 'test' | 'ops' | 'security'
export type Dir = 'up' | 'down' | 'left' | 'right'
export type Icon = 'lock' | 'check' | 'bug' | 'cup' | 'idea' | 'heart' | 'zz'

export const CREW_ROLES: CrewRole[] = [
    'plan',
    'backend',
    'frontend',
    'review',
    'test',
    'ops',
    'security',
]

/** the faces of one person, in the order of the picture */
export const FACE_TILES = [
    'rest',
    'blink',
    'smile',
    'bob',
    'bob-blink',
    'bob-smile',
    'bob-left',
    'bob-right',
    'look-up-left',
    'look-up',
    'look-up-right',
    'look-left',
    'look-right',
    'look-down-left',
    'look-down',
    'look-down-right',
    'wave-1',
    'wave-2',
    'no-hands',
    'no-hands-blink',
] as const
export type FaceTile = (typeof FACE_TILES)[number]

const ICONS: Icon[] = ['lock', 'check', 'bug', 'cup', 'idea', 'heart', 'zz']

export const FACE_SIZE = 68
export const HEAD_SIZE = 48
const BODY_W = 40
const BODY_H = 60
const BODIES_Y = 476
const THINGS_X = 600
const DOGS_Y = 510

/** hands on a keyboard: the light side and the dark side */
export const HANDS: Record<CrewRole, [light: string, dark: string]> = {
    plan: ['#f5c9a2', '#b97955'],
    backend: ['#98633f', '#54311b'],
    frontend: ['#fbd5b8', '#c5805f'],
    review: ['#cb9368', '#7d4e30'],
    test: ['#e9b48a', '#a1683f'],
    ops: ['#e4b189', '#97633f'],
    security: ['#7b4b32', '#402315'],
}

let atlas: HTMLImageElement | null = null
let ready = false
const waiting = new Set<() => void>()

/** calls back when the picture is there (at once when it already is). returns a stop function */
export function onCrewArt(callback: () => void): () => void {
    if (ready) {
        callback()
        return () => undefined
    }
    waiting.add(callback)
    loadCrewArt()
    return () => waiting.delete(callback)
}

/** starts loading the picture early, before any face is on screen. safe to call many times */
export function loadCrewArt(): void {
    if (ready || atlas || typeof Image === 'undefined') return
    atlas = new Image()
    atlas.fetchPriority = 'high'
    atlas.onload = () => {
        ready = true
        waiting.forEach((done) => done())
        waiting.clear()
    }
    // without the picture the rest of the page still works. the next caller tries again
    atlas.onerror = () => {
        atlas = null
    }
    atlas.src = atlasUrl
}

const cut = (
    g: CanvasRenderingContext2D,
    [sx, sy, w, h]: [number, number, number, number],
    x: number,
    y: number
) => {
    if (atlas && ready) g.drawImage(atlas, sx, sy, w, h, x, y, w, h)
}

export function drawFace(g: CanvasRenderingContext2D, role: CrewRole, tile: FaceTile) {
    g.clearRect(0, 0, FACE_SIZE, FACE_SIZE)
    const x = FACE_TILES.indexOf(tile) * FACE_SIZE
    cut(g, [x, CREW_ROLES.indexOf(role) * FACE_SIZE, FACE_SIZE, FACE_SIZE], 0, 0)
}

/** only the head, cut out of the face, for rows */
export function drawHead(g: CanvasRenderingContext2D, role: CrewRole) {
    g.clearRect(0, 0, HEAD_SIZE, HEAD_SIZE)
    cut(g, [10, CREW_ROLES.indexOf(role) * FACE_SIZE + 2, HEAD_SIZE, HEAD_SIZE], 0, 0)
}

/** the whole person. step: 0 to 3 of a walk, 0 is standing. x, y: the top left corner */
export function drawBody(
    g: CanvasRenderingContext2D,
    role: CrewRole,
    pose: { dir: Dir; step: number; blink: boolean },
    x: number,
    y: number
) {
    const { dir, step, blink } = pose
    const first = { down: 0, right: 5, left: 5, up: 10 }[dir]
    const tile = first + (blink && step === 0 && dir !== 'up' ? 4 : step)
    const from: [number, number, number, number] = [
        tile * BODY_W,
        BODIES_Y + CREW_ROLES.indexOf(role) * BODY_H,
        BODY_W,
        BODY_H,
    ]
    if (dir !== 'left') {
        cut(g, from, x, y)
        return
    }
    g.save()
    g.translate(x + BODY_W, y)
    g.scale(-1, 1)
    cut(g, from, 0, 0)
    g.restore()
}

export const drawBubble = (g: CanvasRenderingContext2D, icon: Icon, x: number, y: number) =>
    cut(g, [THINGS_X + ICONS.indexOf(icon) * 28, BODIES_Y, 28, 27], x, y)

/** breath: 0 or 1 */
export const drawDog = (g: CanvasRenderingContext2D, breath: number, x: number, y: number) =>
    cut(g, [THINGS_X + breath * 52, DOGS_Y, 52, 30], x, y)
