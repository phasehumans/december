import { userAppTokenSource } from '../../src/git-remote'

const original = userAppTokenSource.deps

/** the user's own GitHub App install answers with this token for every repository */
export const givenUserAppToken = (token: string) => {
    userAppTokenSource.deps = () => ({
        findInstallationId: async () => '77',
        userOwnsInstallation: async () => true,
        mintToken: async () => token,
    })
}

export const resetUserAppToken = () => {
    userAppTokenSource.deps = original
}
