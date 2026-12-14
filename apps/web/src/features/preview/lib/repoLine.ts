import { realPullRequestOf } from '@/features/preview/lib/pullRequestState'

/** the saved session's fields the Changes tab line reads (GET /session/:id) */
export interface RepoLineSession {
    repoUrl?: string | null
    githubRepoOwner?: string | null
    githubRepoName?: string | null
    githubRepoUrl?: string | null
    gitProvider?: string | null
    /** the base branch: the pull request and the diff are against it */
    branch?: string | null
    /** the task branch December works on */
    prBranch?: string | null
    /** the task branch once a run pushed it; older answers keep it in the config */
    pushedBranch?: string | null
    config?: { pushedBranch?: string | null } | null
    prNumber?: number | null
}

export interface RepoBranchLine {
    repo: string
    taskBranch: string | null
    base: string | null
    /** the task branch on the git host, once it is pushed */
    taskBranchUrl: string | null
}

const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null

const REPO_URL = /^https?:\/\/(?:www\.)?(github\.com|gitlab\.com)\/(.+?)(?:\.git)?\/*$/i

const repoNameOf = (session: RepoLineSession): string | null => {
    const name = text(session.githubRepoName)
    if (name?.includes('/')) return name
    const owner = text(session.githubRepoOwner)
    if (owner && name) return `${owner}/${name}`
    const url = text(session.githubRepoUrl) ?? text(session.repoUrl)
    return url?.match(REPO_URL)?.[2] ?? null
}

const webUrlOf = (session: RepoLineSession, repo: string, gitlab: boolean): string => {
    const url = text(session.githubRepoUrl) ?? text(session.repoUrl)
    if (url && REPO_URL.test(url)) return url.replace(/\.git$/, '').replace(/\/+$/, '')
    return `https://${gitlab ? 'gitlab.com' : 'github.com'}/${repo}`
}

/**
 * R1: "acme/web · december/k3f9 → main" on top of the Changes tab. Null when the session
 * has no repo. The task branch links to the git host once it is pushed.
 */
export const repoBranchLineOf = (
    session: RepoLineSession | null | undefined,
    stored: any | null | undefined
): RepoBranchLine | null => {
    if (!session) return null
    const repo = repoNameOf(session)
    if (!repo) return null
    const realPullRequest = realPullRequestOf(stored, session)
    const pushedBranch = text(session.pushedBranch) ?? text(session.config?.pushedBranch)
    const storedBranch =
        stored?.state === 'branch' && !stored?.prNumber ? text(stored.headRef) : null
    const taskBranch =
        text(session.prBranch) ?? pushedBranch ?? realPullRequest?.branch ?? storedBranch
    const pushed = Boolean(
        taskBranch &&
        (realPullRequest || pushedBranch === taskBranch || storedBranch === taskBranch)
    )
    const gitlab =
        session.gitProvider === 'GITLAB' || /gitlab\.com/i.test(session.githubRepoUrl ?? '')
    return {
        repo,
        taskBranch,
        base: text(session.branch),
        taskBranchUrl:
            pushed && taskBranch
                ? `${webUrlOf(session, repo, gitlab)}${gitlab ? '/-/tree/' : '/tree/'}${encodeURI(taskBranch)}`
                : null,
    }
}
