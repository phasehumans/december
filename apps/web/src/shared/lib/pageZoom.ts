/**
 * The zoom that index.css puts on the page on wide screens (html { zoom: var(--zoom) }), as the
 * browser applies it: 1 on phones and laptops, and 1 in a browser that does not zoom the page.
 *
 * Measured values (getBoundingClientRect, window.innerWidth/innerHeight, mouse clientX/clientY)
 * are screen pixels, but a left, top, width or max height written into a style inside the zoomed
 * page is multiplied by the zoom. Code that places menus from measured values reads them through
 * cssRect, viewportSize and toCssPx, so all its numbers (and its fixed sizes, like a 230px menu)
 * are CSS pixels.
 */
export const pageZoom = (): number => {
    if (typeof document === 'undefined') return 1
    const root = document.documentElement
    if (!root.offsetWidth) return 1
    const zoom = root.getBoundingClientRect().width / root.offsetWidth
    return Number.isFinite(zoom) && zoom > 0 ? Math.round(zoom * 1000) / 1000 : 1
}

/** A measured screen-pixel value (a rect edge, clientX, innerHeight) in CSS pixels. */
export const toCssPx = (screenPx: number): number => screenPx / pageZoom()

export interface CssRect {
    top: number
    left: number
    right: number
    bottom: number
    width: number
    height: number
}

/** getBoundingClientRect in CSS pixels. */
export const cssRect = (element: Element): CssRect => {
    const rect = element.getBoundingClientRect()
    const zoom = pageZoom()
    return {
        top: rect.top / zoom,
        left: rect.left / zoom,
        right: rect.right / zoom,
        bottom: rect.bottom / zoom,
        width: rect.width / zoom,
        height: rect.height / zoom,
    }
}

/** window.innerWidth and window.innerHeight in CSS pixels. */
export const viewportSize = (): { width: number; height: number } => {
    const zoom = pageZoom()
    return { width: window.innerWidth / zoom, height: window.innerHeight / zoom }
}
