import { githubAppService } from '../../src/modules/githubapp/githubapp.service'

const original = githubAppService.getUserInstallationToken
const tokens = new Map<string, string>()

/** the user's own GitHub App install answers with this token; null takes it away */
export const setUserAppToken = (userId: string, token: string | null) => {
    if (token) tokens.set(userId, token)
    else tokens.delete(userId)
    githubAppService.getUserInstallationToken =
        tokens.size === 0 ? original : async (data) => tokens.get(data.userId) ?? original(data)
}
