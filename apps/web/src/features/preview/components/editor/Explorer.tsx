import {
    ChevronsDownUp,
    ChevronDown,
    ChevronRight,
    Copy,
    FilePlus,
    FolderPlus,
    MessageSquare,
    MoreHorizontal,
    Pencil,
    RefreshCw,
    Trash2,
} from 'lucide-react'
import React from 'react'

import { EditorMenu, menuPointAt, type EditorMenuPoint } from './EditorMenu'
import { FileIcon } from './FileIcon'

import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { ModalActions } from '@/features/connections/components/ConnectionsUi'
import {
    folderOf,
    isValidFileName,
    nameOf,
    parentFolders,
    visibleTreeRows,
    type ChangeMarker,
    type EditorTreeNode,
} from '@/features/preview/lib/editorFiles'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { menuIconClass } from '@/features/sessions/components/SessionMenu'
import { Modal } from '@/shared/components/ui/Modal'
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

export const explorerIconButtonClass =
    'shrink-0 flex items-center justify-center w-[22px] h-[22px] rounded-md text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] transition-colors outline-none cursor-pointer focus-visible:bg-white/[0.06] disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-[#8E8D8C]'

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/** a name typed into the tree: a new file or folder, or a rename (I7, FL3-B) */
type Editing =
    | { kind: 'create'; folder: string; isFolder: boolean }
    | { kind: 'rename'; path: string; isFolder: boolean }

/** the box a new or renamed file's name is typed in; Enter keeps it, Esc leaves it */
const NameInput: React.FC<{
    initial: string
    depth: number
    isFolder: boolean
    onCommit: (name: string) => Promise<string | null>
    onCancel: () => void
}> = ({ initial, depth, isFolder, onCommit, onCancel }) => {
    const [value, setValue] = React.useState(initial)
    const [error, setError] = React.useState<string | null>(null)
    const [isPending, setIsPending] = React.useState(false)
    const inputRef = React.useRef<HTMLInputElement | null>(null)

    React.useEffect(() => {
        const input = inputRef.current
        if (!input) return
        input.focus()
        // a rename picks the name before its extension, like VS Code
        const dot = isFolder ? -1 : initial.lastIndexOf('.')
        input.setSelectionRange(0, dot > 0 ? dot : initial.length)
    }, [initial, isFolder])

    const commit = async () => {
        const name = value.trim()
        if (!name || name === initial) {
            onCancel()
            return
        }
        if (!isValidFileName(name)) {
            setError('This name cannot be used.')
            return
        }
        setIsPending(true)
        const failure = await onCommit(name)
        setIsPending(false)
        if (failure) {
            setError(failure)
            inputRef.current?.focus()
        }
    }

    return (
        <div style={{ paddingLeft: ROW_LEFT + depth * INDENT + 12 }} className="pr-2 py-[1px]">
            <input
                ref={inputRef}
                value={value}
                aria-label={isFolder ? 'Folder name' : 'File name'}
                aria-invalid={error ? true : undefined}
                disabled={isPending}
                onChange={(event) => {
                    setValue(event.target.value)
                    setError(null)
                }}
                onKeyDown={(event) => {
                    event.stopPropagation()
                    if (event.key === 'Enter') {
                        event.preventDefault()
                        void commit()
                    } else if (event.key === 'Escape') {
                        event.preventDefault()
                        onCancel()
                    }
                }}
                onBlur={() => {
                    if (!isPending && !error) void commit()
                }}
                className={cn(
                    'w-full h-[20px] rounded-[4px] bg-[#141414] border px-1.5 text-[12.5px] text-[#EDEDEF] outline-none',
                    error ? 'border-[#F87171]' : 'border-[#3A5A8C]'
                )}
            />
            {error && (
                <div role="alert" className="pt-0.5 text-[11.5px] text-[#F87171]">
                    {error}
                </div>
            )}
        </div>
    )
}

export interface ExplorerProps {
    /** the phone keeps today's plain list (I9): no header, no menus */
    variant: 'desktop' | 'phone'
    /** the Explorer | Search switch, shown at the left of the header */
    switcher?: React.ReactNode
    tree: EditorTreeNode[]
    hasList: boolean
    isLoading: boolean
    error: unknown
    isReady: boolean
    isStarting: boolean
    onResume?: () => void
    isResuming: boolean
    activePath: string | null
    openFolders: Set<string>
    onOpenFolders: (next: Set<string>) => void
    markers: Map<string, ChangeMarker>
    foldersWithChanges: Set<string>
    /** preview: a single click (I3) */
    onOpen: (path: string, preview: boolean) => void
    onRefresh: () => void
    /** each gives back an error to show, or null when it worked */
    onCreate: (path: string) => Promise<string | null>
    onRename: (from: string, to: string) => Promise<string | null>
    onDelete: (path: string) => Promise<string | null>
    /** FL3-B: folders */
    onCreateFolder: (path: string) => Promise<string | null>
    onRenameFolder: (from: string, to: string) => Promise<string | null>
    onDeleteFolder: (path: string) => Promise<string | null>
    onCopyPath: (path: string) => void
    onAddToChat?: (path: string) => void
    /** New file / New folder from the command list: a new id each time */
    createRequest?: { id: number; isFolder: boolean } | null
}

/**
 * The Explorer (I1, I2, I7): the files of the session machine as a tree with chevrons,
 * file icons, indent guides and the changed files' letters. Arrow keys move, Enter
 * opens. Right-click or ⋯: New file, New folder, Rename, Delete, Copy path, Add to chat.
 */
export const Explorer: React.FC<ExplorerProps> = ({
    variant,
    switcher,
    tree,
    hasList,
    isLoading,
    error,
    isReady,
    isStarting,
    onResume,
    isResuming,
    activePath,
    openFolders,
    onOpenFolders,
    markers,
    foldersWithChanges,
    onOpen,
    onRefresh,
    onCreate,
    onRename,
    onDelete,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onCopyPath,
    onAddToChat,
    createRequest,
}) => {
    const isDesktop = variant === 'desktop'
    const hostRef = React.useRef<HTMLDivElement | null>(null)
    const treeRef = React.useRef<HTMLDivElement | null>(null)
    const [focusedPath, setFocusedPath] = React.useState<string | null>(activePath)
    const [editing, setEditing] = React.useState<Editing | null>(null)
    const [menu, setMenu] = React.useState<{
        path: string
        isFolder: boolean
        point: EditorMenuPoint
    } | null>(null)
    const [deleting, setDeleting] = React.useState<{ path: string; isFolder: boolean } | null>(null)
    const [deleteError, setDeleteError] = React.useState<string | null>(null)
    const [isDeleting, setIsDeleting] = React.useState(false)
    const closeMenu = React.useCallback(() => setMenu(null), [])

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

    /** the folder a new file goes in from a row: the folder itself, or the file's folder */
    const folderFor = (path: string | null) => {
        if (!path) return ''
        const row = rows.find((item) => item.node.path === path)
        return row?.node.isFolder ? path : folderOf(path)
    }

    const startCreate = (folder: string, isFolder = false) => {
        if (folder) onOpenFolders(new Set([...openFolders, folder, ...parentFolders(folder)]))
        setEditing({ kind: 'create', folder, isFolder })
    }

    // the command list asks for a new file or folder where the focus is
    const startCreateRef = React.useRef(startCreate)
    startCreateRef.current = startCreate
    const folderForRef = React.useRef(folderFor)
    folderForRef.current = folderFor
    const focusedRef = React.useRef(focusedPath)
    focusedRef.current = focusedPath
    React.useEffect(() => {
        if (!createRequest) return
        startCreateRef.current(folderForRef.current(focusedRef.current), createRequest.isFolder)
    }, [createRequest])

    const commitEditing = async (name: string): Promise<string | null> => {
        if (!editing) return null
        if (editing.kind === 'create') {
            const path = editing.folder ? `${editing.folder}/${name}` : name
            const failure = await (editing.isFolder ? onCreateFolder(path) : onCreate(path))
            if (!failure) {
                setEditing(null)
                setFocusedPath(path)
            }
            return failure
        }
        const folder = folderOf(editing.path)
        const to = folder ? `${folder}/${name}` : name
        const failure = await (editing.isFolder
            ? onRenameFolder(editing.path, to)
            : onRename(editing.path, to))
        if (!failure) {
            setEditing(null)
            setFocusedPath(to)
        }
        return failure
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

    const menuGroups = (path: string, isFolder: boolean): MenuRowSpec[][] => [
        isReady
            ? [
                  {
                      id: 'new-file',
                      label: 'New file',
                      icon: <FilePlus className={menuIconClass} />,
                      onClick: () => startCreate(isFolder ? path : folderOf(path)),
                  },
                  {
                      id: 'new-folder',
                      label: 'New folder',
                      icon: <FolderPlus className={menuIconClass} />,
                      onClick: () => startCreate(isFolder ? path : folderOf(path), true),
                  },
                  {
                      id: 'rename',
                      label: 'Rename',
                      icon: <Pencil className={menuIconClass} />,
                      onClick: () => setEditing({ kind: 'rename', path, isFolder }),
                  },
              ]
            : [],
        [
            {
                id: 'copy-path',
                label: 'Copy path',
                icon: <Copy className={menuIconClass} />,
                onClick: () => onCopyPath(path),
            },
            ...(onAddToChat
                ? [
                      {
                          id: 'add-to-chat',
                          label: 'Add to chat',
                          icon: <MessageSquare className={menuIconClass} />,
                          onClick: () => onAddToChat(path),
                      },
                  ]
                : []),
        ],
        isReady
            ? [
                  {
                      id: 'delete',
                      label: 'Delete',
                      icon: <Trash2 className={menuIconClass} />,
                      tone: 'danger' as const,
                      onClick: () => {
                          setDeleteError(null)
                          setDeleting({ path, isFolder })
                      },
                  },
              ]
            : [],
    ]

    const openMenuAt = (path: string, isFolder: boolean, clientX: number, clientY: number) => {
        if (!hostRef.current) return
        setFocusedPath(path)
        setMenu({ path, isFolder, point: menuPointAt(hostRef.current, clientX, clientY) })
    }

    const confirmDelete = async () => {
        if (!deleting) return
        setIsDeleting(true)
        const failure = await (deleting.isFolder
            ? onDeleteFolder(deleting.path)
            : onDelete(deleting.path))
        setIsDeleting(false)
        if (failure) setDeleteError(failure)
        else setDeleting(null)
    }

    const createAt =
        editing?.kind === 'create'
            ? editing.folder
                ? rows.findIndex((row) => row.node.path === editing.folder)
                : -1
            : null
    const createDepth =
        editing?.kind === 'create' && editing.folder ? parentFolders(editing.folder).length + 1 : 0

    const renderRow = ({ node, depth }: { node: EditorTreeNode; depth: number }) => {
        const isOpen = node.isFolder && openFolders.has(node.path)
        const marker = node.isFolder ? undefined : markers.get(node.path)
        const hasChanges = node.isFolder && foldersWithChanges.has(node.path)
        const isActive = !node.isFolder && node.path === activePath
        const isFocused = node.path === focusedPath
        if (editing?.kind === 'rename' && editing.path === node.path) {
            return (
                <NameInput
                    key={`rename:${node.path}`}
                    initial={node.name}
                    depth={depth}
                    isFolder={node.isFolder}
                    onCommit={commitEditing}
                    onCancel={() => setEditing(null)}
                />
            )
        }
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
                    event.preventDefault()
                    openMenuAt(node.path, node.isFolder, event.clientX, event.clientY)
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
                                isDesktop ? 'hover:bg-white/[0.03]' : 'hover:bg-white/[0.04]'
                            )
                          : cn(
                                'text-[#8E8D8C] hover:text-[#D6D5D4]',
                                isDesktop ? 'hover:bg-white/[0.03]' : 'hover:bg-white/[0.04]'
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
                    isOpen ? (
                        <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                    ) : (
                        <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                    )
                ) : (
                    <>
                        <span className="w-3 shrink-0" />
                        {isDesktop && <FileIcon path={node.path} className="w-[13px] h-[13px]" />}
                    </>
                )}
                <span
                    className={cn(
                        'flex-1 min-w-0 truncate',
                        isDesktop && !node.isFolder && 'ml-0.5'
                    )}
                >
                    {node.name}
                </span>
                {isDesktop && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`More for ${node.name}`}
                        aria-haspopup="menu"
                        onClick={(event) => {
                            event.stopPropagation()
                            const box = event.currentTarget.getBoundingClientRect()
                            openMenuAt(node.path, node.isFolder, box.left, box.bottom + 2)
                        }}
                        className={cn(
                            'shrink-0 hidden group-hover:flex items-center justify-center w-4 h-4 rounded text-[#8E8D8C] hover:text-white hover:bg-white/[0.08] outline-none cursor-pointer',
                            menu?.path === node.path && 'flex'
                        )}
                    >
                        <MoreHorizontal className="w-3 h-3" />
                    </button>
                )}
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

    const createInput =
        createAt !== null ? (
            <NameInput
                key="create"
                initial=""
                depth={createDepth}
                isFolder={editing?.kind === 'create' && editing.isFolder}
                onCommit={commitEditing}
                onCancel={() => setEditing(null)}
            />
        ) : null

    const pausedHead = !isReady && !isStarting && (
        <div className="px-2 pb-2 flex items-center gap-2 text-[12.5px] text-[#8F8E8D]">
            <span className="flex-1 min-w-0 truncate">
                {hasList ? 'Paused' : 'The computer is paused'}
            </span>
            {onResume && (
                <button
                    type="button"
                    onClick={onResume}
                    disabled={isResuming}
                    className={cn(
                        listActionButtonClass,
                        'disabled:opacity-60 disabled:cursor-default'
                    )}
                >
                    {isResuming ? 'Resuming…' : 'Resume'}
                </button>
            )}
        </div>
    )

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
            <div className="px-2 text-[12.5px] text-[#8F8E8D]">
                {errorText(error, 'Could not list the files.')}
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
                {createAt === -1 && createInput}
                {rows.map((row, index) => (
                    <React.Fragment key={`${row.node.isFolder ? 'd' : 'f'}:${row.node.path}`}>
                        {renderRow(row)}
                        {createAt === index && createInput}
                    </React.Fragment>
                ))}
            </div>
        ) : null

    if (!isDesktop) {
        return (
            <div className="flex flex-col">
                {pausedHead}
                {body}
            </div>
        )
    }

    return (
        <div ref={hostRef} className="group/explorer relative flex-1 min-h-0 flex flex-col">
            <div className="h-9 shrink-0 flex items-center gap-0 pl-2 pr-1.5">
                {switcher}
                <span className="flex-1" />
                {/* U4-B: shown while the pointer is on the Explorer or focus is in it */}
                <div
                    data-testid="explorer-actions"
                    className="flex items-center opacity-0 transition-opacity duration-150 group-hover/explorer:opacity-100 group-focus-within/explorer:opacity-100"
                >
                    <button
                        type="button"
                        aria-label="New file"
                        title="New file"
                        disabled={!isReady || !hasList}
                        onClick={() => startCreate(folderFor(focusedPath))}
                        className={explorerIconButtonClass}
                    >
                        <FilePlus className="w-[15px] h-[15px]" strokeWidth={1.75} />
                    </button>
                    <button
                        type="button"
                        aria-label="New folder"
                        title="New folder"
                        disabled={!isReady || !hasList}
                        onClick={() => startCreate(folderFor(focusedPath), true)}
                        className={explorerIconButtonClass}
                    >
                        <FolderPlus className="w-[15px] h-[15px]" strokeWidth={1.75} />
                    </button>
                    <button
                        type="button"
                        aria-label="Refresh"
                        title="Refresh"
                        disabled={!isReady}
                        onClick={onRefresh}
                        className={explorerIconButtonClass}
                    >
                        <RefreshCw className="w-[14px] h-[14px]" strokeWidth={1.75} />
                    </button>
                    <button
                        type="button"
                        aria-label="Collapse all"
                        title="Collapse all"
                        onClick={() => onOpenFolders(new Set())}
                        className={explorerIconButtonClass}
                    >
                        <ChevronsDownUp className="w-[15px] h-[15px]" strokeWidth={1.75} />
                    </button>
                </div>
            </div>
            {pausedHead}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 pb-2 [scrollbar-width:thin]">
                {body}
            </div>
            {menu && (
                <EditorMenu
                    label={nameOf(menu.path)}
                    point={menu.point}
                    groups={menuGroups(menu.path, menu.isFolder)}
                    onClose={closeMenu}
                    returnFocusRef={treeRef}
                />
            )}
            <Modal
                isOpen={deleting !== null}
                onClose={() => setDeleting(null)}
                title={`Delete ${deleting ? nameOf(deleting.path) : ''}?`}
                description={
                    deleting?.isFolder
                        ? 'This deletes the folder and everything in it. You cannot undo this.'
                        : 'You cannot undo this.'
                }
                variant="premium"
                showLogo={false}
                sheetOnPhone
            >
                <form
                    onSubmit={(event) => {
                        event.preventDefault()
                        if (!isDeleting) void confirmDelete()
                    }}
                    className="flex flex-col gap-4"
                >
                    {deleteError && (
                        <div role="alert" className="text-[12.5px] text-[#F87171]">
                            {deleteError}
                        </div>
                    )}
                    <ModalActions
                        onCancel={() => setDeleting(null)}
                        submitLabel="Delete"
                        danger
                        isPending={isDeleting}
                    />
                </form>
            </Modal>
        </div>
    )
}
