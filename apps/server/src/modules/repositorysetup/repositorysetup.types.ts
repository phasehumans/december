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
