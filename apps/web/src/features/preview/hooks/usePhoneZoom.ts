import React from 'react'

/**
 * The phone's zoom of the Computer's screen (MB2-B, MB4-B).
 *
 * What noVNC 1.7.0 does with a touch (read in node_modules/@novnc/novnc/core):
 *
 * - A point of the page becomes a point of the screen in two steps. `clientToElement`
 *   (util/element.js) takes the canvas's `getBoundingClientRect()` from the touch, so the
 *   result is in the pixels the canvas has ON THE PAGE, after every transform of its
 *   ancestors. `Display.absX / absY` (display.js) then divide by `Display._scale` alone.
 * - `Display._scale` is set by `autoscale` from the container's `getBoundingClientRect()`
 *   (`RFB._screenSize`), and only when noVNC's ResizeObserver sees the container's LAYOUT
 *   change, when the remote screen changes size, or when `scaleViewport` is set. A transform
 *   is no layout change, so noVNC does not follow one: a `translate` of an ancestor is fine,
 *   but a `scale(2)` put on later leaves `_scale` as it was and a touch lands at twice its
 *   distance from the canvas's corner. When `autoscale` does run under a transform (the
 *   stream opens again while zoomed) it sizes the canvas for the transformed box: twice too
 *   large under `scale(2)`, and for a box with its sides swapped under `rotate(90deg)`. The
 *   picture is then the wrong size in its box, and a click is still in the wrong place.
 * - `GestureHandler` (input/gesturehandler.js) listens on the canvas for every touch, also in
 *   view-only mode, and calls `stopPropagation()` and `preventDefault()` on each one. A React
 *   `onTouchStart` of an ancestor (it listens in the bubble phase) is never called for a touch
 *   on the canvas, and the browser never scrolls or zooms from one.
 *
 * What the tab does with that:
 *
 * - Watching (the agent has the screen): the zoom is a CSS transform, as before. Its handlers
 *   are capture handlers, so they run before noVNC stops the touch. noVNC sends nothing in
 *   view-only mode, so a wrong point harms nothing; and the canvas fills its box by CSS
 *   there (PHONE_WATCH_CANVAS_CLASS in DesktopWorkspace), whatever size noVNC gave it.
 * - The user has the screen: NO transform. The screen's box itself grows inside the stage,
 *   which scrolls (`useControlZoom`); noVNC's ResizeObserver rescales its canvas, as it does
 *   when the tab changes size, and its own scale stays the only one. When the user takes
 *   the screen noVNC measures once more (`refit`), with every transform gone. Every touch
 *   belongs to
 *   noVNC there (tap = click, drag = drag, two fingers = scroll, long press = right click,
 *   pinch = ctrl + scroll), so the view moves with the edge arrows, not with two fingers.
 * - The turned view (MB3-C) is a CSS rotation: it only watches.
 */

/** the numbers of the phone's zoom. An object so tests can change them */
export const phoneZoom = {
    max: 4,
    /** MB2-B: a double tap zooms this much */
    doubleTap: 2.5,
    /** MB4-B: the zoom while the user has the screen */
    control: 2,
    /** two taps this close in time and place are a double tap */
    doubleTapMs: 300,
    doubleTapPx: 30,
    /** a finger that moved less than this tapped */
    tapPx: 10,
    /** MB4-B: a touch older than this is not where the user looks any more */
    lastTouchMs: 10_000,
}

interface Point {
    x: number
    y: number
}

interface Size {
    width: number
    height: number
}

/** `translate(x, y) scale(scale)` from the box's top left corner */
export interface ZoomView {
    scale: number
    x: number
    y: number
}

const NONE: ZoomView = { scale: 1, x: 0, y: 0 }

/** the view kept inside the picture's edges, and between 1x and the largest zoom */
export const clampZoomView = (view: ZoomView, box: Size): ZoomView => {
    const scale = Math.min(phoneZoom.max, Math.max(1, view.scale))
    if (scale <= 1) return NONE
    const limit = (value: number, size: number) => Math.min(0, Math.max(size * (1 - scale), value))
    return { scale, x: limit(view.x, box.width), y: limit(view.y, box.height) }
}

/** the view with `point` (in the box's own pixels) in the middle, as far as the edges allow */
export const centreZoomOn = (point: Point, scale: number, box: Size): ZoomView =>
    clampZoomView(
        { scale, x: box.width / 2 - point.x * scale, y: box.height / 2 - point.y * scale },
        box
    )

/** the point of the picture that shows at `local` (a place in the box as it is on screen) */
const pointUnder = (view: ZoomView, local: Point): Point => ({
    x: (local.x - view.x) / view.scale,
    y: (local.y - view.y) / view.scale,
})

/**
 * a touch as a place in the frame's own box. In the turned view (MB3-C, `rotate(90deg)`) the
 * box's x runs down the page and its y runs to the left
 */
const localPoint = (touch: React.Touch, element: HTMLElement, rotated: boolean): Point => {
    const rect = element.getBoundingClientRect()
    return rotated
        ? { x: touch.clientY - rect.top, y: rect.right - touch.clientX }
        : { x: touch.clientX - rect.left, y: touch.clientY - rect.top }
}

type Gesture =
    | {
          kind: 'one'
          start: Point
          last: Point
          startedAt: number
          view: ZoomView
          moved: boolean
          canTap: boolean
      }
    | { kind: 'pinch'; distance: number; anchor: Point; view: ZoomView }

/**
 * MB2-B: the zoom of a screen the phone watches. Pinch (DT13-A), one finger moves a zoomed
 * view, a double tap zooms 2.5x on its spot and back. While zoomed the view follows
 * `followPoint` (the agent's pointer, in the box's pixels) until the user moves it
 */
export const usePhoneZoom = ({
    enabled,
    box,
    rotated = false,
    followPoint,
    canFollow,
}: {
    enabled: boolean
    /** the frame's size with no zoom */
    box: Size
    rotated?: boolean
    followPoint: Point | null
    /** the live screen shows and the agent has it */
    canFollow: boolean
}) => {
    const [view, setView] = React.useState<ZoomView>(NONE)
    const [isFollowing, setIsFollowing] = React.useState(true)
    // a move the tab makes (a double tap, the follow) glides; a finger's move does not
    const [isGliding, setIsGliding] = React.useState(false)
    const viewRef = React.useRef(view)
    const boxRef = React.useRef(box)
    const gestureRef = React.useRef<Gesture | null>(null)
    const tapRef = React.useRef<{ at: number; point: Point } | null>(null)
    // where the user last touched the picture, as a part of the box (0..1)
    const lastTouchRef = React.useRef<{ at: number; point: Point } | null>(null)

    const apply = React.useCallback((next: ZoomView, glide: boolean) => {
        viewRef.current = next
        setView(next)
        setIsGliding(glide)
        // the next zoom follows again
        if (next.scale <= 1) setIsFollowing(true)
    }, [])

    const { width, height } = box
    React.useEffect(() => {
        const before = boxRef.current
        boxRef.current = { width, height }
        // a box of another size (the phone turned): the zoom starts again
        if (before.width !== width || before.height !== height) apply(NONE, false)
    }, [width, height, apply])

    React.useEffect(() => {
        if (enabled) return
        // MB4-B: the user's zoom starts where this one looked
        const current = viewRef.current
        const size = boxRef.current
        if (current.scale > 1 && size.width > 0 && size.height > 0) {
            const middle = pointUnder(current, { x: size.width / 2, y: size.height / 2 })
            lastTouchRef.current = {
                at: Date.now(),
                point: { x: middle.x / size.width, y: middle.y / size.height },
            }
        }
        gestureRef.current = null
        tapRef.current = null
        apply(NONE, false)
    }, [enabled, apply])

    // MB2-B: the agent's pointer moved: it goes to the middle of a zoomed view
    const followX = followPoint?.x ?? null
    const followY = followPoint?.y ?? null
    React.useEffect(() => {
        if (!enabled || !canFollow || !isFollowing || followX === null || followY === null) return
        const current = viewRef.current
        if (current.scale <= 1) return
        apply(centreZoomOn({ x: followX, y: followY }, current.scale, boxRef.current), true)
    }, [enabled, canFollow, isFollowing, followX, followY, apply])

    const onTouchStartCapture = (event: React.TouchEvent<HTMLElement>) => {
        const [a, b] = [event.touches[0], event.touches[1]]
        if (!a) return
        const element = event.currentTarget
        const at = localPoint(a, element, rotated)
        const current = viewRef.current
        setIsGliding(false)
        if (b) {
            const other = localPoint(b, element, rotated)
            gestureRef.current = {
                kind: 'pinch',
                distance: Math.hypot(at.x - other.x, at.y - other.y),
                anchor: pointUnder(current, { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 }),
                view: current,
            }
            tapRef.current = null
            return
        }
        const now = Date.now()
        const size = boxRef.current
        if (size.width > 0 && size.height > 0) {
            const point = pointUnder(current, at)
            lastTouchRef.current = {
                at: now,
                point: { x: point.x / size.width, y: point.y / size.height },
            }
        }
        gestureRef.current = {
            kind: 'one',
            start: at,
            last: at,
            startedAt: now,
            view: current,
            moved: false,
            canTap: true,
        }
    }

    const onTouchMoveCapture = (event: React.TouchEvent<HTMLElement>) => {
        const gesture = gestureRef.current
        const [a, b] = [event.touches[0], event.touches[1]]
        if (!gesture || !a) return
        const element = event.currentTarget
        const at = localPoint(a, element, rotated)
        if (gesture.kind === 'pinch') {
            if (!b || gesture.distance <= 0) return
            const other = localPoint(b, element, rotated)
            const scale = Math.min(
                phoneZoom.max,
                Math.max(
                    1,
                    gesture.view.scale *
                        (Math.hypot(at.x - other.x, at.y - other.y) / gesture.distance)
                )
            )
            if (scale <= 1.02) {
                apply(NONE, false)
                return
            }
            // the spot between the fingers stays between them
            apply(
                clampZoomView(
                    {
                        scale,
                        x: (at.x + other.x) / 2 - gesture.anchor.x * scale,
                        y: (at.y + other.y) / 2 - gesture.anchor.y * scale,
                    },
                    boxRef.current
                ),
                false
            )
            return
        }
        gesture.last = at
        const dx = at.x - gesture.start.x
        const dy = at.y - gesture.start.y
        if (!gesture.moved && Math.hypot(dx, dy) < phoneZoom.tapPx) return
        gesture.moved = true
        if (gesture.view.scale <= 1) return
        // a drag of the user's own ends the follow
        setIsFollowing(false)
        apply(
            clampZoomView(
                { scale: gesture.view.scale, x: gesture.view.x + dx, y: gesture.view.y + dy },
                boxRef.current
            ),
            false
        )
    }

    const onTouchEndCapture = (event: React.TouchEvent<HTMLElement>) => {
        const gesture = gestureRef.current
        const rest = event.touches[0]
        if (rest) {
            // one finger of a pinch stays down: it moves the view from where it is now
            const at = localPoint(rest, event.currentTarget, rotated)
            gestureRef.current = {
                kind: 'one',
                start: at,
                last: at,
                startedAt: 0,
                view: viewRef.current,
                moved: false,
                canTap: false,
            }
            return
        }
        gestureRef.current = null
        if (!gesture || gesture.kind !== 'one' || gesture.moved || !gesture.canTap) return
        const now = Date.now()
        // a long press is not a tap
        if (now - gesture.startedAt > phoneZoom.doubleTapMs) return
        const before = tapRef.current
        const isDouble =
            before !== null &&
            now - before.at <= phoneZoom.doubleTapMs &&
            Math.hypot(before.point.x - gesture.last.x, before.point.y - gesture.last.y) <=
                phoneZoom.doubleTapPx
        if (!isDouble) {
            tapRef.current = { at: now, point: gesture.last }
            return
        }
        tapRef.current = null
        const current = viewRef.current
        apply(
            current.scale > 1
                ? NONE
                : centreZoomOn(
                      pointUnder(current, gesture.last),
                      phoneZoom.doubleTap,
                      boxRef.current
                  ),
            true
        )
    }

    /**
     * MB4-B: where the user looks, as a part of the box (0..1): the middle of a zoomed view,
     * else a touch of the last 10 s; null: nowhere known (the middle)
     */
    const focusPoint = React.useCallback((): Point | null => {
        const size = boxRef.current
        const current = viewRef.current
        if (current.scale > 1 && size.width > 0 && size.height > 0) {
            const middle = pointUnder(current, { x: size.width / 2, y: size.height / 2 })
            return { x: middle.x / size.width, y: middle.y / size.height }
        }
        const touch = lastTouchRef.current
        return touch && Date.now() - touch.at <= phoneZoom.lastTouchMs ? touch.point : null
    }, [])

    const follow = React.useCallback(() => setIsFollowing(true), [])
    const reset = React.useCallback(() => apply(NONE, false), [apply])

    const style: React.CSSProperties | undefined = enabled
        ? {
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              transformOrigin: '0 0',
          }
        : undefined

    return {
        scale: view.scale,
        isZoomed: view.scale > 1,
        isFollowing,
        isGliding,
        follow,
        reset,
        focusPoint,
        style,
        handlers: enabled
            ? {
                  onTouchStartCapture,
                  onTouchMoveCapture,
                  onTouchEndCapture,
                  onTouchCancelCapture: onTouchEndCapture,
              }
            : {},
    }
}

/**
 * MB4-B: the zoom while the user has the screen on a phone, with NO transform (see the top of
 * this file): the box is `scale` times the fitted one and the stage scrolls. It starts at 2x
 * with `focus()` (where the user looked) in the middle; `toggle` shows the whole screen again
 */
export const useControlZoom = ({
    active,
    stage,
    view,
    base,
    focus,
}: {
    active: boolean
    /** the scrolling box around the frame, and its size */
    stage: HTMLElement | null
    view: Size
    /** the frame's size with no zoom */
    base: Size
    focus: () => Point | null
}) => {
    const [scale, setScale] = React.useState(1)
    // the part of the box (0..1) that goes to the middle once the larger box is on the page
    const centreRef = React.useRef<Point | null>(null)

    React.useEffect(() => {
        if (!active) {
            centreRef.current = null
            setScale(1)
            return
        }
        centreRef.current = focus() ?? { x: 0.5, y: 0.5 }
        setScale(phoneZoom.control)
    }, [active, focus])

    const width = Math.round(base.width * scale)
    const height = Math.round(base.height * scale)
    React.useLayoutEffect(() => {
        const centre = centreRef.current
        if (!stage || !centre || scale <= 1 || width <= 0 || height <= 0) return
        centreRef.current = null
        stage.scrollLeft = Math.max(0, Math.round(centre.x * width - view.width / 2))
        stage.scrollTop = Math.max(0, Math.round(centre.y * height - view.height / 2))
    }, [stage, scale, width, height, view.width, view.height])

    const toggle = React.useCallback(() => {
        if (scale > 1) {
            setScale(1)
            return
        }
        centreRef.current = { x: 0.5, y: 0.5 }
        setScale(phoneZoom.control)
    }, [scale])

    return { scale, isZoomed: scale > 1, box: { width, height }, toggle }
}

/** MB3-B: how long the sideways bar stays with no touch. An object so tests can shorten it */
export const phoneBar = { hideMs: 3_000 }

/**
 * MB3-B: like a video player's bar: hidden after 3 s with no touch, back on the next one
 * (`show`). Never hidden while `held` (its list or menu is open)
 */
export const useAutoHide = (active: boolean, held: boolean) => {
    const [touches, setTouches] = React.useState(0)
    const [isHidden, setIsHidden] = React.useState(false)
    React.useEffect(() => {
        setIsHidden(false)
        if (!active || held) return
        const timer = setTimeout(() => setIsHidden(true), phoneBar.hideMs)
        return () => clearTimeout(timer)
    }, [active, held, touches])
    const show = React.useCallback(() => setTouches((count) => count + 1), [])
    return { isHidden: active && !held && isHidden, show }
}
