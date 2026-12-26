import {
    Archive,
    ArchiveRestore,
    BarChart3,
    Check,
    Flag,
    GitBranchPlus,
    GitPullRequest,
    Link2,
    MessageSquare,
    Pencil,
    Square,
    Tag,
    Trash2,
} from 'lucide-react'
import React from 'react'

import { Switch } from '@/features/connections/components/ConnectionsUi'
import { SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { Icons } from '@/shared/components/ui/Icons'
import { cn } from '@/shared/lib/utils'

// the one session ⋯ menu (review DtSKnu71oycZAQ5wKN7mB1): Recent rows, Sessions page rows,
// Pull requests page rows and the workspace header share its look, words and order.
// desktop: 13px rows with 16px icons, 215 wide, one list with no gaps, lines or headings.
// phones: the same rows in a bottom sheet. order:
//   open: Open pull request, New session in this repository, Copy link
//   edit: Pin, Rename, Edit tag (one tag for each session: review M4)
//   session: Session insights, Give feedback, Report session
//   end: Stop session, Archive, Delete

type MenuHandler = (event?: React.MouseEvent) => void

export interface SessionMenuProps {
    isArchived: boolean
    isPinned?: boolean
    /** shows Pin or Unpin. archived sessions cannot be pinned, so it hides for them */
    onTogglePin?: MenuHandler
    /** true while the session is running or starting: shows Stop session */
    canStop: boolean
    /** left out on the Pull requests page: its rows show the pull request title */
    onRename?: MenuHandler
    onTags: MenuHandler
    onToggleArchive: MenuHandler
    onStop?: MenuHandler
    onDelete: MenuHandler
    /** the "open" rows. each one shows only when its handler is given (see useSessionLinks) */
    onOpenPullRequest?: MenuHandler
    onNewInRepo?: MenuHandler
    /** the words of the open pull request row. the Pull requests page names the host */
    openPullRequestLabel?: string
    /** its icon, when the label names a host */
    openPullRequestIcon?: React.ReactNode
    /** each one shows only when its handler is given */
    onCopyLink?: MenuHandler
    /** shows "Link copied" in place of "Copy link" */
    isLinkCopied?: boolean
    onInsights?: MenuHandler
    onFeedback?: MenuHandler
    onReport?: MenuHandler
}

/** the width of the dropdown in px, for menus placed at the pointer */
export const SESSION_MENU_WIDTH = 215

export const sessionMenuPanelClass =
    'z-[200] flex w-[215px] flex-col rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] p-1 shadow-2xl font-sans text-left select-none animate-popover-in'

/**
 * put after sessionMenuPanelClass on the session ⋯ menu (SessionMenuItems): 215 wide at least,
 * and wider to fit its longest row ("New session in this repository") so no row is cut
 */
export const sessionMenuFitClass = 'w-max min-w-[215px] max-w-[320px]'

/** the room a session ⋯ menu placed at the pointer keeps from the right edge of the window */
export const SESSION_MENU_FIT_WIDTH = 260

/** one row of a ⋯ menu: 13px text, a 16px icon in grey, the same hover in every menu */
export const menuRowClass =
    'flex w-full items-center gap-2.5 rounded-md pl-2.5 pr-3.5 py-[5px] text-left text-[13px] text-[#EDEDEF] whitespace-nowrap transition-colors hover:bg-[#2A2A2A] active:bg-[#2A2A2A] hover:text-white focus-visible:bg-[#2A2A2A] focus-visible:text-white outline-none cursor-pointer'

const TONE_CLASS = {
    warn: 'text-[#E5B567] hover:text-[#F0CB86] focus-visible:text-[#F0CB86]',
    danger: 'text-[#F87171] hover:text-[#FCA5A5] focus-visible:text-[#FCA5A5]',
} as const

/** the icon size of the menu rows */
export const menuIconClass = 'h-4 w-4'

export interface MenuRowSpec {
    id: string
    label: string
    icon: React.ReactNode
    onClick: MenuHandler
    tone?: keyof typeof TONE_CLASS
    /** set on toggle rows (menuitemcheckbox) */
    checked?: boolean
    /** a grey number at the right end */
    count?: number
    /** grey keys at the right end, like ⇧⌥F (the Editor's menu) */
    keys?: string
    /** a switch at the right end in place of the check (the Editor's Auto save) */
    switch?: boolean
    disabled?: boolean
}

/** one menu row. the icon is grey unless the row has a tone */
export const MenuRow: React.FC<{ row: MenuRowSpec }> = ({ row }) => {
    const button = (
        <button
            type="button"
            role={row.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={row.checked}
            aria-label={row.count ? `${row.label}, ${row.count}` : undefined}
            disabled={row.disabled}
            onClick={row.onClick}
            className={cn(
                menuRowClass,
                row.tone && TONE_CLASS[row.tone],
                row.disabled &&
                    'opacity-50 cursor-default hover:bg-transparent active:bg-transparent'
            )}
        >
            <span className={cn('flex shrink-0', !row.tone && 'text-[#8E8D8C]')}>{row.icon}</span>
            <span className="truncate">{row.label}</span>
            {(row.count || row.checked || row.keys || row.switch) && (
                <span className="ml-auto flex items-center gap-1.5 pl-2 shrink-0">
                    {row.count ? (
                        <span className="text-[#7B7A79] tabular-nums">{row.count}</span>
                    ) : null}
                    {row.keys && (
                        <span className="font-mono text-[11px] text-[#7B7A79]">{row.keys}</span>
                    )}
                    {row.switch ? (
                        // room for the switch, which sits over the row (a button cannot hold one)
                        <span aria-hidden="true" className="h-4 w-7" />
                    ) : (
                        row.checked && <Check className="h-3.5 w-3.5 text-white" />
                    )}
                </span>
            )}
        </button>
    )
    if (!row.switch) return button
    // K1: the one Switch, small, at the end of the row. the row and the switch both toggle
    return (
        <div className="relative">
            {button}
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 flex">
                <Switch
                    size="sm"
                    checked={Boolean(row.checked)}
                    onChange={() => row.onClick()}
                    label={row.label}
                    disabled={row.disabled}
                />
            </span>
        </div>
    )
}

/** the rows of a menu in one list: no gaps, lines or headings between the groups */
export const MenuGroups: React.FC<{ groups: MenuRowSpec[][] }> = ({ groups }) => (
    <>
        {groups.flat().map((row) => (
            <MenuRow key={row.id} row={row} />
        ))}
    </>
)

/** the rows of the session menu in their four groups; a row shows only when it can run */
export const sessionMenuGroups = (props: SessionMenuProps): MenuRowSpec[][] => {
    const {
        isArchived,
        isPinned,
        onTogglePin,
        canStop,
        onRename,
        onTags,
        onToggleArchive,
        onStop,
        onDelete,
        onOpenPullRequest,
        onNewInRepo,
        openPullRequestLabel = 'Open pull request',
        openPullRequestIcon,
        onCopyLink,
        isLinkCopied,
        onInsights,
        onFeedback,
        onReport,
    } = props
    const rows = (list: Array<MenuRowSpec | false | undefined>) =>
        list.filter((row): row is MenuRowSpec => Boolean(row))
    return [
        rows([
            onOpenPullRequest && {
                id: 'open-pr',
                label: openPullRequestLabel,
                icon: openPullRequestIcon ?? <GitPullRequest className={menuIconClass} />,
                onClick: onOpenPullRequest,
            },
            onNewInRepo && {
                id: 'new-in-repo',
                label: 'New session in this repository',
                icon: <GitBranchPlus className={menuIconClass} />,
                onClick: onNewInRepo,
            },
            onCopyLink && {
                id: 'copy-link',
                label: isLinkCopied ? 'Link copied' : 'Copy link',
                icon: isLinkCopied ? (
                    <Check className={cn(menuIconClass, 'text-[#EDEDED]')} />
                ) : (
                    <Link2 className={menuIconClass} />
                ),
                onClick: onCopyLink,
            },
        ]),
        rows([
            onTogglePin &&
                !isArchived && {
                    id: 'pin',
                    label: isPinned ? 'Unpin' : 'Pin',
                    icon: isPinned ? (
                        <Icons.PinOff className={menuIconClass} />
                    ) : (
                        <Icons.Pin className={menuIconClass} />
                    ),
                    onClick: onTogglePin,
                },
            onRename && {
                id: 'rename',
                label: 'Rename',
                icon: <Pencil className={menuIconClass} />,
                onClick: onRename,
            },
            {
                id: 'tags',
                label: 'Edit tag',
                icon: <Tag className={menuIconClass} />,
                onClick: onTags,
            },
        ]),
        rows([
            onInsights && {
                id: 'insights',
                label: 'Session insights',
                icon: <BarChart3 className={menuIconClass} />,
                onClick: onInsights,
            },
            onFeedback && {
                id: 'feedback',
                label: 'Give feedback',
                icon: <MessageSquare className={menuIconClass} />,
                onClick: onFeedback,
            },
            onReport && {
                id: 'report',
                label: 'Report session',
                icon: <Flag className={menuIconClass} />,
                onClick: onReport,
            },
        ]),
        rows([
            canStop &&
                onStop && {
                    id: 'stop',
                    label: 'Stop session',
                    icon: <Square className={menuIconClass} />,
                    onClick: onStop,
                    tone: 'warn',
                },
            {
                id: isArchived ? 'unarchive' : 'archive',
                label: isArchived ? 'Unarchive' : 'Archive',
                icon: isArchived ? (
                    <ArchiveRestore className={menuIconClass} />
                ) : (
                    <Archive className={menuIconClass} />
                ),
                onClick: onToggleArchive,
            },
            {
                id: 'delete',
                label: 'Delete',
                icon: <Trash2 className={menuIconClass} />,
                onClick: onDelete,
                tone: 'danger',
            },
        ]),
    ]
}

/** dropdown items for desktop */
export const SessionMenuItems: React.FC<SessionMenuProps> = (props) => (
    <MenuGroups groups={sessionMenuGroups(props)} />
)

/** rows that leave the page or open a dialog: the sheet closes first */
const CLOSES_SHEET = new Set(['open-pr', 'new-in-repo', 'insights', 'feedback', 'report'])

/** bottom sheet rows for phones: the same rows and order, no gaps. with confirmDelete the
 * first tap on Delete turns the row red and only the second tap deletes (P7-b) */
export const SessionSheetItems = ({
    confirmDelete,
    ...props
}: SessionMenuProps & { confirmDelete?: boolean }) => {
    const [armed, setArmed] = React.useState(false)
    const { closeThen } = useBottomSheet()
    const rows = sessionMenuGroups(props).flat()
    return (
        <>
            {rows.map((row) => {
                if (row.id === 'delete') {
                    return (
                        <SheetRow
                            key={row.id}
                            icon={row.icon}
                            label={armed ? 'Tap again to delete' : 'Delete'}
                            danger={!armed}
                            confirm={armed}
                            onClick={() => {
                                if (confirmDelete && !armed) {
                                    setArmed(true)
                                    return
                                }
                                row.onClick()
                            }}
                        />
                    )
                }
                return (
                    <SheetRow
                        key={row.id}
                        icon={row.icon}
                        label={row.label}
                        onClick={
                            CLOSES_SHEET.has(row.id)
                                ? () => closeThen(() => row.onClick())
                                : () => row.onClick()
                        }
                    />
                )
            })}
        </>
    )
}

/**
 * keyboard for a small menu (D6-a): focus the checked or first item on open, arrow keys,
 * Home and End move, Esc closes and gives focus back to the button that opened it
 */
export const useMenuKeys = (
    isOpen: boolean,
    menuRef: React.RefObject<HTMLElement | null>,
    triggerRef: React.RefObject<HTMLElement | null>,
    onClose: () => void
) => {
    React.useEffect(() => {
        if (!isOpen) return
        const items = (): HTMLElement[] =>
            menuRef.current
                ? Array.from(menuRef.current.querySelectorAll<HTMLElement>('[role^="menuitem"]'))
                : []
        const first =
            menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items()[0]
        first?.focus()

        const onKey = (e: KeyboardEvent) => {
            const list = items()
            const at = list.indexOf(document.activeElement as HTMLElement)
            if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                onClose()
                triggerRef.current?.focus()
            } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                list[(at + 1) % list.length]?.focus()
            } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                list[(at - 1 + list.length) % list.length]?.focus()
            } else if (e.key === 'Home') {
                e.preventDefault()
                list[0]?.focus()
            } else if (e.key === 'End') {
                e.preventDefault()
                list[list.length - 1]?.focus()
            } else if (e.key === 'Tab') {
                onClose()
            }
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
    }, [isOpen, menuRef, triggerRef, onClose])
}
