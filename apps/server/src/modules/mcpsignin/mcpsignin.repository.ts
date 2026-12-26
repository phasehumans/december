import { prisma } from '@december/database'

const findSignIns = (userId: string) =>
    prisma.userMcpSignIn.findMany({
        where: { userId },
        select: { serverUrl: true, account: true, endedAt: true },
    })

const findSecretSignIns = (userId: string, serverUrls: string[]) =>
    prisma.userMcpSignIn.findMany({ where: { userId, serverUrl: { in: serverUrls } } })

/** a new row in place of the old one: a run that still renews the old tokens has the old id */
const replaceSignIn = (data: {
    userId: string
    serverUrl: string
    encryptedSignIn: string
    account: string | null
}) =>
    prisma.$transaction([
        prisma.userMcpSignIn.deleteMany({
            where: { userId: data.userId, serverUrl: data.serverUrl },
        }),
        prisma.userMcpSignIn.create({ data }),
    ])

const deleteSignIns = (ids: string[]) =>
    prisma.userMcpSignIn.deleteMany({ where: { id: { in: ids } } })

const findClient = (authorizationServerUrl: string, redirectUrl: string) =>
    prisma.mcpOAuthClient.findUnique({
        where: { authorizationServerUrl_redirectUrl: { authorizationServerUrl, redirectUrl } },
    })

const saveClient = (data: {
    authorizationServerUrl: string
    redirectUrl: string
    encryptedClient: string
}) => {
    const { authorizationServerUrl, redirectUrl, encryptedClient } = data
    return prisma.mcpOAuthClient.upsert({
        where: { authorizationServerUrl_redirectUrl: { authorizationServerUrl, redirectUrl } },
        create: data,
        update: { encryptedClient, createdAt: new Date() },
    })
}

const deleteClient = (authorizationServerUrl: string, redirectUrl: string) =>
    prisma.mcpOAuthClient.deleteMany({ where: { authorizationServerUrl, redirectUrl } })

export const mcpSignInRepository = {
    findSignIns,
    findSecretSignIns,
    replaceSignIn,
    deleteSignIns,
    findClient,
    saveClient,
    deleteClient,
}
