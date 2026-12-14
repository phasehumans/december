import React from 'react'

const MAX_ZOOM = 4

interface Zoom {
    scale: number
    x: number
    y: number
}

const NONE: Zoom = { scale: 1, x: 0, y: 0 }

const distance = (a: React.Touch, b: React.Touch) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)

/**
 * DT13-A: pinch to zoom the watched screen on a phone, one finger moves it while zoomed.
 * The Computer tab now uses usePhoneZoom (MB2-B: the same pinch, with a double tap, the
 * follow and capture handlers); nothing shows a screen with this one any more.
 */
export const usePinchZoom = (enabled: boolean) => {
    const [zoom, setZoom] = React.useState<Zoom>(NONE)
    const startRef = React.useRef<{
        distance: number
        zoom: Zoom
        x: number
        y: number
    } | null>(null)

    React.useEffect(() => {
        if (!enabled) setZoom(NONE)
    }, [enabled])

    const onTouchStart = (event: React.TouchEvent) => {
        const [a, b] = [event.touches[0], event.touches[1]]
        if (!a) return
        startRef.current = {
            distance: a && b ? distance(a, b) : 0,
            zoom,
            x: a.clientX,
            y: a.clientY,
        }
    }

    const onTouchMove = (event: React.TouchEvent) => {
        const start = startRef.current
        const [a, b] = [event.touches[0], event.touches[1]]
        if (!start || !a) return
        if (b && start.distance > 0) {
            const scale = Math.min(
                MAX_ZOOM,
                Math.max(1, start.zoom.scale * (distance(a, b) / start.distance))
            )
            setZoom(scale <= 1.02 ? NONE : { ...start.zoom, scale })
            return
        }
        if (start.zoom.scale > 1) {
            setZoom({
                scale: start.zoom.scale,
                x: start.zoom.x + (a.clientX - start.x),
                y: start.zoom.y + (a.clientY - start.y),
            })
        }
    }

    const onTouchEnd = () => {
        startRef.current = null
    }

    return {
        isZoomed: zoom.scale > 1,
        style:
            zoom.scale > 1
                ? {
                      transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
                      transformOrigin: 'center center',
                  }
                : undefined,
        handlers: enabled ? { onTouchStart, onTouchMove, onTouchEnd } : {},
        reset: () => setZoom(NONE),
    }
}

const LANDSCAPE_PHONE = '(pointer: coarse) and (orientation: landscape) and (max-height: 500px)'

/** DT13-A: a phone turned sideways shows the screen full screen */
export const useIsLandscapePhone = () => {
    const read = () =>
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia(LANDSCAPE_PHONE).matches
    const [isLandscape, setIsLandscape] = React.useState(read)
    React.useEffect(() => {
        if (typeof window.matchMedia !== 'function') return
        const media = window.matchMedia(LANDSCAPE_PHONE)
        const onChange = () => setIsLandscape(media.matches)
        onChange()
        media.addEventListener('change', onChange)
        return () => media.removeEventListener('change', onChange)
    }, [])
    return isLandscape
}
