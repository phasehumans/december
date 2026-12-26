import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import React, { useEffect, useState } from 'react'

import { StateWord, toPrState } from './pullrequest/PullRequestParts'
import { PullRequestReview, toStoredSummary } from './pullrequest/PullRequestReview'
import {
    WorkspaceCoverState,
    WorkspaceEmptyState,
    WorkspaceLoadingLines,
} from './WorkspaceEmptyState'
import { WorkspaceSubBar } from './WorkspaceSubBar'

import { useAppStore } from '@/app/store'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import {
    PullRequestNumberContext,
    usePullRequestDetail,
    usePullRequestLive,
} from '@/features/preview/hooks/usePullRequestReview'
import {
    pullRequestListOf,
    sessionPullRequestsKey,
    useSessionPullRequests,
} from '@/features/preview/hooks/useSessionPullRequests'
import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import { pushedBranchOf, toStoredPullRequest } from '@/features/preview/lib/pullRequestState'
import { profileAPI } from '@/features/profile/api/profile'
import { GIT_HOST_LABELS, webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'
import { RelativeTime, listActionButtonClass } from '@/features/sessions/components/ListParts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/lib/utils'

export interface PullRequestsWorkspaceProps {
    sessionId?: string
    /** the saved branch of the session (`prBranch`), when the api gives it */
    branch?: string | null
    /** sends text to this session's chat, the same path as typing it (Fix with December) */
    onSendToChat?: (text: string) => Promise<boolean>
}

/** E1-B: what "Create pull request" sends when no branch is pushed yet */
export const ASK_PULL_REQUEST_TEXT = 'Create a pull request'

/** after the ask is sent, the list is read again once the agent had time to take it (E3) */
const ASKED_READ_DELAY_MS = 8_000

/**
 * The PR tab, shown in every session (T1-A): the pull request, the list when the session has
 * several (M1-A), or one of the empty states (E1-B, E2-B, E3-B).
 */
export const PullRequestsWorkspace: React.FC<PullRequestsWorkspaceProps> = ({
    sessionId,
    branch,
    onSendToChat,
}) => {
    const queryClient = useQueryClient()
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const setPullRequest = useAppStore((state) => state.setPullRequest)
    // a branch a run pushed with no pull request: "Create pull request" opens one
    const pushedBranch = pushedBranchOf(storedPullRequest)
    const createPullRequest = useCreatePullRequest(sessionId)
    const query = useSessionPullRequests(sessionId)
    const { changes } = useWorkspaceCounts()
    const [isAsking, setIsAsking] = useState(false)
    const [askError, setAskError] = useState<string | null>(null)

    // M1-A: the pull request opened from the list; another session starts on its list
    const [picked, setPicked] = useState<number | null>(null)
    const [pickedSession, setPickedSession] = useState(sessionId)
    if (pickedSession !== sessionId) {
        setPickedSession(sessionId)
        setPicked(null)
    }

    // each read puts the newest pull request (or the pushed branch) in the store, so the
    // header and the chat show it too. dataUpdatedAt: a read with the same answer still
    // refills a store that a new message emptied
    const { data, dataUpdatedAt } = query
    useEffect(() => {
        if (!data) return
        const next = toStoredPullRequest(data)
        if (!next) return
        // a pull request a run just opened, that this read does not know yet, is newer
        const live = useAppStore.getState().pullRequest
        if (
            live?.prNumber &&
            !pullRequestListOf(data, null).some((item) => item.prNumber === live.prNumber)
        ) {
            return
        }
        setPullRequest(next)
    }, [data, dataUpdatedAt, setPullRequest])

    const list = pullRequestListOf(data, storedPullRequest)
    const pickedItem =
        picked !== null ? (list.find((item) => item.prNumber === picked) ?? null) : null

    if (list.length === 0) {
        // nothing is shown while the first read is on the way, so "No pull request yet"
        // does not flash before the pull request
        if (!data && !query.isError) {
            // review R7: grey lines when the read takes more than a moment
            return <WorkspaceLoadingLines label="Loading the pull request" />
        }
        if (!data) {
            return (
                <WorkspaceEmptyState art="loadError" title="Could not load the pull request">
                    <button
                        type="button"
                        onClick={() => void query.refetch()}
                        className={listActionButtonClass}
                    >
                        Try again
                    </button>
                </WorkspaceEmptyState>
            )
        }
        // E2-B: a session on no repository can not have one. an older server says nothing
        if (data.hasRepository === false) {
            return <WorkspaceEmptyState art="repositories" title="No repository" />
        }
        // E3-B: asked for; it opens when the run ends
        if (data.pullRequestAsked) {
            return <WorkspaceCoverState isBusy title="Opens when this run ends" />
        }

        // E1-B: one button whenever there is something to put in a pull request: a pushed
        // branch opens it now, changes alone ask the agent in the chat
        const canAsk = Boolean(onSendToChat) && changes > 0
        const askInChat = async () => {
            if (!onSendToChat || !sessionId) return
            setIsAsking(true)
            setAskError(null)
            // review R4: a send that fails throws
            const sent = await onSendToChat(ASK_PULL_REQUEST_TEXT).catch(() => false)
            setIsAsking(false)
            if (!sent) {
                setAskError('Could not send to the chat. Try again.')
                return
            }
            setTimeout(() => {
                void queryClient.invalidateQueries({ queryKey: sessionPullRequestsKey(sessionId) })
            }, ASKED_READ_DELAY_MS)
        }
        const isBusy = createPullRequest.isPending || isAsking
        const error = createPullRequest.error ?? askError
        return (
            <WorkspaceEmptyState art="pullRequests" title="No pull request yet">
                {(pushedBranch || canAsk) && (
                    <>
                        <button
                            type="button"
                            onClick={() =>
                                pushedBranch ? void createPullRequest.create() : void askInChat()
                            }
                            disabled={isBusy}
                            aria-busy={isBusy}
                            className={cn(
                                listActionButtonClass,
                                'disabled:opacity-50 disabled:cursor-default'
                            )}
                        >
                            {isBusy ? 'Creating pull request…' : 'Create pull request'}
                        </button>
                        {error && (
                            <span role="alert" className="text-[12px] text-[#F87171]">
                                {error}
                            </span>
                        )}
                    </>
                )}
            </WorkspaceEmptyState>
        )
    }

    if (list.length === 1) {
        return (
            <PullRequestView
                sessionId={sessionId}
                pullRequest={list[0]}
                number={null}
                branch={branch}
                onSendToChat={onSendToChat}
            />
        )
    }

    if (!pickedItem) {
        return <PullRequestList pullRequests={list} onOpen={setPicked} />
    }

    // M1-A with L1-A: the row an open artifact uses, with the way back, over the pull request
    return (
        <div className="flex h-full w-full flex-1 flex-col min-h-0 bg-[var(--ws-bg,#191919)]">
            <WorkspaceSubBar
                status={null}
                label=""
                leading={
                    <button
                        type="button"
                        onClick={() => setPicked(null)}
                        className="-ml-1.5 flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-[#D6D5D4] hover:bg-white/[0.06] active:bg-white/[0.06] hover:text-white outline-none cursor-pointer"
                    >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Pull requests
                    </button>
                }
            />
            <div className="flex min-h-0 flex-1 flex-col">
                <PullRequestNumberContext.Provider value={pickedItem.prNumber}>
                    <PullRequestView
                        sessionId={sessionId}
                        pullRequest={pickedItem}
                        number={pickedItem.prNumber}
                        branch={branch}
                        onSendToChat={onSendToChat}
                    />
                </PullRequestNumberContext.Provider>
            </div>
        </div>
    )
}

const rowClass =
    'group flex w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 text-left font-sans transition-colors hover:bg-white/[0.04] active:bg-white/[0.04] focus-visible:bg-white/[0.04] cursor-pointer outline-none'

/** M2-A: the title; the state word, number and branch under it; lines and time on the right */
const PullRequestRow: React.FC<{ pullRequest: any; onOpen: () => void }> = ({
    pullRequest,
    onOpen,
}) => {
    const { prNumber, title, headRef, diffSummary, updatedAt, createdAt } = pullRequest
    const hasLineCounts =
        typeof diffSummary?.additions === 'number' && typeof diffSummary?.deletions === 'number'
    const time: string | null = updatedAt || createdAt || null
    return (
        <button type="button" data-testid="pull-request-row" onClick={onOpen} className={rowClass}>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13.5px] text-[#E6E4E3]">
                    {title || `Pull request #${prNumber}`}
                </span>
                <span className="truncate text-[12px] text-[#8E8D8C]">
                    <StateWord state={toPrState(pullRequest.state)} />
                    {` · #${prNumber}`}
                    {headRef ? ` · ${headRef}` : ''}
                </span>
            </span>
            {hasLineCounts && (
                <span className="shrink-0 font-mono text-[12px]">
                    <span className="text-[#4ADE80]">+{diffSummary.additions}</span>{' '}
                    <span className="text-[#F87171]">-{diffSummary.deletions}</span>
                </span>
            )}
            {time && (
                <span className="shrink-0 text-[12px] text-[#8E8D8C]">
                    <RelativeTime iso={time} tooltipPortal />
                </span>
            )}
        </button>
    )
}

/** M1-A: the session's pull requests, newest first, under one heading like "Shared" */
const PullRequestList: React.FC<{ pullRequests: any[]; onOpen: (number: number) => void }> = ({
    pullRequests,
    onOpen,
}) => (
    <div
        data-testid="pull-request-list"
        data-soft-edge
        className="flex flex-1 min-h-0 flex-col overflow-y-auto chat-scrollbar bg-[var(--ws-bg,#191919)] px-2 py-2"
    >
        <div className="px-2.5 pb-1 pt-1.5 font-sans text-[13.5px] font-medium text-[#EDEDEF]">
            Pull requests
        </div>
        {pullRequests.map((pullRequest) => (
            <PullRequestRow
                key={pullRequest.prNumber}
                pullRequest={pullRequest}
                onOpen={() => onOpen(pullRequest.prNumber)}
            />
        ))}
    </div>
)

/** one pull request: GitHub's four views, or the summary (GitLab, Q1) */
const PullRequestView: React.FC<{
    sessionId?: string
    pullRequest: any
    /** null: the session's newest */
    number: number | null
    branch?: string | null
    onSendToChat?: (text: string) => Promise<boolean>
}> = ({ sessionId, pullRequest, number, branch, onSendToChat }) => {
    if (sessionId && pullRequest.gitProvider !== 'GITLAB') {
        return (
            <GithubPullRequest
                sessionId={sessionId}
                number={number}
                pullRequest={pullRequest}
                branch={branch}
                onSendToChat={onSendToChat}
            />
        )
    }
    return <PullRequestSummary pullRequest={pullRequest} branch={branch} />
}

/**
 * A GitHub pull request: the review tab once GitHub answers. A session the server can not
 * match to a GitHub pull request (409) keeps the summary; no GitHub access (403) adds
 * Connect GitHub under it; any other failure shows the error drawing with Try again (S9).
 */
const GithubPullRequest: React.FC<{
    sessionId: string
    number: number | null
    pullRequest: any
    branch?: string | null
    onSendToChat?: (text: string) => Promise<boolean>
}> = ({ sessionId, number, pullRequest, branch, onSendToChat }) => {
    const detail = usePullRequestDetail(number ? { sessionId, number } : sessionId)
    usePullRequestLive(sessionId)

    if (detail.error && !detail.data) {
        const error = detail.error
        const status = error instanceof ApiError ? error.status : 0
        if (status === 409) return <PullRequestSummary pullRequest={pullRequest} branch={branch} />
        if (status === 403 && /connect github/i.test(error.message)) {
            return (
                <PullRequestSummary pullRequest={pullRequest} branch={branch}>
                    <div
                        data-testid="pr-connect-github"
                        className="flex flex-wrap items-center gap-3 text-[12.5px] text-[#8E8D8C]"
                    >
                        <span>{error.message}</span>
                        <a
                            href={profileAPI.getGithubConnectUrl()}
                            className={listActionButtonClass}
                        >
                            Connect GitHub
                        </a>
                    </div>
                </PullRequestSummary>
            )
        }
        // the server's own words for a rate limit or a pull request gone from GitHub
        const title =
            status === 429 || status === 404 ? error.message : 'Could not load the pull request'
        return (
            <WorkspaceEmptyState art="loadError" title={title}>
                <button
                    type="button"
                    onClick={() => void detail.refetch()}
                    className={listActionButtonClass}
                >
                    Try again
                </button>
            </WorkspaceEmptyState>
        )
    }

    return (
        <PullRequestReview
            // a new session or pull request starts on Conversation with no commit picked
            key={`${sessionId}:${number ?? 'newest'}`}
            sessionId={sessionId}
            summary={toStoredSummary(pullRequest, branch)}
            detail={detail.data}
            onSendToChat={onSendToChat}
        />
    )
}

/** today's summary (R1-B): title, one grey line, one list box, View on the host */
const PullRequestSummary: React.FC<{
    pullRequest: any
    branch?: string | null
    children?: React.ReactNode
}> = ({ pullRequest, branch, children }) => {
    const {
        prNumber,
        title,
        url: savedUrl,
        gitProvider,
        state = 'open',
        headRef: pullRequestBranch,
        // a pull request saved on the session has no base branch or checks: show none
        baseRef,
        diffSummary,
        ciStatus,
    } = pullRequest

    // the branch of the pull request, or the saved branch of the session
    const headRef = pullRequestBranch || branch || null
    // only a web link reaches the href
    const url = webLinkOrNull(savedUrl)
    const hostLabel = GIT_HOST_LABELS[gitProvider === 'GITLAB' ? 'GITLAB' : 'GITHUB']
    // GitLab does not count lines: no counts then, instead of +0 -0
    const hasLineCounts =
        typeof diffSummary?.additions === 'number' && typeof diffSummary?.deletions === 'number'
    const additions: number = diffSummary?.additions ?? 0
    const deletions: number = diffSummary?.deletions ?? 0
    const changedFiles: number | undefined = diffSummary?.changedFiles

    const isMerged = state.toLowerCase() === 'merged'
    const isClosed = state.toLowerCase() === 'closed'
    const isDraft = state.toLowerCase() === 'draft'
    // a state that is not known reads as open, like the Pull requests page
    const isOpen = !isMerged && !isClosed && !isDraft
    const stateLabel = isMerged ? 'Merged' : isClosed ? 'Closed' : isDraft ? 'Draft' : 'Open'

    // R2: no made-up title; the number stands in when the host gave none
    const shownTitle = title || (prNumber ? `Pull request #${prNumber}` : 'Pull request')
    const checksLabel =
        ciStatus === 'passing'
            ? 'Passed'
            : ciStatus === 'pending'
              ? 'Running'
              : ciStatus === 'failed'
                ? 'Failed'
                : null

    // R1-B: flat like the other tabs: title, one grey line, one list box, one button
    return (
        <div
            data-testid="pull-request-view"
            data-soft-edge
            className="flex-1 flex flex-col bg-[var(--ws-bg,#191919)] text-[#EDEDEF] overflow-y-auto chat-scrollbar font-sans w-full h-full px-4 py-4"
        >
            <div className="max-w-2xl w-full flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                    <h1 className="text-[16px] font-medium text-white">{shownTitle}</h1>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[#8E8D8C]">
                        <span
                            className={cn(
                                'font-medium',
                                isOpen && 'text-[#4ADE80]',
                                isMerged && 'text-[#C084FC]',
                                isClosed && 'text-[#F87171]'
                            )}
                        >
                            {stateLabel}
                        </span>
                        {title && prNumber && <span>#{prNumber}</span>}
                        {headRef && <span className="font-mono text-[12px]">{headRef}</span>}
                        {headRef && baseRef && <span>into</span>}
                        {baseRef && <span className="font-mono text-[12px]">{baseRef}</span>}
                    </div>
                </div>

                {(hasLineCounts || changedFiles !== undefined || checksLabel) && (
                    <div className="rounded-[10px] border border-[#262626] divide-y divide-[#262626] text-[13px]">
                        {(hasLineCounts || changedFiles !== undefined) && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                                <span className="text-[#D6D5D4]">
                                    {changedFiles !== undefined
                                        ? `${changedFiles} ${changedFiles === 1 ? 'file changed' : 'files changed'}`
                                        : 'Changes'}
                                </span>
                                {hasLineCounts && (
                                    <span className="flex items-center gap-2 font-mono text-[12px]">
                                        <span className="text-[#4ADE80]">+{additions}</span>
                                        <span className="text-[#F87171]">-{deletions}</span>
                                    </span>
                                )}
                            </div>
                        )}
                        {checksLabel && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                                <span className="text-[#D6D5D4]">Checks</span>
                                <span
                                    className={cn(
                                        ciStatus === 'passing' && 'text-[#4ADE80]',
                                        ciStatus === 'pending' && 'text-[#8E8D8C]',
                                        ciStatus === 'failed' && 'text-[#F87171]'
                                    )}
                                >
                                    {checksLabel}
                                </span>
                            </div>
                        )}
                    </div>
                )}

                {url && (
                    <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(listActionButtonClass, 'self-start')}
                    >
                        Open on {hostLabel}
                    </a>
                )}
                {children}
            </div>
        </div>
    )
}
