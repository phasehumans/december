import type { RepositorySetupFields } from './repositorysetup.types'

/** a repository with no saved setup */
export const EMPTY_SETUP: RepositorySetupFields = {
    commands: [],
    testCommand: null,
    lintCommand: null,
    typecheckCommand: null,
    devCommand: null,
}
