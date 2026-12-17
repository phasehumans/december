// one timer and one mouse listener for all faces on the page. both stop when no face is left.

const TICK_MS = 90
/** they look away again when the mouse rests this long */
const LOOK_MS = 4000

const faces = new Set<(now: number) => void>()
let timer = 0
let mouse: { x: number; y: number; at: number } | null = null

const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') mouse = { x: e.clientX, y: e.clientY, at: performance.now() }
}
const onLeave = () => {
    mouse = null
}

export function onFaceTick(face: (now: number) => void): () => void {
    if (!faces.size) {
        window.addEventListener('pointermove', onMove, { passive: true })
        document.documentElement.addEventListener('mouseleave', onLeave)
        timer = window.setInterval(() => {
            if (document.hidden) return
            const now = performance.now()
            faces.forEach((each) => each(now))
        }, TICK_MS)
    }
    faces.add(face)
    return () => {
        faces.delete(face)
        if (faces.size) return
        window.clearInterval(timer)
        window.removeEventListener('pointermove', onMove)
        document.documentElement.removeEventListener('mouseleave', onLeave)
        mouse = null
    }
}

/** where the mouse is from this face. fresh: it moved a short time ago. null: no mouse */
export function mouseFrom(el: HTMLElement, now: number) {
    if (!mouse) return null
    const box = el.getBoundingClientRect()
    const x = (mouse.x - box.left) / box.width - 0.5
    const y = (mouse.y - box.top) / box.height - 0.5
    const side = (v: number, near: number) => (Math.abs(v) < near ? 0 : Math.sign(v))
    return {
        // the faces stand close together, so only the middle of the picture is the person
        hover: Math.abs(x) < 0.35 && y > -0.45 && y < 0.5,
        fresh: now - mouse.at < LOOK_MS,
        look: { x: side(x, 0.4), y: side(y, 0.4) },
    }
}
