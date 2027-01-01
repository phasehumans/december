import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react'
import React from 'react'

import { useFileRowMenu } from './EditorMenu'
import { FileIcon } from './FileIcon'

import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import {
    folderOf,
    visibleTreeRows,
    type ChangeMarker,
    type EditorTreeNode,
} from '@/features/preview/lib/editorFiles'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

const ROW_HEIGHT = 22
// U5-B: roomier desktop rows (the phone keeps today's list)
const DESKTOP_ROW_HEIGHT = 26
// compact rows for the narrow sidebar: 8 px more per level, like VS Code
const INDENT = 8
const ROW_LEFT = 8

export const MARKER_CLASS: Record<ChangeMarker, string> = {
    M: 'text-[#E2C08D]',
    A: 'text-[#73C991]',
    D: 'text-[#F48771]',
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

export interface ExplorerProps {
    /** the phone keeps today's plain list (I9): no header, no menus */
    variant: 'desktop' | 'phone'
    tree: EditorTreeNode[]
    hasList: boolean
    isLoading: boolean
    error: unknown
    isReady: boolean
    isStarting: boolean
    activePath: string | null
    openFolders: Set<string>
    onOpenFolders: (next: Set<string>) => void
    markers: Map<string, ChangeMarker>
    foldersWithChanges: Set<string>
    /** files .gitignore leaves out, and folders of only such files: greyed rows */
    ignored?: Set<string>
    /** preview: a single click (I3) */
    onOpen: (path: string, preview: boolean) => void
    onRefresh: () => void
    /** the right-click menu of a row */
    menuRows: (path: string, isFolder: boolean) => MenuRowSpec[]
}

/**
 * All files of the session machine as a tree with chevrons, file icons, indent guides and
 * the changed files' letters. Arrow keys move, Enter opens. Right-click: the file's menu
 * (M-R). Files are made, renamed and deleted by December, not here (R5).
 */
export const Explorer: React.FC<ExplorerProps> = ({
    variant,
    tree,
    hasList,
    isLoading,
    error,
    isReady,
    isStarting,
    activePath,
    openFolders,
    onOpenFolders,
    markers,
    foldersWithChanges,
    ignored,
    onOpen,
    onRefresh,
    menuRows,
}) => {
    const isDesktop = variant === 'desktop'
    const treeRef = React.useRef<HTMLDivElement | null>(null)
    const [focusedPath, setFocusedPath] = React.useState<string | null>(activePath)
    const { hostRef, openMenu, menu } = useFileRowMenu({
        rowsOf: menuRows,
        returnFocusRef: treeRef,
    })

    const rows = React.useMemo(() => visibleTreeRows(tree, openFolders), [tree, openFolders])

    // the open file shows in the tree: its row gets the focus mark and comes into sight
    React.useEffect(() => {
        if (!activePath) return
        setFocusedPath(activePath)
    }, [activePath])
    React.useEffect(() => {
        if (!focusedPath) return
        const row = Array.from<HTMLElement>(
            treeRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []
        ).find((element) => element.dataset.path === focusedPath)
        row?.scrollIntoView?.({ block: 'nearest' })
    }, [focusedPath, rows])

    const openFolder = (path: string, open: boolean) => {
        const next = new Set(openFolders)
        if (open) next.add(path)
        else next.delete(path)
        onOpenFolders(next)
    }

    const onTreeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (rows.length === 0) return
        const at = rows.findIndex((row) => row.node.path === focusedPath)
        const current = at === -1 ? null : rows[at]
        const move = (index: number) => {
            const row = rows[Math.min(Math.max(index, 0), rows.length - 1)]
            if (row) setFocusedPath(row.node.path)
        }
        switch (event.key) {
            case 'ArrowDown': {
                event.preventDefault()
                move(at + 1)
                break
            }
            case 'ArrowUp': {
                event.preventDefault()
                move(at === -1 ? 0 : at - 1)
                break
            }
            case 'ArrowRight': {
                event.preventDefault()
                if (!current?.node.isFolder) break
                if (!openFolders.has(current.node.path)) openFolder(current.node.path, true)
                else if (current.node.children.length > 0) move(at + 1)
                break
            }
            case 'ArrowLeft': {
                event.preventDefault()
                if (!current) break
                if (current.node.isFolder && openFolders.has(current.node.path)) {
                    openFolder(current.node.path, false)
                } else {
                    const parent = folderOf(current.node.path)
                    if (parent) setFocusedPath(parent)
                }
                break
            }
            case 'Enter': {
                event.preventDefault()
                if (!current) break
                if (current.node.isFolder) {
                    openFolder(current.node.path, !openFolders.has(current.node.path))
                } else {
                    onOpen(current.node.path, false)
                }
                break
            }
            default:
                break
        }
    }

    const renderRow = ({ node, depth }: { node: EditorTreeNode; depth: number }) => {
        const isOpen = node.isFolder && openFolders.has(node.path)
        const marker = node.isFolder ? undefined : markers.get(node.path)
        const hasChanges = node.isFolder && foldersWithChanges.has(node.path)
        const isActive = !node.isFolder && node.path === activePath
        const isFocused = node.path === focusedPath
        return (
            <div
                key={`${node.isFolder ? 'd' : 'f'}:${node.path}`}
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={node.isFolder ? isOpen : undefined}
                aria-selected={isActive}
                title={node.path}
                data-path={node.path}
                onClick={() => {
                    setFocusedPath(node.path)
                    if (node.isFolder) openFolder(node.path, !isOpen)
                    else onOpen(node.path, isDesktop)
                }}
                onDoubleClick={() => {
                    if (!node.isFolder && isDesktop) onOpen(node.path, false)
                }}
                onContextMenu={(event) => {
                    if (!isDesktop) return
                    setFocusedPath(node.path)
                    openMenu(event, node.path, node.isFolder)
                }}
                style={{
                    paddingLeft: ROW_LEFT + depth * INDENT,
                    height: isDesktop ? DESKTOP_ROW_HEIGHT : ROW_HEIGHT,
                }}
                className={cn(
                    'group relative flex items-center gap-[3px] pr-1 cursor-pointer select-none',
                    isDesktop ? 'rounded-md text-[13px]' : 'rounded-[5px] text-[12.5px]',
                    isActive
                        ? 'bg-[#262626] text-white'
                        : marker
                          ? cn(
                                MARKER_CLASS[marker],
                                isDesktop
                                    ? 'hover:bg-white/[0.03] active:bg-white/[0.03]'
                                    : 'hover:bg-white/[0.04] active:bg-white/[0.04]'
                            )
                          : cn(
                                ignored?.has(node.path)
                                    ? 'text-[#5E5D5C] hover:text-[#8E8D8C]'
                                    : 'text-[#8E8D8C] hover:text-[#D6D5D4]',
                                isDesktop
                                    ? 'hover:bg-white/[0.03] active:bg-white/[0.03]'
                                    : 'hover:bg-white/[0.04] active:bg-white/[0.04]'
                            ),
                    isFocused && !isActive && (isDesktop ? 'bg-white/[0.03]' : 'bg-white/[0.04]'),
                    isFocused && 'group-focus-within/tree:ring-1 ring-inset ring-white/[0.12]'
                )}
            >
                {Array.from({ length: depth }, (_, level) => (
                    <span
                        key={level}
                        aria-hidden="true"
                        style={{ left: ROW_LEFT + level * INDENT + 5.5 }}
                        className="absolute top-0 bottom-0 w-px bg-[#2A2928]"
                    />
                ))}
                {node.isFolder ? (
                    <>
                        {isOpen ? (
                            <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                        ) : (
                            <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                        )}
                        {/* L1-B: a folder outline beside the chevron */}
                        {isDesktop &&
                            (isOpen ? (
                                <FolderOpen
                                    aria-hidden="true"
                                    strokeWidth={1.75}
                                    className="w-[13px] h-[13px] shrink-0 text-[#8E8D8C]"
                                />
                            ) : (
                                <Folder
                                    aria-hidden="true"
                                    strokeWidth={1.75}
                                    className="w-[13px] h-[13px] shrink-0 text-[#8E8D8C]"
                                />
                            ))}
                    </>
                ) : (
                    <>
                        <span className="w-3 shrink-0" />
                        {isDesktop && <FileIcon path={node.path} className="w-[13px] h-[13px]" />}
                    </>
                )}
                <span className={cn('flex-1 min-w-0 truncate', isDesktop && 'ml-0.5')}>
                    {node.name}
                </span>
                {marker && (
                    <span
                        data-testid="change-marker"
                        className={cn(
                            'shrink-0 w-3 text-center text-[11px] font-medium',
                            MARKER_CLASS[marker]
                        )}
                    >
                        {marker}
                    </span>
                )}
                {hasChanges && !isOpen && (
                    <span
                        data-testid="folder-change-dot"
                        aria-hidden="true"
                        className="shrink-0 mr-1 w-[5px] h-[5px] rounded-full bg-[#E2C08D]/80"
                    />
                )}
            </div>
        )
    }

    const body =
        isLoading || (isStarting && !hasList) ? (
            <div className="px-2 flex flex-col gap-2.5 pt-1" aria-busy="true">
                {[70, 52, 64, 40].map((width) => (
                    <Skeleton
                        key={width}
                        className="h-2.5 bg-white/[0.05] rounded"
                        style={{ width: `${width}%` }}
                    />
                ))}
            </div>
        ) : error && !hasList ? (
            <div className="px-2 flex flex-col items-start gap-2 text-[12.5px] text-[#8F8E8D]">
                {errorText(error, 'Could not list the files.')}
                {/* the header has no Refresh any more: a list that failed can be read again here */}
                <button type="button" onClick={onRefresh} className={listActionButtonClass}>
                    Try again
                </button>
            </div>
        ) : hasList ? (
            <div
                ref={treeRef}
                role="tree"
                aria-label="Files"
                tabIndex={0}
                onKeyDown={onTreeKeyDown}
                className={cn('group/tree outline-none', !isReady && 'opacity-60')}
            >
                {rows.map(renderRow)}
            </div>
        ) : null

    if (!isDesktop) {
        return <div className="flex flex-col">{body}</div>
    }

    return (
        <div ref={hostRef} className="relative flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 pb-2 chat-scrollbar">
                {body}
            </div>
            {menu}
        </div>
    )
}
