// which of a user's secrets a sandbox gets: the server shows them, and the worker reads and
// opens them when a run starts (the job in redis carries no values, K1-A)

import { getGitProvider, detectGitProvider } from './git'
import { joinRepoFullName } from './repo-name'

/** the value of `repoFullName` on a secret that is used in all repositories */
export const ALL_REPOSITORIES = ''

/** a secret row, with the repository it is for */
export type SecretRepoRow = {
    name: string
    repoFullName?: string | null
}

/** the columns of a session that name its repository */
export type SessionRepoRow = {
    githubRepoOwner: string | null
    githubRepoName: string | null
    repoUrl: string | null
    githubRepoUrl: string | null
}

/**
 * The repository as the database keeps it: lower case, because git hosts compare
 * repository names without case, and '' for "all repositories".
 */
export function toStoredRepo(repoFullName: string | null | undefined): string {
    return (repoFullName ?? '').trim().toLowerCase()
}

/** `owner/name` of the repository of a session, or null when the session has none */
export function toSessionRepoFullName(row: SessionRepoRow | null | undefined): string | null {
    if (!row) return null
    const saved = joinRepoFullName(row.githubRepoOwner, row.githubRepoName)
    if (saved) return saved
    const url = row.repoUrl ?? row.githubRepoUrl
    if (!url) return null
    const gitProvider = detectGitProvider(url)
    return gitProvider ? (getGitProvider(gitProvider).parseRepoUrl(url)?.path ?? null) : null
}

/**
 * The secrets a sandbox of one repository gets: the "all repositories" rows plus the rows
 * of that repository. When a name is in both, the row of the repository wins. With no
 * repository, only the "all repositories" rows. Rows of other repositories never pass.
 */
export function pickSecretsForRepository<Row extends SecretRepoRow>(
    rows: Row[],
    repoFullName: string | null | undefined
): Row[] {
    const repo = toStoredRepo(repoFullName)
    const picked = new Map<string, Row>()
    for (const row of rows) {
        const rowRepo = toStoredRepo(row.repoFullName)
        if (rowRepo !== ALL_REPOSITORIES && rowRepo !== repo) continue
        const current = picked.get(row.name)
        // an "all repositories" row never replaces the row of the repository
        if (current && rowRepo === ALL_REPOSITORIES) continue
        picked.set(row.name, row)
    }
    return [...picked.values()]
}

/**
 * What a job tells the worker about secrets, in place of their values. `none`: the run
 * gets no secrets (a pull request from a fork). `repoFullName`: the repository of the run
 * when the session does not name it yet (a GitHub run).
 */
export type JobSecretScope = { none: true } | { repoFullName?: string | null }
