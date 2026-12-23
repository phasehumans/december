import { GitProviderError, MAX_REPO_LIST_SIZE, gitlabProvider } from '@december/shared/git'

import { AppError } from '../../shared/appError'
import { githubAppService } from '../githubapp/githubapp.service'
import { integrationsService } from '../integration/integration.service'

import { platformRepository } from './platform.repository'

import type {
    ListGithubRepos,
    ListGitlabRepos,
    RepoList,
    ResolveRepoToken,
    ResolveUserGithubToken,
} from './platform.types'

// a token of the user's own GitHub App install (never the install of another account, S2)
const resolveUserGithubToken = async (data: ResolveUserGithubToken): Promise<string> => {
    const { userId, owner, name } = data
    try {
        const token = await githubAppService.getUserInstallationToken({ userId, owner, name })
        if (token) {
            return token
        }
    } catch {
        // Intentionally swallowed: no usable install reads as not connected below
    }

    throw new AppError('GitHub is not connected. Please connect the December GitHub App.', 400)
}

/**
 * The user's own token for a repository on its git host (the github app first on github).
 * It reads what the user's own connection reads, and nothing of another account.
 */
const resolveRepoToken = async (data: ResolveRepoToken): Promise<string> => {
    const { userId, gitProvider, owner, name } = data
    return gitProvider === 'GITLAB'
        ? integrationsService.getGitlabAccessToken({ userId })
        : resolveUserGithubToken({ userId, owner, name })
}

// a git host refused the token: the page shows "Reconnect" (409, so the web client does not
// read it as a signed-out browser). the host's own text stays in the log
const toRepoListError = (error: GitProviderError) => {
    console.error(`[platform] GitLab repository list failed (${error.status}):`, error.message)
    if (error.status === 401) {
        return new AppError('GitLab needs to be connected again', 409)
    }
    return new AppError('GitLab repositories could not load', 502)
}

const getUserGithubRepos = async (data: ListGithubRepos): Promise<RepoList> => {
    const { userId, page: requestedPage, limit: requestedLimit, search } = data

    try {
        const appRepos = await githubAppService.getUserInstallationRepos({
            userId,
            page: requestedPage,
            limit: requestedLimit,
            search,
        })
        if (
            appRepos.repos.length > 0 ||
            appRepos.unavailable.length > 0 ||
            appRepos.partial.length > 0
        ) {
            return {
                ...appRepos,
                truncated: appRepos.repos.length >= MAX_REPO_LIST_SIZE,
            }
        }
    } catch {
        // Intentionally swallowed: the check below says connected or not
    }

    const user = await platformRepository.findUserGithubConnection(userId)

    if (!user) {
        throw new AppError('user not found', 404)
    }

    if (user.githubConnected === false && !user.githubAppInstall) {
        throw new AppError('github is not connected', 400)
    }

    return { repos: [], unavailable: [], partial: [], truncated: false }
}

const getUserGitlabRepos = async (data: ListGitlabRepos): Promise<RepoList> => {
    const { userId, page, limit, search } = data

    let token: string
    try {
        token = await integrationsService.getGitlabAccessToken({ userId })
    } catch (error) {
        // not connected, or the sign-in could not be renewed
        if (error instanceof AppError && error.statusCode === 401) {
            throw new AppError('GitLab needs to be connected again', 409)
        }
        throw error
    }

    try {
        const repos = await gitlabProvider.listRepos({ token, page, limit, search })
        return {
            repos,
            unavailable: [],
            partial: [],
            truncated: repos.length >= MAX_REPO_LIST_SIZE,
        }
    } catch (error) {
        if (error instanceof GitProviderError) {
            throw toRepoListError(error)
        }
        throw error
    }
}

export const platformService = {
    resolveRepoToken,
    getUserGithubRepos,
    getUserGitlabRepos,
}
