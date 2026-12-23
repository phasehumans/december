import { prisma } from '@december/database'

import type {
    RepositorySetupFields,
    RepositorySetupRef,
    SaveRepositorySetup,
    SaveSuggestionAnswer,
    SessionSuggestionRef,
} from './repositorysetup.types'

// only the user's fields: the snapshot columns are the worker's
const setupSelect = {
    commands: true,
    testCommand: true,
    lintCommand: true,
    typecheckCommand: true,
    devCommand: true,
} as const

const findSetup = async (data: RepositorySetupRef): Promise<RepositorySetupFields | null> => {
    const { userId, provider, repoFullName } = data
    return prisma.repositorySetup.findUnique({
        where: {
            userId_gitProvider_repoFullName: { userId, gitProvider: provider, repoFullName },
        },
        select: setupSelect,
    })
}

const saveSetup = async (data: SaveRepositorySetup): Promise<RepositorySetupFields> => {
    const { userId, provider, repoFullName, setup } = data
    const now = new Date()
    const [saved] = await prisma.$transaction([
        prisma.repositorySetup.upsert({
            where: {
                userId_gitProvider_repoFullName: { userId, gitProvider: provider, repoFullName },
            },
            create: {
                userId,
                gitProvider: provider,
                repoFullName,
                suggestionAnsweredAt: now,
                ...setup,
            },
            update: setup,
            select: setupSelect,
        }),
        // the first save is the answer to a suggestion too; a later one keeps the first time
        prisma.repositorySetup.updateMany({
            where: { userId, gitProvider: provider, repoFullName, suggestionAnsweredAt: null },
            data: { suggestionAnsweredAt: now },
        }),
    ])
    return saved
}

/** the repository columns of a session of this user */
const findSessionRepo = async (data: SessionSuggestionRef) => {
    const { userId, sessionId } = data
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: {
            gitProvider: true,
            githubRepoOwner: true,
            githubRepoName: true,
            repoUrl: true,
            githubRepoUrl: true,
        },
    })
}

const findSuggestionState = async (data: RepositorySetupRef) => {
    const { userId, provider, repoFullName } = data
    return prisma.repositorySetup.findUnique({
        where: {
            userId_gitProvider_repoFullName: { userId, gitProvider: provider, repoFullName },
        },
        select: { ...setupSelect, suggestionAnsweredAt: true },
    })
}

/** writes the answer only when there is none yet: an old card never replaces a saved setup */
const saveSuggestionAnswer = async (data: SaveSuggestionAnswer): Promise<void> => {
    const { userId, provider, repoFullName, setup } = data
    const ref = { userId, gitProvider: provider, repoFullName }
    await prisma.$transaction([
        // the row can be there with no setup: a kept image makes one
        prisma.repositorySetup.upsert({
            where: { userId_gitProvider_repoFullName: ref },
            create: ref,
            update: {},
            select: { id: true },
        }),
        prisma.repositorySetup.updateMany({
            where: { ...ref, suggestionAnsweredAt: null },
            data: { suggestionAnsweredAt: new Date(), ...setup },
        }),
    ])
}

export const repositorySetupRepository = {
    findSetup,
    saveSetup,
    findSessionRepo,
    findSuggestionState,
    saveSuggestionAnswer,
}
