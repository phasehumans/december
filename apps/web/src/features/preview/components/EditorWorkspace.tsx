import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { EditorBar, EditorLoading } from './editor/EditorBar'
import { EditorSidebar, type SidebarView } from './editor/EditorSidebar'
import { Breadcrumb, EditorTabs } from './editor/EditorTabs'
import { Explorer } from './editor/Explorer'
import { PhoneBar } from './editor/PhoneBar'
import { QuickOpen } from './editor/QuickOpen'
import { StatusBar } from './editor/StatusBar'
import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { sessionFilesAPI, type SessionFileContent } from '@/features/preview/api/sessionFiles'
import { useEditorFileActions } from '@/features/preview/hooks/useEditorFileActions'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    buildEditorTree,
    changedFolders,
    changeMarkers,
    cleanEditorPath,
    detectIndent,
    firstFileToOpen,
    lineReference,
    nameOf,
    parentFolders,
    quickOpenResults,
    type EditorIndent,
} from '@/features/preview/lib/editorFiles'
import {
    createCompartments,
    editorExtensions,
    indentExtension,
    languageFor,
    readOnlyExtension,
} from '@/features/preview/lib/editorSetup'
import {
    openEditorTab,
    pinEditorTab,
    readExplorerLayout,
    readPhoneFilesShown,
    readStoredTabs,
    renameEditorTab,
    tabAfterClose,
    writeExplorerLayout,
    writePhoneFilesShown,
    writeStoredTabs,
    type EditorTab,
} from '@/features/preview/lib/editorTabs'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { useIsPhone } from '@/shared/lib/useIsPhone'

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
const DEFAULT_INDENT: EditorIndent = { tabs: false, size: 2 }

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/** a tab's editor while another tab shows: its text, cursor and undo, and the saved text */
interface ParkedDoc {
    state: EditorState
    saved: string
    indent: EditorIndent
}

/** unsaved text asks first: before the tab closes, or (phone) before another file opens */
interface UnsavedAsk {
    path: string
    then: { open: string; line?: number } | null
}

/**
 * The Editor tab: the session workspace like an IDE. The Explorer (or Search) on the left,
 * the open files as tabs, CodeMirror, and a status bar. ⌘S saves to the sandbox, ⌘P opens
 * a file, ⌘B shows the Explorer, ⌘⇧F searches. It stays mounted while other tabs show, so
 * unsaved text is kept. A phone keeps one file and the Files list (I9).
 */
export const EditorWorkspace: React.FC<EditorWorkspaceProps> = (props) => {
    const { sessionId, request } = props
    // a request made before this session showed belongs to the last session
    const sessionRef = React.useRef(sessionId)
    const staleRequestRef = React.useRef<number | null>(null)
    if (sessionRef.current !== sessionId) {
        sessionRef.current = sessionId
        staleRequestRef.current = request?.id ?? null
    }
    const liveRequest = request && request.id !== staleRequestRef.current ? request : null
    // a new session: nothing of the last one stays
    return <EditorSession key={sessionId ?? 'none'} {...props} request={liveRequest} />
}

const EditorSession: React.FC<EditorWorkspaceProps> = ({
    sessionId,
    request,
    isVisible,
    machineStatus,
    onResume,
    isResuming = false,
    onAddToChat,
}) => {
    const queryClient = useQueryClient()
    const isPhone = useIsPhone()
    const [initialTabs] = React.useState(() => readStoredTabs(sessionId))
    const [tabs, setTabs] = React.useState<EditorTab[]>(initialTabs.tabs)
    const [activePath, setActivePath] = React.useState<string | null>(initialTabs.activePath)
    const [pendingLine, setPendingLine] = React.useState<number | null>(null)
    const [recent, setRecent] = React.useState<string[]>([])
    const [layout, setLayout] = React.useState(() => readExplorerLayout(sessionId))
    const [phoneFilesShown, setPhoneFilesShown] = React.useState(() =>
        readPhoneFilesShown(sessionId)
    )
    const [sidebarView, setSidebarView] = React.useState<SidebarView>('explorer')
    const [searchFocus, setSearchFocus] = React.useState<{ id: number; seed: string } | null>(null)
    const [openFolders, setOpenFolders] = React.useState<Set<string>>(
        () => new Set(initialTabs.activePath ? parentFolders(initialTabs.activePath) : [])
    )
    const [isQuickOpen, setIsQuickOpen] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [pickedIndex, setPickedIndex] = React.useState(0)
    const [dirtyPaths, setDirtyPaths] = React.useState<Set<string>>(() => new Set())
    const [isSaving, setIsSaving] = React.useState(false)
    const [saveError, setSaveError] = React.useState<string | null>(null)
    /** the file on the machine changed while there was unsaved text (ED7-A) */
    const [agentText, setAgentText] = React.useState<string | null>(null)
    const [ask, setAsk] = React.useState<UnsavedAsk | null>(null)
    const [cursor, setCursor] = React.useState({ line: 1, column: 1 })
    const [indent, setIndent] = React.useState<EditorIndent>(DEFAULT_INDENT)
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
    /** the other tabs' editors */
    const docsRef = React.useRef(new Map<string, ParkedDoc>())
    /** the text the machine has, as far as the tab knows */
    const savedTextRef = React.useRef('')
    const indentRef = React.useRef<EditorIndent>(DEFAULT_INDENT)
    /** the file whose text is in the editor (the ref for callbacks, the state to show it) */
    const loadedPathRef = React.useRef<string | null>(null)
    const [loadedPath, setLoadedPath] = React.useState<string | null>(null)
    const saveRef = React.useRef<() => void>(() => undefined)
    // nothing opens by itself once a file was opened or asked for (I8)
    const autoOpenDoneRef = React.useRef(initialTabs.tabs.length > 0 || Boolean(request))

    const tabsRef = React.useRef(tabs)
    tabsRef.current = tabs
    const activePathRef = React.useRef(activePath)
    activePathRef.current = activePath
    const dirtyRef = React.useRef(dirtyPaths)
    dirtyRef.current = dirtyPaths
    const isPhoneRef = React.useRef(isPhone)
    isPhoneRef.current = isPhone

    const isReady = machineStatus === 'ready'
    const hasMachine = machineStatus !== 'none'
    const isDirty = activePath ? dirtyPaths.has(activePath) : false
    // the desktop sidebar always shows; a phone has its Files list (I9)
    const sidebarShown = isPhone ? phoneFilesShown : true

    React.useEffect(
        () => () => {
            viewRef.current?.destroy()
            viewRef.current = null
        },
        []
    )

    // the open tabs are kept for this browser tab
    React.useEffect(() => {
        writeStoredTabs(sessionId, { tabs, activePath })
    }, [sessionId, tabs, activePath])

    const fileQuery = useQuery({
        queryKey: ['session-file', sessionId, activePath],
        queryFn: () => sessionFilesAPI.getSessionFile(sessionId as string, activePath as string),
        enabled: Boolean(sessionId && activePath && hasMachine),
        // the file is read from the session machine: a focus must not wake a paused one
        refetchOnWindowFocus: false,
    })
    const file: SessionFileContent | undefined = fileQuery.data

    const listQuery = useQuery({
        queryKey: ['session-files', sessionId],
        queryFn: () => sessionFilesAPI.listSessionFiles(sessionId as string),
        enabled: Boolean(
            sessionId &&
            isReady &&
            (sidebarShown || isQuickOpen || (!isPhone && !autoOpenDoneRef.current))
        ),
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    })

    const diffs = useWorkspaceFileDiffs()
    const changedPaths = React.useMemo(
        () => diffs.filter((d) => d.action !== 'deleted').map((d) => cleanEditorPath(d.filePath)),
        [diffs]
    )
    const markers = React.useMemo(() => changeMarkers(diffs), [diffs])
    const foldersWithChanges = React.useMemo(() => changedFolders(markers.keys()), [markers])
    const tree = React.useMemo(() => buildEditorTree(listQuery.data?.files ?? []), [listQuery.data])

    const isReadOnly = !isReady || Boolean(file?.binary) || Boolean(file?.truncated)

    const markDirty = React.useCallback((path: string, dirty: boolean) => {
        setDirtyPaths((prev) => {
            if (prev.has(path) === dirty) return prev
            const next = new Set(prev)
            if (dirty) next.add(path)
            else next.delete(path)
            return next
        })
    }, [])

    // ---------- opening a file ----------

    const openFile = React.useCallback(
        (path: string, options: { line?: number; preview?: boolean; force?: boolean } = {}) => {
            const { line, preview = false, force = false } = options
            const clean = cleanEditorPath(path)
            if (!clean) return
            autoOpenDoneRef.current = true
            const current = activePathRef.current
            if (isPhoneRef.current) {
                // one file on a phone: unsaved text asks before another file opens
                if (!force && current && clean !== current && dirtyRef.current.has(current)) {
                    setIsQuickOpen(false)
                    setAsk({ path: current, then: { open: clean, line } })
                    return
                }
                setTabs([{ path: clean, preview: false }])
            } else {
                setTabs((prev) =>
                    openEditorTab({ tabs: prev, path: clean, preview, activePath: current })
                )
            }
            setActivePath(clean)
            setPendingLine(line ?? null)
            setRecent((prev) => [clean, ...prev.filter((p) => p !== clean)].slice(0, RECENT_LIMIT))
            setOpenFolders((prev) => new Set([...prev, ...parentFolders(clean)]))
            setIsQuickOpen(false)
            setAsk(null)
            setPicked(null)
        },
        []
    )

    React.useEffect(() => {
        if (request) openFile(request.path, { line: request.line })
        // only a new ask opens a file
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request?.id])

    // I8: the first time, the README (or the first changed file) opens by itself
    React.useEffect(() => {
        if (autoOpenDoneRef.current || isPhone) return
        const files = listQuery.data?.files
        if (!files) return
        autoOpenDoneRef.current = true
        if (tabsRef.current.length > 0) return
        const pick = firstFileToOpen({ files, changed: changedPaths })
        if (pick) openFile(pick, { preview: true })
    }, [listQuery.data, changedPaths, isPhone, openFile])

    const closeTab = React.useCallback(
        (path: string) => {
            docsRef.current.delete(path)
            markDirty(path, false)
            const next = tabsRef.current.filter((tab) => tab.path !== path)
            if (activePathRef.current === path) {
                setActivePath(tabAfterClose(tabsRef.current, path))
            }
            setTabs(next)
            setAsk((prev) => (prev?.path === path ? null : prev))
        },
        [markDirty]
    )

    /** × on a tab: unsaved text asks first, with the same bar as before */
    const requestClose = (path: string) => {
        if (dirtyPaths.has(path)) {
            setActivePath(path)
            setAsk({ path, then: null })
            return
        }
        closeTab(path)
    }

    /** Close others: the tabs with unsaved text stay */
    const closeOthers = (path: string) => {
        const keep = tabs.filter((tab) => tab.path === path || dirtyPaths.has(tab.path))
        for (const tab of tabs) {
            if (!keep.includes(tab)) docsRef.current.delete(tab.path)
        }
        setTabs(keep)
        setActivePath(path)
    }

    const copyPath = React.useCallback((path: string) => {
        void navigator.clipboard?.writeText(path).catch((error: unknown) => {
            console.warn('[Editor] could not copy the path', error)
        })
    }, [])

    // ---------- the editor ----------

    const readCursor = React.useCallback((view: EditorView) => {
        const head = view.state.selection.main.head
        const line = view.state.doc.lineAt(head)
        setCursor({ line: line.number, column: head - line.from + 1 })
    }, [])

    const handleChange = React.useCallback(
        (view: EditorView) => {
            const path = loadedPathRef.current
            if (!path) return
            const doc = view.state.doc
            const saved = savedTextRef.current
            const dirty = doc.length !== saved.length || doc.toString() !== saved
            markDirty(path, dirty)
            // an edit keeps a preview tab
            if (dirty) setTabs((prev) => pinEditorTab(prev, path))
            setPicked(null)
        },
        [markDirty]
    )

    const putText = React.useCallback(
        (path: string, text: string, readOnly: boolean) => {
            const host = hostRef.current
            if (!host) return
            const compartments = compartmentsRef.current
            const fileIndent = detectIndent(text)
            const state = EditorState.create({
                doc: text,
                extensions: editorExtensions({
                    compartments,
                    path,
                    readOnly,
                    indent: fileIndent,
                    onSave: () => saveRef.current(),
                    onChange: handleChange,
                    onCursor: readCursor,
                }),
            })
            if (viewRef.current) viewRef.current.setState(state)
            else viewRef.current = new EditorView({ state, parent: host })
            savedTextRef.current = text
            indentRef.current = fileIndent
            loadedPathRef.current = path
            setLoadedPath(path)
            setIndent(fileIndent)
            setCursor({ line: 1, column: 1 })
            markDirty(path, false)
            setAgentText(null)
            setSaveError(null)
        },
        [handleChange, markDirty, readCursor]
    )

    // another tab shows: the last one's editor is kept, the new one comes back or is read
    React.useEffect(() => {
        const view = viewRef.current
        const loaded = loadedPathRef.current
        if (loaded === activePath) return
        if (view && loaded && tabsRef.current.some((tab) => tab.path === loaded)) {
            docsRef.current.set(loaded, {
                state: view.state,
                saved: savedTextRef.current,
                indent: indentRef.current,
            })
        }
        setAgentText(null)
        setSaveError(null)
        setPicked(null)
        const parked = activePath ? docsRef.current.get(activePath) : undefined
        if (view && activePath && parked) {
            docsRef.current.delete(activePath)
            view.setState(parked.state)
            savedTextRef.current = parked.saved
            indentRef.current = parked.indent
            loadedPathRef.current = activePath
            setLoadedPath(activePath)
            setIndent(parked.indent)
            readCursor(view)
            return
        }
        loadedPathRef.current = null
        setLoadedPath(null)
    }, [activePath, readCursor])

    // the open file's folders open in the Explorer
    React.useEffect(() => {
        if (!activePath) return
        setOpenFolders((prev) => {
            const parents = parentFolders(activePath)
            return parents.every((folder) => prev.has(folder))
                ? prev
                : new Set([...prev, ...parents])
        })
    }, [activePath])

    // the file came back: a new file goes in; the same file again is December's edit
    React.useEffect(() => {
        if (!file || !activePath || cleanEditorPath(file.path) !== activePath) return
        const text = file.content
        if (loadedPathRef.current !== activePath) {
            putText(activePath, text, isReadOnly)
            return
        }
        if (text === savedTextRef.current) return
        const view = viewRef.current
        if (!view) return
        if (dirtyRef.current.has(activePath)) {
            setAgentText(text)
            return
        }
        // no unsaved text: the new text goes in where the reader is
        const scroll = view.scrollDOM.scrollTop
        savedTextRef.current = text
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
        view.scrollDOM.scrollTop = scroll
        markDirty(activePath, false)
        // isReadOnly is applied by its own effect
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [file, activePath, putText])

    // paused, binary or too big: no typing
    React.useEffect(() => {
        const view = viewRef.current
        if (!view) return
        view.dispatch({
            effects: compartmentsRef.current.readOnly.reconfigure(readOnlyExtension(isReadOnly)),
        })
    }, [isReadOnly, activePath, loadedPath, file])

    // the language and the indent follow the file
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !loadedPath) return
        view.dispatch({
            effects: [
                compartmentsRef.current.language.reconfigure(languageFor(loadedPath)),
                compartmentsRef.current.indent.reconfigure(indentExtension(indent)),
            ],
        })
    }, [loadedPath, indent])

    // a line asked for: the cursor goes there, in the middle of the view
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !pendingLine || loadedPathRef.current !== activePath) return
        const line = view.state.doc.line(Math.min(Math.max(pendingLine, 1), view.state.doc.lines))
        view.dispatch({
            selection: EditorSelection.cursor(line.from),
            effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        })
        setPendingLine(null)
    }, [pendingLine, activePath, loadedPath, file])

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
        () => diffs.find((d) => cleanEditorPath(d.filePath) === activePath)?.diff ?? '',
        [diffs, activePath]
    )
    const lastDiffRef = React.useRef<{ path: string | null; diff: string }>({
        path: null,
        diff: '',
    })
    const refetchFile = fileQuery.refetch
    React.useEffect(() => {
        const last = lastDiffRef.current
        lastDiffRef.current = { path: activePath, diff: openDiff }
        if (last.path !== activePath || last.diff === openDiff) return
        if (loadedPathRef.current !== activePath) return
        void refetchFile()
    }, [openDiff, activePath, refetchFile])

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
            // the tab may have changed while saving: only the saved file's state moves
            const stillDirty = loadedPathRef.current === path && view.state.doc.toString() !== text
            if (loadedPathRef.current === path) savedTextRef.current = text
            else {
                const parked = docsRef.current.get(path)
                if (parked) docsRef.current.set(path, { ...parked, saved: text })
            }
            markDirty(path, stillDirty)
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
    }, [isReadOnly, isReady, markDirty, queryClient, sessionId])

    React.useEffect(() => {
        saveRef.current = () => void save()
    }, [save])

    // ---------- the Explorer's file actions ----------

    const onRenamed = React.useCallback((from: string, to: string) => {
        setTabs((prev) => renameEditorTab(prev, from, to))
        const parked = docsRef.current.get(from)
        if (parked) {
            docsRef.current.delete(from)
            docsRef.current.set(to, parked)
        }
        setDirtyPaths((prev) => {
            if (!prev.has(from)) return prev
            const next = new Set(prev)
            next.delete(from)
            next.add(to)
            return next
        })
        if (loadedPathRef.current === from) {
            loadedPathRef.current = to
            setLoadedPath(to)
        }
        if (activePathRef.current === from) setActivePath(to)
        setRecent((prev) => prev.map((path) => (path === from ? to : path)))
    }, [])

    const onCreated = React.useCallback((path: string) => openFile(path), [openFile])
    const { createFile, renameFile, deleteFile } = useEditorFileActions({
        sessionId,
        onCreated,
        onRenamed,
        onDeleted: closeTab,
    })

    // ---------- keys: ⌘P, ⌘B, ⌘⇧F ----------

    const openQuickOpen = React.useCallback(() => {
        setQuery('')
        setPickedIndex(0)
        setIsQuickOpen(true)
    }, [])

    /** the phone's Files button */
    const togglePhoneFiles = React.useCallback(() => {
        setPhoneFilesShown((shown) => {
            writePhoneFilesShown(sessionId, !shown)
            return !shown
        })
    }, [sessionId])

    const openSearch = React.useCallback(() => {
        const view = viewRef.current
        let seed = ''
        if (view && loadedPathRef.current) {
            const range = view.state.selection.main
            const text = view.state.sliceDoc(range.from, range.to)
            if (text && !text.includes('\n')) seed = text.slice(0, 200)
        }
        setSidebarView('search')
        setSearchFocus({ id: Date.now(), seed })
    }, [])

    React.useEffect(() => {
        if (!isVisible) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (!(event.metaKey || event.ctrlKey) || event.altKey) return
            const key = event.key.toLowerCase()
            if (key === 'p' && !event.shiftKey) {
                event.preventDefault()
                openQuickOpen()
            } else if (key === 'f' && event.shiftKey && !isPhoneRef.current) {
                event.preventDefault()
                openSearch()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isVisible, openQuickOpen, openSearch])

    const results = React.useMemo(
        () =>
            isQuickOpen
                ? quickOpenResults({
                      files: listQuery.data?.files ?? [],
                      recent: recent.filter((p) => p !== activePath),
                      changed: changedPaths,
                      query,
                  })
                : [],
        [isQuickOpen, listQuery.data, recent, activePath, changedPaths, query]
    )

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

    // ---------- the screen ----------

    if (!hasMachine) {
        return <WorkspaceEmptyState art="terminal" title="No sandbox running" />
    }
    if (machineStatus === 'starting' && !activePath) {
        return <WorkspaceEmptyState art="starting" title="Starting the computer…" />
    }

    const showEditor = Boolean(activePath && loadedPath === activePath)
    const readOnlyLabel = !isReady
        ? machineStatus === 'paused'
            ? 'Paused, read only'
            : 'Read only'
        : file?.binary || file?.truncated
          ? 'Read only'
          : null
    const explorerProps = {
        tree,
        hasList: Boolean(listQuery.data),
        isLoading: listQuery.isLoading,
        error: listQuery.error,
        isReady,
        isStarting: machineStatus === 'starting',
        onResume: machineStatus === 'paused' ? onResume : undefined,
        isResuming,
        activePath,
        openFolders,
        onOpenFolders: setOpenFolders,
        markers,
        foldersWithChanges,
        onOpen: (path: string, preview: boolean) => openFile(path, { preview }),
        onRefresh: () => void listQuery.refetch(),
        onCreate: createFile,
        onRename: renameFile,
        onDelete: deleteFile,
        onCopyPath: copyPath,
        onAddToChat: onAddToChat ? (path: string) => onAddToChat(`Look at ${path}:`) : undefined,
    }
    const askName = ask ? nameOf(ask.path) : ''

    const bars = (
        <>
            {ask && (
                <EditorBar
                    text={`${askName} has unsaved changes`}
                    actions={[
                        {
                            label: 'Save',
                            onClick: async () => {
                                const next = ask
                                if (!(await save())) return
                                if (next.then) {
                                    openFile(next.then.open, { line: next.then.line, force: true })
                                } else closeTab(next.path)
                            },
                        },
                        {
                            label: 'Discard',
                            onClick: () => {
                                markDirty(ask.path, false)
                                if (ask.then) {
                                    openFile(ask.then.open, { line: ask.then.line, force: true })
                                } else closeTab(ask.path)
                            },
                        },
                        { label: 'Cancel', onClick: () => setAsk(null) },
                    ]}
                />
            )}
            {agentText !== null && (
                <EditorBar
                    text="December changed this file"
                    actions={[
                        {
                            label: 'Reload',
                            onClick: () => {
                                if (activePath) putText(activePath, agentText, isReadOnly)
                            },
                        },
                        {
                            label: 'Keep mine',
                            onClick: () => {
                                // the next save writes over December's text
                                savedTextRef.current = agentText
                                setAgentText(null)
                            },
                        },
                    ]}
                />
            )}
            {isPhone && saveError && (
                <EditorBar
                    tone="error"
                    text={saveError}
                    actions={[{ label: 'Close', onClick: () => setSaveError(null) }]}
                />
            )}
        </>
    )

    const editorArea = (
        <div className="relative flex-1 min-h-0 flex flex-col">
            {/* the editor stays in the page, hidden while nothing is loaded */}
            <div
                ref={hostRef}
                data-testid="editor-host"
                onMouseUp={readPicked}
                onKeyUp={readPicked}
                className={showEditor ? 'flex-1 min-h-0 overflow-hidden' : 'hidden'}
            />
            {!showEditor && !activePath && (
                <WorkspaceEmptyState art="changes" title="No file open">
                    <button type="button" onClick={openQuickOpen} className={listActionButtonClass}>
                        Open a file
                    </button>
                </WorkspaceEmptyState>
            )}
            {!showEditor && activePath && (fileQuery.isLoading || fileQuery.isError) && (
                <EditorLoading
                    error={
                        fileQuery.isError
                            ? errorText(fileQuery.error, 'Could not load the file.')
                            : null
                    }
                />
            )}
            {showEditor && file?.binary && (
                <div className="absolute inset-0 flex items-center justify-center bg-[var(--ws-bg,#191919)] text-[13px] text-[#8E8D8C]">
                    Binary file
                </div>
            )}
        </div>
    )

    const addToChatButton = picked && onAddToChat && activePath && (
        <button
            type="button"
            data-testid="editor-add-to-chat"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
                onAddToChat(lineReference(activePath, picked.from, picked.to))
                setPicked(null)
            }}
            style={{ top: picked.top, left: picked.left }}
            className="absolute z-20 px-2.5 py-1 rounded-[7px] bg-[#262626] text-[12px] font-medium text-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] hover:bg-[#2E2E2E] outline-none cursor-pointer"
        >
            Add to chat
        </button>
    )

    const quickOpen = isQuickOpen && (
        <QuickOpen
            query={query}
            onQueryChange={setQuery}
            results={results}
            pickedIndex={pickedIndex}
            onPickedIndexChange={setPickedIndex}
            emptyText={
                !isReady && !query
                    ? 'Resume the computer to search files'
                    : listQuery.isLoading
                      ? 'Loading…'
                      : 'No matching files'
            }
            onOpen={(path) => openFile(path)}
            onClose={() => setIsQuickOpen(false)}
        />
    )

    if (isPhone) {
        return (
            <div
                data-testid="editor-workspace"
                className="flex-1 min-h-0 flex bg-[var(--ws-bg,#191919)] relative"
            >
                {phoneFilesShown && (
                    <aside
                        aria-label="Files"
                        className="w-[200px] shrink-0 border-r border-[#242323] overflow-y-auto overflow-x-hidden py-2 px-1.5 [scrollbar-width:thin]"
                    >
                        <Explorer {...explorerProps} variant="phone" />
                    </aside>
                )}
                <div ref={mainRef} className="flex-1 min-w-0 flex flex-col relative">
                    <PhoneBar
                        filesShown={phoneFilesShown}
                        onToggleFiles={togglePhoneFiles}
                        activePath={activePath}
                        isDirty={isDirty}
                        isSaving={isSaving}
                        readOnlyLabel={readOnlyLabel}
                        onResume={machineStatus === 'paused' ? onResume : undefined}
                        isResuming={isResuming}
                        onQuickOpen={openQuickOpen}
                    />
                    {bars}
                    {editorArea}
                    {addToChatButton}
                </div>
                {quickOpen}
            </div>
        )
    }

    const explorerHasResume = sidebarView === 'explorer'

    return (
        <div
            data-testid="editor-workspace"
            className="flex-1 min-h-0 flex bg-[var(--ws-bg,#191919)] relative"
        >
            <EditorSidebar
                sessionId={sessionId}
                view={sidebarView}
                onViewChange={setSidebarView}
                width={layout.width}
                onWidthChange={(width, done) => {
                    const next = { ...layout, width }
                    setLayout(next)
                    if (done) writeExplorerLayout(sessionId, next)
                }}
                explorer={explorerProps}
                searchFocus={searchFocus}
                onOpenMatch={(path, line) => openFile(path, { line, preview: true })}
            />

            <div ref={mainRef} className="flex-1 min-w-0 flex flex-col relative">
                <EditorTabs
                    tabs={tabs}
                    activePath={activePath}
                    dirtyPaths={dirtyPaths}
                    onActivate={setActivePath}
                    onPin={(path) => setTabs((prev) => pinEditorTab(prev, path))}
                    onClose={requestClose}
                    onCloseOthers={closeOthers}
                    onCopyPath={copyPath}
                    onQuickOpen={openQuickOpen}
                />
                {activePath && <Breadcrumb path={activePath} />}
                {bars}
                {editorArea}
                {activePath && (
                    <StatusBar
                        path={activePath}
                        cursor={cursor}
                        indent={indent}
                        isDirty={isDirty}
                        isSaving={isSaving}
                        saveError={saveError}
                        readOnlyLabel={readOnlyLabel}
                        onResume={
                            machineStatus === 'paused' && !explorerHasResume ? onResume : undefined
                        }
                        isResuming={isResuming}
                    />
                )}
                {addToChatButton}
            </div>

            {quickOpen}
        </div>
    )
}
