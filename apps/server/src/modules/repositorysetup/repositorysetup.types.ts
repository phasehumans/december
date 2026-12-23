import type { GitProviderName } from '@december/shared/git'

/** the setup of one repository for one user (#661), as the api gives and takes it */
export type RepositorySetupFields = {
    /** run in order in a new computer, after the clone and before the agent starts */
    commands: string[]
    testCommand: string | null
    lintCommand: string | null
    typecheckCommand: string | null
    devCommand: string | null
}

/** a repository of a user: the host and `owner/name` */
export type RepositorySetupRef = {
    userId: string
    provider: GitProviderName
    repoFullName: string
}

export type SaveRepositorySetup = RepositorySetupRef & {
    setup: RepositorySetupFields
}

/** the commands the agent suggested in a session (#692), and what the user decided */
export type SetupSuggestionState = {
    /** the user saved a setup or answered a suggestion: there is nothing left to answer */
    answered: boolean
    setup: RepositorySetupFields
}

export type SessionSuggestionRef = {
    userId: string
    sessionId: string
}

export type AnswerSuggestion = SessionSuggestionRef & {
    /** the approved commands, or null when the user refused them */
    setup: RepositorySetupFields | null
}

export type SaveSuggestionAnswer = RepositorySetupRef & {
    setup: RepositorySetupFields | null
}
