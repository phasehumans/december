import type { GitRepo } from '@december/shared/git'

export type ListGithubRepos = {
    userId: string
    page?: number
    limit?: number
    search?: string
}

export type GithubRepo = GitRepo

export type GitlabRepo = GitRepo

/** the repositories of one git host, as the settings page and the prompt box read them */
export type RepoList = {
    repos: GitRepo[]
    /** github accounts whose install could not be read (removed or suspended) */
    unavailable: string[]
    /** github accounts whose list stopped part way: github failed on a later page (B5) */
    partial: string[]
    /** true when the host has more than the cap (1,000) */
    truncated: boolean
}

export type ListGitlabRepos = {
    userId: string
    page?: number
    limit?: number
    search?: string
}

export type ResolveRepoToken = {
    userId: string
    gitProvider: 'GITHUB' | 'GITLAB'
    owner?: string
    /** the repository name: with it, a GitHub account with a new name is still found (B4) */
    name?: string
}

export type ResolveUserGithubToken = {
    userId: string
    owner?: string
    name?: string
}
