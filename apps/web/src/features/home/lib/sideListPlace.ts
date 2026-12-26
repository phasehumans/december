import { cssRect, viewportSize } from '@/shared/lib/pageZoom'

/** edges in CSS pixels, from the top left corner of the window */
export interface PlaceBox {
    top: number
    left: number
    right: number
    bottom: number
}

export const SIDE_WIDTH = 230
export const SIDE_MAX_HEIGHT = 300
export const SIDE_MIN_HEIGHT = 140
/** the space between the menu and a side list that opens under or over it */
export const SIDE_GAP = 6
/** the space kept between a side list and the edge of its box */
export const EDGE_GAP = 12
/** how far right of the menu's left edge a list under or over the menu starts */
const STACK_INSET = 24

/**
 * The part of the window where a list of this menu can show: the window, cut by each parent
 * that hides what goes past its edge (the chat column of a session is one). A list that goes
 * past this box is cut, or makes the page behind it scroll.
 */
export const visibleBox = (element: HTMLElement): PlaceBox => {
    const view = viewportSize()
    const box: PlaceBox = { top: 0, left: 0, right: view.width, bottom: view.height }
    for (
        let node = element.parentElement;
        node && node !== document.body;
        node = node.parentElement
    ) {
        const style = window.getComputedStyle(node)
        const clipsX = !!style.overflowX && style.overflowX !== 'visible'
        const clipsY = !!style.overflowY && style.overflowY !== 'visible'
        if (!clipsX && !clipsY) continue
        const rect = cssRect(node)
        // a parent with no size is not laid out (a test page): it cuts nothing
        if (rect.width <= 0 || rect.height <= 0) continue
        if (clipsX) {
            box.left = Math.max(box.left, rect.left)
            box.right = Math.min(box.right, rect.right)
        }
        if (clipsY) {
            box.top = Math.max(box.top, rect.top)
            box.bottom = Math.min(box.bottom, rect.bottom)
        }
    }
    return box
}

/** true when a list beside the menu would pass the right edge of the box */
export const needsStack = (menuRight: number, box: PlaceBox): boolean =>
    menuRight + SIDE_WIDTH + 14 > box.right

export interface StackPlace {
    /** the list opens over the menu, not under it */
    isAbove: boolean
    maxHeight: number
    /** the left edge of the list, from the left edge of the menu */
    left: number
}

/**
 * Where a side list goes when there is no room beside the menu. It opens under the menu.
 * When the room under the menu is too small for a short list, it opens over the menu and
 * grows up over the page. It never covers the rows of the menu, and it stays inside the box:
 * its height is the room that is there, so no row is cut by an edge.
 */
export const placeStack = (
    menu: { top: number; bottom: number; left: number },
    box: PlaceBox
): StackPlace => {
    const roomBelow = box.bottom - EDGE_GAP - (menu.bottom + SIDE_GAP)
    const roomAbove = menu.top - SIDE_GAP - (box.top + EDGE_GAP)
    const isAbove = roomBelow < SIDE_MIN_HEIGHT && roomAbove > roomBelow
    const room = isAbove ? roomAbove : roomBelow
    const maxLeft = box.right - EDGE_GAP - SIDE_WIDTH - menu.left
    const minLeft = box.left + EDGE_GAP - menu.left
    return {
        isAbove,
        maxHeight: Math.max(0, Math.min(SIDE_MAX_HEIGHT, room)),
        left: Math.max(minLeft, Math.min(STACK_INSET, maxLeft)),
    }
}
