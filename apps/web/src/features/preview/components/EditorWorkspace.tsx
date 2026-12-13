import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import React from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { sessionFilesAPI, type SessionFileContent } from '@/features/preview/api/sessionFiles'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    buildEditorTree,
    cleanEditorPath,
    lineReference,
    parentFolders,
    quickOpenResults,
    type EditorTreeNode,
} from '@/features/preview/lib/editorFiles'
import {
    createCompartments,
    editorExtensions,
    languageFor,
    readOnlyExtension,
} from '@/features/preview/lib/editorSetup'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

/** a file asked for from outside the tab: /open, "Open in Editor" in Changes */
export interface EditorRequest {
    path: string
    line?: number
    /** a new id on each ask, so the same file can be asked for twice */
    id: number
}

interface EditorWorkspaceProps {
    sessionId?: string
    request?: EditorRequest | null
    /** the tab shows: ⌘P only works then */
    isVisible: boolean
    machineStatus: MachineStatus
    onResume?: () => void
    isResuming?: boolean
    /** puts "path:7-8" in the prompt box (ED8-B) */
    onAddToChat?: (text: string) => void
}

const RECENT_LIMIT = 10
const filesShownKey = (sessionId: string) => `december:editor-files:${sessionId}`

const readFilesShown = (sessionId?: string) => {
    if (!sessionId) return false
    try {
        return window.localStorage.getItem(filesShownKey(sessionId)) === '1'
    } catch (error) {
        console.warn('[Editor] could not read the Files setting', error)
        return false
    }
}

const writeFilesShown = (sessionId: string | undefined, shown: boolean) => {
    if (!sessionId) return
    try {
        window.localStorage.setItem(filesShownKey(sessionId), shown ? '1' : '0')
    } catch (error) {
        console.warn('[Editor] could not save the Files setting', error)
    }
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

const barButtonClass =
    'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium text-[#D6D5D4] hover:text-white hover:bg-white/[0.06] transition-colors outline-none cursor-pointer'

/** one row of the Files list; folders open and close */
const TreeRows: React.FC<{
    nodes: EditorTreeNode[]
    depth: number
    openFolders: Set<string>
    toggleFolder: (path: string) => void
    openPath: string | null
    changed: Set<string>
    onOpen: (path: string) => void
}> = ({ nodes, depth, openFolders, toggleFolder, openPath, changed, onOpen }) => (
    <>
        {nodes.map((node) => {
            const isOpen = openFolders.has(node.path)
            return (
                <React.Fragment key={`${node.isFolder ? 'd' : 'f'}:${node.path}`}>
                    <button
                        type="button"
                        title={node.path}
                        onClick={() =>
                            node.isFolder ? toggleFolder(node.path) : onOpen(node.path)
                        }
                        style={{ paddingLeft: 8 + depth * 12 }}
                        className={cn(
                            'w-full flex items-center gap-1 pr-2 py-[3px] rounded-md text-left text-[12.5px] outline-none cursor-pointer',
                            node.path === openPath
                                ? 'bg-[#262626] text-white'
                                : changed.has(node.path)
                                  ? 'text-[#E8C08A] hover:bg-white/[0.04]'
                                  : 'text-[#8E8D8C] hover:text-[#D6D5D4] hover:bg-white/[0.04]'
                        )}
                    >
                        {node.isFolder ? (
                            isOpen ? (
                                <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                            ) : (
                                <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                            )
                        ) : (
                            <span className="w-3 shrink-0" />
                        )}
                        <span className="truncate">{node.name}</span>
                    </button>
                    {node.isFolder && isOpen && (
                        <TreeRows
                            nodes={node.children}
                            depth={depth + 1}
                            openFolders={openFolders}
                            toggleFolder={toggleFolder}
                            openPath={openPath}
                            changed={changed}
                            onOpen={onOpen}
                        />
                    )}
                </React.Fragment>
            )
        })}
    </>
)

/**
 * The Editor tab (ED1-B): one file of the session workspace in CodeMirror. ⌘S saves it to
 * the sandbox, ⌘P opens another file, Files shows the list. It stays mounted while other
 * tabs show, so unsaved text is kept.
 */
export const EditorWorkspace: React.FC<EditorWorkspaceProps> = ({
    sessionId,
    request,
    isVisible,
    machineStatus,
    onResume,
    isResuming = false,
    onAddToChat,
}) => {
    const queryClient = useQueryClient()
    const [openPath, setOpenPath] = React.useState<string | null>(null)
    const [pendingLine, setPendingLine] = React.useState<number | null>(null)
    const [recent, setRecent] = React.useState<string[]>([])
    const [filesShown, setFilesShown] = React.useState(() => readFilesShown(sessionId))
    const [openFolders, setOpenFolders] = React.useState<Set<string>>(() => new Set())
    const [isQuickOpen, setIsQuickOpen] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [pickedIndex, setPickedIndex] = React.useState(0)
    const [isDirty, setIsDirty] = React.useState(false)
    const [isSaving, setIsSaving] = React.useState(false)
    const [saveError, setSaveError] = React.useState<string | null>(null)
    /** the file on the machine changed while there was unsaved text (ED7-A) */
    const [agentText, setAgentText] = React.useState<string | null>(null)
    /** another file was asked for while this one has unsaved text */
    const [leaveTo, setLeaveTo] = React.useState<{ path: string; line?: number } | null>(null)
    /** the picked lines and where "Add to chat" sits (ED8-B) */
    const [picked, setPicked] = React.useState<{
        from: number
        to: number
        top: number
        left: number
    } | null>(null)

    const hostRef = React.useRef<HTMLDivElement>(null)
    const mainRef = React.useRef<HTMLDivElement>(null)
    const viewRef = React.useRef<EditorView | null>(null)
    const compartmentsRef = React.useRef(createCompartments())
    /** the text the machine has, as far as the tab knows */
    const savedTextRef = React.useRef('')
    /** the file whose text is in the editor (the ref for callbacks, the state to show it) */
    const loadedPathRef = React.useRef<string | null>(null)
    const [loadedPath, setLoadedPath] = React.useState<string | null>(null)
    const saveRef = React.useRef<() => void>(() => undefined)

    const isReady = machineStatus === 'ready'
    const hasMachine = machineStatus !== 'none'

    // a new session: nothing of the last one stays
    React.useEffect(() => {
        setOpenPath(null)
        setRecent([])
        setFilesShown(readFilesShown(sessionId))
        setIsDirty(false)
        setAgentText(null)
        setLeaveTo(null)
        loadedPathRef.current = null
        setLoadedPath(null)
        savedTextRef.current = ''
        viewRef.current?.destroy()
        viewRef.current = null
    }, [sessionId])

    React.useEffect(
        () => () => {
            viewRef.current?.destroy()
            viewRef.current = null
        },
        []
    )

    const fileQuery = useQuery({
        queryKey: ['session-file', sessionId, openPath],
        queryFn: () => sessionFilesAPI.getSessionFile(sessionId as string, openPath as string),
        enabled: Boolean(sessionId && openPath && hasMachine),
        // the file is read from the session machine: a focus must not wake a paused one
        refetchOnWindowFocus: false,
    })
    const file: SessionFileContent | undefined = fileQuery.data

    const listQuery = useQuery({
        queryKey: ['session-files', sessionId],
        queryFn: () => sessionFilesAPI.listSessionFiles(sessionId as string),
        enabled: Boolean(sessionId && isReady && (filesShown || isQuickOpen)),
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    })

    const diffs = useWorkspaceFileDiffs()
    const changedPaths = React.useMemo(
        () => diffs.filter((d) => d.action !== 'deleted').map((d) => cleanEditorPath(d.filePath)),
        [diffs]
    )
    const changedSet = React.useMemo(() => new Set(changedPaths), [changedPaths])
    const tree = React.useMemo(() => buildEditorTree(listQuery.data?.files ?? []), [listQuery.data])

    const isReadOnly = !isReady || Boolean(file?.binary) || Boolean(file?.truncated)

    // ---------- opening a file ----------

    const reallyOpen = React.useCallback((path: string, line?: number) => {
        const clean = cleanEditorPath(path)
        if (!clean) return
        setOpenPath(clean)
        setPendingLine(line ?? null)
        setRecent((prev) => [clean, ...prev.filter((p) => p !== clean)].slice(0, RECENT_LIMIT))
        setOpenFolders((prev) => new Set([...prev, ...parentFolders(clean)]))
        setIsQuickOpen(false)
        setLeaveTo(null)
        setPicked(null)
    }, [])

    const isDirtyRef = React.useRef(isDirty)
    isDirtyRef.current = isDirty
    const openPathRef = React.useRef(openPath)
    openPathRef.current = openPath

    const openFile = React.useCallback(
        (path: string, line?: number) => {
            const clean = cleanEditorPath(path)
            if (isDirtyRef.current && clean !== openPathRef.current) {
                setIsQuickOpen(false)
                setLeaveTo({ path: clean, line })
                return
            }
            if (clean === openPathRef.current && line && viewRef.current) {
                // the same file at another line: move there, keep the text
                setPendingLine(line)
                return
            }
            reallyOpen(clean, line)
        },
        [reallyOpen]
    )

    React.useEffect(() => {
        if (request) openFile(request.path, request.line)
        // only a new ask opens a file
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request?.id])

    // ---------- the editor ----------

    const handleChange = React.useCallback((view: EditorView) => {
        const doc = view.state.doc
        const saved = savedTextRef.current
        setIsDirty(doc.length !== saved.length || doc.toString() !== saved)
        setPicked(null)
    }, [])

    const putText = React.useCallback(
        (path: string, text: string, readOnly: boolean) => {
            const host = hostRef.current
            if (!host) return
            const compartments = compartmentsRef.current
            const state = EditorState.create({
                doc: text,
                extensions: editorExtensions({
                    compartments,
                    path,
                    readOnly,
                    onSave: () => saveRef.current(),
                    onChange: handleChange,
                }),
            })
            if (viewRef.current) viewRef.current.setState(state)
            else viewRef.current = new EditorView({ state, parent: host })
            savedTextRef.current = text
            loadedPathRef.current = path
            setLoadedPath(path)
            setIsDirty(false)
            setAgentText(null)
            setSaveError(null)
        },
        [handleChange]
    )

    // the file came back: a new file goes in; the same file again is December's edit
    React.useEffect(() => {
        if (!file || !openPath || cleanEditorPath(file.path) !== openPath) return
        const text = file.content
        if (loadedPathRef.current !== openPath) {
            putText(openPath, text, isReadOnly)
            return
        }
        if (text === savedTextRef.current) return
        const view = viewRef.current
        if (!view) return
        if (isDirtyRef.current) {
            setAgentText(text)
            return
        }
        // no unsaved text: the new text goes in where the reader is
        const scroll = view.scrollDOM.scrollTop
        savedTextRef.current = text
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
        view.scrollDOM.scrollTop = scroll
        setIsDirty(false)
        // isReadOnly is applied by its own effect
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [file, openPath, putText])

    // paused, binary or too big: no typing
    React.useEffect(() => {
        const view = viewRef.current
        if (!view) return
        view.dispatch({
            effects: compartmentsRef.current.readOnly.reconfigure(readOnlyExtension(isReadOnly)),
        })
    }, [isReadOnly, openPath, file])

    // the language follows the file
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !openPath) return
        view.dispatch({
            effects: compartmentsRef.current.language.reconfigure(languageFor(openPath)),
        })
    }, [openPath, file])

    // a line asked for: the cursor goes there, in the middle of the view
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !pendingLine || loadedPathRef.current !== openPath) return
        const line = view.state.doc.line(Math.min(Math.max(pendingLine, 1), view.state.doc.lines))
        view.dispatch({
            selection: EditorSelection.cursor(line.from),
            effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        })
        setPendingLine(null)
    }, [pendingLine, openPath, file])

    // the host div is new after an empty screen (no sandbox): the editor moves into it
    React.useEffect(() => {
        const view = viewRef.current
        const host = hostRef.current
        if (view && host && view.dom.parentElement !== host) {
            host.appendChild(view.dom)
            view.requestMeasure()
        }
    })

    // a hidden editor has no size: measure again when the tab shows
    React.useEffect(() => {
        if (isVisible) viewRef.current?.requestMeasure()
    }, [isVisible])

    // ED7-A: December changed the open file (its diff moved): read it again
    const openDiff = React.useMemo(
        () => diffs.find((d) => cleanEditorPath(d.filePath) === openPath)?.diff ?? '',
        [diffs, openPath]
    )
    const lastDiffRef = React.useRef<{ path: string | null; diff: string }>({
        path: null,
        diff: '',
    })
    const refetchFile = fileQuery.refetch
    React.useEffect(() => {
        const last = lastDiffRef.current
        lastDiffRef.current = { path: openPath, diff: openDiff }
        if (last.path !== openPath || last.diff === openDiff) return
        if (loadedPathRef.current !== openPath) return
        void refetchFile()
    }, [openDiff, openPath, refetchFile])

    // ---------- saving ----------

    /** true when the text is on the machine */
    const save = React.useCallback(async (): Promise<boolean> => {
        const view = viewRef.current
        const path = loadedPathRef.current
        if (!view || !path || !sessionId || isReadOnly) return false
        if (!isReady) {
            setSaveError('Resume the computer to save.')
            return false
        }
        const text = view.state.doc.toString()
        setIsSaving(true)
        setSaveError(null)
        try {
            await sessionFilesAPI.saveSessionFile(sessionId, path, text)
            savedTextRef.current = text
            const stillDirty = view.state.doc.toString() !== text
            setIsDirty(stillDirty)
            setAgentText(null)
            queryClient.setQueryData<SessionFileContent>(
                ['session-file', sessionId, path],
                (prev) => ({ ...(prev ?? { path }), path, content: text })
            )
            return !stillDirty
        } catch (error) {
            setSaveError(errorText(error, 'Could not save the file.'))
            return false
        } finally {
            setIsSaving(false)
        }
    }, [isReadOnly, isReady, queryClient, sessionId])

    React.useEffect(() => {
        saveRef.current = () => void save()
    }, [save])

    // ---------- ⌘P ----------

    React.useEffect(() => {
        if (!isVisible) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (
                (event.metaKey || event.ctrlKey) &&
                !event.shiftKey &&
                event.key.toLowerCase() === 'p'
            ) {
                event.preventDefault()
                setQuery('')
                setPickedIndex(0)
                setIsQuickOpen(true)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isVisible])

    const results = React.useMemo(
        () =>
            isQuickOpen
                ? quickOpenResults({
                      files: listQuery.data?.files ?? [],
                      recent: recent.filter((p) => p !== openPath),
                      changed: changedPaths,
                      query,
                  })
                : [],
        [isQuickOpen, listQuery.data, recent, openPath, changedPaths, query]
    )

    const openQuickOpen = () => {
        setQuery('')
        setPickedIndex(0)
        setIsQuickOpen(true)
    }

    // ---------- picked lines (ED8-B) ----------

    const readPicked = React.useCallback(() => {
        const view = viewRef.current
        const main = mainRef.current
        if (!view || !main || !onAddToChat) return
        const range = view.state.selection.main
        if (range.empty) {
            setPicked(null)
            return
        }
        const from = view.state.doc.lineAt(range.from).number
        const to = view.state.doc.lineAt(range.to).number
        const coords = view.coordsAtPos(range.head)
        if (!coords) {
            setPicked(null)
            return
        }
        const box = main.getBoundingClientRect()
        setPicked({
            from,
            to,
            top: Math.min(Math.max(coords.bottom - box.top + 6, 40), box.height - 32),
            left: Math.min(Math.max(coords.left - box.left, 12), box.width - 110),
        })
    }, [onAddToChat])

    const toggleFiles = () => {
        const next = !filesShown
        setFilesShown(next)
        writeFilesShown(sessionId, next)
        if (next && openPath)
            setOpenFolders((prev) => new Set([...prev, ...parentFolders(openPath)]))
    }

    const toggleFolder = React.useCallback((path: string) => {
        setOpenFolders((prev) => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })
    }, [])

    // ---------- the screen ----------

    if (!hasMachine) {
        return <WorkspaceEmptyState art="terminal" title="No sandbox running" />
    }
    if (machineStatus === 'starting' && !openPath) {
        return <WorkspaceEmptyState art="starting" title="Starting the computer…" />
    }

    const resumeButton = onResume && (
        <button
            type="button"
            onClick={onResume}
            disabled={isResuming}
            className={cn(listActionButtonClass, 'disabled:opacity-60 disabled:cursor-default')}
        >
            {isResuming ? 'Resuming…' : 'Resume'}
        </button>
    )

    const slash = openPath ? openPath.lastIndexOf('/') : -1
    const folder = openPath && slash >= 0 ? openPath.slice(0, slash + 1) : ''
    const name = openPath ? openPath.slice(slash + 1) : ''
    const showEditor = Boolean(openPath && loadedPath === openPath)

    return (
        <div
            data-testid="editor-workspace"
            className="flex-1 min-h-0 flex bg-[var(--ws-bg,#191919)] relative"
        >
            {filesShown && (
                <aside
                    aria-label="Files"
                    className="w-[200px] shrink-0 border-r border-[#242323] overflow-y-auto overflow-x-hidden py-2 px-1.5 [scrollbar-width:thin]"
                >
                    {!isReady ? (
                        <div className="px-2 flex flex-col items-start gap-2 text-[12.5px] text-[#8F8E8D]">
                            The computer is paused
                            {resumeButton}
                        </div>
                    ) : listQuery.isLoading ? (
                        <div className="px-2 flex flex-col gap-2.5 pt-1" aria-busy="true">
                            {[70, 52, 64, 40].map((width) => (
                                <Skeleton
                                    key={width}
                                    className="h-2.5 bg-white/[0.05] rounded"
                                    style={{ width: `${width}%` }}
                                />
                            ))}
                        </div>
                    ) : listQuery.isError ? (
                        <div className="px-2 text-[12.5px] text-[#8F8E8D]">
                            {errorText(listQuery.error, 'Could not list the files.')}
                        </div>
                    ) : (
                        <TreeRows
                            nodes={tree}
                            depth={0}
                            openFolders={openFolders}
                            toggleFolder={toggleFolder}
                            openPath={openPath}
                            changed={changedSet}
                            onOpen={openFile}
                        />
                    )}
                </aside>
            )}

            <div ref={mainRef} className="flex-1 min-w-0 flex flex-col relative">
                <div className="h-9 shrink-0 flex items-center gap-2.5 pl-2 pr-2.5 border-b border-[#242323]">
                    <button
                        type="button"
                        aria-pressed={filesShown}
                        onClick={toggleFiles}
                        className={cn(
                            'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium transition-colors outline-none cursor-pointer',
                            filesShown
                                ? 'bg-[#262626] text-white'
                                : 'text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04]'
                        )}
                    >
                        Files
                    </button>
                    <button
                        type="button"
                        onClick={openQuickOpen}
                        title={openPath ?? 'Go to file'}
                        className="flex-1 min-w-0 truncate text-left font-mono text-[12px] text-[#8F8E8D] outline-none cursor-pointer"
                    >
                        {openPath ? (
                            <>
                                {folder}
                                <span className="text-[#D6D5D4]">{name}</span>
                            </>
                        ) : (
                            'Go to file'
                        )}
                    </button>
                    {isDirty && (
                        <span
                            data-testid="editor-unsaved"
                            title="Not saved"
                            className="w-[7px] h-[7px] rounded-full bg-[#EDEDEF] shrink-0"
                        />
                    )}
                    {isSaving && (
                        <span className="shrink-0 text-[12px] text-[#6B6A69]">Saving…</span>
                    )}
                    {openPath && !isReady && (
                        <span className="shrink-0 text-[12px] text-[#6B6A69]">
                            {machineStatus === 'paused' ? 'Paused, read only' : 'Read only'}
                        </span>
                    )}
                    {openPath && isReady && (file?.binary || file?.truncated) && (
                        <span className="shrink-0 text-[12px] text-[#6B6A69]">Read only</span>
                    )}
                    {openPath && machineStatus === 'paused' && onResume && (
                        <button
                            type="button"
                            onClick={onResume}
                            disabled={isResuming}
                            className={barButtonClass}
                        >
                            {isResuming ? 'Resuming…' : 'Resume'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={openQuickOpen}
                        aria-label="Go to file"
                        className="shrink-0 font-mono text-[11px] text-[#6B6A69] border border-[#2A2A2A] rounded-[5px] px-1.5 hover:text-[#D6D5D4] outline-none cursor-pointer"
                    >
                        ⌘P
                    </button>
                </div>

                {leaveTo && (
                    <div className="shrink-0 flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] text-[#8F8E8D] border-b border-[#242323] bg-[#1C1C1C]">
                        <span className="flex-1 min-w-0 truncate">{name} has unsaved changes</span>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={async () => {
                                const next = leaveTo
                                if (await save()) reallyOpen(next.path, next.line)
                            }}
                        >
                            Save
                        </button>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={() => {
                                setIsDirty(false)
                                reallyOpen(leaveTo.path, leaveTo.line)
                            }}
                        >
                            Discard
                        </button>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={() => setLeaveTo(null)}
                        >
                            Cancel
                        </button>
                    </div>
                )}

                {agentText !== null && (
                    <div className="shrink-0 flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] text-[#8F8E8D] border-b border-[#242323] bg-[#1C1C1C]">
                        <span className="flex-1 min-w-0 truncate">December changed this file</span>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={() => {
                                if (openPath) putText(openPath, agentText, isReadOnly)
                            }}
                        >
                            Reload
                        </button>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={() => {
                                // the next save writes over December's text
                                savedTextRef.current = agentText
                                setAgentText(null)
                            }}
                        >
                            Keep mine
                        </button>
                    </div>
                )}

                {saveError && (
                    <div
                        role="alert"
                        className="shrink-0 flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] text-[#F87171] border-b border-[#242323]"
                    >
                        <span className="flex-1 min-w-0 truncate">{saveError}</span>
                        <button
                            type="button"
                            className={barButtonClass}
                            onClick={() => setSaveError(null)}
                        >
                            Close
                        </button>
                    </div>
                )}

                {/* the editor stays in the page, hidden while nothing is loaded */}
                <div
                    ref={hostRef}
                    data-testid="editor-host"
                    onMouseUp={readPicked}
                    onKeyUp={readPicked}
                    className={cn('flex-1 min-h-0 overflow-hidden', !showEditor && 'hidden')}
                />

                {!showEditor &&
                    (!openPath ? (
                        <WorkspaceEmptyState art="changes" title="No file open">
                            <button
                                type="button"
                                onClick={openQuickOpen}
                                className={listActionButtonClass}
                            >
                                Open a file
                            </button>
                        </WorkspaceEmptyState>
                    ) : fileQuery.isLoading ? (
                        <div className="p-4 flex flex-col gap-2.5" aria-busy="true">
                            {[52, 38, 64, 30, 46].map((width) => (
                                <Skeleton
                                    key={width}
                                    className="h-2.5 bg-white/[0.05] rounded"
                                    style={{ width: `${width}%` }}
                                />
                            ))}
                        </div>
                    ) : fileQuery.isError ? (
                        <div className="p-4 text-[12.5px] text-[#8F8E8D]">
                            {errorText(fileQuery.error, 'Could not load the file.')}
                        </div>
                    ) : null)}

                {showEditor && file?.binary && (
                    <div className="absolute inset-x-0 top-9 bottom-0 flex items-center justify-center bg-[var(--ws-bg,#191919)] text-[13px] text-[#8E8D8C]">
                        Binary file
                    </div>
                )}

                {picked && onAddToChat && openPath && (
                    <button
                        type="button"
                        data-testid="editor-add-to-chat"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                            onAddToChat(lineReference(openPath, picked.from, picked.to))
                            setPicked(null)
                        }}
                        style={{ top: picked.top, left: picked.left }}
                        className="absolute z-20 px-2.5 py-1 rounded-[7px] bg-[#262626] text-[12px] font-medium text-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] hover:bg-[#2E2E2E] outline-none cursor-pointer"
                    >
                        Add to chat
                    </button>
                )}
            </div>

            {isQuickOpen && (
                <>
                    <div
                        className="absolute inset-0 z-30"
                        onMouseDown={() => setIsQuickOpen(false)}
                        aria-hidden="true"
                    />
                    <div
                        role="dialog"
                        aria-label="Go to file"
                        className="absolute left-1/2 top-11 z-40 -translate-x-1/2 w-[440px] max-w-[calc(100%-24px)] bg-[#1E1E1E] border border-[#2A2928] rounded-2xl p-1 shadow-lg shadow-black/40 flex flex-col animate-in fade-in zoom-in-95 duration-150"
                    >
                        <input
                            autoFocus
                            value={query}
                            placeholder="Go to file"
                            onChange={(event) => {
                                setQuery(event.target.value)
                                setPickedIndex(0)
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                    event.preventDefault()
                                    setIsQuickOpen(false)
                                } else if (event.key === 'ArrowDown') {
                                    event.preventDefault()
                                    setPickedIndex((i) => Math.min(i + 1, results.length - 1))
                                } else if (event.key === 'ArrowUp') {
                                    event.preventDefault()
                                    setPickedIndex((i) => Math.max(i - 1, 0))
                                } else if (event.key === 'Enter') {
                                    event.preventDefault()
                                    const pick = results[pickedIndex]
                                    if (pick) openFile(pick)
                                }
                            }}
                            className="w-full bg-transparent px-3 py-2 text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none border-b border-[#2A2928] mb-1"
                        />
                        <div className="max-h-[300px] overflow-y-auto flex flex-col">
                            {results.length === 0 ? (
                                <div className="px-3 py-2 text-[12.5px] text-[#8F8E8D]">
                                    {!isReady && !query
                                        ? 'Resume the computer to search files'
                                        : listQuery.isLoading
                                          ? 'Loading…'
                                          : 'No matching files'}
                                </div>
                            ) : (
                                results.map((path, index) => {
                                    const cut = path.lastIndexOf('/')
                                    return (
                                        <button
                                            key={path}
                                            type="button"
                                            onMouseEnter={() => setPickedIndex(index)}
                                            onClick={() => openFile(path)}
                                            className={cn(
                                                'flex items-baseline gap-2.5 px-3 py-1.5 rounded-xl text-left text-[12.5px] text-[#EDEDEF] outline-none cursor-pointer min-w-0',
                                                pickedIndex === index && 'bg-[#252525]'
                                            )}
                                        >
                                            <span className="shrink-0">{path.slice(cut + 1)}</span>
                                            <span className="truncate text-[#8F8E8D]">
                                                {cut > 0 ? path.slice(0, cut) : ''}
                                            </span>
                                        </button>
                                    )
                                })
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    )
}
