import React from 'react'

import {
    MenuGroups,
    SESSION_MENU_WIDTH,
    sessionMenuPanelClass,
    useMenuKeys,
    type MenuRowSpec,
} from '@/features/sessions/components/SessionMenu'
import { cssRect, toCssPx, viewportSize } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

/** where a menu opens, in CSS px inside its host (the nearest positioned box) */
export interface EditorMenuPoint {
    left: number
    top?: number
    bottom?: number
}

// about the height of a five-row menu: nearer the bottom than this, it opens upward
const MENU_ROOM = 200

/** a menu at the pointer (or under a button), kept inside the window */
export const menuPointAt = (host: Element, clientX: number, clientY: number): EditorMenuPoint => {
    const box = cssRect(host)
    const viewport = viewportSize()
    const x = Math.max(8, Math.min(toCssPx(clientX), viewport.width - SESSION_MENU_WIDTH - 8))
    const y = toCssPx(clientY)
    const up = viewport.height - y < MENU_ROOM && y > MENU_ROOM
    return {
        left: x - box.left,
        ...(up ? { bottom: box.bottom - y } : { top: y - box.top }),
    }
}

/**
 * the right-click and ⋯ menu of the Explorer and the tabs: the rows of the session menus,
 * closed by a click outside, Esc or a row. A row closes the menu, then runs
 */
export const EditorMenu: React.FC<{
    label: string
    point: EditorMenuPoint
    groups: MenuRowSpec[][]
    onClose: () => void
    /** the element focus goes back to on Esc */
    returnFocusRef: React.RefObject<HTMLElement | null>
}> = ({ label, point, groups, onClose, returnFocusRef }) => {
    const menuRef = React.useRef<HTMLDivElement | null>(null)

    React.useEffect(() => {
        const onDown = (event: MouseEvent) => {
            if (!menuRef.current?.contains(event.target as Node)) onClose()
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
    }, [onClose])
    useMenuKeys(true, menuRef, returnFocusRef, onClose)

    return (
        <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            style={point}
            className={cn('absolute', sessionMenuPanelClass, 'z-40')}
            onContextMenu={(event) => event.preventDefault()}
        >
            <MenuGroups
                groups={groups.map((group) =>
                    group.map((row) => ({
                        ...row,
                        onClick: (event?: React.MouseEvent) => {
                            onClose()
                            row.onClick(event)
                        },
                    }))
                )}
            />
        </div>
    )
}
