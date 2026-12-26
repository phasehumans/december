import {
    Archive,
    ArchiveRestore,
    BarChart3,
    Brain,
    CreditCard,
    FileDiff,
    FileText,
    GitBranchPlus,
    History,
    Inbox,
    Keyboard,
    KeyRound,
    Link2,
    Lock,
    MessageSquare,
    Monitor,
    Pencil,
    Puzzle,
    Square,
    UserCircle,
} from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useSearchModel } from '../search/useSearchModel'

import { ActionToast } from './ActionToast'

import type { SearchItem, SearchRow } from '../search/searchItems'

import { AddCreditsModal } from '@/features/profile/components/AddCreditsModal'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { RunStatus } from '@/features/sessions/components/ListParts'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { sessionRunState } from '@/features/sessions/lib/runState'
import { Icons } from '@/shared/components/ui/Icons'
import { useExitGhost } from '@/shared/lib/exitGhost'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useSheetDrag } from '@/shared/lib/useSheetDrag'
import { cn } from '@/shared/lib/utils'

interface SearchModalProps {
    isOpen: boolean
    onClose: () => void
    onNewThread?: () => void
    onOpenSession?: (sessionId: string) => void
    onHome?: () => void
    /** desktop only; leave out to hide the sidebar action */
    onToggleSidebar?: () => void
    /** runs after an item or Ask December runs (not on a plain close) */
    onAction?: () => void
    isAuthenticated?: boolean
    isSidebarCollapsed?: boolean
}

const MOBILE_BREAKPOINT = 768
const FLASH_MS = 700

const useIsMobile = () => {
    const [isMobile, setIsMobile] = useState(() =>
        typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT : false
    )
    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [])
    return isMobile
}

/** visible height and the space the on-screen keyboard takes at the bottom */
const useVisualViewport = (active: boolean) => {
    const [viewport, setViewport] = useState<{ height: number; bottomInset: number } | null>(null)
    useEffect(() => {
        if (!active) return
        const vv = window.visualViewport
        const update = () => {
            const height = vv ? vv.height : window.innerHeight
            const offsetTop = vv ? vv.offsetTop : 0
            setViewport({
                height,
                bottomInset: Math.max(0, window.innerHeight - height - offsetTop),
            })
        }
        update()
        vv?.addEventListener('resize', update)
        vv?.addEventListener('scroll', update)
        window.addEventListener('resize', update)
        return () => {
            vv?.removeEventListener('resize', update)
            vv?.removeEventListener('scroll', update)
            window.removeEventListener('resize', update)
        }
    }, [active])
    return viewport
}

const iconClass = 'w-[15px] h-[15px]'

/** the same icons as the sidebar and the settings list, so a row reads like its page */
const SETTINGS_ICONS: Record<string, React.ReactNode> = {
    account: <UserCircle className={iconClass} strokeWidth={1.5} />,
    repositories: <Icons.Github className={iconClass} />,
    'pull-requests': <Icons.GitPullRequest className={iconClass} strokeWidth={1.5} />,
    sandbox: <Monitor className={iconClass} strokeWidth={1.5} />,
    connections: <Icons.Connections className={iconClass} strokeWidth={1.5} />,
    plugins: <Puzzle className={iconClass} strokeWidth={1.5} />,
    skills: <Icons.Skills className={iconClass} />,
    mcps: <Icons.Mcp className={iconClass} />,
    memory: <Brain className={iconClass} strokeWidth={1.5} />,
    secrets: <Lock className={iconClass} strokeWidth={1.5} />,
    models: <KeyRound className={iconClass} strokeWidth={1.5} />,
    billing: <CreditCard className={iconClass} strokeWidth={1.5} />,
    usage: <BarChart3 className={iconClass} strokeWidth={1.5} />,
}

/** the session rows use the icons of the session ⋯ menu, the rest those of the sidebar */
const ITEM_ICONS: Record<string, React.ReactNode> = {
    'session-open-pr': <Icons.GitPullRequest className={iconClass} strokeWidth={1.5} />,
    'session-changes': <FileDiff className={iconClass} strokeWidth={1.5} />,
    'session-rename': <Pencil className={iconClass} strokeWidth={1.5} />,
    'session-copy-link': <Link2 className={iconClass} strokeWidth={1.5} />,
    'session-stop': <Square className={iconClass} strokeWidth={1.5} />,
    'session-terminal': <Icons.Terminal className={iconClass} />,
    'session-computer': <Monitor className={iconClass} strokeWidth={1.5} />,
    'session-pin': <Icons.Pin className={iconClass} />,
    'session-unpin': <Icons.PinOff className={iconClass} />,
    'session-new-in-repo': <GitBranchPlus className={iconClass} strokeWidth={1.5} />,
    'session-insights': <BarChart3 className={iconClass} strokeWidth={1.5} />,
    'action-new-session': <Icons.Plus className={iconClass} />,
    'action-inbox': <Inbox className={iconClass} strokeWidth={1.5} />,
    'action-add-credits': <CreditCard className={iconClass} strokeWidth={1.5} />,
    'action-add-key': <KeyRound className={iconClass} strokeWidth={1.5} />,
    'action-sidebar': <Icons.SidebarToggle className={iconClass} />,
    'action-shortcuts': <Keyboard className={iconClass} strokeWidth={1.5} />,
    'action-copy-cli': <Icons.Copy className={iconClass} />,
    'action-feedback': <MessageSquare className={iconClass} strokeWidth={1.5} />,
    'action-stop-running': <Square className={iconClass} strokeWidth={1.5} />,
    'action-archive-merged': <Archive className={iconClass} strokeWidth={1.5} />,
    'nav-home': <Icons.Home className={iconClass} />,
    'nav-sessions': <Icons.Folder className={iconClass} />,
    'nav-pull-requests': <Icons.GitPullRequest className={iconClass} strokeWidth={1.5} />,
    'nav-super-crew': <Icons.CrewDots className={iconClass} />,
    'nav-docs': <Icons.DocsBook className={iconClass} />,
    'nav-changelog': <History className={iconClass} strokeWidth={1.5} />,
}

const itemIcon = (item: SearchItem): React.ReactNode => {
    if (item.id === 'session-archive') {
        return item.label.startsWith('Unarchive') ? (
            <ArchiveRestore className={iconClass} strokeWidth={1.5} />
        ) : (
            <Archive className={iconClass} strokeWidth={1.5} />
        )
    }
    if (ITEM_ICONS[item.id]) return ITEM_ICONS[item.id]
    switch (item.group) {
        case 'Sessions':
            return <MessageSquare className={iconClass} strokeWidth={1.5} />
        case 'Repositories':
            return <Icons.Github className={iconClass} />
        case 'Docs':
            return <FileText className={iconClass} strokeWidth={1.5} />
        case 'Settings':
            return (
                SETTINGS_ICONS[item.id.replace(/^settings-/, '')] ?? (
                    <Icons.Settings className={iconClass} />
                )
            )
        default:
            return null
    }
}

const RowIcon: React.FC<{ isSelected: boolean; children: React.ReactNode }> = ({
    isSelected,
    children,
}) => (
    <span
        aria-hidden
        className={cn(
            'shrink-0 w-4 h-4 flex items-center justify-center transition-colors',
            isSelected ? 'text-[#D6D5D4]' : 'text-[#8E8E8E]'
        )}
    >
        {children}
    </span>
)

const Highlight: React.FC<{ text: string; indexes: number[] }> = ({ text, indexes }) => {
    if (indexes.length === 0) return <>{text}</>
    const matched = new Set(indexes)
    const parts: React.ReactNode[] = []
    let run = ''
    let runMatched = matched.has(0)
    const flush = (key: number) => {
        if (!run) return
        parts.push(
            runMatched ? (
                <span key={key} className="text-white font-semibold">
                    {run}
                </span>
            ) : (
                run
            )
        )
        run = ''
    }
    for (let i = 0; i < text.length; i++) {
        const isMatch = matched.has(i)
        if (isMatch !== runMatched) {
            flush(i)
            runMatched = isMatch
        }
        run += text[i]
    }
    flush(text.length)
    return <>{parts}</>
}

export const SearchModal: React.FC<SearchModalProps> = ({
    isOpen,
    onClose,
    onNewThread,
    onOpenSession,
    onHome,
    onToggleSidebar,
    onAction,
    isAuthenticated,
    isSidebarCollapsed = false,
}) => {
    const [query, setQuery] = useState('')
    const [selectedIndex, setSelectedIndex] = useState(0)
    // the row that asked ("Stop 2 sessions?") and waits for the second Enter
    const [armedId, setArmedId] = useState<string | null>(null)
    const [isCreditsOpen, setIsCreditsOpen] = useState(false)
    const [isFeedbackOpen, setIsFeedbackOpen] = useState(false)
    const navigate = useNavigate()
    const [flash, setFlash] = useState<{ id: string; label: string } | null>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const isMobile = useIsMobile()
    const viewport = useVisualViewport(isOpen && isMobile)
    // back button and back swipe close the search instead of leaving the page
    const { closeThen } = useBackToClose({ isOpen, onClose })
    // K2: the phone sheet closes with a drag on its handle, and slides down as it goes
    const sheetDrag = useSheetDrag({ isOpen, onClose })
    const sheetExitRef = useExitGhost(isOpen && isMobile)
    // the palette closes before a command runs, so these dialogs show while it is closed.
    // archiving the session on screen goes home, like the session menus
    const sessionActions = useSessionActions(() => {
        if (onNewThread) onNewThread()
        else navigate('/')
    })

    const { sections, askDecember, isAiSearching } = useSearchModel({
        isOpen,
        query,
        isAuthenticated,
        isMobile,
        onNewThread,
        onOpenSession,
        isSidebarCollapsed,
        commands: {
            sessionActions,
            onHome,
            onToggleSidebar: isMobile ? undefined : onToggleSidebar,
            onAddCredits: () => setIsCreditsOpen(true),
            onFeedback: () => setIsFeedbackOpen(true),
        },
    })

    const rows = useMemo<SearchRow[]>(() => sections.flatMap((s) => s.rows), [sections])
    const hasQuery = query.trim().length > 0

    useEffect(() => {
        if (!isOpen) {
            if (flashTimerRef.current) {
                clearTimeout(flashTimerRef.current)
                flashTimerRef.current = null
            }
            setQuery('')
            setSelectedIndex(0)
            setFlash(null)
            return
        }
        setQuery('')
        setSelectedIndex(0)
        setFlash(null)
        const timer = setTimeout(() => inputRef.current?.focus(), 50)
        return () => clearTimeout(timer)
    }, [isOpen])

    useEffect(() => {
        return () => {
            if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        }
    }, [])

    useEffect(() => {
        setSelectedIndex(0)
    }, [query])

    // moving to another row, typing or closing takes the question back
    useEffect(() => {
        setArmedId(null)
    }, [query, selectedIndex, isOpen])

    useEffect(() => {
        if (selectedIndex >= rows.length && rows.length > 0) setSelectedIndex(rows.length - 1)
    }, [rows.length, selectedIndex])

    useEffect(() => {
        if (!isOpen) return
        document.getElementById(`search-row-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' })
    }, [selectedIndex, isOpen])

    const runItem = useCallback(
        (item: SearchItem, newTab: boolean) => {
            if (item.confirmLabel && armedId !== item.id) {
                setArmedId(item.id)
                return
            }
            if (item.flashLabel) {
                item.run()
                setFlash({ id: item.id, label: item.flashLabel })
                if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
                flashTimerRef.current = setTimeout(() => {
                    flashTimerRef.current = null
                    onClose()
                    onAction?.()
                }, FLASH_MS)
                return
            }
            if (newTab && item.href && !item.external) {
                onClose()
                window.open(item.href, '_blank', 'noopener,noreferrer')
                onAction?.()
                return
            }
            closeThen(() => {
                item.run()
                onAction?.()
            })
        },
        [armedId, closeThen, onClose, onAction]
    )

    const activate = useCallback(
        (index: number, newTab: boolean) => {
            const row = rows[index]
            if (!row) return
            if (row.kind === 'ask') {
                closeThen(() => {
                    askDecember(row.prompt)
                    onAction?.()
                })
                return
            }
            runItem(row.item, newTab)
        },
        [rows, closeThen, askDecember, onAction, runItem]
    )

    useEffect(() => {
        if (!isOpen) return
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing) return
            const count = rows.length || 1
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIndex((prev) => (prev + 1) % count)
            } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIndex((prev) => (prev - 1 + count) % count)
            } else if (e.key === 'Enter') {
                e.preventDefault()
                activate(selectedIndex, e.metaKey || e.ctrlKey)
            } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
            } else if (e.key === 'Tab') {
                // K1: Tab stays in the box, so the next key is typed there. the arrows move
                // the rows
                e.preventDefault()
                inputRef.current?.focus()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [isOpen, rows.length, selectedIndex, activate, onClose])

    const dialogs = (
        <>
            {sessionActions.modals}
            {isCreditsOpen && <AddCreditsModal onClose={() => setIsCreditsOpen(false)} />}
            <ProfileFeedbackModal
                isOpen={isFeedbackOpen}
                onClose={() => setIsFeedbackOpen(false)}
            />
            <ActionToast actions={sessionActions} isMobile={isMobile} />
        </>
    )

    if (!isOpen) return dialogs

    let rowIndex = 0
    const list = (
        <div
            role="listbox"
            className={cn(
                'flex flex-col py-1.5 overflow-y-auto no-scrollbar',
                isMobile
                    ? 'flex-1 min-h-0 pb-[max(6px,env(safe-area-inset-bottom))]'
                    : // the space above (16vh), the input and a gap below stay free
                      'max-h-[min(440px,calc(84vh/var(--zoom)-72px))]'
            )}
        >
            {sections.map((section, sectionIndex) => (
                <div
                    key={section.key}
                    className={cn(
                        'flex flex-col px-2 pb-1',
                        // a divider only when other rows sit above Ask December
                        section.isAsk && sectionIndex > 0 && 'border-t border-[#282828] mt-1 pt-1.5'
                    )}
                >
                    {section.title && (
                        <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-[#7B7A79]">
                            {section.title}
                        </div>
                    )}
                    {section.rows.map((row) => {
                        const index = rowIndex++
                        const isSelected = index === selectedIndex
                        return (
                            <button
                                key={row.kind === 'ask' ? 'ask' : row.item.id}
                                id={`search-row-${index}`}
                                type="button"
                                role="option"
                                // K1: the rows are picked with the arrows, not with Tab, and a
                                // click on a row leaves the focus in the box
                                tabIndex={-1}
                                onMouseDown={(e) => e.preventDefault()}
                                aria-selected={isSelected}
                                onMouseMove={() => {
                                    if (index !== selectedIndex) setSelectedIndex(index)
                                }}
                                onClick={(e) => activate(index, e.metaKey || e.ctrlKey)}
                                className={cn(
                                    'flex items-center gap-2.5 w-full text-left rounded-[10px] px-2.5 outline-none cursor-pointer transition-colors',
                                    isMobile ? 'min-h-[42px] py-2' : 'min-h-[32px] py-1.5',
                                    isSelected
                                        ? 'bg-[#2A2928]'
                                        : 'hover:bg-[#2A2928]/40 active:bg-[#2A2928]/40'
                                )}
                            >
                                {row.kind === 'ask' ? (
                                    <>
                                        <RowIcon isSelected={isSelected}>
                                            <Icons.DecemberLogo
                                                className="w-4 h-4"
                                                strokeWidth={1.25}
                                            />
                                        </RowIcon>
                                        <span
                                            className={cn(
                                                'shrink-0 font-medium',
                                                isMobile ? 'text-[14px]' : 'text-[13px]',
                                                isSelected ? 'text-[#EDEDED]' : 'text-[#D6D5D4]'
                                            )}
                                        >
                                            Ask December
                                        </span>
                                        <span
                                            className={cn(
                                                'flex-1 min-w-0 truncate text-[#7B7A79]',
                                                isMobile ? 'text-[14px]' : 'text-[13px]'
                                            )}
                                        >
                                            {row.prompt}
                                        </span>
                                    </>
                                ) : (
                                    <ItemRowContent
                                        row={row}
                                        isSelected={isSelected}
                                        isMobile={isMobile}
                                        hasQuery={hasQuery}
                                        flashLabel={flash?.id === row.item.id ? flash.label : null}
                                        isArmed={armedId === row.item.id}
                                    />
                                )}
                            </button>
                        )
                    })}
                </div>
            ))}
            {rows.length === 0 && (
                <div className="py-6 text-center text-[13px] text-[#7B7A79]">No results</div>
            )}
        </div>
    )

    const input = (
        <div
            className={cn(
                'relative flex items-center gap-2.5 border-b border-[#282828]',
                isMobile ? 'px-4 py-3' : 'px-[18px] py-[15px]'
            )}
        >
            {isAiSearching && (
                <span
                    aria-hidden
                    className="absolute left-0 right-0 -bottom-px h-[2px] overflow-hidden pointer-events-none"
                >
                    <span className="absolute inset-y-0 w-[28%] bg-gradient-to-r from-transparent via-[#A8A7A6] to-transparent animate-line-sweep" />
                </span>
            )}
            <Icons.Search className="w-3.5 h-3.5 text-[#888888] shrink-0" />
            <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                aria-label="Search"
                autoComplete="off"
                spellCheck={false}
                aria-busy={isAiSearching}
                className={cn(
                    'w-full bg-transparent font-medium text-[#EDEDED] placeholder-[#777777] focus:outline-none caret-white font-sans',
                    isMobile ? 'text-[16px]' : 'text-[15px]'
                )}
            />
        </div>
    )

    if (isMobile) {
        const sheetHeight = viewport ? Math.min(viewport.height - 48, 640) : undefined
        return (
            <>
                {dialogs}
                <div ref={sheetExitRef} className="fixed inset-0 z-[200]">
                    <div
                        data-exit="animate-sheet-ground-out"
                        className="fixed inset-0 bg-black/55"
                        onClick={onClose}
                    />
                    <div
                        data-exit="animate-sheet-out"
                        data-testid="search-sheet"
                        className={cn(
                            'fixed left-0 right-0 flex flex-col bg-[#1E1E1E] border border-b-0 border-[#282828] rounded-t-[18px] shadow-[0_-10px_40px_rgba(0,0,0,0.6)] overflow-hidden font-sans animate-sheet-in',
                            !sheetDrag.isDragging && 'transition-transform duration-200'
                        )}
                        style={{
                            bottom: viewport?.bottomInset ?? 0,
                            height: sheetHeight ?? '80dvh',
                            transform: sheetDrag.dragY
                                ? `translateY(${sheetDrag.dragY}px)`
                                : undefined,
                        }}
                    >
                        {/* K2: the handle drags the sheet down to close it, as on every other
                            sheet. its touch area goes 12 px into the space above the box */}
                        <div
                            data-testid="search-sheet-handle"
                            className="relative z-10 -mb-3 shrink-0 cursor-grab touch-none select-none pt-2 pb-3"
                            {...sheetDrag.handleProps}
                        >
                            <div className="mx-auto h-1 w-9 rounded-full bg-[#3A3A3A]" />
                        </div>
                        {input}
                        {list}
                    </div>
                </div>
            </>
        )
    }

    return (
        <>
            {dialogs}
            <div className="fixed inset-0 z-[200]">
                <div className="fixed inset-0 bg-black/50" onClick={onClose} />
                {/* centered in the area right of the desktop sidebar */}
                <div
                    className={cn(
                        'fixed inset-0 flex items-start justify-center p-4 pt-[calc(16vh/var(--zoom))] pointer-events-none transition-[left] duration-200 ease-out',
                        isSidebarCollapsed ? 'md:left-[56px]' : 'md:left-[200px]'
                    )}
                >
                    <div
                        className="w-full max-w-[560px] bg-[#1E1E1E] border border-[#282828] rounded-[18px] shadow-[0_0_80px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden animate-popover-in font-sans pointer-events-auto"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {input}
                        {list}
                    </div>
                </div>
            </div>
        </>
    )
}

const ItemRowContent: React.FC<{
    row: Extract<SearchRow, { kind: 'item' }>
    isSelected: boolean
    isMobile: boolean
    hasQuery: boolean
    flashLabel: string | null
    /** the row asks and waits for the second Enter */
    isArmed: boolean
}> = ({ row, isSelected, isMobile, hasQuery, flashLabel, isArmed }) => {
    const { item, indexes } = row
    const runState = sessionRunState(item)
    const labelColor = hasQuery
        ? isSelected
            ? 'text-[#CFCECD]'
            : 'text-[#B9B8B7]'
        : isSelected
          ? 'text-[#EDEDED]'
          : 'text-[#D6D5D4]'

    return (
        <>
            <RowIcon isSelected={isSelected}>{itemIcon(item)}</RowIcon>
            <span
                className={cn(
                    'min-w-0 truncate font-medium',
                    isMobile ? 'text-[14px]' : 'text-[13px]',
                    isArmed ? 'text-[#E5B567]' : labelColor
                )}
            >
                {flashLabel ??
                    (isArmed ? (
                        item.confirmLabel
                    ) : (
                        <Highlight text={item.label} indexes={indexes} />
                    ))}
            </span>
            <span className="flex-1" />
            {(runState || item.repo || item.time || item.meta) && (
                <span className="shrink-0 flex items-center gap-2.5 text-[11.5px] text-[#7B7A79] tabular-nums">
                    {item.meta && <span>{item.meta}</span>}
                    {item.repo && <span className="max-w-[140px] truncate">{item.repo}</span>}
                    {/* Needs answer, Running, Starting or Computer on take the place of the time (R7) */}
                    {runState ? (
                        <RunStatus
                            vmStatus={item.vmStatus}
                            needsAnswer={item.needsAnswer}
                            sandboxStatus={item.sandboxStatus}
                            className="text-[11.5px]"
                        />
                    ) : (
                        item.time && <span className="min-w-[22px] text-right">{item.time}</span>
                    )}
                </span>
            )}
        </>
    )
}
