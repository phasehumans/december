import React, { useEffect, useRef, useState } from 'react'

import { PullRequestReview, toStoredSummary } from './pullrequest/PullRequestReview'
import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import { useAppStore } from '@/app/store'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import {
    usePullRequestDetail,
    usePullRequestLive,
} from '@/features/preview/hooks/usePullRequestReview'
import { pushedBranchOf, toStoredPullRequest } from '@/features/preview/lib/pullRequestState'
import { profileAPI } from '@/features/profile/api/profile'
import { GIT_HOST_LABELS, webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/lib/utils'

export interface PullRequestsWorkspaceProps {
    sessionId?: string
    /** the saved branch of the session (`prBranch`), when the api gives it */
    branch?: string | null
    /** sends text to this session's chat, the same path as typing it (Fix with December) */
    onSendToChat?: (text: string) => Promise<boolean>
}

/** the session's pull request read from the server: on the way, read, or failed */
type ReadState = 'loading' | 'ready' | 'error'

export const PullRequestsWorkspace: React.FC<PullRequestsWorkspaceProps> = ({
    sessionId,
    branch,
    onSendToChat,
}) => {
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const setPullRequest = useAppStore((state) => state.setPullRequest)
    // a run that pushed only a branch, or whose pull request was not opened, sends a result
    // with no number: that is no pull request, so the view shows none
    const pullRequest = storedPullRequest?.prNumber ? storedPullRequest : null
    // a branch a run pushed with no pull request: "Create pull request" opens one
    const pushedBranch = pushedBranchOf(storedPullRequest)
    const createPullRequest = useCreatePullRequest(sessionId)
    const [readState, setReadState] = useState<ReadState>('loading')
    // a press on Retry reads again
    const [attempt, setAttempt] = useState(0)

    // read each time the view opens, so a merge or close on the host since the last look
    // shows. the pull request already on screen stays while the new one is on the way
    useEffect(() => {
        if (!sessionId) return

        // the answer of a session the user already left is dropped, so it never shows on
        // the next session
        let isCurrent = true
        setReadState('loading')
        sessionAPI
            .getSessionPullRequests(sessionId)
            .then((res) => {
                if (!isCurrent) return
                const next = res ? toStoredPullRequest(res) : null
                if (next) setPullRequest(next)
                setReadState('ready')
            })
            .catch((error: unknown) => {
                if (!isCurrent) return
                console.warn('[PullRequestsWorkspace] could not read the pull request', error)
                setReadState('error')
            })
        return () => {
            isCurrent = false
        }
    }, [sessionId, attempt, setPullRequest])

    // a new message empties the store: the session still has its pull request, so it is
    // read again instead of showing "No pull request yet"
    const hadPullRequest = useRef(false)
    useEffect(() => {
        if (storedPullRequest) {
            hadPullRequest.current = true
            return
        }
        if (hadPullRequest.current) {
            hadPullRequest.current = false
            setAttempt((n) => n + 1)
        }
    }, [storedPullRequest])

    if (!pullRequest) {
        // nothing is shown while the first read is on the way, so "No pull request yet"
        // does not flash before the pull request
        if (readState === 'loading') {
            return (
                <div className="flex-1 w-full h-full bg-[var(--ws-bg,#191919)]" aria-busy="true" />
            )
        }
        // the pull request drawing and one title (review D4-A); the button stays
        if (readState === 'error') {
            return (
                <WorkspaceEmptyState art="loadError" title="Could not load the pull request">
                    <button
                        type="button"
                        onClick={() => setAttempt((n) => n + 1)}
                        className={listActionButtonClass}
                    >
                        Retry
                    </button>
                </WorkspaceEmptyState>
            )
        }
        return (
            <WorkspaceEmptyState art="pullRequests" title="No pull request yet">
                {pushedBranch && (
                    <>
                        <button
                            type="button"
                            onClick={() => void createPullRequest.create()}
                            disabled={createPullRequest.isPending}
                            aria-busy={createPullRequest.isPending}
                            className={cn(
                                listActionButtonClass,
                                'disabled:opacity-60 disabled:cursor-default'
                            )}
                        >
                            {createPullRequest.isPending
                                ? 'Creating pull request…'
                                : 'Create pull request'}
                        </button>
                        {createPullRequest.error && (
                            <span role="alert" className="text-[12px] text-rose-300">
                                {createPullRequest.error}
                            </span>
                        )}
                    </>
                )}
            </WorkspaceEmptyState>
        )
    }

    // Q1: GitLab keeps the summary; a GitHub pull request gets the review tab
    if (sessionId && pullRequest.gitProvider !== 'GITLAB') {
        return (
            <GithubPullRequest
                sessionId={sessionId}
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
 * Connect GitHub under it; any other failure shows the error drawing with Retry (S9).
 */
const GithubPullRequest: React.FC<{
    sessionId: string
    pullRequest: any
    branch?: string | null
    onSendToChat?: (text: string) => Promise<boolean>
}> = ({ sessionId, pullRequest, branch, onSendToChat }) => {
    const detail = usePullRequestDetail(sessionId)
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
                    Retry
                </button>
            </WorkspaceEmptyState>
        )
    }

    return (
        <PullRequestReview
            // a new session starts on Conversation with no commit picked
            key={sessionId}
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
            className="flex-1 flex flex-col bg-[var(--ws-bg,#191919)] text-[#EDEDEF] overflow-y-auto font-sans w-full h-full px-6 py-6"
        >
            <div className="max-w-2xl w-full flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                    <h1 className="text-[16px] font-semibold text-white tracking-tight">
                        {shownTitle}
                    </h1>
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
                        View on {hostLabel}
                    </a>
                )}
                {children}
            </div>
        </div>
    )
}
