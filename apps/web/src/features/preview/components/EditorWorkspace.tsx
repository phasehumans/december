import { closeSearchPanel, searchPanelOpen } from '@codemirror/search'
import { EditorSelection, EditorState, type Extension, type Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlignLeft, Save, WrapText } from 'lucide-react'
import React from 'react'

import { EditorBar, EditorLoading } from './editor/EditorBar'
import { EditorSidebar } from './editor/EditorSidebar'
import { EditorTabs } from './editor/EditorTabs'
import { Explorer } from './editor/Explorer'
import { FilesToggle } from './editor/FilesToggle'
import { FindWidget } from './editor/FindWidget'
import { ImageView } from './editor/ImageView'
import { MarkdownPreview } from './editor/MarkdownPreview'
import { PhoneBar } from './editor/PhoneBar'
import { ProblemsPanel } from './editor/ProblemsPanel'
import { QuickOpen, type QuickOpenRow } from './editor/QuickOpen'
import { StatusBar } from './editor/StatusBar'
import { TabViewSwitch } from './editor/TabViewSwitch'
import { StartComputerButton } from './StartComputerButton'
import { WorkspaceCoverState, WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { useAppStore } from '@/app/store'
import {
    sessionFilesAPI,
    type SessionCheckProblem,
    type SessionFileContent,
} from '@/features/preview/api/sessionFiles'
import { useEditorFileActions } from '@/features/preview/hooks/useEditorFileActions'
import { useEditorProblems } from '@/features/preview/hooks/useEditorProblems'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    editorCommands,
    filterCommands,
    quickOpenMode,
    quickOpenText,
} from '@/features/preview/lib/editorCommands'
import {
    changeBarsOfDiff,
    NO_CHANGE_BARS,
    setChangeBars,
} from '@/features/preview/lib/editorExtensions/changeBars'
import {
    changedLineNumbers,
    FLASH_MS,
    setFlashLines,
} from '@/features/preview/lib/editorExtensions/flash'
import { problemsTransaction } from '@/features/preview/lib/editorExtensions/problems'
import { documentSymbols } from '@/features/preview/lib/editorExtensions/symbols'
import {
    buildEditorTree,
    changedFolders,
    changeMarkers,
    cleanEditorPath,
    detectIndent,
    firstFileToOpen,
    folderOf,
    ignoredRows,
    isMarkdownFile,
    isPictureFile,
    isSvgFile,
    isUnderFolder,
    lineReference,
    movedPath,
    nameOf,
    parentFolders,
    parseLineQuery,
    problemCounts,
    quickOpenResults,
    scoreFilePath,
    type EditorIndent,
} from '@/features/preview/lib/editorFiles'
import {
    createCompartments,
    editorExtensions,
    indentExtension,
    languageFor,
    layoutExtension,
    readOnlyExtension,
    wrapByDefault,
    wrapExtension,
    type EditorHost,
} from '@/features/preview/lib/editorSetup'
import {
    openEditorTab,
    pinEditorTab,
    readAutoSave,
    readExplorerLayout,
    readPhoneFilesShown,
    readProblemsHeight,
    readStoredTabs,
    renameEditorTab,
    tabAfterClosing,
    writeAutoSave,
    writeExplorerLayout,
    writePhoneFilesShown,
    writeProblemsHeight,
    writeStoredTabs,
    type EditorTab,
    type TabMode,
} from '@/features/preview/lib/editorTabs'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { menuIconClass } from '@/features/sessions/components/SessionMenu'
import { errorText } from '@/shared/lib/apiErrorMessage'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/** a file asked for from outside the tab: "Open in Editor" in Changes */
export interface EditorRequest {
    path: string
    line?: number
    /** a new id on each ask, so the same file can be asked for twice */
    id: number
}

export interface EditorWorkspaceProps {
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
/** FL6-A: auto save waits this long after the typing stops */
export const AUTO_SAVE_MS = 1000
// the diff is read again this long after a save, for the change bars (CA3)
const DIFF_AFTER_SAVE_MS = 800

/** the smallest change from one text to another: same start and end are kept */
const minimalChange = (from: string, to: string) => {
    if (from === to) return null
    let start = 0
    const max = Math.min(from.length, to.length)
    while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start += 1
    let endFrom = from.length
    let endTo = to.length
    while (
        endFrom > start &&
        endTo > start &&
        from.charCodeAt(endFrom - 1) === to.charCodeAt(endTo - 1)
    ) {
        endFrom -= 1
        endTo -= 1
    }
    return { from: start, to: endFrom, insert: to.slice(start, endTo) }
}

/** a tab's editor while another tab shows: its text, cursor and undo, and the saved text */
interface ParkedDoc {
    state: EditorState
    saved: string
    indent: EditorIndent
}

/** unsaved text asks first: before the tab closes, or (phone) before another file opens */
interface UnsavedAsk {
    path: string
    then: { open: string; line?: number; column?: number } | null
}

/**
 * The Editor tab: the session workspace like an IDE. The Explorer (or Search) on the left,
 * the open files as tabs, CodeMirror with fold arrows, guides, change bars, a ruler and
 * sticky lines, the Problems panel and a status bar. ⌘S saves to the sandbox, ⌘P opens a
 * file (`>` commands, `@` symbols, `:` a line), ⌘⇧F searches, ⌘F finds. It stays mounted
 * while other tabs show, so unsaved text is kept. A phone keeps one file and the Files list.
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
    const setGitDiff = useAppStore((state) => state.setGitDiff)
    const [initialTabs] = React.useState(() => readStoredTabs(sessionId))
    const [tabs, setTabs] = React.useState<EditorTab[]>(initialTabs.tabs)
    const [activePath, setActivePath] = React.useState<string | null>(initialTabs.activePath)
    const [pendingLine, setPendingLine] = React.useState<{ line: number; column: number } | null>(
        null
    )
    const [recent, setRecent] = React.useState<string[]>([])
    const [layout, setLayout] = React.useState(() => readExplorerLayout(sessionId))
    const [phoneFilesShown, setPhoneFilesShown] = React.useState(() =>
        readPhoneFilesShown(sessionId)
    )
    const [openFolders, setOpenFolders] = React.useState<Set<string>>(
        () => new Set(initialTabs.activePath ? parentFolders(initialTabs.activePath) : [])
    )
    /** empty folders made here: git's list has no empty folders (FL3-B) */
    const [newFolders, setNewFolders] = React.useState<Set<string>>(() => new Set())
    const [createRequest, setCreateRequest] = React.useState<{
        id: number
        isFolder: boolean
    } | null>(null)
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
    /** CA10: word wrap per tab, once set by hand */
    const [wrapByPath, setWrapByPath] = React.useState<Record<string, boolean>>({})
    /** FL1 / FL2: a tab shown as a picture or rendered, once switched */
    const [modeByPath, setModeByPath] = React.useState<Record<string, TabMode>>({})
    /** CA9: the find box, with the ask that opened it */
    const [find, setFind] = React.useState<{ id: number; replace: boolean; seed: string } | null>(
        null
    )
    const [problemsShown, setProblemsShown] = React.useState(false)
    const [problemsHeight, setProblemsHeight] = React.useState(readProblemsHeight)
    const [autoSave, setAutoSave] = React.useState(readAutoSave)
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
    // nothing opens by itself once a file was opened or asked for (I8)
    const autoOpenDoneRef = React.useRef(initialTabs.tabs.length > 0 || Boolean(request))
    const autoSaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const flashTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const diffTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    /** the check each file's problems were put in its editor from (LS2) */
    const appliedChecksRef = React.useRef(new Map<string, number>())
    // the Problems panel opens by itself once, the first time a check finds errors
    const problemsOpenedRef = React.useRef(false)

    const tabsRef = React.useRef(tabs)
    tabsRef.current = tabs
    const activePathRef = React.useRef(activePath)
    activePathRef.current = activePath
    const dirtyRef = React.useRef(dirtyPaths)
    dirtyRef.current = dirtyPaths
    const isPhoneRef = React.useRef(isPhone)
    isPhoneRef.current = isPhone
    const findRef = React.useRef(find)
    findRef.current = find
    const isSavingRef = React.useRef(isSaving)
    isSavingRef.current = isSaving

    const isReady = machineStatus === 'ready'
    const hasMachine = machineStatus !== 'none'
    /**
     * P1-A: a paused or starting computer covers the whole tab with its drawing, like the
     * Terminal. The editor stays mounted under it, so unsaved text, the cursor and the scroll
     * are there again after Resume (P4-A, P5-A)
     */
    const isCovered = machineStatus === 'paused' || machineStatus === 'starting'
    const isDirty = activePath ? dirtyPaths.has(activePath) : false
    // desktop reads the list with its sidebar hidden too (the status bar shows its branch)
    const needsFileList = !isPhone || phoneFilesShown

    const modeOf = React.useCallback(
        (path: string | null): TabMode =>
            !path ? 'text' : (modeByPath[path] ?? (isPictureFile(path) ? 'picture' : 'text')),
        [modeByPath]
    )
    const activeMode = modeOf(activePath)
    const isWrapped = activePath
        ? (wrapByPath[activePath] ?? wrapByDefault(activePath, isPhone))
        : false

    React.useEffect(
        () => () => {
            viewRef.current?.destroy()
            viewRef.current = null
            for (const timer of [autoSaveTimerRef, flashTimerRef, diffTimerRef]) {
                if (timer.current) clearTimeout(timer.current)
            }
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
        enabled: Boolean(sessionId && activePath && hasMachine && activeMode !== 'picture'),
        // the file is read from the session machine: a focus must not wake a paused one
        refetchOnWindowFocus: false,
    })
    const file: SessionFileContent | undefined = fileQuery.data

    const listQuery = useQuery({
        queryKey: ['session-files', sessionId],
        queryFn: () => sessionFilesAPI.listSessionFiles(sessionId as string),
        enabled: Boolean(sessionId && isReady && (needsFileList || isQuickOpen)),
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
    const ignoredRowSet = React.useMemo(
        () =>
            ignoredRows({
                files: listQuery.data?.files ?? [],
                ignored: listQuery.data?.ignored ?? [],
            }),
        [listQuery.data]
    )
    const tree = React.useMemo(
        () => buildEditorTree(listQuery.data?.files ?? [], newFolders),
        [listQuery.data, newFolders]
    )

    const problems = useEditorProblems({ sessionId, isReady })
    const checkResult = problems.result
    const allProblems = React.useMemo(() => checkResult?.problems ?? [], [checkResult])
    const counts = React.useMemo(
        () => (checkResult ? problemCounts(allProblems) : null),
        [checkResult, allProblems]
    )

    const isReadOnly = !isReady || Boolean(file?.binary) || Boolean(file?.truncated)
    const isReadOnlyRef = React.useRef(isReadOnly)
    isReadOnlyRef.current = isReadOnly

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
        (
            path: string,
            options: { line?: number; column?: number; preview?: boolean; force?: boolean } = {}
        ) => {
            const { line, column, preview = false, force = false } = options
            const clean = cleanEditorPath(path)
            if (!clean) return
            autoOpenDoneRef.current = true
            const current = activePathRef.current
            if (isPhoneRef.current) {
                // one file on a phone: unsaved text asks before another file opens
                if (!force && current && clean !== current && dirtyRef.current.has(current)) {
                    setIsQuickOpen(false)
                    setAsk({ path: current, then: { open: clean, line, column } })
                    return
                }
                setTabs([{ path: clean, preview: false }])
            } else {
                setTabs((prev) =>
                    openEditorTab({ tabs: prev, path: clean, preview, activePath: current })
                )
            }
            setActivePath(clean)
            setPendingLine(line ? { line, column: column ?? 1 } : null)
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

    /** closes several tabs in one update, so a folder delete closes all of its files */
    const closeTabs = React.useCallback(
        (paths: string[]) => {
            const closing = new Set(paths)
            if (closing.size === 0) return
            for (const path of closing) {
                docsRef.current.delete(path)
                markDirty(path, false)
            }
            const current = tabsRef.current
            const next = current.filter((tab) => !closing.has(tab.path))
            const active = activePathRef.current
            if (active && closing.has(active)) {
                setActivePath(tabAfterClosing(current, active, closing))
            }
            tabsRef.current = next
            setTabs(next)
            setAsk((prev) => (prev && closing.has(prev.path) ? null : prev))
        },
        [markDirty]
    )

    const closeTab = React.useCallback((path: string) => closeTabs([path]), [closeTabs])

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

    // true when the path is on the clipboard: the menu row then says "Path copied" (R8)
    const copyPath = React.useCallback(async (path: string): Promise<boolean> => {
        try {
            if (!navigator.clipboard) return false
            await navigator.clipboard.writeText(path)
            return true
        } catch (error) {
            console.warn('[Editor] could not copy the path', error)
            return false
        }
    }, [])

    // ---------- the editor ----------

    const readCursor = React.useCallback((view: EditorView) => {
        const head = view.state.selection.main.head
        const line = view.state.doc.lineAt(head)
        setCursor({ line: line.number, column: head - line.from + 1 })
    }, [])

    /** the save of ⌘S, auto save and the unsaved bar; true when the text is on the machine */
    const saveRef = React.useRef<() => Promise<boolean>>(async () => false)

    /** FL6-A: a save 1 s after the typing stops; never while a save runs, never read only */
    const scheduleAutoSave = React.useCallback(() => {
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
        const tick = () => {
            autoSaveTimerRef.current = null
            const path = loadedPathRef.current
            if (!path || !dirtyRef.current.has(path) || isReadOnlyRef.current) return
            if (isSavingRef.current) {
                autoSaveTimerRef.current = setTimeout(tick, AUTO_SAVE_MS)
                return
            }
            void saveRef.current()
        }
        autoSaveTimerRef.current = setTimeout(tick, AUTO_SAVE_MS)
    }, [])
    const autoSaveRef = React.useRef(autoSave)
    autoSaveRef.current = autoSave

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
            if (dirty && autoSaveRef.current && !isReadOnlyRef.current) scheduleAutoSave()
        },
        [markDirty, scheduleAutoSave]
    )

    /** the latest of what the editor's keys run; the editor keeps one host for its life */
    const actionsRef = React.useRef({
        handleChange,
        readCursor,
        openFind: (_replace: boolean) => undefined as void,
        toggleWrap: () => undefined as void,
        format: () => undefined as void,
        openQuickOpen: (_prefix: string) => undefined as void,
    })
    const editorHostRef = React.useRef<EditorHost | null>(null)
    if (!editorHostRef.current) {
        editorHostRef.current = {
            onSave: () => void saveRef.current(),
            onChange: (view) => actionsRef.current.handleChange(view),
            onCursor: (view) => actionsRef.current.readCursor(view),
            onFind: (replace) => actionsRef.current.openFind(replace),
            onFindClosed: () => setFind(null),
            onToggleWrap: () => actionsRef.current.toggleWrap(),
            onFormat: () => actionsRef.current.format(),
            onGoToLine: () => actionsRef.current.openQuickOpen(':'),
            otherDocs: (): Text[] =>
                [...docsRef.current.values()].map((parked) => parked.state.doc),
        }
    }
    const editorHost = editorHostRef.current
    /** the two layouts (PH1-A), made once so a tab's own one can be told apart */
    const layoutsRef = React.useRef<{ phone: Extension; desktop: Extension } | null>(null)
    if (!layoutsRef.current) {
        layoutsRef.current = {
            phone: layoutExtension({ isPhone: true, host: editorHost }),
            desktop: layoutExtension({ isPhone: false, host: editorHost }),
        }
    }
    const layouts = layoutsRef.current
    const getView = React.useCallback(() => viewRef.current, [])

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
                    wrap: wrapByDefault(path, isPhoneRef.current),
                    layout: isPhoneRef.current ? layouts.phone : layouts.desktop,
                    host: editorHost,
                }),
            })
            if (viewRef.current) viewRef.current.setState(state)
            else viewRef.current = new EditorView({ state, parent: host })
            savedTextRef.current = text
            indentRef.current = fileIndent
            loadedPathRef.current = path
            appliedChecksRef.current.delete(path)
            setLoadedPath(path)
            setIndent(fileIndent)
            setCursor({ line: 1, column: 1 })
            markDirty(path, false)
            setAgentText(null)
            setSaveError(null)
        },
        [editorHost, layouts, markDirty]
    )

    /** AG2-C: the lines December just changed get a blue wash that fades in 2 s */
    const flashLines = React.useCallback((view: EditorView, lines: number[]) => {
        if (isPhoneRef.current || lines.length === 0) return
        view.dispatch({ effects: setFlashLines.of(lines) })
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        flashTimerRef.current = setTimeout(() => {
            flashTimerRef.current = null
            viewRef.current?.dispatch({ effects: setFlashLines.of([]) })
        }, FLASH_MS)
    }, [])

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
            // the find state of a tab parked with the box open goes with the box
            if (!findRef.current && searchPanelOpen(view.state)) closeSearchPanel(view)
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
        // no unsaved text: only the changed part goes in, so the cursor, folds and bars stay
        // where the reader is; its changed lines flash
        const scroll = view.scrollDOM.scrollTop
        const before = savedTextRef.current
        savedTextRef.current = text
        const change = minimalChange(view.state.doc.toString(), text)
        if (change) view.dispatch({ changes: change })
        view.scrollDOM.scrollTop = scroll
        markDirty(activePath, false)
        flashLines(view, changedLineNumbers(before, text))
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

    // CA10: the tab's word wrap
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !loadedPath) return
        view.dispatch({
            effects: compartmentsRef.current.wrap.reconfigure(wrapExtension(isWrapped)),
        })
    }, [loadedPath, isWrapped])

    // PH1-A: a phone has the plain editor; the desktop its gutters, ruler and more
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !loadedPath) return
        const layout = isPhone ? layouts.phone : layouts.desktop
        if (compartmentsRef.current.layout.get(view.state) === layout) return
        view.dispatch({ effects: compartmentsRef.current.layout.reconfigure(layout) })
    }, [isPhone, loadedPath, layouts])

    // a line asked for: the cursor goes there, in the middle of the view
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || !pendingLine || loadedPathRef.current !== activePath) return
        const doc = view.state.doc
        const line = doc.line(Math.min(Math.max(pendingLine.line, 1), doc.lines))
        const at = Math.min(line.from + Math.max(pendingLine.column - 1, 0), line.to)
        view.dispatch({
            selection: EditorSelection.cursor(at),
            effects: EditorView.scrollIntoView(at, { y: 'center' }),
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
    }, [isVisible, activeMode, problemsShown])

    // ED7-A: December changed the open file (its diff moved): read it again
    const openFileDiff = React.useMemo(
        () => diffs.find((d) => cleanEditorPath(d.filePath) === activePath) ?? null,
        [diffs, activePath]
    )
    const openDiff = openFileDiff?.diff ?? ''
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

    // the file list follows the machine: new files of December show without a reload. it is
    // read again when the session's changed files move (after a short wait, as they come in
    // bursts) and each time the tab shows
    const changedKey = React.useMemo(
        () =>
            diffs
                .map((d) => `${d.action}:${d.filePath}`)
                .sort()
                .join('\n'),
        [diffs]
    )
    const refetchList = listQuery.refetch
    const hasList = Boolean(listQuery.data)
    const lastChangedRef = React.useRef(changedKey)
    React.useEffect(() => {
        if (lastChangedRef.current === changedKey) return
        lastChangedRef.current = changedKey
        if (!isReady || !hasList) return
        const timer = setTimeout(() => void refetchList(), 800)
        return () => clearTimeout(timer)
    }, [changedKey, isReady, hasList, refetchList])

    // the tab shows again: the list, and the open file when it has no unsaved text (a file
    // changed in the Terminal has no new diff to say so)
    const wasVisibleRef = React.useRef(isVisible)
    React.useEffect(() => {
        const was = wasVisibleRef.current
        wasVisibleRef.current = isVisible
        if (!isVisible || was || !isReady) return
        if (hasList) void refetchList()
        const path = loadedPathRef.current
        if (path && path === activePathRef.current && !dirtyRef.current.has(path)) {
            void refetchFile()
        }
    }, [isVisible, isReady, hasList, refetchList, refetchFile])

    // CA3: the change bars of the open file, from its diff; a tab with unsaved text keeps
    // its bars (they move with the typing) until its diff moves
    const lastBarsRef = React.useRef<{ path: string | null; diff: string }>({
        path: null,
        diff: '',
    })
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || isPhone || !loadedPath || loadedPath !== activePath) return
        const last = lastBarsRef.current
        lastBarsRef.current = { path: loadedPath, diff: openDiff }
        const sameDiff = last.path === loadedPath && last.diff === openDiff
        if (sameDiff) return
        if (last.path !== loadedPath && dirtyRef.current.has(loadedPath)) return
        view.dispatch({
            effects: setChangeBars.of(
                openFileDiff ? changeBarsOfDiff(openFileDiff.lines) : NO_CHANGE_BARS
            ),
        })
    }, [loadedPath, activePath, openDiff, openFileDiff, isPhone])

    // LS2-A: the open file's problems as wavy lines, once per check (unsaved text keeps them)
    React.useEffect(() => {
        const view = viewRef.current
        if (!view || isPhone || !loadedPath || !checkResult) return
        if (appliedChecksRef.current.get(loadedPath) === checkResult.checkedAt) return
        appliedChecksRef.current.set(loadedPath, checkResult.checkedAt)
        const own = allProblems.filter((problem) => problem.path === loadedPath)
        view.dispatch(problemsTransaction(view.state, own))
    }, [checkResult, allProblems, loadedPath, isPhone])

    // the Problems panel opens by itself the first time a check finds errors
    React.useEffect(() => {
        if (problemsOpenedRef.current || !counts || counts.errors === 0 || isPhone) return
        problemsOpenedRef.current = true
        setProblemsShown(true)
    }, [counts, isPhone])

    // ---------- saving ----------

    /** after a save the diff is read again, so the change bars and markers follow */
    const refreshDiff = React.useCallback(() => {
        if (!sessionId) return
        if (diffTimerRef.current) clearTimeout(diffTimerRef.current)
        diffTimerRef.current = setTimeout(() => {
            diffTimerRef.current = null
            sessionAPI
                .getSessionDiff(sessionId)
                .then((res) => setGitDiff(res.gitDiff ?? ''))
                .catch((error: unknown) => {
                    console.warn('[Editor] could not read the diff after a save', error)
                })
        }, DIFF_AFTER_SAVE_MS)
    }, [sessionId, setGitDiff])

    const scheduleCheck = problems.scheduleCheck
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
        isSavingRef.current = true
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
            if (!isPhoneRef.current) {
                scheduleCheck()
                refreshDiff()
            }
            return !stillDirty
        } catch (error) {
            setSaveError(errorText(error, 'Could not save the file.'))
            return false
        } finally {
            isSavingRef.current = false
            setIsSaving(false)
        }
    }, [isReadOnly, isReady, markDirty, queryClient, refreshDiff, scheduleCheck, sessionId])
    saveRef.current = save

    const toggleAutoSave = React.useCallback(() => {
        setAutoSave((on) => {
            writeAutoSave(!on)
            return !on
        })
    }, [])

    // ---------- format (LS4-A) ----------

    const format = React.useCallback(async () => {
        const view = viewRef.current
        const path = loadedPathRef.current
        if (!view || !path || !sessionId || isReadOnlyRef.current || isPhoneRef.current) return
        const text = view.state.doc.toString()
        setSaveError(null)
        try {
            const result = await sessionFilesAPI.formatSessionFile(sessionId, path, text)
            // typed or moved on while it ran: the formatted text is late
            if (loadedPathRef.current !== path || view.state.doc.toString() !== text) return
            const change = minimalChange(text, result.content)
            if (!change) return
            const head = view.state.selection.main.head
            const line = view.state.doc.lineAt(head)
            const column = head - line.from
            view.dispatch({ changes: change, userEvent: 'input.format' })
            // the cursor stays on its line and column, as near as the new text allows
            const doc = view.state.doc
            const next = doc.line(Math.min(line.number, doc.lines))
            view.dispatch({
                selection: EditorSelection.cursor(Math.min(next.from + column, next.to)),
            })
        } catch (error) {
            setSaveError(errorText(error, 'Could not format the file.'))
        }
    }, [sessionId])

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

    /** FL3-B: a folder moved: its open tabs, their text and settings follow */
    const onFolderRenamed = React.useCallback((from: string, to: string) => {
        const move = (path: string) => movedPath(path, from, to)
        setTabs((prev) => prev.map((tab) => ({ ...tab, path: move(tab.path) })))
        for (const [path, parked] of [...docsRef.current]) {
            if (!isUnderFolder(path, from)) continue
            docsRef.current.delete(path)
            docsRef.current.set(move(path), parked)
        }
        setDirtyPaths((prev) => new Set([...prev].map(move)))
        const moveKeys = <T,>(record: Record<string, T>) =>
            Object.fromEntries(Object.entries(record).map(([path, value]) => [move(path), value]))
        setWrapByPath(moveKeys)
        setModeByPath(moveKeys)
        setNewFolders((prev) => new Set([...prev].map(move)))
        setOpenFolders((prev) => new Set([...[...prev].map(move), ...parentFolders(to), to]))
        const loaded = loadedPathRef.current
        if (loaded && isUnderFolder(loaded, from)) {
            loadedPathRef.current = move(loaded)
            setLoadedPath(move(loaded))
        }
        const active = activePathRef.current
        if (active && isUnderFolder(active, from)) setActivePath(move(active))
        setRecent((prev) => prev.map(move))
    }, [])

    /** FL3-B: a folder is gone: its open tabs close */
    const onFolderDeleted = React.useCallback(
        (folder: string) => {
            closeTabs(
                tabsRef.current
                    .filter((tab) => isUnderFolder(tab.path, folder))
                    .map((tab) => tab.path)
            )
            setNewFolders((prev) => new Set([...prev].filter((p) => !isUnderFolder(p, folder))))
            setRecent((prev) => prev.filter((path) => !isUnderFolder(path, folder)))
        },
        [closeTabs]
    )

    const onFolderCreated = React.useCallback((folder: string) => {
        setNewFolders((prev) => new Set([...prev, folder]))
        setOpenFolders((prev) => new Set([...prev, ...parentFolders(folder), folder]))
    }, [])

    const onCreated = React.useCallback((path: string) => openFile(path), [openFile])
    const { createFile, renameFile, deleteFile, createFolder, renameFolder, deleteFolder } =
        useEditorFileActions({
            sessionId,
            onCreated,
            onRenamed,
            onDeleted: closeTab,
            onFolderCreated,
            onFolderRenamed,
            onFolderDeleted,
        })

    // ---------- boxes: ⌘P (and its modes), find, word wrap, problems ----------

    const openQuickOpen = React.useCallback((prefix = '') => {
        setQuery(prefix)
        setPickedIndex(0)
        setIsQuickOpen(true)
    }, [])

    /** the desktop sidebar's icon */
    const setSidebarCollapsed = React.useCallback(
        (collapsed: boolean) => {
            // a New file ask that is done must not start again when the list comes back
            if (collapsed) setCreateRequest(null)
            setLayout((prev) => {
                const next = { ...prev, collapsed }
                writeExplorerLayout(sessionId, next)
                return next
            })
        },
        [sessionId]
    )

    /** the phone's file list icon */
    const togglePhoneFiles = React.useCallback(() => {
        setPhoneFilesShown((shown) => {
            writePhoneFilesShown(sessionId, !shown)
            return !shown
        })
    }, [sessionId])

    /** the picked text, when it is one short line: the seed of a find */
    const pickedText = React.useCallback(() => {
        const view = viewRef.current
        if (!view || !loadedPathRef.current) return ''
        const range = view.state.selection.main
        const text = view.state.sliceDoc(range.from, range.to)
        return text && !text.includes('\n') ? text.slice(0, 200) : ''
    }, [])

    const openFind = React.useCallback(
        (replace: boolean) => {
            if (isPhoneRef.current || !viewRef.current || !loadedPathRef.current) return
            setFind({ id: Date.now(), replace, seed: pickedText() })
        },
        [pickedText]
    )

    const closeFind = React.useCallback(() => {
        setFind(null)
        const view = viewRef.current
        if (view) {
            closeSearchPanel(view)
            view.focus()
        }
    }, [])

    const toggleWrap = React.useCallback(() => {
        const path = loadedPathRef.current
        if (!path) return
        setWrapByPath((prev) => ({
            ...prev,
            [path]: !(prev[path] ?? wrapByDefault(path, isPhoneRef.current)),
        }))
    }, [])

    const toggleProblems = React.useCallback(() => setProblemsShown((shown) => !shown), [])

    const setMode = React.useCallback((path: string, mode: TabMode) => {
        setModeByPath((prev) => ({ ...prev, [path]: mode }))
    }, [])

    actionsRef.current = {
        handleChange,
        readCursor,
        openFind,
        toggleWrap,
        format: () => void format(),
        openQuickOpen,
    }

    React.useEffect(() => {
        if (!isVisible || isCovered) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return
            const key = event.code?.startsWith('Key')
                ? event.code.slice(3).toLowerCase()
                : event.key.toLowerCase()
            const desktop = !isPhoneRef.current
            // ⌃G: Go to line
            if (
                event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey &&
                key === 'g'
            ) {
                if (!desktop || !loadedPathRef.current) return
                event.preventDefault()
                openQuickOpen(':')
                return
            }
            if (!(event.metaKey || event.ctrlKey) || event.altKey) return
            if (key === 'p') {
                if (event.shiftKey && !desktop) return
                event.preventDefault()
                openQuickOpen(event.shiftKey ? '>' : '')
            } else if (key === 'o' && event.shiftKey && desktop && loadedPathRef.current) {
                event.preventDefault()
                openQuickOpen('@')
            } else if (key === 'm' && event.shiftKey && desktop) {
                event.preventDefault()
                toggleProblems()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isVisible, isCovered, openQuickOpen, toggleProblems])

    /** runs a CodeMirror command on the open file, then gives it the focus back */
    const runOnView = React.useCallback((command: (view: EditorView) => boolean) => {
        const view = viewRef.current
        if (!view || !loadedPathRef.current) return
        command(view)
        view.focus()
    }, [])

    const requestCloseRef = React.useRef(requestClose)
    requestCloseRef.current = requestClose
    const runCheck = problems.runCheck

    const hasEditor = Boolean(activePath && loadedPath === activePath && activeMode === 'text')
    const canEdit = isReady && !isReadOnly

    const commands = React.useMemo(
        () =>
            editorCommands({
                hasEditor,
                canEdit,
                isWrapped,
                autoSave,
                problemsShown,
                isMarkdown: Boolean(activePath && isMarkdownFile(activePath)),
                hasTab: Boolean(activePath),
                goToFile: () => openQuickOpen(''),
                goToSymbol: () => openQuickOpen('@'),
                goToLine: () => openQuickOpen(':'),
                find: openFind,
                format: () => void format(),
                toggleWrap,
                toggleProblems,
                runCheck: () => {
                    setProblemsShown(true)
                    void runCheck()
                },
                newFile: () => {
                    setSidebarCollapsed(false)
                    setCreateRequest({ id: Date.now(), isFolder: false })
                },
                newFolder: () => {
                    setSidebarCollapsed(false)
                    setCreateRequest({ id: Date.now(), isFolder: true })
                },
                save: () => void save(),
                toggleAutoSave,
                closeTab: () => {
                    if (activePath) requestCloseRef.current(activePath)
                },
                togglePreview: () => {
                    if (activePath)
                        setMode(activePath, activeMode === 'preview' ? 'text' : 'preview')
                },
            }),
        [
            hasEditor,
            canEdit,
            isWrapped,
            autoSave,
            problemsShown,
            activePath,
            activeMode,
            openQuickOpen,
            openFind,
            format,
            toggleWrap,
            toggleProblems,
            runCheck,
            save,
            toggleAutoSave,
            setMode,
            setSidebarCollapsed,
        ]
    )
    // the rows of the ⌘P box, by its mode
    const mode = isPhone ? 'files' : quickOpenMode(query)
    const typed = isPhone ? query : quickOpenText(query)
    const symbols = React.useMemo(
        () =>
            isQuickOpen && mode === 'symbols' && viewRef.current && loadedPath
                ? documentSymbols(viewRef.current.state)
                : [],
        [isQuickOpen, mode, loadedPath]
    )
    const quickRows = React.useMemo((): QuickOpenRow[] => {
        if (!isQuickOpen) return []
        if (mode === 'commands') {
            return filterCommands(commands, typed).map((command) => ({
                id: command.id,
                label: command.label,
                disabled: !command.enabled,
            }))
        }
        if (mode === 'symbols') {
            const text = typed.trim()
            return symbols
                .map((symbol) => ({ symbol, score: scoreFilePath(symbol.name, text) }))
                .filter((row) => row.score !== null)
                .sort((a, b) => (text ? (b.score ?? 0) - (a.score ?? 0) : 0))
                .slice(0, 200)
                .map(({ symbol }) => ({
                    id: `${symbol.from}`,
                    label: symbol.name,
                    detail: symbol.kind,
                    keys: String(symbol.line),
                }))
        }
        if (mode === 'line') {
            const target = parseLineQuery(typed)
            if (!target) return []
            return [
                {
                    id: 'line',
                    label: `Go to line ${target.line}${target.column > 1 ? `, column ${target.column}` : ''}`,
                },
            ]
        }
        return quickOpenResults({
            files: listQuery.data?.files ?? [],
            recent: recent.filter((p) => p !== activePath),
            changed: changedPaths,
            query: typed,
        }).map((path) => ({ id: path, label: nameOf(path), detail: folderOf(path) }))
    }, [
        isQuickOpen,
        mode,
        typed,
        commands,
        symbols,
        listQuery.data,
        recent,
        activePath,
        changedPaths,
    ])

    const pickQuickRow = (row: QuickOpenRow) => {
        if (mode === 'commands') {
            const command = commands.find((item) => item.id === row.id)
            setIsQuickOpen(false)
            if (command?.enabled) command.run()
            return
        }
        if (mode === 'symbols') {
            setIsQuickOpen(false)
            const at = Number(row.id)
            runOnView((view) => {
                view.dispatch({
                    selection: EditorSelection.cursor(Math.min(at, view.state.doc.length)),
                    effects: EditorView.scrollIntoView(at, { y: 'center' }),
                })
                return true
            })
            return
        }
        if (mode === 'line') {
            const target = parseLineQuery(typed)
            setIsQuickOpen(false)
            if (target && activePath) setPendingLine(target)
            viewRef.current?.focus()
            return
        }
        openFile(row.id)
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

    // ---------- the screen ----------

    if (!hasMachine) {
        return (
            <WorkspaceEmptyState art="editor" title="No computer yet">
                <StartComputerButton sessionId={sessionId} />
            </WorkspaceEmptyState>
        )
    }

    const isPicture = activeMode === 'picture'
    const isPreview = activeMode === 'preview'
    const isLoaded = Boolean(activePath && loadedPath === activePath)
    // why the file did not load, in the words of the server ("This file is not there. ..."):
    // shown under the title. Nothing when there is no more to say than the title
    const loadReasonText = fileQuery.isError ? errorText(fileQuery.error, '') : ''
    const loadReason = /^could not load the file\.?$/i.test(loadReasonText.trim())
        ? ''
        : loadReasonText
    const showEditor = isLoaded && activeMode === 'text'
    // a paused or starting computer covers the whole tab (P1-A), so only a file that can not be
    // typed in says so
    const readOnlyLabel = file?.binary || file?.truncated ? 'Read only' : null
    const explorerProps = {
        tree,
        hasList: Boolean(listQuery.data),
        isLoading: listQuery.isLoading,
        error: listQuery.error,
        isReady,
        isStarting: machineStatus === 'starting',
        activePath,
        openFolders,
        onOpenFolders: setOpenFolders,
        markers,
        foldersWithChanges,
        ignored: ignoredRowSet,
        onOpen: (path: string, preview: boolean) => openFile(path, { preview }),
        onRefresh: () => void listQuery.refetch(),
        onCreate: createFile,
        onRename: renameFile,
        onDelete: deleteFile,
        onCreateFolder: createFolder,
        onRenameFolder: renameFolder,
        onDeleteFolder: deleteFolder,
        onCopyPath: copyPath,
        onAddToChat: onAddToChat ? (path: string) => onAddToChat(`Look at ${path}:`) : undefined,
        createRequest,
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
                                    openFile(next.then.open, {
                                        line: next.then.line,
                                        column: next.then.column,
                                        force: true,
                                    })
                                } else closeTab(next.path)
                            },
                        },
                        {
                            label: 'Discard',
                            onClick: () => {
                                markDirty(ask.path, false)
                                if (ask.then) {
                                    openFile(ask.then.open, {
                                        line: ask.then.line,
                                        column: ask.then.column,
                                        force: true,
                                    })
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
                                if (!activePath) return
                                const before = viewRef.current?.state.doc.toString() ?? ''
                                putText(activePath, agentText, isReadOnly)
                                const view = viewRef.current
                                if (view) flashLines(view, changedLineNumbers(before, agentText))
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
            {!activePath && (
                <WorkspaceEmptyState art="editor" title="No file open">
                    <button
                        type="button"
                        onClick={() => openQuickOpen()}
                        className={listActionButtonClass}
                    >
                        Open a file
                    </button>
                </WorkspaceEmptyState>
            )}
            {activePath && isPicture && (
                <ImageView sessionId={sessionId} path={activePath} enabled={hasMachine} />
            )}
            {activePath && isPreview && isLoaded && (
                <MarkdownPreview text={viewRef.current?.state.doc.toString() ?? ''} />
            )}
            {activePath && !isPicture && !isLoaded && fileQuery.isLoading && <EditorLoading />}
            {/* review R10: a file that did not load has the drawing, the title and "Try
                again" of the other tabs. The reason of the server stays, under the title */}
            {activePath && !isPicture && !isLoaded && fileQuery.isError && (
                <WorkspaceEmptyState art="loadError" title="Could not load the file">
                    {loadReason && (
                        <p
                            data-testid="editor-load-reason"
                            className="max-w-[360px] text-[13px] leading-[1.5] text-[#8E8D8C] select-text"
                        >
                            {loadReason}
                        </p>
                    )}
                    <button
                        type="button"
                        onClick={() => void fileQuery.refetch()}
                        disabled={fileQuery.isFetching}
                        className={cn(
                            listActionButtonClass,
                            'disabled:opacity-50 disabled:cursor-default'
                        )}
                    >
                        Try again
                    </button>
                </WorkspaceEmptyState>
            )}
            {showEditor && file?.binary && (
                <div className="absolute inset-0 flex items-center justify-center bg-[var(--ws-bg,#191919)] text-[13px] text-[#8E8D8C]">
                    Binary file
                </div>
            )}
            {showEditor && find && !isPhone && (
                <FindWidget
                    key={loadedPath ?? ''}
                    getView={getView}
                    request={find}
                    readOnly={isReadOnly}
                    onClose={closeFind}
                />
            )}
        </div>
    )

    const addToChatButton = picked && onAddToChat && activePath && showEditor && (
        <button
            type="button"
            data-testid="editor-add-to-chat"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
                onAddToChat(lineReference(activePath, picked.from, picked.to))
                setPicked(null)
            }}
            style={{ top: picked.top, left: picked.left }}
            className="absolute z-20 px-2.5 py-1 rounded-[7px] bg-[#262626] text-[12px] font-medium text-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] hover:bg-[#2E2E2E] active:bg-[#2E2E2E] outline-none cursor-pointer"
        >
            Add to chat
        </button>
    )

    const lineCount = viewRef.current?.state.doc.lines ?? 0
    const quickOpen = isQuickOpen && (
        <QuickOpen
            label={
                mode === 'commands'
                    ? 'Commands'
                    : mode === 'symbols'
                      ? 'Go to symbol'
                      : mode === 'line'
                        ? 'Go to line'
                        : 'Go to file'
            }
            placeholder="Go to file"
            query={query}
            onQueryChange={setQuery}
            rows={quickRows}
            pickedIndex={pickedIndex}
            onPickedIndexChange={setPickedIndex}
            emptyText={
                mode === 'commands'
                    ? 'No commands match'
                    : mode === 'symbols'
                      ? 'No symbols'
                      : mode === 'line'
                        ? `Line 1 to ${lineCount}`
                        : !isReady && !typed
                          ? 'Resume the computer to search files'
                          : listQuery.isLoading
                            ? 'Loading…'
                            : 'No files match'
            }
            onPick={pickQuickRow}
            onClose={() => setIsQuickOpen(false)}
        />
    )

    const viewSwitch =
        activePath && isMarkdownFile(activePath) ? (
            <TabViewSwitch
                kind="markdown"
                mode={activeMode}
                onModeChange={(next) => setMode(activePath, next)}
            />
        ) : activePath && isSvgFile(activePath) ? (
            <TabViewSwitch
                kind="svg"
                mode={activeMode}
                onModeChange={(next) => setMode(activePath, next)}
            />
        ) : null

    // P1-A, P2-A, P3-A: the paused cover with Resume, then the starting cover. Only
    // the paused one has a drawing
    const cover = isCovered && (
        <div data-testid="editor-cover" className="absolute inset-0 z-50 flex">
            {machineStatus === 'starting' ? (
                <WorkspaceCoverState title="Starting the computer…" isBusy />
            ) : (
                <WorkspaceCoverState art="paused" title="The computer is paused">
                    {onResume && (
                        <button
                            type="button"
                            onClick={onResume}
                            disabled={isResuming}
                            className={cn(
                                listActionButtonClass,
                                'disabled:opacity-50 disabled:cursor-default'
                            )}
                        >
                            {isResuming ? 'Resuming…' : 'Resume'}
                        </button>
                    )}
                </WorkspaceCoverState>
            )}
        </div>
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
                        className="w-[160px] shrink-0 border-r border-[#242323] overflow-y-auto overflow-x-hidden py-2 px-1.5 chat-scrollbar"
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
                        onQuickOpen={() => openQuickOpen()}
                        actions={viewSwitch}
                    />
                    {bars}
                    {editorArea}
                    {addToChatButton}
                </div>
                {quickOpen}
                {cover}
            </div>
        )
    }

    const editorRows: MenuRowSpec[] = [
        {
            id: 'format',
            label: 'Format document',
            icon: <AlignLeft className={menuIconClass} />,
            disabled: !hasEditor || !canEdit,
            onClick: () => void format(),
        },
        {
            id: 'wrap',
            label: 'Word wrap',
            icon: <WrapText className={menuIconClass} />,
            checked: isWrapped,
            disabled: !hasEditor,
            onClick: toggleWrap,
        },
        {
            id: 'auto-save',
            label: 'Auto save',
            icon: <Save className={menuIconClass} />,
            switch: true,
            checked: autoSave,
            onClick: toggleAutoSave,
        },
    ]

    return (
        <div
            data-testid="editor-workspace"
            className="flex-1 min-h-0 flex bg-[var(--ws-bg,#191919)] relative"
        >
            {!layout.collapsed && (
                <EditorSidebar
                    width={layout.width}
                    onWidthChange={(width, done) => {
                        const next = { ...layout, width }
                        setLayout(next)
                        if (done) writeExplorerLayout(sessionId, next)
                    }}
                    onHide={() => setSidebarCollapsed(true)}
                    explorer={explorerProps}
                />
            )}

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
                    editorRows={editorRows}
                    startActions={
                        layout.collapsed && (
                            <FilesToggle
                                shown={false}
                                onToggle={() => setSidebarCollapsed(false)}
                            />
                        )
                    }
                    endActions={viewSwitch}
                />
                {bars}
                {editorArea}
                {problemsShown && (
                    <ProblemsPanel
                        result={checkResult}
                        isRunning={problems.isRunning}
                        canCheck={isReady}
                        height={problemsHeight}
                        onHeightChange={(height, done) => {
                            setProblemsHeight(height)
                            if (done) writeProblemsHeight(height)
                        }}
                        onCheck={() => void runCheck()}
                        onClose={() => setProblemsShown(false)}
                        onOpenProblem={(problem: SessionCheckProblem) =>
                            openFile(problem.path, { line: problem.line, column: problem.column })
                        }
                    />
                )}
                {activePath && (
                    <StatusBar
                        isPicture={isPicture}
                        isPreview={activeMode === 'preview'}
                        cursor={cursor}
                        isDirty={isDirty}
                        isSaving={isSaving}
                        saveError={saveError}
                        readOnlyLabel={readOnlyLabel}
                        branch={listQuery.data?.branch ?? null}
                        counts={counts}
                        onToggleProblems={toggleProblems}
                        onGoToLine={() => openQuickOpen(':')}
                        isWrapped={isWrapped && !isPicture}
                    />
                )}
                {addToChatButton}
            </div>

            {quickOpen}
            {cover}
        </div>
    )
}
