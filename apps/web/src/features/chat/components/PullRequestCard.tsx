import React from 'react'

import type { SessionPullRequestFields } from '@/features/preview/lib/pullRequestState'

import { useAppStore } from '@/app/store'
import { useCachedSession } from '@/features/preview/hooks/usePullRequestOffer'
import { notPushedLineOf, realPullRequestOf } from '@/features/preview/lib/pullRequestState'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { GIT_HOST_LABELS } from '@/features/pullrequests/lib/pullRequests'
import { cn } from '@/shared/lib/utils'

/**
 * The pull request card of the chat (PR2-C + PR3-A, review MaKZHpZHieYkopuadnroor): once the
 * session has a pull request, a card after the turn it opened in. Its facts are the ones the
 * header and the PR tab use (the store entry and the saved session), so the state tag
 * follows a merge or a close in place. No row is saved for it.
 */

export type ChatPullRequestState = 'open' | 'draft' | 'merged' | 'closed'

export interface ChatPullRequest {
    number: number
    title: string | null
    state: ChatPullRequestState
    headRef: string | null
    baseRef: string | null
    files?: number
    additions?: number
    deletions?: number
    url: string | null
    host: 'GITHUB' | 'GITLAB'
    /** when the pull request opened; places the card in the chat */
    openedAt: string | null
}

/** the saved session's fields the card reads (GET /session/:id) */
type CardSession = SessionPullRequestFields & {
    branch?: string | null
    gitProvider?: 'GITHUB' | 'GITLAB' | null
}

/** what only the store entry knows: kept, because each new prompt empties the store */
interface Extras {
    files?: number
    additions?: number
    deletions?: number
    openedAt?: string
    host?: 'GITHUB' | 'GITLAB'
    baseRef?: string
}

const MAX_REMEMBERED = 50
const remembered = new Map<string, Extras>()

const count = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined

const extrasOf = (stored: any): Extras => {
    const summary = stored?.diffSummary
    const host = stored?.gitProvider
    return {
        files: count(summary?.changedFiles),
        // GitLab does not count lines: both numbers or none
        ...(count(summary?.additions) !== undefined && count(summary?.deletions) !== undefined
            ? { additions: summary.additions, deletions: summary.deletions }
            : {}),
        openedAt: text(stored?.createdAt),
        host: host === 'GITHUB' || host === 'GITLAB' ? host : undefined,
        baseRef: text(stored?.baseRef),
    }
}

const stateOf = (value: string | null): ChatPullRequestState => {
    const state = value?.toLowerCase()
    return state === 'merged' || state === 'closed' || state === 'draft' ? state : 'open'
}

/**
 * The card's pull request from the store entry (a live run, a read, Create pull request) and
 * the saved session, or null when the session has no pull request with a number
 */
export const chatPullRequestOf = (
    sessionId: string,
    stored: any | null | undefined,
    session: CardSession | null | undefined
): ChatPullRequest | null => {
    const real = realPullRequestOf(stored, session)
    if (!real) return null
    const key = `${sessionId}#${real.number}`
    if (stored?.prNumber === real.number) {
        if (remembered.size >= MAX_REMEMBERED && !remembered.has(key)) remembered.clear()
        remembered.set(key, extrasOf(stored))
    }
    const extras = remembered.get(key) ?? {}
    const host =
        extras.host ??
        (session?.gitProvider === 'GITLAB' || real.url?.includes('gitlab') ? 'GITLAB' : 'GITHUB')
    return {
        number: real.number,
        title: real.title,
        state: stateOf(real.state),
        headRef: real.branch,
        baseRef: extras.baseRef ?? text(session?.branch) ?? null,
        ...(extras.files !== undefined ? { files: extras.files } : {}),
        ...(extras.additions !== undefined && extras.deletions !== undefined
            ? { additions: extras.additions, deletions: extras.deletions }
            : {}),
        url: real.url,
        host,
        openedAt: extras.openedAt ?? null,
    }
}

/** the open session's pull request for the chat card, or null */
export const useChatPullRequest = (sessionId?: string | null): ChatPullRequest | null => {
    // the store holds the pull request of the open session only
    const stored = useAppStore((state) =>
        sessionId && state.activeProjectId === sessionId ? state.pullRequest : null
    )
    const session = useCachedSession(sessionId) as CardSession | null
    return React.useMemo(
        () => (sessionId ? chatPullRequestOf(sessionId, stored, session) : null),
        [sessionId, stored, session]
    )
}

const STATE_LABELS: Record<ChatPullRequestState, string> = {
    open: 'Open',
    draft: 'Draft',
    merged: 'Merged',
    closed: 'Closed',
}

const STATE_CLASSES: Record<ChatPullRequestState, string> = {
    open: 'bg-[#16281C] text-[#7FCB9B]',
    draft: 'bg-[#242323] text-[#A8A7A6]',
    merged: 'bg-[#251B36] text-[#C3A6F2]',
    closed: 'bg-[#2A1A1A] text-[#F1A1A1]',
}

/** "fix/empty-secrets → main · 2 files +38 -3"; parts that are not known are left out */
const FactsLine: React.FC<{ pullRequest: ChatPullRequest }> = ({ pullRequest }) => {
    const { headRef, baseRef, files, additions, deletions } = pullRequest
    const branches = headRef ? (baseRef ? `${headRef} → ${baseRef}` : headRef) : null
    const hasCounts = additions !== undefined && deletions !== undefined
    const hasChanges = files !== undefined || hasCounts
    if (!branches && !hasChanges) return null
    return (
        <div
            data-testid="pull-request-card-facts"
            className="text-[13px] leading-[1.55] text-[#8E8D8C] break-words"
        >
            {branches}
            {branches && hasChanges && ' · '}
            {files !== undefined && `${files} ${files === 1 ? 'file' : 'files'}`}
            {files !== undefined && hasCounts && ' '}
            {hasCounts && (
                <>
                    <span className="font-mono text-[12px] font-medium text-[#4ADE80]">
                        +{additions}
                    </span>{' '}
                    <span className="font-mono text-[12px] font-medium text-[#F87171]">
                        -{deletions}
                    </span>
                </>
            )}
        </div>
    )
}

/** S8: "Not pushed: this session has no repo." in place of the card, after a run with no repo */
export const NotPushedLine: React.FC = () => {
    const line = useAppStore((state) => notPushedLineOf(state.pullRequest))
    if (!line) return null
    return (
        <div data-testid="not-pushed" className="pl-1 text-[12.5px] text-[#8E8D8C] font-sans">
            {line}
        </div>
    )
}

export const PullRequestCard: React.FC<{ pullRequest: ChatPullRequest }> = ({ pullRequest }) => {
    const { number, title, state, url, host } = pullRequest
    return (
        <div
            data-testid="pull-request-card"
            className="flex flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
        >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-medium leading-[1.5] text-[#EDEDED] break-words">
                <span className="min-w-0">
                    {title ?? 'Pull request'}{' '}
                    <span className="font-normal text-[#8E8D8C]">#{number}</span>
                </span>
                <span
                    data-testid="pull-request-card-state"
                    className={cn(
                        'shrink-0 rounded-[6px] px-1.5 py-px text-[11.5px] font-medium',
                        STATE_CLASSES[state]
                    )}
                >
                    {STATE_LABELS[state]}
                </span>
            </div>
            <FactsLine pullRequest={pullRequest} />
            <div className="mt-[7px] flex flex-wrap items-center gap-2.5">
                {url && (
                    <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-press shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer"
                    >
                        Open on {GIT_HOST_LABELS[host]}
                    </a>
                )}
                <button
                    type="button"
                    onClick={() => requestWorkspaceTab('pull_requests')}
                    className="btn-press text-[12.5px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer"
                >
                    Open tab
                </button>
            </div>
        </div>
    )
}
