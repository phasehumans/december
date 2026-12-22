import { useQuery } from '@tanstack/react-query'

import { profileAPI, toRepoList, type GithubRepo } from '@/features/profile/api/profile'
import { ApiError } from '@/shared/api/client'

/** a key that stays unique across hosts (a GitHub and a GitLab repo can share an id) */
export const repoKey = (repo: Pick<GithubRepo, 'id' | 'provider'>) =>
    `${repo.provider ?? 'GITHUB'}:${repo.id}`

/**
 * A full list can be 10 calls to GitHub, so the prompt box, settings and search share one
 * list for 5 minutes. The refresh button on the Repositories page fetches at once.
 */
export const REPO_LIST_STALE_MS = 5 * 60 * 1000

/** how one host's list ended: loaded, failed, or the host wants to be connected again */
export type RepoHostState = 'off' | 'loading' | 'ok' | 'error' | 'reconnect'

const hostState = (query: {
    isEnabled: boolean
    isLoading: boolean
    isError: boolean
    error: unknown
}): RepoHostState => {
    if (!query.isEnabled) return 'off'
    if (query.isLoading) return 'loading'
    if (query.isError) {
        // the server answers 409 when the host refused the saved token (B9)
        return query.error instanceof ApiError && query.error.status === 409 ? 'reconnect' : 'error'
    }
    return 'ok'
}

const updatedAtOf = (repo: GithubRepo) => {
    const time = Date.parse(repo.updatedAt)
    return Number.isFinite(time) ? time : 0
}

/**
 * The user's GitHub repositories, newest first (B11). The web app shows GitHub only: GitLab
 * has no connect and no repositories here (RP3); the server and the CLI keep it.
 */
export const useConnectedRepos = (data: { enabled: boolean; isGithubConnected: boolean }) => {
    const { enabled, isGithubConnected } = data
    const githubEnabled = enabled && isGithubConnected

    const github = useQuery({
        queryKey: ['github-repos'],
        queryFn: profileAPI.getGithubRepos,
        enabled: githubEnabled,
        staleTime: REPO_LIST_STALE_MS,
        // a cache saved before the list had its own fields is a plain array
        select: toRepoList,
    })

    const githubState = hostState({ ...github, isEnabled: githubEnabled })
    const repos = [...(github.data?.repos ?? [])].sort((a, b) => updatedAtOf(b) - updatedAtOf(a))

    return {
        repos,
        isLoading: githubState === 'loading',
        githubState,
        /** GitHub accounts whose install could not be read (B12) */
        unavailableAccounts: github.data?.unavailable ?? [],
        /** GitHub accounts whose list stopped part way */
        partialAccounts: github.data?.partial ?? [],
        /** more than 1,000 repositories */
        isTruncated: Boolean(github.data?.truncated),
        // refetch() ignores `enabled`, so only ask when GitHub is connected
        refetch: () => (githubEnabled ? github.refetch() : Promise.resolve(null)),
        isRefetching: github.isRefetching,
        /** GitHub is connected and its list failed */
        isError: githubEnabled && (githubState === 'error' || githubState === 'reconnect'),
    }
}
