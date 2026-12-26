import {
    Check,
    Download,
    Link2,
    MessageSquare,
    Monitor,
    MoreHorizontal,
    Trash2,
} from 'lucide-react'
import React from 'react'

import {
    MenuGroups,
    menuIconClass,
    sessionMenuPanelClass,
    useMenuKeys,
    type MenuRowSpec,
} from '@/features/sessions/components/SessionMenu'
import { LINK_COPIED_MS } from '@/features/sessions/hooks/useCopySessionLink'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

// Copy link keeps the menu open a moment to show "Link copied", like the session menus
const COPY_LINK = 'copy-link'
// the height of the longest menu (five rows and two lines), with a little air
const MENU_ROOM_PX = 240

/** the ⋯ menu of an open artifact: Open on the computer, Download, Copy link, Add to chat, Delete */
export const ArtifactMenu: React.FC<{
    name: string
    isPhone: boolean
    onDownload: () => void
    /** copies the link that opens this artifact; true when it is on the clipboard */
    onCopyLink: () => Promise<boolean>
    /** none: the session has no prompt box to add to */
    onAddToChat?: () => void
    /** ONE1-B: an HTML artifact while the session's computer runs; none hides the row */
    onOpenOnComputer?: () => void
    onDelete: () => void
    /** a list row keeps its ⋯ shown while the menu is open */
    onOpenChange?: (isOpen: boolean) => void
}> = ({
    name,
    isPhone,
    onDownload,
    onCopyLink,
    onAddToChat,
    onOpenOnComputer,
    onDelete,
    onOpenChange,
}) => {
    const [isOpen, setIsOpen] = React.useState(false)
    // a row near the bottom of the window opens its menu upward
    const [opensUp, setOpensUp] = React.useState(false)
    const [isLinkCopied, setIsLinkCopied] = React.useState(false)
    const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const close = React.useCallback(() => setIsOpen(false), [])

    React.useEffect(() => {
        onOpenChange?.(isOpen)
    }, [isOpen, onOpenChange])
    const toggle = () => {
        const rect = triggerRef.current?.getBoundingClientRect()
        setOpensUp(Boolean(rect && window.innerHeight - rect.bottom < MENU_ROOM_PX))
        setIsOpen((value) => !value)
    }

    React.useEffect(
        () => () => {
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
        },
        []
    )
    const copyLink = () => {
        void onCopyLink().then((copied) => {
            if (!copied) return
            setIsLinkCopied(true)
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
            copiedTimer.current = setTimeout(() => {
                setIsLinkCopied(false)
                close()
            }, LINK_COPIED_MS)
        })
    }

    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
    }, [isOpen, isPhone, close])
    useMenuKeys(isOpen && !isPhone, menuRef, triggerRef, close)

    // the rows run their action; the desktop menu closes first, the sheet closes itself
    const groups: MenuRowSpec[][] = [
        ...(onOpenOnComputer
            ? [
                  [
                      {
                          id: 'open-on-computer',
                          label: 'Open on the computer',
                          icon: <Monitor className={menuIconClass} />,
                          onClick: onOpenOnComputer,
                      },
                  ],
              ]
            : []),
        [
            {
                id: 'download',
                label: 'Download',
                icon: <Download className={menuIconClass} />,
                onClick: () => onDownload(),
            },
            {
                id: COPY_LINK,
                label: isLinkCopied ? 'Link copied' : 'Copy link',
                icon: isLinkCopied ? (
                    <Check className={cn(menuIconClass, 'text-[#EDEDED]')} />
                ) : (
                    <Link2 className={menuIconClass} />
                ),
                onClick: copyLink,
            },
            ...(onAddToChat
                ? [
                      {
                          id: 'add-to-chat',
                          label: 'Add to chat',
                          icon: <MessageSquare className={menuIconClass} />,
                          onClick: onAddToChat,
                      },
                  ]
                : []),
        ],
        [
            {
                id: 'delete',
                label: 'Delete',
                icon: <Trash2 className={menuIconClass} />,
                onClick: () => onDelete(),
                tone: 'danger',
            },
        ],
    ]

    return (
        <div className="relative flex shrink-0">
            {/* no tooltip while the menu is open (it would sit on the menu) or on phones */}
            <Tooltip
                content="More options"
                position="bottom"
                usePortal
                disabled={isOpen || isPhone}
            >
                <button
                    ref={triggerRef}
                    type="button"
                    aria-label={`More for ${name}`}
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={toggle}
                    className={cn(
                        iconButtonClass,
                        'w-6 h-6 text-[#8E8D8C] hover:text-white outline-none focus-visible:bg-white/[0.06]',
                        isOpen && 'bg-white/[0.06] text-white'
                    )}
                >
                    <MoreHorizontal className="h-4 w-4" />
                </button>
            </Tooltip>
            {isOpen && !isPhone && (
                <div
                    ref={menuRef}
                    role="menu"
                    className={cn(
                        'absolute right-0',
                        opensUp ? 'bottom-8 origin-bottom-right' : 'top-8 origin-top-right',
                        sessionMenuPanelClass,
                        'z-30'
                    )}
                >
                    <MenuGroups
                        groups={groups.map((group) =>
                            group.map((row) => ({
                                ...row,
                                onClick: () => {
                                    if (row.id !== COPY_LINK) close()
                                    row.onClick()
                                },
                            }))
                        )}
                    />
                </div>
            )}
            {isPhone && (
                <BottomSheet isOpen={isOpen} onClose={close} ariaLabel={name}>
                    <ArtifactSheetRows groups={groups} />
                </BottomSheet>
            )}
        </div>
    )
}

const ArtifactSheetRows: React.FC<{ groups: MenuRowSpec[][] }> = ({ groups }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {groups.flat().map((row) => (
                <SheetRow
                    key={row.id}
                    icon={row.icon}
                    label={row.label}
                    danger={row.tone === 'danger'}
                    onClick={() =>
                        row.id === COPY_LINK ? row.onClick() : closeThen(() => row.onClick())
                    }
                />
            ))}
        </>
    )
}
