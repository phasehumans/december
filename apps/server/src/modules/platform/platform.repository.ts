import { prisma } from '@december/database'

async function findUserGithubConnection(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: {
            githubConnected: true,
            githubAppInstall: true,
        },
    })
}

export const platformRepository = {
    findUserGithubConnection,
}
