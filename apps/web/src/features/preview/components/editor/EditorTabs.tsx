import { ChevronRight, Copy, MoreHorizontal, X, XCircle } from 'lucide-react'
import React from 'react'

import { EditorMenu, menuPointAt, type EditorMenuPoint } from './EditorMenu'
import { FileIcon } from './FileIcon'

import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { nameOf } from '@/features/preview/lib/editorFiles'
import { tabFolderHints, type EditorTab } from '@/features/preview/lib/editorTabs'
import { menuIconClass } from '@/features/sessions/components/SessionMenu'
import { cn } from '@/shared/lib/utils'

const iconButtonClass =
    'shrink-0 flex items-center justify-center w-6 h-6 rounded-md text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] transition-colors outline-none cursor-pointer focus-visible:bg-white/[0.06]'

/**
 * The open files above the editor (I3): a single click opened a preview (italic name), a
 * double click or an edit keeps it. The dot is unsaved text; × closes, and so does a
 * middle click. Right-click or ⋯: Close, Close others, Copy path.
 */
export const EditorTabs: React.FC<{
    tabs: EditorTab[]
    activePath: string | null
    dirtyPaths: Set<string>
    onActivate: (path: string) => void
    onPin: (path: string) => void
    onClose: (path: string) => void
    onCloseOthers: (path: string) => void
    onCopyPath: (path: string) => void
    onQuickOpen: () => void
}> = ({
    tabs,
    activePath,
    dirtyPaths,
    onActivate,
    onPin,
    onClose,
    onCloseOthers,
    onCopyPath,
    onQuickOpen,
}) => {
    const hostRef = React.useRef<HTMLDivElement | null>(null)
    const stripRef = React.useRef<HTMLDivElement | null>(null)
    const [menu, setMenu] = React.useState<{ path: string; point: EditorMenuPoint } | null>(null)
    const closeMenu = React.useCallback(() => setMenu(null), [])
    const hints = React.useMemo(() => tabFolderHints(tabs), [tabs])

    // the active tab stays in sight
    React.useEffect(() => {
        if (!activePath) return
        const tab = Array.from<HTMLElement>(
            stripRef.current?.querySelectorAll<HTMLElement>('[data-tab-path]') ?? []
        ).find((element) => element.dataset.tabPath === activePath)
        tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }, [activePath])

    const openMenuAt = (path: string, clientX: number, clientY: number) => {
        if (!hostRef.current) return
        setMenu({ path, point: menuPointAt(hostRef.current, clientX, clientY) })
    }

    const menuGroups = (path: string): MenuRowSpec[][] => [
        [
            {
                id: 'close',
                label: 'Close',
                icon: <X className={menuIconClass} />,
                onClick: () => onClose(path),
            },
            {
                id: 'close-others',
                label: 'Close others',
                icon: <XCircle className={menuIconClass} />,
                onClick: () => onCloseOthers(path),
            },
        ],
        [
            {
                id: 'copy-path',
                label: 'Copy path',
                icon: <Copy className={menuIconClass} />,
                onClick: () => onCopyPath(path),
            },
        ],
    ]

    return (
        <div
            ref={hostRef}
            className="relative h-9 shrink-0 flex items-stretch border-b border-[#242323]"
        >
            <div
                ref={stripRef}
                role="tablist"
                aria-label="Open files"
                className="flex-1 min-w-0 flex items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
            >
                {tabs.map((tab) => {
                    const isActive = tab.path === activePath
                    const isDirty = dirtyPaths.has(tab.path)
                    const name = nameOf(tab.path)
                    const hint = hints.get(tab.path)
                    return (
                        <div
                            key={tab.path}
                            role="tab"
                            tabIndex={isActive ? 0 : -1}
                            aria-selected={isActive}
                            title={tab.path}
                            data-tab-path={tab.path}
                            data-preview={tab.preview || undefined}
                            onClick={() => onActivate(tab.path)}
                            onDoubleClick={() => onPin(tab.path)}
                            onMouseDown={(event) => {
                                // a middle click must not start the page's autoscroll
                                if (event.button === 1) event.preventDefault()
                            }}
                            onAuxClick={(event) => {
                                if (event.button !== 1) return
                                event.preventDefault()
                                onClose(tab.path)
                            }}
                            onContextMenu={(event) => {
                                event.preventDefault()
                                openMenuAt(tab.path, event.clientX, event.clientY)
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault()
                                    onActivate(tab.path)
                                }
                            }}
                            className={cn(
                                'group relative shrink-0 flex items-center gap-1.5 pl-3 pr-1.5 max-w-[220px] border-r border-[#242323] text-[12.5px] cursor-pointer outline-none select-none',
                                isActive
                                    ? 'bg-[#212121] text-white'
                                    : 'text-[#8E8D8C] hover:text-[#D6D5D4] hover:bg-white/[0.02]'
                            )}
                        >
                            <FileIcon
                                path={tab.path}
                                className={cn(isActive && 'text-[#B9B8B6]')}
                            />
                            <span className={cn('truncate', tab.preview && 'italic')}>{name}</span>
                            {hint && (
                                <span className="truncate text-[11.5px] text-[#6B6A69]">
                                    {hint}
                                </span>
                            )}
                            <span className="relative shrink-0 w-[18px] h-[18px] flex items-center justify-center">
                                {isDirty && (
                                    <span
                                        data-testid="editor-unsaved"
                                        title="Not saved"
                                        className="w-[7px] h-[7px] rounded-full bg-[#EDEDEF] group-hover:hidden"
                                    />
                                )}
                                <button
                                    type="button"
                                    aria-label={`Close ${name}`}
                                    tabIndex={-1}
                                    onClick={(event) => {
                                        event.stopPropagation()
                                        onClose(tab.path)
                                    }}
                                    className={cn(
                                        'absolute inset-0 flex items-center justify-center rounded text-[#8E8D8C] hover:text-white hover:bg-white/[0.08] outline-none cursor-pointer',
                                        isDirty
                                            ? 'hidden group-hover:flex'
                                            : isActive
                                              ? 'flex'
                                              : 'opacity-0 group-hover:opacity-100'
                                    )}
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </span>
                        </div>
                    )
                })}
            </div>
            <div className="shrink-0 flex items-center gap-1 pl-1 pr-2">
                {activePath && (
                    <button
                        type="button"
                        aria-label={`More for ${nameOf(activePath)}`}
                        aria-haspopup="menu"
                        aria-expanded={menu !== null}
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect()
                            openMenuAt(activePath, box.right - 215, box.bottom + 4)
                        }}
                        className={iconButtonClass}
                    >
                        <MoreHorizontal className="w-4 h-4" />
                    </button>
                )}
                <button
                    type="button"
                    onClick={onQuickOpen}
                    aria-label="Go to file"
                    className="shrink-0 font-mono text-[11px] text-[#6B6A69] border border-[#2A2A2A] rounded-[5px] px-1.5 hover:text-[#D6D5D4] outline-none cursor-pointer"
                >
                    ⌘P
                </button>
            </div>
            {menu && (
                <EditorMenu
                    label={nameOf(menu.path)}
                    point={menu.point}
                    groups={menuGroups(menu.path)}
                    onClose={closeMenu}
                    returnFocusRef={stripRef}
                />
            )}
        </div>
    )
}

/** the path of the open file under the tabs (I4): folder › folder › file */
export const Breadcrumb: React.FC<{ path: string }> = ({ path }) => {
    const parts = path.split('/')
    return (
        <nav
            aria-label="Path"
            className="h-6 shrink-0 flex items-center gap-1 px-3 text-[12px] text-[#7B7A79] whitespace-nowrap overflow-hidden select-none"
        >
            {parts.map((part, index) => {
                const isLast = index === parts.length - 1
                return (
                    <React.Fragment key={`${index}:${part}`}>
                        {index > 0 && (
                            <ChevronRight
                                aria-hidden="true"
                                className="w-3 h-3 shrink-0 opacity-70"
                            />
                        )}
                        {isLast ? (
                            <span className="flex items-center gap-1 min-w-0 text-[#D6D5D4]">
                                <FileIcon path={path} />
                                <span className="truncate">{part}</span>
                            </span>
                        ) : (
                            <span className="shrink-0">{part}</span>
                        )}
                    </React.Fragment>
                )
            })}
        </nav>
    )
}
