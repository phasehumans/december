import { Check } from 'lucide-react'
import React from 'react'

import {
    MenuGroups,
    menuIconClass,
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

/** wide enough for "Open on GitHub" with "Not pushed" after it */
export const EDITOR_MENU_WIDTH = 246

// about the height of a seven-row menu: nearer the bottom than this, it opens upward
const MENU_ROOM = 230

/** a menu at the pointer (or under a button), kept inside the window */
export const menuPointAt = (host: Element, clientX: number, clientY: number): EditorMenuPoint => {
    const box = cssRect(host)
    const viewport = viewportSize()
    const x = Math.max(8, Math.min(toCssPx(clientX), viewport.width - EDITOR_MENU_WIDTH - 8))
    const y = toCssPx(clientY)
    const up = viewport.height - y < MENU_ROOM && y > MENU_ROOM
    return {
        left: x - box.left,
        ...(up ? { bottom: box.bottom - y } : { top: y - box.top }),
    }
}

/** review R8: the row that copies the path. It keeps the menu open and says "Path copied" */
export const COPY_PATH_ROW = 'copy-path'
/** how long "Path copied" shows, as in the Changes menu */
const COPIED_MS = 1500

/**
 * the right-click and ⋯ menu of the Explorer and the tabs: the rows of the session menus,
 * closed by a click outside, Esc or a row. A row closes the menu, then runs. Copy path
 * stays: its row turns to "Path copied" (review R8)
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
    const [isPathCopied, setIsPathCopied] = React.useState(false)
    const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
        },
        []
    )
    const copyPath = (row: MenuRowSpec, event?: React.MouseEvent) => {
        // the row's action answers false when the browser refused the copy
        void Promise.resolve(row.onClick(event) as unknown).then((ok) => {
            if (ok === false) return
            setIsPathCopied(true)
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
            copiedTimer.current = setTimeout(() => setIsPathCopied(false), COPIED_MS)
        })
    }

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
            style={{ ...point, width: EDITOR_MENU_WIDTH }}
            className={cn('absolute', sessionMenuPanelClass, 'z-40')}
            onContextMenu={(event) => event.preventDefault()}
        >
            <MenuGroups
                groups={groups.map((group) =>
                    group.map((row) =>
                        row.id === COPY_PATH_ROW
                            ? {
                                  ...row,
                                  ...(isPathCopied && {
                                      label: 'Path copied',
                                      icon: (
                                          <Check className={cn(menuIconClass, 'text-[#EDEDED]')} />
                                      ),
                                  }),
                                  onClick: (event?: React.MouseEvent) => copyPath(row, event),
                              }
                            : {
                                  ...row,
                                  onClick: (event?: React.MouseEvent) => {
                                      onClose()
                                      row.onClick(event)
                                  },
                              }
                    )
                )}
            />
        </div>
    )
}

/**
 * the right-click menu of a list of files: `hostRef` goes on the box the menu sits in, and
 * `openMenu` on each row
 */
export const useFileRowMenu = (data: {
    rowsOf: (path: string, isFolder: boolean) => MenuRowSpec[]
    returnFocusRef: React.RefObject<HTMLElement | null>
}) => {
    const { rowsOf, returnFocusRef } = data
    const hostRef = React.useRef<HTMLDivElement | null>(null)
    const [target, setTarget] = React.useState<{
        path: string
        isFolder: boolean
        point: EditorMenuPoint
    } | null>(null)
    const close = React.useCallback(() => setTarget(null), [])
    const openMenu = (event: React.MouseEvent, path: string, isFolder = false) => {
        event.preventDefault()
        if (!hostRef.current) return
        setTarget({
            path,
            isFolder,
            point: menuPointAt(hostRef.current, event.clientX, event.clientY),
        })
    }
    const menu = target && (
        <EditorMenu
            // another file is another menu: "Path copied" was about the last one
            key={target.path}
            label={target.path.slice(target.path.lastIndexOf('/') + 1)}
            point={target.point}
            groups={[rowsOf(target.path, target.isFolder)]}
            onClose={close}
            returnFocusRef={returnFocusRef}
        />
    )
    return { hostRef, openMenu, menu }
}
