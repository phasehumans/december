import type { Message } from '@/features/chat/types'

import { finishesPlan } from '@/features/chat/lib/agentPlan'
import { webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'

/**
 * The pull request entry of the store (`pullRequest`): a pull request with its number, or
 * what the worker sent when a run pushed the branch and opened none (`state: 'branch'`).
 */

/** the branch a run pushed when the session has no pull request yet; null otherwise */
export const pushedBranchOf = (pullRequest: any | null | undefined): string | null =>
    pullRequest &&
    !pullRequest.prNumber &&
    pullRequest.state === 'branch' &&
    typeof pullRequest.headRef === 'string' &&
    pullRequest.headRef
        ? pullRequest.headRef
        : null

/**
 * S8: a run with changes in a session with no repo ends as `local` with reason `no_repo`:
 * one grey line where the pull request card goes. `no_access` has its own error card.
 */
export const notPushedLineOf = (pullRequest: any | null | undefined): string | null =>
    pullRequest?.state === 'local' && pullRequest?.reason === 'no_repo'
        ? 'Not pushed: this session has no repository.'
        : null

/** the store entry for a read of the server: the pull request, or the pushed branch */
export const toStoredPullRequest = (res: {
    pullRequest: any | null
    pushedBranch?: string | null
}): any | null =>
    res.pullRequest ??
    (res.pushedBranch ? { state: 'branch', headRef: res.pushedBranch, title: '' } : null)

/** the pull request fields of a saved session (GET /session/:id) */
export interface SessionPullRequestFields {
    prNumber?: number | null
    prTitle?: string | null
    prUrl?: string | null
    prBranch?: string | null
    prState?: string | null
    repoUrl?: string | null
    githubRepoName?: string | null
}

/** a pull request the session really has: its number, title, branch, state and link */
export interface RealPullRequest {
    number: number
    title: string | null
    branch: string | null
    state: string | null
    url: string | null
}

const positiveNumber = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/** the link of pull request `number` built from the session's GitHub repository, or null */
export const repoPullRequestUrl = (
    session: SessionPullRequestFields | null | undefined,
    number: number
): string | null => {
    const repoUrl = session?.repoUrl?.replace(/\.git$/, '').replace(/\/+$/, '')
    if (repoUrl?.startsWith('https://github.com/')) return `${repoUrl}/pull/${number}`
    const repoName = session?.githubRepoName
    if (repoName?.includes('/')) return `https://github.com/${repoName}/pull/${number}`
    return null
}

/**
 * The session's pull request from the store entry (a live run or a read) or the saved
 * session. Null when it has no pull request with a number: nothing is made up.
 */
export const realPullRequestOf = (
    stored: any | null | undefined,
    session: SessionPullRequestFields | null | undefined
): RealPullRequest | null => {
    const storedNumber = positiveNumber(stored?.prNumber)
    const savedNumber = positiveNumber(session?.prNumber)
    const number = storedNumber ?? savedNumber
    if (!number) return null
    const fromStore = storedNumber === number
    const fromSession = savedNumber === number
    const text = (value: unknown): string | null =>
        typeof value === 'string' && value.trim() ? value.trim() : null
    return {
        number,
        title:
            (fromStore ? text(stored.title) : null) ??
            (fromSession ? text(session?.prTitle) : null),
        // a pull request a run opened names its own branch; the saved one may be older
        branch: fromStore ? text(stored.headRef) : text(session?.prBranch),
        state:
            (fromStore ? text(stored.state) : null) ??
            (fromSession ? text(session?.prState) : null),
        url:
            (fromStore ? webLinkOrNull(stored.url) : null) ??
            (fromSession ? webLinkOrNull(session?.prUrl) : null) ??
            repoPullRequestUrl(session, number),
    }
}

/**
 * True when the saved session has no repository, so it can have no pull request. An answer
 * without the fields says nothing.
 */
const hasNoRepository = (session: SessionPullRequestFields | null | undefined): boolean =>
    session?.githubRepoName !== undefined && !session.githubRepoName && !session.repoUrl

/**
 * The branch to offer "Create pull request" for: one a run pushed, while the session has
 * no real pull request. A session that forgot its repository (start without repo) offers
 * none. The header, the chat and the phone sheet all use this one rule.
 */
export const offeredPushedBranch = (
    stored: any | null | undefined,
    session: SessionPullRequestFields | null | undefined
): string | null =>
    realPullRequestOf(stored, session) || hasNoRepository(session) ? null : pushedBranchOf(stored)

let lastFinisher: { messages: Message[]; id: string | null } | null = null

/**
 * The id of the last message whose update_plan took the plan to done, or null. Only that
 * turn offers "Create pull request" in the chat (a plan finished twice offers it once).
 */
export const lastPlanFinisherId = (messages: Message[]): string | null => {
    if (lastFinisher?.messages !== messages) {
        let id: string | null = null
        for (let i = messages.length - 1; i >= 0; i--) {
            if (finishesPlan(messages, i)) {
                id = messages[i]!.id
                break
            }
        }
        lastFinisher = { messages, id }
    }
    return lastFinisher.id
}
