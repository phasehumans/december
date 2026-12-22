import { toStoredRepo } from '@december/shared/secret-scope'

import { repositorySetupRepository } from './repositorysetup.repository'
import { EMPTY_SETUP } from './repositorysetup.utils'

import type {
    RepositorySetupFields,
    RepositorySetupRef,
    SaveRepositorySetup,
} from './repositorysetup.types'

/** the saved setup of a repository, or an empty one */
const getSetup = async (data: RepositorySetupRef): Promise<RepositorySetupFields> => {
    const { userId, provider, repoFullName } = data
    const setup = await repositorySetupRepository.findSetup({
        userId,
        provider,
        repoFullName: toStoredRepo(repoFullName),
    })
    return setup ?? EMPTY_SETUP
}

/**
 * Saves the user's commands. The snapshot columns are not touched: the worker sees from its
 * own key that the commands changed.
 */
const saveSetup = async (data: SaveRepositorySetup): Promise<RepositorySetupFields> => {
    const { userId, provider, repoFullName, setup } = data
    return repositorySetupRepository.saveSetup({
        userId,
        provider,
        repoFullName: toStoredRepo(repoFullName),
        setup,
    })
}

export const repositorySetupService = {
    getSetup,
    saveSetup,
}
