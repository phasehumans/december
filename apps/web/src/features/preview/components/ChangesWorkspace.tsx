import { QueryClientContext } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronRight, MessageSquare } from 'lucide-react'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { ReviewComment, ReviewPayload } from '@/features/chat/lib/review'
import type { MessageBlock } from '@/features/chat/types'
import type { LineFocus } from '@/features/preview/components/changes/FileDiff'
import type { ComposingText, ReviewDraft } from '@/features/preview/lib/changesState'
import type { SessionPullRequestFields } from '@/features/preview/lib/pullRequestState'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'
import type { PullRequestTarget } from '@/features/pullrequests/api/pullRequestReview'

import { useAppStore } from '@/app/store'
import { requestReviewSend, showReviewInChat } from '@/features/chat/lib/review'
import { fileChangeOf, stepFailed } from '@/features/chat/lib/toolSteps'
import { FileDiff } from '@/features/preview/components/changes/FileDiff'
import { FileMenu } from '@/features/preview/components/changes/FileMenu'
import { RepoBranchLine } from '@/features/preview/components/changes/RepoBranchLine'
import { ReviewPanel } from '@/features/preview/components/changes/ReviewPanel'
import { useCachedSession } from '@/features/preview/hooks/usePullRequestOffer'
import { pullRequestKey } from '@/features/preview/hooks/usePullRequestReview'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    diffHash,
    FILE_COMPOSER_SUFFIX,
    useChangesState,
    useSessionChanges,
} from '@/features/preview/lib/changesState'
import { machineStatusOf } from '@/features/preview/lib/machineStatus'
import { usePullRequestPost } from '@/features/preview/lib/pullRequestPost'
import { pushedBranchOf, realPullRequestOf } from '@/features/preview/lib/pullRequestState'
import {
    requestWorkspaceFile,
    requestWorkspaceTab,
} from '@/features/preview/lib/workspaceTabRequest'
import { bulkyKindOf, findFileDiff } from '@/features/preview/utils/diffParser'
import { fileLinks } from '@/features/preview/utils/diffView'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

export { CodeTokens } from '@/features/preview/components/changes/CodeText'

/** how long the file a chat link lands on keeps its tint (MO10); as long as land-tint */
const LAND_TINT_MS = 800

/** a file with more changed lines than this starts closed (C6-A); its header opens it */
const OPEN_LINES_MAX = 300
// review CaB4w3o48ULcjs1vjC6vMb: no tags after file names (FH1) and unified only (DB1). a
// binary file or a pure rename says so in its body. no "Load diff" row under a closed big file

/** lockfiles, built files, big diffs and what the worker left out (C6-A) */
const isHeavy = (file: ParsedFileDiff): boolean =>
    file.omitted !== undefined ||
    bulkyKindOf(file.filePath) !== null ||
    file.additions + file.deletions > OPEN_LINES_MAX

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

/** a plain grey word in the top bar (TB1-B) */
const barWordClass =
    'rounded px-1.5 py-0.5 text-[12px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer outline-none focus-visible:text-[#EDEDEF]'

/** the Viewed box of a file header (VW1) */
/** the Viewed box of a file: the Changes tab and the PR files (K6) */
export const ViewedBox: React.FC<{
    checked: boolean
    onToggle: () => void
    showLabel: boolean
    disabled?: boolean
}> = ({ checked, onToggle, showLabel, disabled = false }) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label="Viewed"
        disabled={disabled}
        onClick={onToggle}
        className="flex shrink-0 items-center gap-1.5 font-sans text-[12px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer outline-none focus-visible:text-[#EDEDEF] disabled:cursor-default disabled:opacity-45 disabled:hover:text-[#8E8D8C]"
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
    // the live turn's changed paths as one string: equal strings skip the re-render, so the
    // tab no longer re-renders on every streamed frame (it read all messages before)
    const turnPathsKey = useAppStore((state) =>
        state.isGenerating ? turnChangedPaths(state.messages).join('\n') : ''
    )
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
        if (!isGenerating || !turnPathsKey) return EMPTY_PATHS
        const paths = new Set<string>()
        for (const path of turnPathsKey.split('\n')) {
            const file = findFileDiff(fileDiffs, path)
            if (file) paths.add(file.filePath)
        }
        return paths
    }, [isGenerating, turnPathsKey, fileDiffs])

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
    // X1-A: every file starts closed; a user's open or close wins and is kept for the session
    const isExpanded = (file: ParsedFileDiff) => openMap[file.filePath] ?? false
    const toggleViewed = (file: ParsedFileDiff) => {
        if (!sessionId) return
        setViewedState(
            sessionId,
            file.filePath,
            isViewed(file) ? null : (hashes.get(file.filePath) ?? null)
        )
        // the file follows its tick: closed when viewed, open again when not
        setOpen({ [file.filePath]: isViewed(file) })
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
    // MO10: the file a chat link lands on has a blue tint on its header for 800 ms, once
    // per request. A plain tab switch has no request, so it has no tint
    const [landedPath, setLandedPath] = useState<string | null>(null)
    const tintedFocusIdRef = useRef<number | null>(null)
    useEffect(() => {
        if (!landedPath) return undefined
        const timer = window.setTimeout(() => setLandedPath(null), LAND_TINT_MS)
        return () => window.clearTimeout(timer)
    }, [landedPath])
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
        // the same request shows again when the sandbox diff replaces the list: no new tint
        if (tintedFocusIdRef.current !== focus.id) {
            tintedFocusIdRef.current = focus.id
            setLandedPath(file.filePath)
        }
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

    // the list that scrolls: Collapse all and Expand all keep the file in view in place (CL3)
    const scrollerRef = useRef<HTMLDivElement | null>(null)
    const anchorRef = useRef<{ path: string; offset: number } | null>(null)
    const keepPlace = () => {
        anchorRef.current = null
        const scroller = scrollerRef.current
        if (!scroller || scroller.scrollTop <= 0) return
        const viewTop = scroller.getBoundingClientRect().top
        // the file read now: the last one that starts at or above the top of the view
        for (const file of fileDiffs) {
            const element = fileRefs.current[file.filePath]
            if (!element) continue
            const top = element.getBoundingClientRect().top - viewTop
            if (top > 1) break
            anchorRef.current = { path: file.filePath, offset: Math.max(0, top) }
        }
    }
    useLayoutEffect(() => {
        const anchor = anchorRef.current
        if (!anchor) return
        anchorRef.current = null
        const scroller = scrollerRef.current
        const element = fileRefs.current[anchor.path]
        if (!scroller || !element) return
        const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        scroller.scrollTop += top - anchor.offset
    }, [openMap])

    // the review (RV-A): the Review button, its panel, and the note written in it
    const drafts = kept.drafts
    const [reviewOpen, setReviewOpen] = useState(false)
    const [reviewNote, setReviewNote] = useState('')
    const [reviewError, setReviewError] = useState<string | null>(null)
    const reviewButtonRef = useRef<HTMLButtonElement | null>(null)
    const closeReview = React.useCallback(() => setReviewOpen(false), [])
    // a comment added: the Review button's count ticks up with one short pulse (CM5). the
    // kept drafts read on load are no new comment
    const draftsLoaded = useChangesState((state) => Boolean(sessionId && state.sessions[sessionId]))
    const lastDraftCountRef = useRef<{ count: number; loaded: boolean }>({
        count: drafts.length,
        loaded: draftsLoaded,
    })
    useEffect(() => {
        const last = lastDraftCountRef.current
        lastDraftCountRef.current = { count: drafts.length, loaded: draftsLoaded }
        if (!last.loaded || drafts.length <= last.count) return
        const button = reviewButtonRef.current
        if (!button || typeof button.animate !== 'function') return
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        button.animate(
            [{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }],
            { duration: 320, easing: 'ease-out' }
        )
    }, [drafts.length, draftsLoaded])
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
    // the same review on the pull request (#660): an open one on GitHub
    const pullRequest = realPullRequestOf(storedPullRequest, session)
    const canPostOnPullRequest =
        (session?.gitProvider ?? 'GITHUB') === 'GITHUB' &&
        !session?.repoUrl?.includes('gitlab') &&
        (pullRequest?.state === 'open' || pullRequest?.state === 'draft')
    const [postOnPullRequest, setPostOnPullRequest] = useState(false)
    const failedPost = usePullRequestPost((state) =>
        sessionId ? state.failed[sessionId] : undefined
    )
    const queryClient = React.useContext(QueryClientContext)
    const postReview = async (data: { target: PullRequestTarget; review: ReviewPayload }) => {
        if (!sessionId) return
        const posted = await usePullRequestPost.getState().post(sessionId, data)
        if (posted) void queryClient?.invalidateQueries({ queryKey: pullRequestKey(sessionId) })
    }
    const sendReview = () => {
        if (!sessionId || drafts.length === 0) return
        const comments = drafts.map(({ id: _id, createdAt: _createdAt, ...comment }) => comment)
        const note = reviewNote.trim()
        const review: ReviewPayload = { comments, ...(note ? { note } : {}) }
        const sent = requestReviewSend(sessionId, review)
        if (!sent) {
            setReviewError('Could not send. Open the chat and try again.')
            return
        }
        if (postOnPullRequest && canPostOnPullRequest && pullRequest) {
            void postReview({ target: { sessionId, number: pullRequest.number }, review })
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
    // "View in chat" on a sent comment: its review card in the chat (CM4-B)
    const viewInChat = (comment: ReviewDraft) => {
        if (isPhone) requestWorkspaceTab('chat')
        showReviewInChat(comment.text)
    }
    const jumpToDraft = (draft: ReviewDraft) => {
        setOpen({ [draft.path]: true })
        setScrollToPath(draft.path)
        if (isPhone) setReviewOpen(false)
    }

    // the whole-file comment box, opened from a file's ⋯ menu (CM5)
    const [fileComposerPath, setFileComposerPath] = useState<string | null>(null)

    const branch = pullRequest?.branch ?? pushedBranchOf(storedPullRequest)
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
    // "Collapse all" while any file is open, "Expand all" only when all are closed (CL1)
    const anyExpanded = fileDiffs.some((file) => isExpanded(file))
    const setAllExpanded = (expanded: boolean) => {
        keepPlace()
        const lightFiles = fileDiffs.filter((file) => !isHeavy(file))
        // Expand all leaves lockfiles, built files and big diffs closed (CL2), unless
        // there is nothing else to open
        const skipHeavy = expanded && lightFiles.length > 0
        setOpen(
            Object.fromEntries(
                fileDiffs.map(
                    (file) => [file.filePath, skipHeavy && isHeavy(file) ? null : expanded] as const
                )
            )
        )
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
    if (fileDiffs.length === 0) {
        return (
            <div className="flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--ws-bg,#191919)] font-sans">
                <RepoBranchLine session={session} />
                <WorkspaceEmptyState art="changes" title="No changes yet" />
            </div>
        )
    }

    return (
        <div className="relative flex-1 flex flex-col bg-[var(--ws-bg,#191919)] text-[#EDEDED] font-sans w-full h-full min-h-0 overflow-hidden">
            {/* R1: where the work goes, "acme/web · december/k3f9 → main" */}
            <RepoBranchLine session={session} />
            {/* totals, viewed, one switch for all files, and the review */}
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
                <button
                    type="button"
                    onClick={() => setAllExpanded(!anyExpanded)}
                    className={barWordClass}
                >
                    {anyExpanded ? 'Collapse all' : 'Expand all'}
                </button>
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
                        className={cn(primaryButtonClass, 'flex items-center gap-1.5 outline-none')}
                    >
                        Review
                        <span>{drafts.length}</span>
                    </button>
                )}
                <ReviewPanel
                    isOpen={reviewOpen}
                    drafts={drafts}
                    note={reviewNote}
                    onNoteChange={setReviewNote}
                    onJump={jumpToDraft}
                    onDelete={(draft) => sessionId && removeDraft(sessionId, draft.id)}
                    onSend={sendReview}
                    onDiscard={discardReview}
                    postOnPullRequest={
                        canPostOnPullRequest
                            ? { checked: postOnPullRequest, onChange: setPostOnPullRequest }
                            : undefined
                    }
                    onClose={closeReview}
                    error={reviewError}
                    isPhone={isPhone}
                    triggerRef={reviewButtonRef}
                />
            </div>

            {/* December has the review; only the copy on GitHub did not go */}
            {failedPost && (
                <div
                    role="status"
                    className="flex shrink-0 items-center gap-1 px-3.5 pb-2 text-[12px] text-[#8E8D8C]"
                >
                    Could not post on the pull request.
                    <button
                        type="button"
                        onClick={() => void postReview(failedPost)}
                        className={barWordClass}
                    >
                        Try again
                    </button>
                </div>
            )}

            <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
                <div
                    ref={scrollerRef}
                    className="flex-1 flex flex-col h-full overflow-y-auto min-h-0 chat-scrollbar bg-[var(--ws-bg,#191919)]"
                >
                    {fileDiffs.map((file) => {
                        const expanded = isExpanded(file)
                        const viewed = isViewed(file)
                        const hasDirectory = Boolean(file.directory && file.directory !== '.')
                        const changedLines = file.additions + file.deletions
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
                                    data-landed={landedPath === file.filePath ? 'true' : undefined}
                                    className={cn(
                                        'sticky top-0 z-[5] w-full shrink-0 min-h-[38px] flex items-center gap-3 px-4 py-2 select-none bg-[var(--ws-bg,#191919)] border-b border-[#262626]',
                                        landedPath === file.filePath && 'land-tint'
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
                                                {turnPaths.has(file.filePath) && <NewEditDot />}
                                            </span>
                                            {hasDirectory && (
                                                <span className="text-[13px] text-[#8E8D8C] truncate">
                                                    {file.directory}
                                                </span>
                                            )}
                                        </span>
                                    </button>

                                    {/* fixed places, so closed rows line up as one list (FH5) */}
                                    <div className="flex items-center gap-3 shrink-0">
                                        {/* the ⋯ menu: open, copy, comment, viewed (OP-A) */}
                                        <div className="flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                                            <FileMenu
                                                fileName={file.fileName}
                                                isDeleted={file.action === 'deleted'}
                                                hasDiff={Boolean(file.diff)}
                                                links={links}
                                                hasHostRepo={hasHostRepo}
                                                hostName={hostName}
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
                                            />
                                        </div>
                                        {/* the comment count, open or closed (FH3-B) */}
                                        <span
                                            aria-label={
                                                fileDrafts.length > 0
                                                    ? `${fileDrafts.length} pending ${fileDrafts.length === 1 ? 'comment' : 'comments'}`
                                                    : undefined
                                            }
                                            className="flex w-8 items-center gap-1 text-[12px] text-[#8E8D8C]"
                                        >
                                            {fileDrafts.length > 0 && (
                                                <>
                                                    <MessageSquare className="h-3.5 w-3.5" />
                                                    {fileDrafts.length}
                                                </>
                                            )}
                                        </span>
                                        {sessionId && (
                                            <ViewedBox
                                                checked={viewed}
                                                onToggle={() => toggleViewed(file)}
                                                showLabel={!isPhone}
                                            />
                                        )}
                                        <span
                                            className={cn(
                                                'flex justify-end gap-1 font-mono text-[12px]',
                                                isPhone ? 'min-w-[56px]' : 'min-w-[76px]'
                                            )}
                                        >
                                            {changedLines > 0 && (
                                                <>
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
                                                </>
                                            )}
                                        </span>
                                    </div>
                                </div>

                                {expanded && (
                                    <FileDiff
                                        file={file}
                                        sessionId={sessionId}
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
                                        onViewInChat={sessionId ? viewInChat : undefined}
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
