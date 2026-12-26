import {
    Check,
    Code2,
    Copy,
    FileText,
    Github,
    Gitlab,
    Link2,
    MessageSquare,
    MoreHorizontal,
} from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'

import type { FileLinks } from '@/features/preview/utils/diffView'

import {
    menuIconClass,
    menuRowClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

/**
 * The ⋯ menu of a changed file (OP-A): Copy diff and Open file of the old hover icons, with
 * the places the file can open for real. The files live in the cloud sandbox, so the host
 * and VS Code for the Web open the pushed branch; before a push those rows are grey.
 * Review CaB4w3o48ULcjs1vjC6vMb: drawn over the page so the pane never cuts it, and up when
 * there is no room under the button (FM1); no "Mark as viewed", the box is beside it (FM2).
 */

interface FileMenuRow {
    id: string
    label: string
    icon: React.ReactNode
    /** a link opens in a new tab */
    href?: string
    onClick?: () => void
    /** grey and not clickable, with this word at the right */
    disabledNote?: string
}

export interface FileMenuProps {
    fileName: string
    isDeleted: boolean
    hasDiff: boolean
    /** null: no pushed branch (or no repository on GitHub or GitLab) */
    links: FileLinks | null
    /** the session has a repository on GitHub or GitLab: the open rows show (grey until a push) */
    hasHostRepo: boolean
    hostName: 'GitHub' | 'GitLab'
    onViewFile: () => void
    onCopyPath: () => Promise<boolean>
    onCopyDiff: () => Promise<boolean>
    onCommentOnFile: () => void
    isPhone: boolean
}

const useCopied = () => {
    const [copied, setCopied] = React.useState<string | null>(null)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )
    const mark = (id: string) => {
        setCopied(id)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(null), 1500)
    }
    return { copied, mark }
}

const menuGroups = (props: FileMenuProps, copied: string | null, copy: (id: string) => void) => {
    const { isDeleted, hasDiff, links, hasHostRepo, hostName } = props
    const notPushed = 'Not pushed'
    const open: FileMenuRow[] = []
    if (!isDeleted) {
        open.push({
            id: 'view',
            label: 'Open in Editor',
            icon: <FileText className={menuIconClass} />,
            onClick: props.onViewFile,
        })
        if (hasHostRepo) {
            open.push({
                id: 'host',
                label: `Open on ${hostName}`,
                icon:
                    hostName === 'GitLab' ? (
                        <Gitlab className={menuIconClass} />
                    ) : (
                        <Github className={menuIconClass} />
                    ),
                ...(links ? { href: links.hostUrl } : { disabledNote: notPushed }),
            })
            if (hostName === 'GitHub') {
                open.push({
                    id: 'editor',
                    label: 'Open in VS Code for the Web',
                    icon: <Code2 className={menuIconClass} />,
                    ...(links?.editorUrl ? { href: links.editorUrl } : { disabledNote: notPushed }),
                })
            }
        }
    }
    const copyRows: FileMenuRow[] = [
        {
            id: 'copy-path',
            label: copied === 'copy-path' ? 'Path copied' : 'Copy path',
            icon:
                copied === 'copy-path' ? (
                    <Check className={cn(menuIconClass, 'text-[#EDEDED]')} />
                ) : (
                    <Link2 className={menuIconClass} />
                ),
            onClick: () => copy('copy-path'),
        },
    ]
    if (hasDiff) {
        copyRows.push({
            id: 'copy-diff',
            label: copied === 'copy-diff' ? 'Diff copied' : 'Copy diff',
            icon:
                copied === 'copy-diff' ? (
                    <Check className={cn(menuIconClass, 'text-[#EDEDED]')} />
                ) : (
                    <Copy className={menuIconClass} />
                ),
            onClick: () => copy('copy-diff'),
        })
    }
    const review: FileMenuRow[] = [
        {
            id: 'comment',
            label: 'Comment on file',
            icon: <MessageSquare className={menuIconClass} />,
            onClick: props.onCommentOnFile,
        },
    ]
    return [open, copyRows, review].filter((group) => group.length > 0)
}

/** rows that keep the menu open: a copy shows its "copied" word first */
const STAYS_OPEN = new Set(['copy-path', 'copy-diff'])

const DesktopRow: React.FC<{ row: FileMenuRow; onDone: () => void }> = ({ row, onDone }) => {
    const content = (
        <>
            <span className="flex shrink-0 text-[#8E8D8C]">{row.icon}</span>
            <span className="truncate">{row.label}</span>
            {row.disabledNote && (
                <span className="ml-auto pl-3 text-[11.5px] text-[#6F6E6D]">
                    {row.disabledNote}
                </span>
            )}
        </>
    )
    if (row.disabledNote) {
        return (
            <div
                role="menuitem"
                aria-disabled="true"
                tabIndex={-1}
                className={cn(
                    menuRowClass,
                    'cursor-default text-[#6F6E6D] hover:bg-transparent active:bg-transparent hover:text-[#6F6E6D]'
                )}
            >
                {content}
            </div>
        )
    }
    if (row.href) {
        return (
            <a
                role="menuitem"
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onDone}
                className={menuRowClass}
            >
                {content}
            </a>
        )
    }
    return (
        <button
            type="button"
            role="menuitem"
            onClick={() => {
                row.onClick?.()
                if (!STAYS_OPEN.has(row.id)) onDone()
            }}
            className={menuRowClass}
        >
            {content}
        </button>
    )
}

const SheetRows: React.FC<{ groups: FileMenuRow[][] }> = ({ groups }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {groups.flat().map((row) => (
                <SheetRow
                    key={row.id}
                    icon={row.icon}
                    label={row.label}
                    trailing={
                        row.disabledNote ? (
                            <span className="text-[12.5px] text-[#6F6E6D]">{row.disabledNote}</span>
                        ) : undefined
                    }
                    onClick={() => {
                        if (row.disabledNote) return
                        if (row.href) {
                            const href = row.href
                            closeThen(() => window.open(href, '_blank', 'noopener,noreferrer'))
                            return
                        }
                        if (STAYS_OPEN.has(row.id)) row.onClick?.()
                        else closeThen(() => row.onClick?.())
                    }}
                />
            ))}
        </>
    )
}

const MENU_WIDTH = 240
/** one menu row and the panel's padding, to tell whether the menu fits under its button */
const ROW_HEIGHT = 30
const MENU_PADDING = 10

export const FileMenu: React.FC<FileMenuProps> = (props) => {
    const { fileName, isPhone } = props
    const [isOpen, setIsOpen] = React.useState(false)
    // where the desktop menu sits on the page: under the button, or over it when no room (FM1)
    const [place, setPlace] = React.useState<{ left: number; top: number } | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const { copied, mark } = useCopied()
    const close = React.useCallback(() => setIsOpen(false), [])

    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        // the menu sits by the button: a scroll or a resize would leave it behind
        window.addEventListener('scroll', close, true)
        window.addEventListener('resize', close)
        return () => {
            document.removeEventListener('mousedown', onDown)
            window.removeEventListener('scroll', close, true)
            window.removeEventListener('resize', close)
        }
    }, [isOpen, isPhone, close])
    useMenuKeys(isOpen && !isPhone, menuRef, triggerRef, close)

    const copy = (id: string) => {
        const run = id === 'copy-path' ? props.onCopyPath : props.onCopyDiff
        void run().then((ok) => {
            if (ok) mark(id)
        })
    }
    const groups = menuGroups(props, copied, copy)
    const rowCount = groups.flat().length

    const toggle = () => {
        if (isOpen) {
            close()
            return
        }
        const rect = triggerRef.current?.getBoundingClientRect()
        if (rect && !isPhone) {
            const height = rowCount * ROW_HEIGHT + MENU_PADDING
            const below = rect.bottom + 4
            const fitsBelow = below + height <= window.innerHeight - 8
            setPlace({
                left: Math.max(8, rect.right - MENU_WIDTH),
                top: fitsBelow ? below : Math.max(8, rect.top - 4 - height),
            })
        }
        setIsOpen(true)
    }

    return (
        <div className="relative flex">
            <button
                ref={triggerRef}
                type="button"
                aria-label={`More for ${fileName}`}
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
            {isOpen &&
                !isPhone &&
                createPortal(
                    <div
                        ref={menuRef}
                        role="menu"
                        style={
                            place
                                ? { left: place.left, top: place.top, width: MENU_WIDTH }
                                : undefined
                        }
                        className={cn(
                            'fixed',
                            sessionMenuPanelClass,
                            !place && 'right-3 top-12',
                            'w-[240px]'
                        )}
                    >
                        {groups.flat().map((row) => (
                            <DesktopRow key={row.id} row={row} onDone={close} />
                        ))}
                    </div>,
                    document.body
                )}
            {isPhone && (
                <BottomSheet isOpen={isOpen} onClose={close} ariaLabel={fileName}>
                    <SheetRows groups={groups} />
                </BottomSheet>
            )}
        </div>
    )
}
