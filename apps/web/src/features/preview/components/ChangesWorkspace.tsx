import {
    Check,
    ChevronDown,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    MessageSquare,
} from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { ReviewComment } from '@/features/chat/lib/review'
import type { MessageBlock } from '@/features/chat/types'
import type { LineFocus } from '@/features/preview/components/changes/FileDiff'
import type { ComposingText, ReviewDraft } from '@/features/preview/lib/changesState'
import type { SessionPullRequestFields } from '@/features/preview/lib/pullRequestState'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { useAppStore } from '@/app/store'
import { requestReviewSend } from '@/features/chat/lib/review'
import { fileChangeOf, stepFailed } from '@/features/chat/lib/toolSteps'
import { FileDiff, type DiffViewMode } from '@/features/preview/components/changes/FileDiff'
import { FileMenu } from '@/features/preview/components/changes/FileMenu'
import { ReviewPanel } from '@/features/preview/components/changes/ReviewPanel'
import { useCachedSession } from '@/features/preview/hooks/usePullRequestOffer'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    diffHash,
    FILE_COMPOSER_SUFFIX,
    useChangesState,
    useSessionChanges,
} from '@/features/preview/lib/changesState'
import { machineStatusOf } from '@/features/preview/lib/machineStatus'
import { pushedBranchOf, realPullRequestOf } from '@/features/preview/lib/pullRequestState'
import {
    requestWorkspaceFile,
    requestWorkspaceTab,
} from '@/features/preview/lib/workspaceTabRequest'
import { bulkyKindOf, findFileDiff } from '@/features/preview/utils/diffParser'
import { fileLinks } from '@/features/preview/utils/diffView'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

export { CodeTokens } from '@/features/preview/components/changes/CodeText'

/** a file with more changed lines than this starts closed, with Load diff (C6-A) */
const OPEN_LINES_MAX = 300
/** the split view needs this much width (DV1) */
const SPLIT_MIN_WIDTH = 900
const VIEW_KEY = 'december.changes.view'

/** the small grey tag after a file name (C7-A); null for a plain edit */
const tagOf = (file: ParsedFileDiff): string | null => {
    if (file.binary) return 'Binary'
    if (file.renamedFrom) return 'Renamed'
    if (file.action === 'created') return 'New'
    if (file.action === 'deleted') return 'Deleted'
    return bulkyKindOf(file.filePath)
}

/** lockfiles, built files and big diffs start closed (C6-A) */
const startsClosed = (file: ParsedFileDiff): boolean =>
    bulkyKindOf(file.filePath) !== null || file.additions + file.deletions > OPEN_LINES_MAX

/** the white dot of a file changed in the turn December works on now (C11-A) */
const NewEditDot: React.FC = () => (
    <span
        data-testid="new-edit-dot"
        aria-label="Changed in this turn"
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#EDEDEF]"
    />
)

/** a Changes request for one file's diff; a new id asks again for the same file */
export interface ChangesFocus {
    path: string
    /** a line to scroll to and mark (CH2): a place in a sent review */
    line?: number
    side?: 'old' | 'new'
    id: number
}

/** the files the edits of the turn December works on now changed (after the last prompt) */
const turnChangedPaths = (messages: { role: string; blocks?: MessageBlock[] }[]): string[] => {
    const paths: string[] = []
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]!
        if (message.role === 'user') break
        for (const block of message.blocks ?? []) {
            if (block.type === 'command' && (block.status !== 'success' || stepFailed(block))) {
                continue
            }
            const change = fileChangeOf(block)
            if (change) paths.push(change.path)
        }
    }
    return paths
}

const EMPTY_PATHS = new Set<string>()

/** where "Open in Editor" puts the cursor: the first added line, else the first hunk */
const firstChangedLine = (file: ParsedFileDiff): number | undefined =>
    file.lines.find((line) => line.type === 'added' && line.newLine)?.newLine ??
    file.lines.find((line) => line.newLine)?.newLine

/** grey rows while the sandbox diff is read (C12-A) */
const ChangesSkeleton: React.FC = () => (
    <div
        data-testid="changes-skeleton"
        aria-label="Loading the changes"
        className="flex flex-1 w-full h-full flex-col gap-3 bg-[var(--ws-bg,#191919)] p-4"
    >
        <Skeleton className="h-[12px] w-[38%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[82%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[64%] rounded-[5px]" />
        <Skeleton className="mt-3 h-[12px] w-[30%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[74%] rounded-[5px]" />
    </div>
)

const iconButtonClass =
    'p-1 rounded text-[#8E8D8C] hover:text-white hover:bg-white/10 transition-colors cursor-pointer outline-none focus-visible:bg-white/10'

const readView = (): DiffViewMode => {
    try {
        return window.localStorage.getItem(VIEW_KEY) === 'split' ? 'split' : 'unified'
    } catch {
        // no storage: unified, the default
        return 'unified'
    }
}

/** the Viewed box of a file header (VW1) */
const ViewedBox: React.FC<{ checked: boolean; onToggle: () => void; showLabel: boolean }> = ({
    checked,
    onToggle,
    showLabel,
}) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label="Viewed"
        onClick={onToggle}
        className="flex items-center gap-1.5 text-[12px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer outline-none focus-visible:text-[#EDEDEF]"
    >
        <span
            className={cn(
                'flex h-3.5 w-3.5 items-center justify-center rounded-[4px] border',
                checked ? 'border-[#EDEDEF] bg-[#EDEDEF]' : 'border-[#4A4948]'
            )}
        >
            {checked && <Check className="h-2.5 w-2.5 text-[#141414]" strokeWidth={3} />}
        </span>
        {showLabel && <span>Viewed</span>}
    </button>
)

export const ChangesWorkspace: React.FC<{
    focus?: ChangesFocus | null
    /** the request is done (shown on the final diff, or its file is not there): drop it */
    onFocusApplied?: (id: number) => void
}> = ({ focus = null, onFocusApplied }) => {
    const gitDiff = useAppStore((state) => state.gitDiff)
    const activeProjectId = useAppStore((state) => state.activeProjectId)
    const setGitDiff = useAppStore((state) => state.setGitDiff)
    const setGitStatus = useAppStore((state) => state.setGitStatus)
    const isGenerating = useAppStore((state) => state.isGenerating)
    const messages = useAppStore((state) => (state.isGenerating ? state.messages : null))
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const isPhone = useIsPhone()
    const sessionId = activeProjectId ?? null
    // the saved session the workspace already read: sandbox state, repository, branch
    const session = useCachedSession(sessionId) as
        | (SessionPullRequestFields & {
              sandboxStatus?: string | null
              vmStatus?: string | null
              gitProvider?: string
          })
        | null
    const machine = machineStatusOf(session)

    // the read of the sandbox diff: loading, done (with or without a diff), or failed
    const [readState, setReadState] = useState<'loading' | 'done' | 'error'>('loading')
    const [readAttempt, setReadAttempt] = useState(0)

    useEffect(() => {
        if (!activeProjectId || gitDiff !== null) return
        let isMounted = true
        setReadState('loading')
        sessionAPI
            .getSessionDiff(activeProjectId)
            .then((res) => {
                if (!isMounted) return
                if (res?.gitDiff) setGitDiff(res.gitDiff)
                if (res?.gitStatus) setGitStatus(res.gitStatus)
                setReadState('done')
            })
            .catch((error: unknown) => {
                // shown as "Could not read the changes" with Try again (D5-A)
                console.warn('[changes] could not read the session diff', error)
                if (isMounted) setReadState('error')
            })
        return () => {
            isMounted = false
        }
    }, [activeProjectId, gitDiff, setGitDiff, setGitStatus, readAttempt])

    const fileDiffs = useWorkspaceFileDiffs()

    // the files the live turn changed get a white dot until it ends
    const turnPaths = useMemo(() => {
        if (!isGenerating || !messages) return EMPTY_PATHS
        const paths = new Set<string>()
        for (const path of turnChangedPaths(messages)) {
            const file = findFileDiff(fileDiffs, path)
            if (file) paths.add(file.filePath)
        }
        return paths
    }, [isGenerating, messages, fileDiffs])

    // what this browser keeps for the session: drafts, viewed files, open and closed files
    const kept = useSessionChanges(sessionId)
    const addDraft = useChangesState((state) => state.addDraft)
    const editDraft = useChangesState((state) => state.editDraft)
    const removeDraft = useChangesState((state) => state.removeDraft)
    const clearDrafts = useChangesState((state) => state.clearDrafts)
    const markSent = useChangesState((state) => state.markSent)
    const setComposingState = useChangesState((state) => state.setComposing)
    const setViewedState = useChangesState((state) => state.setViewed)
    const setOpenState = useChangesState((state) => state.setOpen)
    // with no session (never in the app) open and close still work for this page
    const [localOpen, setLocalOpen] = useState<Record<string, boolean>>({})
    const openMap = sessionId ? kept.open : localOpen
    const setOpen = React.useCallback(
        (open: Record<string, boolean | null>) => {
            if (sessionId) {
                setOpenState(sessionId, open)
                return
            }
            setLocalOpen((prev) => {
                const next = { ...prev }
                for (const [path, value] of Object.entries(open)) {
                    if (value === null) delete next[path]
                    else next[path] = value
                }
                return next
            })
        },
        [sessionId, setOpenState]
    )

    const hashes = useMemo(
        () => new Map(fileDiffs.map((file) => [file.filePath, diffHash(file.diff)] as const)),
        [fileDiffs]
    )
    // viewed until the file's diff changes: a new edit clears the tick (VW1)
    const isViewed = (file: ParsedFileDiff) =>
        Boolean(kept.viewed[file.filePath]) &&
        kept.viewed[file.filePath] === hashes.get(file.filePath)
    // a user's open or close wins; until then viewed files and big files start closed
    const isExpanded = (file: ParsedFileDiff) =>
        openMap[file.filePath] ?? (isViewed(file) ? false : !startsClosed(file))
    const toggleViewed = (file: ParsedFileDiff) => {
        if (!sessionId) return
        setViewedState(
            sessionId,
            file.filePath,
            isViewed(file) ? null : (hashes.get(file.filePath) ?? null)
        )
        // the file follows its tick: closed when viewed, open again when not
        setOpen({ [file.filePath]: null })
    }

    const fileRefs = useRef<Record<string, HTMLDivElement | null>>({})

    // a file row in the chat asked for this file: open it and scroll to it. the request may come before the diff is read, so it waits for the file to show,
    // and shows it again when the sandbox diff comes and replaces the list
    const withGitDiff = Boolean(gitDiff && gitDiff.trim().length > 0)
    const diffSettled = gitDiff !== null || !activeProjectId || readState !== 'loading'
    const appliedFocusRef = useRef<{ id: number; filePath: string; withGitDiff: boolean } | null>(
        null
    )
    const [scrollToPath, setScrollToPath] = useState<string | null>(null)
    // a line of that file to scroll to and mark (CH2)
    const [lineFocus, setLineFocus] = useState<(LineFocus & { path: string }) | null>(null)
    const onLineFocusDone = React.useCallback((id: number) => {
        setLineFocus((prev) => (prev?.id === id ? null : prev))
    }, [])
    useEffect(() => {
        if (!focus) return
        const file = findFileDiff(fileDiffs, focus.path)
        if (!file) {
            if (diffSettled) onFocusApplied?.(focus.id)
            return
        }
        const applied = appliedFocusRef.current
        if (diffSettled) onFocusApplied?.(focus.id)
        if (
            applied &&
            applied.id === focus.id &&
            applied.filePath === file.filePath &&
            applied.withGitDiff === withGitDiff
        ) {
            return
        }
        appliedFocusRef.current = { id: focus.id, filePath: file.filePath, withGitDiff }
        setOpen({ [file.filePath]: true })
        setScrollToPath(file.filePath)
        if (focus.line) {
            setLineFocus({ path: file.filePath, line: focus.line, side: focus.side, id: focus.id })
        }
    }, [focus, fileDiffs, withGitDiff, diffSettled, onFocusApplied, setOpen])

    useEffect(() => {
        if (!scrollToPath) return
        const element = fileRefs.current[scrollToPath]
        if (!element) return
        setScrollToPath(null)
        element.scrollIntoView?.({ block: 'start' })
    }, [scrollToPath, fileDiffs])

    // unified or split (DV1): split only in a wide column, never on a phone
    // the root shows only once the diff is read: a callback ref sees it come
    const [rootElement, setRootElement] = useState<HTMLDivElement | null>(null)
    const [isWide, setIsWide] = useState(false)
    const [viewChoice, setViewChoice] = useState<DiffViewMode>(readView)
    useEffect(() => {
        if (!rootElement || typeof ResizeObserver === 'undefined') return
        const measure = () => setIsWide(rootElement.clientWidth >= SPLIT_MIN_WIDTH)
        const observer = new ResizeObserver(measure)
        observer.observe(rootElement)
        measure()
        return () => observer.disconnect()
    }, [rootElement])
    const canSplit = isWide && !isPhone
    const view: DiffViewMode = canSplit ? viewChoice : 'unified'
    const pickView = (next: DiffViewMode) => {
        setViewChoice(next)
        try {
            window.localStorage.setItem(VIEW_KEY, next)
        } catch (error) {
            // no storage: the choice holds for this page only
            console.warn('[changes] could not keep the view', error)
        }
    }

    // the review (RV-A): the Review button, its panel, and the note written in it
    const drafts = kept.drafts
    const [reviewOpen, setReviewOpen] = useState(false)
    const [reviewNote, setReviewNote] = useState('')
    const [reviewError, setReviewError] = useState<string | null>(null)
    const reviewButtonRef = useRef<HTMLButtonElement | null>(null)
    const closeReview = React.useCallback(() => setReviewOpen(false), [])
    useEffect(() => {
        if (drafts.length === 0) setReviewOpen(false)
    }, [drafts.length])
    // "Sent" for a moment where the Review button was (SN3-A)
    const [sentFlash, setSentFlash] = useState(0)
    useEffect(() => {
        if (!sentFlash) return
        const timer = window.setTimeout(() => setSentFlash(0), 2000)
        return () => window.clearTimeout(timer)
    }, [sentFlash])
    // a review went: the comments live in the chat message (CM4-A) and stay in the diff,
    // dimmed, until the next review (AF-B); a phone goes back to the chat (SN3-A)
    const afterSend = (comments: ReviewComment[]) => {
        if (!sessionId) return
        markSent(sessionId, comments)
        setSentFlash(Date.now())
        if (isPhone) requestWorkspaceTab('chat')
    }
    const sendReview = () => {
        if (!sessionId || drafts.length === 0) return
        const comments = drafts.map(({ id: _id, createdAt: _createdAt, ...comment }) => comment)
        const note = reviewNote.trim()
        const sent = requestReviewSend(sessionId, { comments, ...(note ? { note } : {}) })
        if (!sent) {
            setReviewError('Could not send. Open the chat and try again.')
            return
        }
        setReviewNote('')
        setReviewError(null)
        setReviewOpen(false)
        afterSend(comments)
    }
    // one comment, sent at once while no review is started (SN1-B)
    const sendNow = (comment: ReviewComment): boolean => {
        if (!sessionId || !requestReviewSend(sessionId, { comments: [comment] })) return false
        afterSend([comment])
        return true
    }
    const discardReview = () => {
        if (!sessionId) return
        clearDrafts(sessionId)
        setReviewNote('')
        setReviewError(null)
        setReviewOpen(false)
    }
    const keepComposing = (path: string, kind: 'line' | 'file', value: ComposingText | null) => {
        if (!sessionId) return
        setComposingState(sessionId, kind === 'file' ? path + FILE_COMPOSER_SUFFIX : path, value)
    }
    const jumpToDraft = (draft: ReviewDraft) => {
        setOpen({ [draft.path]: true })
        setScrollToPath(draft.path)
        if (isPhone) setReviewOpen(false)
    }

    // the whole-file comment box, opened from a file's ⋯ menu (CM5)
    const [fileComposerPath, setFileComposerPath] = useState<string | null>(null)

    const branch =
        realPullRequestOf(storedPullRequest, session)?.branch ?? pushedBranchOf(storedPullRequest)
    const repoUrl = session?.repoUrl ?? null
    const hostName: 'GitHub' | 'GitLab' =
        session?.gitProvider === 'GITLAB' || repoUrl?.includes('gitlab') ? 'GitLab' : 'GitHub'
    const hasHostRepo = Boolean(
        repoUrl && fileLinks({ repoUrl, branch: 'main', path: 'x' }) !== null
    )

    const totals = useMemo(
        () =>
            fileDiffs.reduce(
                (sum, file) => ({
                    additions: sum.additions + file.additions,
                    deletions: sum.deletions + file.deletions,
                }),
                { additions: 0, deletions: 0 }
            ),
        [fileDiffs]
    )
    const viewedCount = fileDiffs.filter((file) => isViewed(file)).length
    const allExpanded = fileDiffs.every((file) => isExpanded(file))
    const setAllExpanded = (expanded: boolean) => {
        setOpen(Object.fromEntries(fileDiffs.map((file) => [file.filePath, expanded] as const)))
    }
    const toggleFile = (file: ParsedFileDiff, all: boolean) => {
        const next = !isExpanded(file)
        // Alt+click opens or closes every file, like GitHub (VW3)
        if (all) setAllExpanded(next)
        else setOpen({ [file.filePath]: next })
    }

    const copyText = async (text: string): Promise<boolean> => {
        try {
            await navigator.clipboard?.writeText(text)
            return true
        } catch (error) {
            console.warn('[changes] could not copy', error)
            return false
        }
    }

    const waitingForDiff = Boolean(activeProjectId) && gitDiff === null
    if (waitingForDiff && readState === 'loading') return <ChangesSkeleton />
    if (waitingForDiff && readState === 'error') {
        return (
            <WorkspaceEmptyState art="loadError" title="Could not read the changes">
                <button
                    type="button"
                    onClick={() => setReadAttempt((value) => value + 1)}
                    className={listActionButtonClass}
                >
                    Try again
                </button>
            </WorkspaceEmptyState>
        )
    }
    if (fileDiffs.length === 0) return <WorkspaceEmptyState art="changes" title="No changes yet" />

    return (
        <div
            ref={setRootElement}
            className="relative flex-1 flex flex-col bg-[var(--ws-bg,#191919)] text-[#EDEDED] font-sans w-full h-full min-h-0 overflow-hidden"
        >
            {/* totals, viewed, the view switch, one switch for all files, and the review */}
            <div
                data-testid="changes-totals"
                className="relative h-9 shrink-0 flex items-center gap-2.5 px-3.5 bg-[var(--ws-bg,#191919)] text-[12px] text-[#8E8D8C] select-none whitespace-nowrap"
            >
                <span className="font-medium text-[#EDEDEF]">
                    {fileDiffs.length} {fileDiffs.length === 1 ? 'file' : 'files'}
                </span>
                <span className="font-mono text-[#4ADE80]">+{totals.additions}</span>
                <span className="font-mono text-[#F87171]">-{totals.deletions}</span>
                {sessionId && viewedCount > 0 && (
                    <span data-testid="viewed-count" className="truncate">
                        · {viewedCount} of {fileDiffs.length} viewed
                    </span>
                )}
                <span className="flex-1" />
                {canSplit && (
                    <div
                        role="radiogroup"
                        aria-label="Diff view"
                        className="flex rounded-md bg-[#1E1E1E] p-0.5 text-[11.5px]"
                    >
                        {(['unified', 'split'] as const).map((mode) => (
                            <button
                                key={mode}
                                type="button"
                                role="radio"
                                aria-checked={view === mode}
                                onClick={() => pickView(mode)}
                                className={cn(
                                    'rounded px-2 py-0.5 cursor-pointer outline-none focus-visible:text-white',
                                    view === mode
                                        ? 'bg-[#2A2928] text-white'
                                        : 'text-[#8E8D8C] hover:text-[#EDEDEF]'
                                )}
                            >
                                {mode === 'unified' ? 'Unified' : 'Split'}
                            </button>
                        ))}
                    </div>
                )}
                <Tooltip content={allExpanded ? 'Collapse all' : 'Expand all'} position="bottom">
                    <button
                        type="button"
                        aria-label={allExpanded ? 'Collapse all' : 'Expand all'}
                        onClick={() => setAllExpanded(!allExpanded)}
                        className={iconButtonClass}
                    >
                        {allExpanded ? (
                            <ChevronsDownUp className="h-4 w-4" />
                        ) : (
                            <ChevronsUpDown className="h-4 w-4" />
                        )}
                    </button>
                </Tooltip>
                {sessionId && drafts.length === 0 && sentFlash > 0 && (
                    <span
                        role="status"
                        className="rounded-[7px] bg-[#262626] px-2.5 py-[3px] text-[12px] font-medium text-[#D6D5D4]"
                    >
                        Sent
                    </span>
                )}
                {sessionId && drafts.length > 0 && (
                    <button
                        ref={reviewButtonRef}
                        type="button"
                        aria-haspopup="dialog"
                        aria-expanded={reviewOpen}
                        onClick={() => {
                            setReviewError(null)
                            setReviewOpen((value) => !value)
                        }}
                        className="flex items-center gap-1.5 rounded-[7px] bg-[#EDEDEF] px-2.5 py-[3px] text-[12px] font-medium text-[#141414] hover:bg-white cursor-pointer outline-none"
                    >
                        Review
                        <span className="rounded-[4px] bg-[#141414] px-1.5 font-mono text-[11px] text-[#EDEDEF]">
                            {drafts.length}
                        </span>
                    </button>
                )}
                <ReviewPanel
                    isOpen={reviewOpen}
                    drafts={drafts}
                    note={reviewNote}
                    onNoteChange={setReviewNote}
                    onJump={jumpToDraft}
                    onSend={sendReview}
                    onDiscard={discardReview}
                    onClose={closeReview}
                    error={reviewError}
                    isPhone={isPhone}
                    triggerRef={reviewButtonRef}
                />
            </div>

            <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
                <div className="flex-1 flex flex-col h-full overflow-y-auto min-h-0 chat-scrollbar bg-[var(--ws-bg,#191919)]">
                    {fileDiffs.map((file) => {
                        const expanded = isExpanded(file)
                        const viewed = isViewed(file)
                        const tag = tagOf(file)
                        const hasDirectory = Boolean(file.directory && file.directory !== '.')
                        const changedLines = file.additions + file.deletions
                        const heldBack =
                            !expanded &&
                            !viewed &&
                            openMap[file.filePath] === undefined &&
                            startsClosed(file)
                        const fileDrafts = drafts.filter((draft) => draft.path === file.filePath)
                        const links = fileLinks({
                            repoUrl,
                            branch,
                            path: file.filePath,
                            line: firstChangedLine(file),
                        })
                        return (
                            <div
                                key={file.filePath}
                                data-testid={`diff-file-${file.filePath}`}
                                data-expanded={expanded ? 'true' : 'false'}
                                data-viewed={viewed ? 'true' : 'false'}
                                ref={(el) => {
                                    fileRefs.current[file.filePath] = el
                                }}
                                className="group w-full shrink-0 flex flex-col bg-[var(--ws-bg,#191919)]"
                            >
                                {/* the header stays at the top while its file scrolls (VW2) */}
                                <div
                                    className={cn(
                                        'sticky top-0 z-[5] w-full shrink-0 min-h-[38px] flex items-center gap-3 px-4 py-2 select-none bg-[var(--ws-bg,#191919)] border-b border-[#262626]'
                                    )}
                                >
                                    <button
                                        type="button"
                                        onClick={(event) => toggleFile(file, event.altKey)}
                                        aria-expanded={expanded}
                                        className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer outline-none"
                                    >
                                        {expanded ? (
                                            <ChevronDown className="w-4 h-4 text-[#EDEDED] shrink-0" />
                                        ) : (
                                            <ChevronRight className="w-4 h-4 text-[#8E8D8C] shrink-0" />
                                        )}
                                        <span
                                            className={cn(
                                                'flex min-w-0 flex-1',
                                                isPhone ? 'flex-col gap-0.5' : 'items-center gap-3'
                                            )}
                                        >
                                            <span className="flex min-w-0 items-center gap-2">
                                                <span
                                                    className={cn(
                                                        'text-[13.5px] truncate',
                                                        viewed ? 'text-[#8E8D8C]' : 'text-[#EDEDEF]'
                                                    )}
                                                >
                                                    {file.fileName}
                                                </span>
                                                {tag && (
                                                    <span className="shrink-0 rounded-[4px] bg-[#262626] px-1.5 py-[1px] text-[10.5px] font-medium text-[#C4C3C2]">
                                                        {tag}
                                                    </span>
                                                )}
                                                {turnPaths.has(file.filePath) && <NewEditDot />}
                                            </span>
                                            {hasDirectory && (
                                                <span className="text-[13px] text-[#8E8D8C] truncate">
                                                    {file.directory}
                                                </span>
                                            )}
                                        </span>
                                    </button>

                                    <div className="flex items-center gap-3 shrink-0">
                                        {!expanded && fileDrafts.length > 0 && (
                                            <span
                                                aria-label={`${fileDrafts.length} pending ${fileDrafts.length === 1 ? 'comment' : 'comments'}`}
                                                className="flex items-center gap-1 text-[12px] text-[#8E8D8C]"
                                            >
                                                <MessageSquare className="h-3.5 w-3.5" />
                                                {fileDrafts.length}
                                            </span>
                                        )}
                                        {/* the ⋯ menu: open, copy, comment, viewed (OP-A) */}
                                        <div className="flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                                            <FileMenu
                                                fileName={file.fileName}
                                                isDeleted={file.action === 'deleted'}
                                                hasDiff={Boolean(file.diff)}
                                                links={links}
                                                hasHostRepo={hasHostRepo}
                                                hostName={hostName}
                                                isViewed={viewed}
                                                isPhone={isPhone}
                                                onViewFile={() =>
                                                    requestWorkspaceFile(
                                                        file.filePath,
                                                        firstChangedLine(file)
                                                    )
                                                }
                                                onCopyPath={() => copyText(file.filePath)}
                                                onCopyDiff={() => copyText(file.diff)}
                                                onCommentOnFile={() => {
                                                    setOpen({ [file.filePath]: true })
                                                    setFileComposerPath(file.filePath)
                                                }}
                                                onToggleViewed={() => toggleViewed(file)}
                                            />
                                        </div>
                                        {sessionId && (
                                            <ViewedBox
                                                checked={viewed}
                                                onToggle={() => toggleViewed(file)}
                                                showLabel={!isPhone}
                                            />
                                        )}
                                        {changedLines > 0 && (
                                            <span className="flex items-center gap-1 font-mono text-[13px] font-medium">
                                                {file.additions > 0 && (
                                                    <span className="text-[#4ADE80]">
                                                        +{file.additions}
                                                    </span>
                                                )}
                                                {file.deletions > 0 && (
                                                    <span className="text-[#F87171]">
                                                        -{file.deletions}
                                                    </span>
                                                )}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {heldBack && (
                                    <div className="flex items-center gap-1.5 border-b border-[#262626] py-2 pl-11 pr-4 text-[12px] text-[#8E8D8C]">
                                        <span>
                                            {changedLines.toLocaleString()} changed{' '}
                                            {changedLines === 1 ? 'line' : 'lines'}.
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setOpen({ [file.filePath]: true })}
                                            className="text-[#D6D5D4] hover:text-white cursor-pointer"
                                        >
                                            Load diff
                                        </button>
                                    </div>
                                )}

                                {expanded && (
                                    <FileDiff
                                        file={file}
                                        sessionId={sessionId}
                                        view={view}
                                        isPhone={isPhone}
                                        machine={machine}
                                        drafts={fileDrafts}
                                        sent={kept.sent.filter(
                                            (comment) => comment.path === file.filePath
                                        )}
                                        composingText={kept.composing[file.filePath] ?? null}
                                        fileComposingText={
                                            kept.composing[file.filePath + FILE_COMPOSER_SUFFIX] ??
                                            null
                                        }
                                        onComposingChange={(kind, value) =>
                                            keepComposing(file.filePath, kind, value)
                                        }
                                        onSendNow={
                                            sessionId && drafts.length === 0 ? sendNow : undefined
                                        }
                                        lineFocus={
                                            lineFocus?.path === file.filePath ? lineFocus : null
                                        }
                                        onLineFocusDone={onLineFocusDone}
                                        fileComposer={fileComposerPath === file.filePath}
                                        onCloseFileComposer={() => setFileComposerPath(null)}
                                        onAddDraft={(comment) =>
                                            sessionId ? addDraft(sessionId, comment) : false
                                        }
                                        onEditDraft={(id, text) =>
                                            sessionId && editDraft(sessionId, id, text)
                                        }
                                        onDeleteDraft={(id) =>
                                            sessionId && removeDraft(sessionId, id)
                                        }
                                    />
                                )}
                            </div>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}
