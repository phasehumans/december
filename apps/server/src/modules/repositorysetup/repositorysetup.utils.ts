import type { RepositorySetupFields } from './repositorysetup.types'

export const MAX_SETUP_COMMANDS = 20
export const MAX_SETUP_COMMAND_CHARS = 500

/** a repository with no saved setup */
export const EMPTY_SETUP: RepositorySetupFields = {
    commands: [],
    testCommand: null,
    lintCommand: null,
    typecheckCommand: null,
    devCommand: null,
}

/** one line: no line break and no other control character but a tab */
export const isOneLine = (value: string): boolean => !/[^\P{Cc}\t]/u.test(value)
