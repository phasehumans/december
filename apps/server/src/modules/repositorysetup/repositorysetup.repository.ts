import { prisma } from '@december/database'

import type {
    RepositorySetupFields,
    RepositorySetupRef,
    SaveRepositorySetup,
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
    return prisma.repositorySetup.upsert({
        where: {
            userId_gitProvider_repoFullName: { userId, gitProvider: provider, repoFullName },
        },
        create: { userId, gitProvider: provider, repoFullName, ...setup },
        update: setup,
        select: setupSelect,
    })
}

export const repositorySetupRepository = {
    findSetup,
    saveSetup,
}
