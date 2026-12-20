import type { PullRequestSettingsValues } from '../pull-request-settings'
import type { GitProvider, GitProviderName, PullRequest } from './types'

/**
 * How December opens the pull request of a cloud session. The worker uses it at the end of
 * a run, and the server uses it for "Create pull request" on a branch that is already
 * pushed. Only `openPullRequestWithTokens` goes to the network (through the provider).
 */

/** "december" opens the pull request as the December GitHub App; GitLab has no app */
export const wantsAppToken = (data: {
    prAuthor: PullRequestSettingsValues['prAuthor']
    provider: GitProviderName
}): boolean => {
    const { prAuthor, provider } = data
    return prAuthor === 'december' && provider === 'GITHUB'
}

/**
 * The tokens to open the pull request with, in order. "december" opens it as the December
 * GitHub App when the app is on the repository; the user's token is the fallback. GitLab
 * has no December app, so it always uses the user's token. A missing token is left out.
 */
export const pickPullRequestTokens = (data: {
    prAuthor: PullRequestSettingsValues['prAuthor']
    provider: GitProviderName
    userToken: string | null
    appToken: string | null
}): string[] => {
    const { prAuthor, provider, userToken, appToken } = data
    const tokens =
        wantsAppToken({ prAuthor, provider }) && appToken ? [appToken, userToken] : [userToken]
    return tokens.filter((token): token is string => Boolean(token))
}

/** the title and the body of the pull request of a session branch */
export const toPullRequestText = (data: {
    sessionTitle?: string | null
    branch: string
}): { title: string; body: string } => {
    const { sessionTitle, branch } = data
    return {
        title: sessionTitle ? `feat: ${sessionTitle}` : `Automated Task Branch ${branch}`,
        body: [
            '## Summary of Changes',
            sessionTitle || 'Automated task completed by December Agent.',
            '',
            `Opened from the branch \`${branch}\`.`,
        ].join('\n'),
    }
}

/**
 * Opens the pull request (merge request on GitLab) with each token in turn, until one
 * works. The host gives back the pull request that is already open for the branch. null
 * when every token was refused; `onRefused` gets each error.
 */
export const openPullRequestWithTokens = async (data: {
    provider: GitProvider
    tokens: string[]
    repoPath: string
    title: string
    head: string
    base: string
    body: string
    draft: boolean
    onRefused?: (error: unknown) => void
}): Promise<{ pullRequest: PullRequest; token: string } | null> => {
    const { provider, tokens, repoPath, title, head, base, body, draft, onRefused } = data
    for (const token of tokens) {
        const pullRequest = await provider
            .createPullRequest({ token, repoPath, title, head, base, body, draft })
            .catch((error: unknown) => {
                // the next token is tried; when none works the caller tells the user
                onRefused?.(error)
                return null
            })
        if (pullRequest) return { pullRequest, token }
    }
    return null
}

/** does the host count the lines of a pull request: GitLab does not, its 0 is not real */
export const hasPullRequestLineCounts = (provider: GitProviderName) => provider === 'GITHUB'

/** the Session columns that keep an opened pull request, for the sessions list and pages */
export const toSavedPullRequestFields = (data: {
    pullRequest: PullRequest
    provider: GitProviderName
    branch: string
    fallbackTitle: string
    now?: Date
}) => {
    const { pullRequest, provider, branch, fallbackTitle, now = new Date() } = data
    const hasLineCounts = hasPullRequestLineCounts(provider)
    return {
        prNumber: pullRequest.number,
        // the webhook finds this pull request by the repository id
        ...(pullRequest.repoId ? { githubRepoId: pullRequest.repoId } : {}),
        prUrl: pullRequest.url ?? null,
        // the status says draft, merged or closed: the raw state only says open or closed
        prState: pullRequest.status ?? 'open',
        prTitle: pullRequest.title || fallbackTitle,
        prBranch: branch,
        prOpenedAt: pullRequest.createdAt ? new Date(pullRequest.createdAt) : now,
        prUpdatedAt: pullRequest.updatedAt ? new Date(pullRequest.updatedAt) : now,
        prCheckedAt: now,
        prAdditions: hasLineCounts ? (pullRequest.additions ?? null) : null,
        prDeletions: hasLineCounts ? (pullRequest.deletions ?? null) : null,
    }
}

/** pull request fields as the Session row names them (all optional: only what changes) */
export type SessionPullRequestFields = {
    prNumber?: number | null
    githubRepoId?: string | null
    prUrl?: string | null
    prState?: string | null
    prTitle?: string | null
    prBranch?: string | null
    prOpenedAt?: Date | null
    prMergedAt?: Date | null
    prClosedAt?: Date | null
    prUpdatedAt?: Date | null
    prAdditions?: number | null
    prDeletions?: number | null
}

/** the same pull request fields as the SessionPullRequest row names them */
export type PullRequestRowFields = {
    repoId?: string | null
    url?: string | null
    state?: string | null
    title?: string | null
    headRef?: string | null
    openedAt?: Date | null
    mergedAt?: Date | null
    closedAt?: Date | null
    hostUpdatedAt?: Date | null
    additions?: number | null
    deletions?: number | null
}

const ROW_FIELD_NAMES: [keyof SessionPullRequestFields, keyof PullRequestRowFields][] = [
    ['githubRepoId', 'repoId'],
    ['prUrl', 'url'],
    ['prState', 'state'],
    ['prTitle', 'title'],
    ['prBranch', 'headRef'],
    ['prOpenedAt', 'openedAt'],
    ['prMergedAt', 'mergedAt'],
    ['prClosedAt', 'closedAt'],
    ['prUpdatedAt', 'hostUpdatedAt'],
    ['prAdditions', 'additions'],
    ['prDeletions', 'deletions'],
]

/**
 * The SessionPullRequest fields of a write to the pr* fields of a Session, so one write keeps
 * both. A field left out of the session write is left out here too; the number is the row's
 * key, not a field.
 */
export const toPullRequestRowFields = (fields: SessionPullRequestFields): PullRequestRowFields => {
    const row: Record<string, unknown> = {}
    for (const [from, to] of ROW_FIELD_NAMES) {
        if (fields[from] !== undefined) row[to] = fields[from]
    }
    return row as PullRequestRowFields
}
