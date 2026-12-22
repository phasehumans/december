import type { GithubRepo } from '@/features/profile/api/profile'

import { apiRequest } from '@/shared/api/client'

/** how a new cloud computer gets a repository ready, and the commands the agent is told */
export type RepositorySetup = {
    commands: string[]
    testCommand: string | null
    lintCommand: string | null
    typecheckCommand: string | null
    devCommand: string | null
}

/** the limits of PUT /repository-setup */
export const MAX_SETUP_COMMANDS = 20
export const MAX_SETUP_COMMAND_CHARS = 500

type RepoRef = Pick<GithubRepo, 'provider' | 'fullName'>

const refOf = (repo: RepoRef) => ({
    provider: repo.provider ?? 'GITHUB',
    repoFullName: repo.fullName,
})

const getSetup = (repo: RepoRef) =>
    apiRequest<RepositorySetup>(`/repository-setup?${new URLSearchParams(refOf(repo))}`)

const saveSetup = (repo: RepoRef, setup: RepositorySetup) =>
    apiRequest<RepositorySetup>('/repository-setup', {
        method: 'PUT',
        body: JSON.stringify({ ...refOf(repo), ...setup }),
    })

export const repositorySetupAPI = { getSetup, saveSetup }
