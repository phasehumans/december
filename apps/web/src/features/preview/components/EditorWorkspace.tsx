import { closeSearchPanel, searchPanelOpen } from '@codemirror/search'
import { EditorSelection, EditorState, type Extension, type Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { createPortal } from 'react-dom'

import { CommentBox } from './changes/CommentBox'
import { ChangeCard, codeCardClass } from './editor/ChangeCard'
import { ChangeLine } from './editor/ChangeLine'
import { EditorBar, EditorLoading, type EditorBarAction } from './editor/EditorBar'
import { EditorFileList, type EditorFileListProps } from './editor/EditorFileList'
import { EditorSidebar } from './editor/EditorSidebar'
import { EditorTabs } from './editor/EditorTabs'
import { fileMenuRows } from './editor/fileMenuRows'
import { FilesToggle } from './editor/FilesToggle'
import { FindWidget } from './editor/FindWidget'
import { ImageView } from './editor/ImageView'
import { MarkdownPreview } from './editor/MarkdownPreview'
import { PhoneBar } from './editor/PhoneBar'
import { QuickOpen, type QuickOpenRow } from './editor/QuickOpen'
import { TabViewSwitch } from './editor/TabViewSwitch'
import { StartComputerButton } from './StartComputerButton'
import { WorkspaceCoverState, WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { SessionPullRequestFields } from '@/features/preview/lib/pullRequestState'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'
import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { useAppStore } from '@/app/store'
import { requestPromptSend } from '@/features/chat/lib/promptRequest'
import { showMessageInChat } from '@/features/chat/lib/showInChat'
import { sessionFilesAPI, type SessionFileContent } from '@/features/preview/api/sessionFiles'
import { useEditorUndo } from '@/features/preview/hooks/useEditorUndo'
import { useFollowDecember } from '@/features/preview/hooks/useFollowDecember'
import { useCachedSession } from '@/features/preview/hooks/usePullRequestOffer'
import { useSessionDiff } from '@/features/preview/hooks/useSessionDiff'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    cardLineOf,
    changeGroups,
    changePrompts,
    editStepsOf,
    groupAtLine,
    isWrittenByDecember,
    lastPromptOf,
    writtenLinesOf,
} from '@/features/preview/lib/editorChanges'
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
import { setLineCard } from '@/features/preview/lib/editorExtensions/lineCard'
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
    lineReference,
    nameOf,
    parentFolders,
    parseLineQuery,
    quickOpenMode,
    quickOpenResults,
    quickOpenText,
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
    wrapExtension,
    type EditorHost,
} from '@/features/preview/lib/editorSetup'
import {
    openEditorTab,
    pinEditorTab,
    readExplorerLayout,
    readPhoneFilesShown,
    readStoredTabs,
    readWrapLines,
    tabAfterClosing,
    writeExplorerLayout,
    writePhoneFilesShown,
    writeStoredTabs,
    writeWrapLines,
    type EditorTab,
    type FileListView,
    type TabMode,
} from '@/features/preview/lib/editorTabs'
import { pushedBranchOf, realPullRequestOf } from '@/features/preview/lib/pullRequestState'
import {
    requestWorkspaceChanges,
    requestWorkspaceTab,
} from '@/features/preview/lib/workspaceTabRequest'
import { fileLinks } from '@/features/preview/utils/diffView'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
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
}

const RECENT_LIMIT = 10
const DEFAULT_INDENT: EditorIndent = { tabs: false, size: 2 }
const SEND_FAILED = 'Could not send. Open the chat and try again.'

/** the card in the code: why a change is here, or the box to ask about lines or the file */
type CodeCard =
    | { kind: 'why'; index: number; line?: number }
    | { kind: 'ask'; from: number; to: number; line: number }
    | { kind: 'ask-file' }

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
 * The Editor tab, made for reading what December wrote and telling it what to change, not
 * for writing code. It opens on the changed files (L-A); a change bar shows the message that
 * caused it (W-A); picked lines go to December with a question (A-A); it follows December
 * while it works (F-A). A file is for reading until "Edit file" in its menu (T-A). The code
 * is CodeMirror. It stays mounted while other tabs show, so unsaved text is kept. A phone
 * keeps one file and the files list.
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
}) => {
    const queryClient = useQueryClient()
    const isPhone = useIsPhone()
    const diff = useSessionDiff({ sessionId, isVisible })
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
    const [isQuickOpen, setIsQuickOpen] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [pickedIndex, setPickedIndex] = React.useState(0)
    const [dirtyPaths, setDirtyPaths] = React.useState<Set<string>>(() => new Set())
    const [isSaving, setIsSaving] = React.useState(false)
    const [saveError, setSaveError] = React.useState<string | null>(null)
    /** the file on the machine changed while there was unsaved text (ED7-A) */
    const [agentText, setAgentText] = React.useState<string | null>(null)
    const [ask, setAsk] = React.useState<UnsavedAsk | null>(null)
    /** where the cursor is: the count of the find box is read again when it moves */
    const [, setCursor] = React.useState({ line: 1, column: 1 })
    const [indent, setIndent] = React.useState<EditorIndent>(DEFAULT_INDENT)
    /** G-A: long lines wrap */
    const [isWrapped, setIsWrapped] = React.useState(readWrapLines)
    /** FL1 / FL2: a tab shown as a picture or rendered, once switched */
    const [modeByPath, setModeByPath] = React.useState<Record<string, TabMode>>({})
    /** CA9: the find box, with the ask that opened it */
    const [find, setFind] = React.useState<{ id: number; seed: string } | null>(null)
    /** T-A: the files that can be typed in */
    const [editingPaths, setEditingPaths] = React.useState<Set<string>>(() => new Set())
    /** Cancel with unsaved text asks first */
    const [isDiscardAsked, setIsDiscardAsked] = React.useState(false)
    const [card, setCard] = React.useState<CodeCard | null>(null)
    const [cardNotice, setCardNotice] = React.useState<string | null>(null)
    /** "Ask about this file" of a file that still opens */
    const [askFilePath, setAskFilePath] = React.useState<string | null>(null)
    /** the file whose changes are about to be undone (U-A) */
    const [undoPath, setUndoPath] = React.useState<string | null>(null)
    const [sendError, setSendError] = React.useState<string | null>(null)
    /** the change the arrows of the bottom line are at */
    const [changeIndex, setChangeIndex] = React.useState(0)
    const [listView, setListView] = React.useState<FileListView | null>(null)
    /** the picked lines and where "Ask December" sits (A-A) */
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
    const flashTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    /** where React draws the card that sits in the code */
    const [cardHost] = React.useState(() => document.createElement('div'))
    /** F-A: the lines of the step that is followed, to find in the file */
    const landOnRef = React.useRef<{ path: string; lines: Set<string> } | null>(null)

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

    const isReady = machineStatus === 'ready'
    const hasMachine = machineStatus !== 'none'
    /**
     * P1-A: a paused or starting computer covers the whole tab with its drawing, like the
     * Terminal. The editor stays mounted under it, so unsaved text, the cursor and the scroll
     * are there again after Resume (P4-A, P5-A)
     */
    const isCovered = machineStatus === 'paused' || machineStatus === 'starting'
    const isDirty = activePath ? dirtyPaths.has(activePath) : false
    const needsFileList = !isPhone || phoneFilesShown

    const modeOf = React.useCallback(
        (path: string | null): TabMode =>
            !path ? 'text' : (modeByPath[path] ?? (isPictureFile(path) ? 'picture' : 'text')),
        [modeByPath]
    )
    const activeMode = modeOf(activePath)
    React.useEffect(
        () => () => {
            viewRef.current?.destroy()
            viewRef.current = null
            if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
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
    const tree = React.useMemo(() => buildEditorTree(listQuery.data?.files ?? []), [listQuery.data])

    // the open file's diff, its groups of changed lines and the message behind each
    const activeChange = React.useMemo(
        () => diffs.find((d) => cleanEditorPath(d.filePath) === activePath) ?? null,
        [diffs, activePath]
    )
    const steps = useAppStore((state) => editStepsOf(state.messages))
    const groups = React.useMemo(() => changeGroups(activeChange), [activeChange])
    const prompts = React.useMemo(
        () => (activePath ? changePrompts({ steps, path: activePath, groups }) : []),
        [steps, activePath, groups]
    )

    /** the computer is off, or the file is no text or too long: it can not be edited */
    const isLocked = !isReady || Boolean(file?.binary) || Boolean(file?.truncated)
    const isEditing = Boolean(activePath && editingPaths.has(activePath))
    const isReadOnly = isLocked || !isEditing
    const isReadOnlyRef = React.useRef(isReadOnly)
    isReadOnlyRef.current = isReadOnly

    const setEditing = React.useCallback((path: string, on: boolean) => {
        setIsDiscardAsked(false)
        setEditingPaths((prev) => {
            if (prev.has(path) === on) return prev
            const next = new Set(prev)
            if (on) next.add(path)
            else next.delete(path)
            return next
        })
    }, [])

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

    /** the first line of a file's changes, where it opens */
    const firstChangeOf = React.useCallback(
        (path: string) =>
            changeGroups(diffs.find((d) => cleanEditorPath(d.filePath) === path))[0]?.from,
        [diffs]
    )

    /** a file the user opens stays: December is not followed then (F-A) */
    const stopFollowRef = React.useRef(() => undefined as void)
    React.useEffect(() => {
        if (!request) return
        stopFollowRef.current()
        openFile(request.path, { line: request.line })
        // only a new ask opens a file
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request?.id])

    // I8: the first time, the first changed file (or the README) opens by itself. A phone
    // reads no list for it: only a changed file opens there
    React.useEffect(() => {
        if (autoOpenDoneRef.current || !diff.isRead) return
        const files = listQuery.data?.files ?? (isPhone && hasMachine ? changedPaths : null)
        if (!files || (isPhone && files.length === 0)) return
        autoOpenDoneRef.current = true
        if (tabsRef.current.length > 0) return
        const pick = firstFileToOpen({ files, changed: changedPaths })
        if (pick) openFile(pick, { preview: true, line: firstChangeOf(pick) })
    }, [listQuery.data, changedPaths, isPhone, hasMachine, openFile, diff.isRead, firstChangeOf])

    /** closes several tabs in one update, so a folder delete closes all of its files */
    const closeTabs = React.useCallback(
        (paths: string[]) => {
            const closing = new Set(paths)
            if (closing.size === 0) return
            for (const path of closing) {
                docsRef.current.delete(path)
                markDirty(path, false)
                setEditing(path, false)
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
        [markDirty, setEditing]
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
            if (keep.includes(tab)) continue
            docsRef.current.delete(tab.path)
            setEditing(tab.path, false)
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

    /** the save of ⌘S and the bars; true when the text is on the machine */
    const saveRef = React.useRef<() => Promise<boolean>>(async () => false)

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
            setIsDiscardAsked(false)
        },
        [markDirty]
    )

    /** the latest of what the editor's keys run; the editor keeps one host for its life */
    const actionsRef = React.useRef({
        handleChange,
        readCursor,
        openFind: () => undefined as void,
        toggleWrap: () => undefined as void,
        openChange: (_line: number) => undefined as void,
        openQuickOpen: (_prefix: string) => undefined as void,
    })
    const editorHostRef = React.useRef<EditorHost | null>(null)
    if (!editorHostRef.current) {
        editorHostRef.current = {
            onSave: () => void saveRef.current(),
            onChange: (view) => actionsRef.current.handleChange(view),
            onCursor: (view) => actionsRef.current.readCursor(view),
            onFind: () => actionsRef.current.openFind(),
            onChangeBar: (line) => actionsRef.current.openChange(line),
            onFindClosed: () => setFind(null),
            onToggleWrap: () => actionsRef.current.toggleWrap(),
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

    const isWrappedRef = React.useRef(isWrapped)
    isWrappedRef.current = isWrapped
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
                    wrap: isWrappedRef.current,
                    layout: isPhoneRef.current ? layouts.phone : layouts.desktop,
                    host: editorHost,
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
        [editorHost, layouts, markDirty]
    )

    /** AG2-C: the lines December just changed get a blue wash that fades in 2 s */
    const flashLines = React.useCallback((view: EditorView, lines: number[]) => {
        if (lines.length === 0) return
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
                // its card stays with the page, not with the parked text
                state: view.state.update({ effects: setLineCard.of(null) }).state,
                saved: savedTextRef.current,
                indent: indentRef.current,
            })
        }
        setAgentText(null)
        setSaveError(null)
        setPicked(null)
        setCard(null)
        setChangeIndex(0)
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

    // for reading, until "Edit file" (T-A)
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

    // G-A: long lines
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
    }, [isVisible, activeMode])

    // ED7-A: December changed the open file (its diff moved): read it again
    const openDiff = activeChange?.diff ?? ''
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
        if (!view || !loadedPath || loadedPath !== activePath) return
        const last = lastBarsRef.current
        lastBarsRef.current = { path: loadedPath, diff: openDiff }
        const sameDiff = last.path === loadedPath && last.diff === openDiff
        if (sameDiff) return
        if (last.path !== loadedPath && dirtyRef.current.has(loadedPath)) return
        view.dispatch({
            effects: setChangeBars.of(
                groups.length > 0 && activeChange
                    ? changeBarsOfDiff(activeChange.lines)
                    : NO_CHANGE_BARS
            ),
        })
    }, [loadedPath, activePath, openDiff, activeChange, groups])

    // ---------- the card in the code: why (W-A), ask (A-A) ----------

    // a new diff has other groups: a card about an old one closes
    React.useEffect(() => {
        setCard((prev) => (prev?.kind === 'why' ? null : prev))
        setChangeIndex((prev) => Math.min(prev, Math.max(groups.length - 1, 0)))
    }, [groups])

    const cardGroup = card?.kind === 'why' ? (groups[card.index] ?? null) : null
    const cardLine =
        card?.kind === 'why'
            ? cardGroup && cardLineOf(cardGroup, card.line)
            : card?.kind === 'ask'
              ? card.line
              : card
                ? 0
                : null
    React.useLayoutEffect(() => {
        const view = viewRef.current
        if (!view || !loadedPath || loadedPath !== activePath) return
        view.dispatch({
            effects: setLineCard.of(cardLine === null ? null : { line: cardLine, host: cardHost }),
        })
        if (cardLine === null) return
        const frame = requestAnimationFrame(() => cardHost.scrollIntoView?.({ block: 'nearest' }))
        return () => cancelAnimationFrame(frame)
    }, [card, cardLine, cardHost, loadedPath, activePath])
    // the card grows with its text: the lines under it move
    React.useEffect(() => {
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(() => viewRef.current?.requestMeasure())
        observer.observe(cardHost)
        return () => observer.disconnect()
    }, [cardHost])

    /** shows why a group of lines changed; with no line asked for, the code scrolls there */
    const showChange = (index: number, line?: number) => {
        const group = groups[index]
        const view = viewRef.current
        if (!group || !view) return
        setChangeIndex(index)
        setPicked(null)
        setCard({ kind: 'why', index, line })
        if (line !== undefined) return
        const doc = view.state.doc
        const at = doc.line(Math.min(Math.max(group.from, 1), doc.lines)).from
        view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    }

    /** the arrows of the bottom line: the first press shows the change they are at */
    const stepChange = (by: 1 | -1) => {
        if (activePath) setModeByPath((prev) => ({ ...prev, [activePath]: 'text' }))
        const next = card?.kind === 'why' ? changeIndex + by : changeIndex
        showChange((next + groups.length) % groups.length)
    }

    const closeCard = React.useCallback(() => {
        setCard(null)
        setCardNotice(null)
        viewRef.current?.focus()
    }, [])

    /** sends a message from the Editor the way the prompt box does; a phone shows the chat */
    const sendToChat = (text: string): boolean => {
        if (!sessionId || !requestPromptSend(sessionId, text)) return false
        if (isPhone) requestWorkspaceTab('chat')
        return true
    }

    const askAboutFile = (path: string) => {
        if (path !== activePath) openFile(path)
        setModeByPath((prev) => ({ ...prev, [path]: 'text' }))
        setAskFilePath(path)
    }
    React.useEffect(() => {
        if (!askFilePath || loadedPath !== askFilePath) return
        setAskFilePath(null)
        setPicked(null)
        setCardNotice(null)
        setCard({ kind: 'ask-file' })
    }, [askFilePath, loadedPath])

    // ---------- following December (F-A) ----------

    const [landTick, setLandTick] = React.useState(0)
    const follow = useFollowDecember({
        isVisible: isVisible && !isCovered,
        isHeld: editingPaths.size > 0 || isQuickOpen || Boolean(card && card.kind !== 'why'),
        files: listQuery.data?.files,
        onFollow: (step) => {
            if (step.status === 'success') {
                // a text that was read before this step is old, in an open tab or not
                void queryClient.invalidateQueries({
                    queryKey: ['session-file', sessionId, step.path],
                })
            }
            if (activePathRef.current !== step.path) openFile(step.path, { preview: true })
            if (step.status !== 'success') return
            // a whole new text is shown from its start; an edit, at its lines
            landOnRef.current = step.isWrite
                ? null
                : { path: step.path, lines: new Set(writtenLinesOf(step)) }
            setLandTick((tick) => tick + 1)
        },
    })
    const { isGenerating } = follow
    stopFollowRef.current = follow.stop
    React.useEffect(() => {
        const view = viewRef.current
        const land = landOnRef.current
        if (!view || !land || loadedPath !== land.path || activePath !== land.path) return
        const doc = view.state.doc
        const lines: number[] = []
        for (let number = 1; number <= doc.lines; number += 1) {
            if (land.lines.has(doc.line(number).text)) lines.push(number)
        }
        // not in the text yet: the file is read again in a moment
        if (lines.length === 0) return
        landOnRef.current = null
        view.dispatch({
            effects: EditorView.scrollIntoView(doc.line(lines[0]!).from, { y: 'center' }),
        })
        flashLines(view, lines)
    }, [file, loadedPath, activePath, landTick, flashLines])
    const stopFollowing = (event: React.SyntheticEvent) => {
        if (!isGenerating || (event.target as HTMLElement).closest?.('[data-follow]')) return
        follow.stop()
    }

    // ---------- saving ----------

    const { writeThenRead } = diff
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
            await writeThenRead(() => sessionFilesAPI.saveSessionFile(sessionId, path, text))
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
            // saved: the file is for reading again (T-A)
            if (!stillDirty) setEditing(path, false)
            return !stillDirty
        } catch (error) {
            setSaveError(errorText(error, 'Could not save the file.'))
            return false
        } finally {
            setIsSaving(false)
        }
    }, [isReadOnly, isReady, markDirty, queryClient, sessionId, setEditing, writeThenRead])
    saveRef.current = save

    // ---------- editing (T-A) and undo (U-A) ----------

    const startEdit = (path: string) => {
        setModeByPath((prev) => ({ ...prev, [path]: 'text' }))
        setCard(null)
        setPicked(null)
        setUndoPath(null)
        // a file that is edited keeps its tab
        setTabs((prev) => pinEditorTab(prev, path))
        setEditing(path, true)
    }
    // a file with no tab any more is not edited (a phone has one tab)
    React.useEffect(() => {
        setEditingPaths((prev) => {
            const open = [...prev].filter((path) => tabs.some((tab) => tab.path === path))
            return open.length === prev.size ? prev : new Set(open)
        })
    }, [tabs])
    const canType = Boolean(activePath && loadedPath === activePath && !isReadOnly)
    React.useEffect(() => {
        if (canType) viewRef.current?.focus()
    }, [canType])

    /** Cancel: unsaved text asks first, then the text of the machine comes back */
    const cancelEdit = (isSure: boolean) => {
        const view = viewRef.current
        const path = loadedPathRef.current
        if (!view || !path) return
        if (dirtyRef.current.has(path)) {
            if (!isSure) {
                setIsDiscardAsked(true)
                return
            }
            const text = agentText ?? savedTextRef.current
            savedTextRef.current = text
            const change = minimalChange(view.state.doc.toString(), text)
            if (change) view.dispatch({ changes: change })
            markDirty(path, false)
        }
        setAgentText(null)
        setSaveError(null)
        setEditing(path, false)
    }

    const undo = useEditorUndo({
        sessionId,
        writeThenRead,
        onDeleted: closeTab,
        onRestored: openFile,
    })
    // "Put back" goes when another file shows, or when December works again. A new file that
    // is gone has no tab, so its line stays
    const { undone, forget } = undo
    const undoneRef = React.useRef(undone)
    undoneRef.current = undone
    React.useEffect(() => {
        // only when the open file changes: a file can be undone from the list too
        const last = undoneRef.current
        if (last && last.after !== null && last.path !== activePath) forget()
    }, [activePath, forget])
    React.useEffect(() => {
        if (!isGenerating) return
        forget()
        setUndoPath(null)
    }, [isGenerating, forget])

    // ---------- boxes: ⌘P (and its modes), find, word wrap ----------

    const openQuickOpen = React.useCallback((prefix = '') => {
        setQuery(prefix)
        setPickedIndex(0)
        setIsQuickOpen(true)
    }, [])

    /** the desktop sidebar's icon */
    const setSidebarCollapsed = React.useCallback(
        (collapsed: boolean) => {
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

    const openFind = React.useCallback(() => {
        if (isPhoneRef.current || !viewRef.current || !loadedPathRef.current) return
        setFind({ id: Date.now(), seed: pickedText() })
    }, [pickedText])

    const closeFind = React.useCallback(() => {
        setFind(null)
        const view = viewRef.current
        if (view) {
            closeSearchPanel(view)
            view.focus()
        }
    }, [])

    const toggleWrap = React.useCallback(() => {
        writeWrapLines(!isWrappedRef.current)
        setIsWrapped(!isWrappedRef.current)
    }, [])

    const setMode = React.useCallback((path: string, mode: TabMode) => {
        setModeByPath((prev) => ({ ...prev, [path]: mode }))
    }, [])

    actionsRef.current = {
        handleChange,
        readCursor,
        openFind,
        toggleWrap,
        openChange: (line) => {
            // the lines of a file that is edited are not the ones of its diff
            if (isEditing) return
            const index = groupAtLine(groups, line, viewRef.current?.state.doc.lines ?? line)
            if (index === -1) return
            if (card?.kind === 'why' && card.index === index) setCard(null)
            else showChange(index, line)
        },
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
            if (key === 'p' && !event.shiftKey) {
                event.preventDefault()
                openQuickOpen('')
            } else if (key === 'f' && !event.shiftKey && desktop && loadedPathRef.current) {
                // a file that is read may not have the focus; a text box, a preview and a
                // picture keep the find of the browser
                if (activeMode !== 'text') return
                if ((event.target as HTMLElement | null)?.closest?.('input, textarea')) return
                event.preventDefault()
                actionsRef.current.openFind()
            } else if (key === 'o' && event.shiftKey && desktop && loadedPathRef.current) {
                event.preventDefault()
                openQuickOpen('@')
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isVisible, isCovered, openQuickOpen, activeMode])

    /** runs a CodeMirror command on the open file, then gives it the focus back */
    const runOnView = React.useCallback((command: (view: EditorView) => boolean) => {
        const view = viewRef.current
        if (!view || !loadedPathRef.current) return
        command(view)
        view.focus()
    }, [])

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
    }, [isQuickOpen, mode, typed, symbols, listQuery.data, recent, activePath, changedPaths])

    const pickQuickRow = (row: QuickOpenRow) => {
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
        follow.stop()
        openFile(row.id)
    }

    // ---------- picked lines (A-A) ----------

    const readPicked = React.useCallback(() => {
        const view = viewRef.current
        const main = mainRef.current
        if (!view || !main) return
        const range = view.state.selection.main
        // text that is not saved has other lines than the file December reads
        const path = loadedPathRef.current
        if (range.empty || !path || dirtyRef.current.has(path)) {
            setPicked(null)
            return
        }
        const from = view.state.doc.lineAt(range.from).number
        const last = view.state.doc.lineAt(range.to)
        // a pick that ends at the start of a line does not have that line
        const to = last.from === range.to && last.number > from ? last.number - 1 : last.number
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
            left: Math.min(Math.max(coords.left - box.left, 12), box.width - 190),
        })
    }, [])

    // a phone picks text with its own handles: there is no mouse up to wait for
    React.useEffect(() => {
        if (!isPhone || !isVisible) return
        let timer: ReturnType<typeof setTimeout> | null = null
        const onSelectionChange = () => {
            if (timer) clearTimeout(timer)
            timer = setTimeout(readPicked, 250)
        }
        document.addEventListener('selectionchange', onSelectionChange)
        return () => {
            document.removeEventListener('selectionchange', onSelectionChange)
            if (timer) clearTimeout(timer)
        }
    }, [isPhone, isVisible, readPicked])

    // ---------- the menu of a file (M-A, M-R) ----------

    const session = useCachedSession(sessionId) as
        | (SessionPullRequestFields & { branch?: string | null; gitProvider?: string })
        | null
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const changeOf = (path: string) =>
        diffs.find((d) => cleanEditorPath(d.filePath) === path) ?? null
    /** only a diff of the machine can be taken back: the chat's edits are not all there is */
    const hasMachineDiff = useAppStore((state) => Boolean(state.gitDiff))
    const canUndo = (change: ParsedFileDiff) =>
        hasMachineDiff &&
        !change.binary &&
        !change.omitted &&
        !change.renamedFrom &&
        // a link: its text is the place it points at
        change.mode !== '120000' &&
        (change.action === 'created' ||
            (change.action === 'modified' && changeGroups(change).length > 0))
    const isUndoOff = isGenerating || !isReady || undo.isBusy

    /** the file on the git host. A changed file is there once December pushed its branch */
    const hostOf = (path: string) => {
        const repoUrl = session?.repoUrl
        if (ignoredRowSet.has(path) || !fileLinks({ repoUrl, branch: 'main', path }))
            return undefined
        const pushed =
            realPullRequestOf(storedPullRequest, session)?.branch ??
            pushedBranchOf(storedPullRequest)
        const branch = pushed ?? (changeOf(path) ? null : (session?.branch ?? 'HEAD'))
        const isGitLab = session?.gitProvider === 'GITLAB' || repoUrl?.includes('gitlab')
        return {
            name: isGitLab ? ('GitLab' as const) : ('GitHub' as const),
            url: fileLinks({ repoUrl, branch, path, line: firstChangeOf(path) })?.hostUrl ?? null,
        }
    }

    const menuRowsOf = (path: string, isOpenFile: boolean): MenuRowSpec[] => {
        const change = changeOf(path)
        const isText = !isPictureFile(path) || isSvgFile(path)
        return fileMenuRows({
            onAsk: isText && change?.action !== 'deleted' ? () => askAboutFile(path) : undefined,
            onShowChanges: change ? () => requestWorkspaceChanges(change.filePath) : undefined,
            onUndo: change && canUndo(change) ? () => setUndoPath(path) : undefined,
            isUndoOff: isUndoOff || editingPaths.has(path),
            ...(isOpenFile && {
                onEdit: isText ? () => startEdit(path) : undefined,
                isEditOff: isLocked || isEditing,
                wrap: isText ? { isOn: isWrapped, onToggle: toggleWrap } : undefined,
                host: hostOf(path),
            }),
            onCopyPath: () => copyPath(path),
        })
    }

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
    const shownList = listView ?? (diffs.length > 0 ? 'changed' : 'all')
    const workingPath = follow.step?.path ?? null
    const listProps: Omit<EditorFileListProps, 'isPhone' | 'action'> = {
        view: shownList,
        onViewChange: setListView,
        changed: diffs,
        workingPath,
        onOpenChanged: (change) => {
            const path = cleanEditorPath(change.filePath)
            // a deleted file and a folder of many files have no text to open
            if (change.action === 'deleted' || change.omitted === 'folder') {
                requestWorkspaceChanges(change.filePath)
                return
            }
            const isOpen = tabs.some((tab) => tab.path === path)
            follow.stop()
            openFile(path, { preview: true, line: isOpen ? undefined : firstChangeOf(path) })
        },
        explorer: {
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
            onOpen: (path, preview) => {
                follow.stop()
                openFile(path, { preview })
            },
            onRefresh: () => void listQuery.refetch(),
            menuRows: (path, isFolder) =>
                isFolder
                    ? fileMenuRows({ onCopyPath: () => copyPath(path) })
                    : menuRowsOf(path, false),
        },
    }
    const askName = ask ? nameOf(ask.path) : ''

    const undoFile = undoPath ? changeOf(undoPath) : null
    const errorLine = saveError ?? sendError ?? undo.error
    const editActions: EditorBarAction[] = isDiscardAsked
        ? [
              { label: 'Keep editing', onClick: () => setIsDiscardAsked(false) },
              { label: 'Discard', tone: 'danger', onClick: () => cancelEdit(true) },
          ]
        : [
              { label: 'Cancel', onClick: () => cancelEdit(false), disabled: isSaving },
              {
                  label: isSaving ? 'Saving…' : 'Save',
                  tone: 'primary',
                  disabled: isSaving || isLocked,
                  onClick: () => void save(),
              },
          ]

    const bars = (
        <>
            {isEditing && isLoaded && !ask && (
                <EditorBar
                    text={
                        isDiscardAsked
                            ? 'Discard your edits?'
                            : `Editing ${nameOf(activePath ?? '')}`
                    }
                    actions={editActions}
                />
            )}
            {undoPath && undoFile && (
                <EditorBar
                    text={`Undo ${
                        isWrittenByDecember(steps, undoPath) ? "December's" : 'the'
                    } changes in ${nameOf(undoPath)}?${
                        undoFile.action === 'created' ? ' This deletes the file.' : ''
                    }`}
                    actions={[
                        { label: 'Cancel', onClick: () => setUndoPath(null) },
                        {
                            label: 'Undo',
                            tone: 'danger',
                            disabled: isUndoOff,
                            onClick: () => {
                                setUndoPath(null)
                                setCard(null)
                                void undo.undo(undoFile)
                            },
                        },
                    ]}
                />
            )}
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
            {errorLine && (
                <EditorBar
                    tone="error"
                    text={errorLine}
                    actions={[
                        {
                            label: 'Close',
                            onClick: () => {
                                setSaveError(null)
                                setSendError(null)
                                undo.clearError()
                            },
                        },
                    ]}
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
                    onClose={closeFind}
                />
            )}
        </div>
    )

    const askLinesButtonClass =
        'px-2.5 py-1 rounded-[6px] hover:bg-white/[0.08] active:bg-white/[0.08] outline-none cursor-pointer focus-visible:bg-white/[0.08] max-md:py-2'
    const askLines = picked && activePath && showEditor && !card && (
        <div
            data-testid="editor-ask-lines"
            // the picked text stays picked
            onMouseDown={(event) => event.preventDefault()}
            style={{ top: picked.top, left: picked.left }}
            className="absolute z-20 flex p-0.5 rounded-lg bg-[#262626] font-sans text-[12px] font-medium text-white whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
        >
            <button
                type="button"
                className={askLinesButtonClass}
                onClick={() => {
                    setCardNotice(null)
                    setCard({ kind: 'ask', from: picked.from, to: picked.to, line: picked.to })
                    setPicked(null)
                }}
            >
                Ask December
            </button>
            <button
                type="button"
                className={askLinesButtonClass}
                onClick={() => {
                    const place = lineReference(activePath, picked.from, picked.to)
                    setSendError(sendToChat(`Explain ${place}`) ? null : SEND_FAILED)
                    setPicked(null)
                }}
            >
                Explain
            </button>
        </div>
    )

    const lineCount = viewRef.current?.state.doc.lines ?? 0
    const cardPrompt = card?.kind === 'why' ? (prompts[card.index] ?? null) : null
    /** the message of a change in the chat, counted from the last one the user sent */
    const viewInChat = (id: string) => {
        const own = useAppStore.getState().messages.filter((message) => message.role === 'user')
        const at = own.findIndex((message) => message.id === id)
        if (at === -1) return
        if (isPhone) requestWorkspaceTab('chat')
        showMessageInChat(own.length - 1 - at)
    }
    const codeCard =
        card &&
        activePath &&
        isLoaded &&
        createPortal(
            <div className="font-sans whitespace-normal cursor-default py-1.5 pl-1 pr-3.5">
                {card.kind === 'why' && cardGroup ? (
                    <ChangeCard
                        prompt={cardPrompt}
                        oldLines={cardGroup.oldLines}
                        onAsk={() => {
                            // lines deleted at the end have no line after them
                            const from = Math.min(cardGroup.from, Math.max(lineCount, 1))
                            setCard({
                                kind: 'ask',
                                from,
                                to: Math.max(from, cardGroup.to),
                                line: cardLineOf(cardGroup, card.line),
                            })
                        }}
                        onViewInChat={cardPrompt ? () => viewInChat(cardPrompt.id) : undefined}
                        onUndo={
                            activeChange && canUndo(activeChange)
                                ? () => {
                                      setCard(null)
                                      // one change of a new file is the whole file: it asks
                                      if (activeChange.action === 'created') setUndoPath(activePath)
                                      else void undo.undo(activeChange, card.index)
                                  }
                                : undefined
                        }
                        isUndoOff={isUndoOff}
                        onClose={closeCard}
                    />
                ) : card.kind !== 'why' ? (
                    <CommentBox
                        // a new place is a new question
                        key={card.kind === 'ask' ? `${card.from}-${card.to}` : 'file'}
                        className={codeCardClass}
                        placeholder={
                            card.kind === 'ask-file'
                                ? 'Ask about this file'
                                : card.from === card.to
                                  ? `Ask about line ${card.from}`
                                  : `Ask about lines ${card.from}-${card.to}`
                        }
                        submitLabel="Send"
                        notice={cardNotice}
                        onCancel={closeCard}
                        onSubmit={(text) => {
                            const place =
                                card.kind === 'ask'
                                    ? lineReference(activePath, card.from, card.to)
                                    : activePath
                            if (sendToChat(`${place} ${text}`)) closeCard()
                            else setCardNotice(SEND_FAILED)
                        }}
                    />
                ) : null}
            </div>,
            cardHost
        )

    const changeLine = !isEditing && (
        <ChangeLine
            onStep={stepChange}
            working={
                isGenerating && workingPath
                    ? {
                          name: workingPath === activePath ? null : nameOf(workingPath),
                          isFollowing: follow.isFollowing,
                          onFollow: follow.toggle,
                      }
                    : null
            }
            undone={
                undone && {
                    name: nameOf(undone.path),
                    isBusy: undo.isBusy,
                    onPutBack: () => void undo.putBack(),
                }
            }
            file={
                activeChange && activePath
                    ? {
                          byDecember: isWrittenByDecember(steps, activePath),
                          isNew: activeChange.action === 'created',
                          at: lastPromptOf(steps, activePath)?.at,
                          additions: activeChange.additions,
                          deletions: activeChange.deletions,
                          count: isLoaded ? groups.length : 0,
                          index: changeIndex,
                      }
                    : null
            }
        />
    )

    const quickOpen = isQuickOpen && (
        <QuickOpen
            label={
                mode === 'symbols' ? 'Go to symbol' : mode === 'line' ? 'Go to line' : 'Go to file'
            }
            placeholder="Go to file"
            query={query}
            onQueryChange={setQuery}
            rows={quickRows}
            pickedIndex={pickedIndex}
            onPickedIndexChange={setPickedIndex}
            emptyText={
                mode === 'symbols'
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
                onPointerDownCapture={stopFollowing}
                onWheelCapture={stopFollowing}
                className="flex-1 min-h-0 flex bg-[var(--ws-bg,#191919)] relative"
            >
                {phoneFilesShown && (
                    <aside
                        aria-label="Files"
                        className="w-[160px] shrink-0 border-r border-[#242323] overflow-y-auto overflow-x-hidden py-2 px-1.5 chat-scrollbar"
                    >
                        <EditorFileList {...listProps} isPhone />
                    </aside>
                )}
                <div ref={mainRef} className="flex-1 min-w-0 flex flex-col relative">
                    <PhoneBar
                        filesShown={phoneFilesShown}
                        onToggleFiles={togglePhoneFiles}
                        activePath={activePath}
                        isDirty={isDirty}
                        isSaving={isSaving}
                        onQuickOpen={() => openQuickOpen()}
                        actions={viewSwitch}
                        menuRows={activePath ? menuRowsOf(activePath, true) : []}
                    />
                    {bars}
                    {editorArea}
                    {changeLine}
                    {askLines}
                </div>
                {codeCard}
                {quickOpen}
                {cover}
            </div>
        )
    }

    return (
        <div
            data-testid="editor-workspace"
            onPointerDownCapture={stopFollowing}
            onWheelCapture={stopFollowing}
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
                    list={listProps}
                />
            )}

            <div ref={mainRef} className="flex-1 min-w-0 flex flex-col relative">
                <EditorTabs
                    tabs={tabs}
                    activePath={activePath}
                    dirtyPaths={dirtyPaths}
                    onActivate={(path) => {
                        follow.stop()
                        setActivePath(path)
                    }}
                    onPin={(path) => setTabs((prev) => pinEditorTab(prev, path))}
                    onClose={requestClose}
                    onCloseOthers={closeOthers}
                    onCopyPath={copyPath}
                    fileRows={activePath ? menuRowsOf(activePath, true) : []}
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
                {changeLine}
                {askLines}
            </div>

            {codeCard}
            {quickOpen}
            {cover}
        </div>
    )
}
