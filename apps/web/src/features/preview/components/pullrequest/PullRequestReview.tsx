import { ExternalLink } from 'lucide-react'
import React from 'react'

import { WorkspaceEmptyState } from '../WorkspaceEmptyState'

import { ChecksView } from './ChecksView'
import { CommitsView } from './CommitsView'
import { ConversationView } from './ConversationView'
import { FilesView } from './FilesView'
import { MergeBox } from './MergeBox'
import {
    BranchChip,
    StateWord,
    buttonClass,
    primaryButtonClass,
    toPrState,
} from './PullRequestParts'
import { ReviewPanel } from './ReviewPanel'

import type {
    PrActor,
    PrReviewState,
    PrState,
    PullRequestDetail,
    PullRequestTimeline,
} from '@/features/pullrequests/types'

import {
    usePendingComments,
    usePullRequestChecks,
    usePullRequestCommits,
    usePullRequestFiles,
    usePullRequestTarget,
    usePullRequestTimeline,
} from '@/features/preview/hooks/usePullRequestReview'
import { actorName } from '@/features/preview/lib/pullRequestReview'
import { webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { BottomSheet, SheetHeader } from '@/shared/components/ui/BottomSheet'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { useDelayedFlag } from '@/shared/lib/useDelayedFlag'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

export type PullRequestTab = 'conversation' | 'commits' | 'checks' | 'files'

/** the side column (Reviewers, Checks) shows only on a panel wider than this */
const SIDE_COLUMN_MIN_PX = 900

/** what the header shows before the GitHub read is in: the stored summary */
export interface StoredPullRequestSummary {
    number: number
    title: string
    state: PrState
    headRef: string | null
    baseRef: string | null
    url: string | null
}

const usePanelWidth = (ref: React.RefObject<HTMLElement>) => {
    const [width, setWidth] = React.useState(0)
    React.useEffect(() => {
        const element = ref.current
        if (!element || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver((entries) => {
            setWidth(entries[0]?.contentRect.width ?? 0)
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [ref])
    return width
}

/** the last review of each reviewer, for the side column */
const reviewersOf = (
    timeline: PullRequestTimeline | undefined
): { actor: PrActor | null; state: PrReviewState }[] => {
    const byLogin = new Map<string, { actor: PrActor | null; state: PrReviewState }>()
    for (const item of timeline?.items ?? []) {
        if (item.kind !== 'review') continue
        byLogin.set(item.author?.login ?? '', { actor: item.author, state: item.state })
    }
    return [...byLogin.values()]
}

const REVIEWER_WORDS: Record<PrReviewState, { text: string; className: string }> = {
    approved: { text: 'Approved', className: 'text-[#4ADE80]' },
    changes_requested: { text: 'Changes requested', className: 'text-[#F87171]' },
    commented: { text: 'Commented', className: 'text-[#8E8D8C]' },
    dismissed: { text: 'Dismissed', className: 'text-[#8E8D8C]' },
}

const SideColumn: React.FC<{
    detail: PullRequestDetail
    timeline: PullRequestTimeline | undefined
}> = ({ detail, timeline }) => {
    const reviewers = reviewersOf(timeline)
    const { total, failed, passed, pending } = detail.checks
    return (
        <aside
            data-testid="pr-side-column"
            className="grid content-start gap-3.5 text-[12.5px] text-[#8E8D8C]"
        >
            <div>
                <div className="mb-[3px] font-medium text-[#D6D5D4]">Reviewers</div>
                {reviewers.length === 0
                    ? 'None'
                    : reviewers.map(({ actor, state }) => (
                          <div key={actor?.login ?? 'unknown'} className="flex gap-1.5">
                              <span className="truncate">{actorName(actor)}</span>
                              <span className={REVIEWER_WORDS[state].className}>
                                  {REVIEWER_WORDS[state].text}
                              </span>
                          </div>
                      ))}
            </div>
            <div>
                <div className="mb-[3px] font-medium text-[#D6D5D4]">Checks</div>
                {total === 0 ? (
                    'None'
                ) : (
                    <span>
                        {failed > 0 && <span className="text-[#F87171]">{failed} failed, </span>}
                        {pending > 0 && <span>{pending} running, </span>}
                        {passed} passed
                    </span>
                )}
            </div>
        </aside>
    )
}

/** the header: title and #n, the state word and branches, a link to GitHub */
const PullRequestHeader: React.FC<{
    summary: StoredPullRequestSummary
    detail: PullRequestDetail | undefined
    isPhone: boolean
}> = ({ summary, detail, isPhone }) => {
    // R2: no made-up title; the number stands in, and is not shown twice
    const givenTitle = detail?.title || summary.title
    const title = givenTitle || `Pull request #${summary.number}`
    const state = detail?.state ?? summary.state
    const headRef = detail?.headRef ?? summary.headRef
    const baseRef = detail?.baseRef ?? summary.baseRef
    const url = webLinkOrNull(detail?.htmlUrl) ?? summary.url
    const commits = detail?.commits
    const author = detail ? actorName(detail.author) : null
    return (
        <div className={cn('flex items-start gap-3', isPhone ? 'px-4 pt-2' : 'px-4 pt-4')}>
            <div className="min-w-0 flex-1">
                <h1 className={cn('m-0 text-[16px] font-medium text-white')}>
                    {title}
                    {givenTitle && (
                        <span className="font-normal text-[#8E8D8C]"> #{summary.number}</span>
                    )}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[#8E8D8C]">
                    <StateWord state={state} />
                    {isPhone || !author || commits === undefined ? (
                        <>
                            {baseRef && <BranchChip name={baseRef} />}
                            {baseRef && headRef && <span>←</span>}
                            {headRef && <BranchChip name={headRef} />}
                        </>
                    ) : (
                        <>
                            <span>
                                {author} {state === 'merged' ? 'merged' : 'wants to merge'}{' '}
                                {commits} {commits === 1 ? 'commit' : 'commits'} into
                            </span>
                            {baseRef && <BranchChip name={baseRef} />}
                            <span>from</span>
                            {headRef && <BranchChip name={headRef} />}
                        </>
                    )}
                </div>
            </div>
            {url && (
                <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open on GitHub"
                    title="Open on GitHub"
                    className={cn(buttonClass, 'shrink-0 px-2 py-1.5')}
                >
                    <ExternalLink className="h-3.5 w-3.5" />
                </a>
            )}
        </div>
    )
}

const ViewSkeleton: React.FC = () => (
    <div data-testid="pr-skeleton" className="flex flex-col gap-2.5" aria-label="Loading">
        <Skeleton className="h-[12px] w-[38%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[82%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[64%] rounded-[5px]" />
        <Skeleton className="mt-3 h-[12px] w-[30%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[74%] rounded-[5px]" />
    </div>
)

const ViewError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
    <WorkspaceEmptyState art="loadError" title="Could not load this view">
        <button type="button" onClick={onRetry} className={listActionButtonClass}>
            Try again
        </button>
    </WorkspaceEmptyState>
)

export interface PullRequestReviewProps {
    sessionId: string
    summary: StoredPullRequestSummary
    /** null while the GitHub read is on the way (S1) */
    detail: PullRequestDetail | undefined
    /** sends text to this session's chat ("Fix with December", "Send to December") */
    onSendToChat?: (text: string) => Promise<boolean>
}

/**
 * The PR tab of a GitHub pull request (C1-A): the header, then four views like GitHub's
 * (Conversation, Commits, Checks, Files changed), in the workspace's look.
 */
export const PullRequestReview: React.FC<PullRequestReviewProps> = ({
    sessionId,
    summary,
    detail,
    onSendToChat,
}) => {
    const isPhone = useIsPhone()
    const rootRef = React.useRef<HTMLDivElement>(null)
    const width = usePanelWidth(rootRef)
    const [tab, setTab] = React.useState<PullRequestTab>('conversation')
    const [commitSha, setCommitSha] = React.useState<string | null>(null)
    const [sheet, setSheet] = React.useState<'merge' | 'review' | null>(null)
    const commentBoxRef = React.useRef<HTMLTextAreaElement>(null)
    const pending = usePendingComments(sessionId, summary.number)

    const hasDetail = Boolean(detail)
    const target = usePullRequestTarget(sessionId)
    const timeline = usePullRequestTimeline(
        target,
        hasDetail && (tab === 'conversation' || tab === 'files')
    )
    const checks = usePullRequestChecks(
        target,
        hasDetail && (tab === 'conversation' || tab === 'checks')
    )
    const commits = usePullRequestCommits(target, hasDetail && tab === 'commits')
    const files = usePullRequestFiles(target, commitSha, hasDetail && tab === 'files')

    const activeQuery =
        tab === 'conversation'
            ? null
            : tab === 'commits'
              ? commits
              : tab === 'checks'
                ? checks
                : files
    const isLoading = !detail || (activeQuery?.isLoading ?? false)
    const showSkeleton = useDelayedFlag(isLoading, 200)

    const openCommit = (sha: string) => {
        setCommitSha(sha)
        setTab('files')
    }

    // phones: after a message to the chat the sheet closes (the screen shows the chat)
    const sendToChat = React.useMemo(
        () =>
            onSendToChat
                ? async (text: string) => {
                      const sent = await onSendToChat(text)
                      if (sent) setSheet(null)
                      return sent
                  }
                : undefined,
        [onSendToChat]
    )

    const counts: Record<PullRequestTab, React.ReactNode> = {
        conversation: timeline.data
            ? timeline.data.items.filter(
                  (item) => item.kind === 'comment' || item.kind === 'review'
              ).length || null
            : null,
        commits: detail?.commits ?? null,
        checks: detail ? (
            detail.checks.failed > 0 ? (
                <span className="text-[#F87171]">{detail.checks.failed} failed</span>
            ) : (
                detail.checks.total || null
            )
        ) : null,
        files: detail?.changedFiles ?? null,
    }
    const TABS: { id: PullRequestTab; label: string }[] = [
        { id: 'conversation', label: 'Conversation' },
        { id: 'commits', label: 'Commits' },
        { id: 'checks', label: 'Checks' },
        { id: 'files', label: isPhone ? 'Files' : 'Files changed' },
    ]

    const isOpenState = detail?.state === 'open' || detail?.state === 'draft'
    const showSide = !isPhone && width > SIDE_COLUMN_MIN_PX && tab === 'conversation' && detail

    const renderView = () => {
        if (!detail) return showSkeleton ? <ViewSkeleton /> : null
        switch (tab) {
            case 'conversation':
                return (
                    <ConversationView
                        sessionId={sessionId}
                        detail={detail}
                        timeline={timeline.data}
                        timelineLoading={timeline.isLoading}
                        timelineError={timeline.isError}
                        onRetryTimeline={() => void timeline.refetch()}
                        checks={checks.data?.checks}
                        onSendToChat={sendToChat}
                        showMergeBox={!isPhone || !isOpenState}
                        commentBoxRef={commentBoxRef}
                    />
                )
            case 'commits':
                if (commits.isError) return <ViewError onRetry={() => void commits.refetch()} />
                if (!commits.data) return showSkeleton ? <ViewSkeleton /> : null
                return <CommitsView commits={commits.data.commits} onOpenCommit={openCommit} />
            case 'checks':
                if (checks.isError) return <ViewError onRetry={() => void checks.refetch()} />
                if (!checks.data) return showSkeleton ? <ViewSkeleton /> : null
                return (
                    <ChecksView
                        checks={checks.data.checks}
                        number={detail.number}
                        headRef={detail.headRef}
                        onSendToChat={sendToChat}
                    />
                )
            case 'files':
                if (files.isError) return <ViewError onRetry={() => void files.refetch()} />
                if (!files.data) return showSkeleton ? <ViewSkeleton /> : null
                return (
                    <FilesView
                        sessionId={sessionId}
                        detail={detail}
                        files={files.data}
                        threads={timeline.data?.threads ?? []}
                        commitSha={commitSha}
                        onClearCommit={() => setCommitSha(null)}
                        pending={pending}
                        onSendToChat={sendToChat}
                        isPhone={isPhone}
                    />
                )
        }
    }

    const bottomBar =
        isPhone && detail ? (
            tab === 'conversation' ? (
                <>
                    {detail.viewer.canWrite && (
                        <button
                            type="button"
                            onClick={() => {
                                commentBoxRef.current?.scrollIntoView?.({ block: 'center' })
                                commentBoxRef.current?.focus()
                            }}
                            className={cn(buttonClass, 'flex-1 py-1.5')}
                        >
                            Comment
                        </button>
                    )}
                    {isOpenState && (
                        <button
                            type="button"
                            onClick={() => setSheet('merge')}
                            className={cn(primaryButtonClass, 'flex-1 py-1.5')}
                        >
                            Merge
                        </button>
                    )}
                </>
            ) : tab === 'files' ? (
                <button
                    type="button"
                    onClick={() => setSheet('review')}
                    className={cn(
                        primaryButtonClass,
                        'flex flex-1 items-center justify-center gap-1.5 py-1.5'
                    )}
                >
                    Review
                    {pending.comments.length > 0 && <span>{pending.comments.length}</span>}
                </button>
            ) : null
        ) : null

    return (
        <div
            ref={rootRef}
            data-testid="pull-request-review"
            className="flex h-full w-full flex-1 flex-col overflow-hidden bg-[var(--ws-bg,#191919)] font-sans text-[#EDEDEF]"
        >
            <div className="min-h-0 flex-1 overflow-y-auto chat-scrollbar">
                <PullRequestHeader summary={summary} detail={detail} isPhone={isPhone} />
                <div
                    role="tablist"
                    aria-label="Pull request views"
                    className="mt-3 flex h-9 shrink-0 items-center gap-1 overflow-x-auto no-scrollbar border-b border-[#262626] px-3.5"
                >
                    {TABS.map(({ id, label }) => {
                        const isActive = tab === id
                        return (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                onClick={() => {
                                    setTab(id)
                                    if (id !== 'files') setCommitSha(null)
                                }}
                                className={cn(
                                    'shrink-0 rounded-md px-2.5 py-1 text-[13px] font-medium cursor-pointer transition-colors',
                                    isActive
                                        ? 'bg-[#262626] text-white'
                                        : 'text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04] active:bg-white/[0.04]'
                                )}
                            >
                                {label}
                                {counts[id] !== null && (
                                    <span className="ml-[5px] font-mono text-[11px] text-[#8E8D8C]">
                                        {counts[id]}
                                    </span>
                                )}
                            </button>
                        )
                    })}
                </div>
                <div className="px-4 py-4">
                    {showSide ? (
                        <div className="grid grid-cols-[minmax(0,1fr)_200px] gap-[22px]">
                            <div className="min-w-0">{renderView()}</div>
                            <SideColumn detail={detail} timeline={timeline.data} />
                        </div>
                    ) : (
                        renderView()
                    )}
                </div>
            </div>
            {bottomBar && (
                <div
                    data-testid="pr-bottom-bar"
                    className={cn(
                        'flex shrink-0 gap-1.5 border-t border-[#262626] bg-[#1c1c1c] px-3 py-2.5',
                        isPhone && 'pb-[max(10px,env(safe-area-inset-bottom))]'
                    )}
                >
                    {bottomBar}
                </div>
            )}
            {isPhone && detail && (
                <>
                    <BottomSheet
                        isOpen={sheet === 'merge'}
                        onClose={() => setSheet(null)}
                        ariaLabel="Merge"
                    >
                        <SheetHeader title="Merge" />
                        <div className="px-3 pb-3">
                            <MergeBox
                                sessionId={sessionId}
                                detail={detail}
                                timeline={timeline.data}
                                checks={checks.data?.checks}
                                onSendToChat={sendToChat}
                                isPhone
                            />
                        </div>
                    </BottomSheet>
                    <BottomSheet
                        isOpen={sheet === 'review'}
                        onClose={() => setSheet(null)}
                        ariaLabel="Finish your review"
                        avoidKeyboard
                    >
                        <ReviewPanel
                            className="p-4"
                            sessionId={sessionId}
                            detail={detail}
                            commitId={files.data?.headSha ?? detail.headSha}
                            pending={pending}
                            onSendToChat={sendToChat}
                            onDone={() => setSheet(null)}
                        />
                    </BottomSheet>
                </>
            )}
        </div>
    )
}

/** the stored pull request (a run's result or the session's saved one) as a header summary */
export const toStoredSummary = (
    pullRequest: {
        prNumber: number
        title?: string | null
        state?: string | null
        headRef?: string | null
        baseRef?: string | null
        url?: string | null
    },
    branch?: string | null
): StoredPullRequestSummary => ({
    number: pullRequest.prNumber,
    title: pullRequest.title ?? '',
    state: toPrState(pullRequest.state),
    headRef: pullRequest.headRef || branch || null,
    baseRef: pullRequest.baseRef ?? null,
    url: webLinkOrNull(pullRequest.url),
})
