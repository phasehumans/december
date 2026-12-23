import { toSessionRepoFullName, toStoredRepo } from '@december/shared/secret-scope'

import { AppError } from '../../shared/appError'

import { repositorySetupRepository } from './repositorysetup.repository'
import { EMPTY_SETUP } from './repositorysetup.utils'

import type {
    AnswerSuggestion,
    RepositorySetupFields,
    RepositorySetupRef,
    SaveRepositorySetup,
    SessionSuggestionRef,
    SetupSuggestionState,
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

/** the repository of a session, when the session is the user's */
const readSessionRepo = async (data: SessionSuggestionRef): Promise<RepositorySetupRef> => {
    const { userId, sessionId } = data
    const session = await repositorySetupRepository.findSessionRepo({ userId, sessionId })
    if (!session) throw new AppError('session not found', 404)
    const repoFullName = toSessionRepoFullName(session)
    if (!repoFullName) throw new AppError('this session has no repository', 400)
    return {
        userId,
        provider: session.gitProvider ?? 'GITHUB',
        repoFullName: toStoredRepo(repoFullName),
    }
}

const readSuggestionState = async (data: RepositorySetupRef): Promise<SetupSuggestionState> => {
    const { userId, provider, repoFullName } = data
    const row = await repositorySetupRepository.findSuggestionState({
        userId,
        provider,
        repoFullName,
    })
    if (!row) return { answered: false, setup: EMPTY_SETUP }
    const { suggestionAnsweredAt, ...setup } = row
    return { answered: suggestionAnsweredAt !== null, setup }
}

const getSuggestion = async (data: SessionSuggestionRef): Promise<SetupSuggestionState> => {
    const { userId, sessionId } = data
    return readSuggestionState(await readSessionRepo({ userId, sessionId }))
}

/** saves the first answer; a later one changes nothing and gets what the user decided */
const answerSuggestion = async (data: AnswerSuggestion): Promise<SetupSuggestionState> => {
    const { userId, sessionId, setup } = data
    const ref = await readSessionRepo({ userId, sessionId })
    await repositorySetupRepository.saveSuggestionAnswer({ ...ref, setup })
    return readSuggestionState(ref)
}

export const repositorySetupService = {
    getSetup,
    saveSetup,
    getSuggestion,
    answerSuggestion,
}
