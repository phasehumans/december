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

/** what the user decided about the commands the agent suggested (#692) */
export type SetupSuggestionState = { answered: boolean; setup: RepositorySetup }

const getSuggestion = (sessionId: string) =>
    apiRequest<SetupSuggestionState>(
        `/repository-setup/suggestion?${new URLSearchParams({ sessionId })}`
    )

/** saves the commands of the card, or with null refuses them; only the first answer counts */
const answerSuggestion = (sessionId: string, setup: RepositorySetup | null) =>
    apiRequest<SetupSuggestionState>('/repository-setup/suggestion', {
        method: 'POST',
        body: JSON.stringify(
            setup ? { sessionId, accepted: true, setup } : { sessionId, accepted: false }
        ),
    })

export const repositorySetupAPI = { getSetup, saveSetup, getSuggestion, answerSuggestion }
