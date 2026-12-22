import { prisma } from '@december/database'
import {
    createInstallationToken,
    createRepoInstallationToken,
    findRepoInstallationId,
    toPullRequestSettings,
} from '@december/shared'
import {
    GitProviderError,
    getGitProvider,
    gitlabOAuth,
    resolveAccessToken,
} from '@december/shared/git'

import { notifyReconnect } from './inbox-notify'
import { resolveSecretsEncKey } from './llm-source'
import {
    branchToSave,
    githubRunGit,
    needsUserIdentity,
    pickCommitAuthor,
    pickTaskBranch,
    toUserIdentity,
} from './pr-opening'

import type { CommitIdentity } from './pr-opening'
import type { PullRequestSettingsValues } from '@december/shared'
import type { GitProviderName, OAuthApp } from '@december/shared/git'

// The clone url with the token in it, for a repo on the provider's own host. Any other url
// comes back as it is, so a token never goes to a host it does not belong to.
export const withGitToken = (data: {
    repoUrl: string
    token?: string | null
    provider: GitProviderName
}): string => {
    const { repoUrl, token, provider } = data
    if (!token) return repoUrl
    const git = getGitProvider(provider)
    const ref = git.parseRepoUrl(repoUrl)
    return ref ? git.getCloneUrl({ token, repoPath: ref.path }) : repoUrl
}

const gitlabOAuthApp = (): OAuthApp | undefined => {
    const clientId = process.env.GITLAB_CLIENT_ID?.trim()
    const clientSecret = process.env.GITLAB_CLIENT_SECRET?.trim()
    if (!clientId || !clientSecret) return undefined
    const redirectUri =
        process.env.GITLAB_REDIRECT_URI?.trim() ||
        gitlabOAuth.getCallbackUrl(process.env.SERVER_URL || 'http://localhost:4000')
    return { clientId, clientSecret, redirectUri }
}

const connectionSelect = {
    provider: true,
    encryptedAccessToken: true,
    encryptedRefreshToken: true,
    expiresAt: true,
} as const

/**
 * The user's token for the session's git host, or null when there is none (the work then
 * stays on a local branch). GitHub reads User.githubToken as before; GitLab reads the
 * user's GitConnection and refreshes the token when it is about to expire.
 */
export const resolveGitToken = async (data: {
    userId?: string | null
    provider: GitProviderName
    /** owner/name: on GitHub, a token of the user's own App install for this repo comes first */
    repoPath?: string | null
}): Promise<string | null> => {
    const { userId, provider, repoPath } = data
    if (!userId) return null

    if (provider === 'GITHUB') {
        if (repoPath) {
            const appToken = await resolveUserAppToken({ userId, repoPath })
            if (appToken) return appToken
        }
        // the token of the old GitHub sign-in; a database error means no token
        const user = await prisma.user
            .findUnique({ where: { id: userId }, select: { githubToken: true } })
            .catch(() => null)
        return user?.githubToken ?? null
    }

    const where = { userId_provider: { userId, provider } }
    // a database error means no token: the work stays on a local branch
    const connection = await prisma.gitConnection
        .findUnique({ where, select: connectionSelect })
        .catch(() => null)
    const keyHex = resolveSecretsEncKey()
    if (!connection || !keyHex) return null

    try {
        return await resolveAccessToken({
            connection,
            keyHex,
            oauthApp: gitlabOAuthApp(),
            save: async (update) => {
                await prisma.gitConnection.update({ where, data: update })
            },
            reload: () => prisma.gitConnection.findUnique({ where, select: connectionSelect }),
        })
    } catch (error) {
        // the message never holds a token
        console.warn(
            `[GIT] no ${provider.toLowerCase()} token for user ${userId}:`,
            error instanceof Error ? error.message : String(error)
        )
        // the sign-in ran out and could not be renewed: tell the user once (N5)
        if (error instanceof GitProviderError) {
            await notifyReconnect({ userId, provider }).catch((noticeError: unknown) => {
                console.warn('[GIT] reconnect notice failed:', noticeError)
            })
        }
        return null
    }
}

/**
 * The user as a commit author (#637): the name and email the git host gives for the token.
 * When the host does not answer, the saved account (id and user name) gives the no-reply
 * address. null when the account is not known: the commit is December's alone.
 */
export const resolveGitUser = async (data: {
    userId?: string | null
    provider: GitProviderName
    token?: string | null
}): Promise<CommitIdentity | null> => {
    const { userId, provider, token } = data

    if (token) {
        // a network error or a refused token gives null: the saved account below is used
        const hostUser = await getGitProvider(provider).getUser({ token })
        const fromHost = hostUser ? toUserIdentity({ provider, ...hostUser }) : null
        if (fromHost) return fromHost
    }

    if (!userId) return null
    if (provider === 'GITHUB') {
        // a database error means the account is not known
        const user = await prisma.user
            .findUnique({ where: { id: userId }, select: { githubId: true, githubUsername: true } })
            .catch(() => null)
        return toUserIdentity({ provider, id: user?.githubId, login: user?.githubUsername })
    }
    const connection = await prisma.gitConnection
        .findUnique({
            where: { userId_provider: { userId, provider } },
            select: { externalId: true, username: true },
        })
        .catch(() => null)
    return toUserIdentity({ provider, id: connection?.externalId, login: connection?.username })
}

/**
 * A token of the December GitHub App for one repository, or null when the app is not
 * installed on it (or the worker has no app key). Opens the pull request as December.
 */
export const resolveAppRepoToken = async (repoPath: string): Promise<string | null> => {
    const keys = appKeys()
    if (!keys) return null
    return createRepoInstallationToken({ ...keys, repoPath })
}

/** the saved pull request settings of a user; every default when there is no row */
export const loadPullRequestSettings = async (
    userId?: string | null
): Promise<PullRequestSettingsValues> => {
    if (!userId) return toPullRequestSettings(null)
    // a database error means the defaults
    const row = await prisma.pullRequestSettings.findUnique({ where: { userId } }).catch(() => null)
    return toPullRequestSettings(row)
}

/**
 * The branch and the commit author of a new sandbox (#637). The branch is saved on the
 * session the first time, so the session keeps it when the user changes the prefix. A
 * session the GitHub App started has its own branch and author (github-run.ts).
 */
export const resolveSessionGit = async (data: {
    sessionId: string
    userId?: string | null
    provider: GitProviderName
    isGithubRun?: boolean
}): Promise<{ taskBranch: string; author: CommitIdentity; branchIsNew?: boolean }> => {
    const { sessionId, userId, provider, isGithubRun } = data
    if (isGithubRun) return githubRunGit(sessionId)

    const settings = await loadPullRequestSettings(userId)
    // a database error means nothing is saved
    const saved = await prisma.session
        .findUnique({ where: { id: sessionId }, select: { prBranch: true } })
        .catch(() => null)
    const taskBranch = pickTaskBranch({
        sessionId,
        branchPrefix: settings.branchPrefix,
        savedBranch: saved?.prBranch,
    })
    // saved once; a saved name git refuses is replaced (review E2)
    const toSave = saved ? branchToSave({ savedBranch: saved.prBranch, taskBranch }) : null
    let savedNow = false
    if (toSave) {
        savedNow = await prisma.session
            .update({ where: { id: sessionId }, data: { prBranch: toSave } })
            .then(() => true)
            .catch((error: unknown) => {
                console.warn(`[GIT] could not save the branch of session ${sessionId}:`, error)
                return false
            })
    }

    const user = needsUserIdentity(settings.commitAuthor)
        ? await resolveGitUser({
              userId,
              provider,
              token: await resolveGitToken({ userId, provider }),
          })
        : null
    return {
        taskBranch,
        // read before the save above: no earlier start of this session had a branch. When
        // the save failed, an earlier start may have pushed to the same name without saving
        // it, so the start asks the git host (restoreTaskBranch) as for an old branch
        branchIsNew: saved !== null && !saved.prBranch && savedNow,
        author: pickCommitAuthor({ commitAuthor: settings.commitAuthor, user }).author,
    }
}

/** what resolveUserAppToken asks: GitHub and the database, so tests can pass their own */
export interface UserAppTokenDeps {
    findInstallationId: (repoPath: string) => Promise<string | null>
    userOwnsInstallation: (data: { userId: string; installationId: string }) => Promise<boolean>
    mintToken: (data: { installationId: string; repoName: string }) => Promise<string>
}

const appKeys = () => {
    const appId = process.env.GITHUB_APP_ID?.trim()
    const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.trim()
    return appId && privateKey ? { appId, privateKey } : null
}

const defaultUserAppTokenDeps = (): UserAppTokenDeps | null => {
    const keys = appKeys()
    if (!keys) return null
    return {
        findInstallationId: (repoPath) => findRepoInstallationId({ ...keys, repoPath }),
        userOwnsInstallation: async ({ userId, installationId }) =>
            Boolean(
                await prisma.githubAppInstallation.findFirst({
                    where: { installationId, userId },
                    select: { id: true },
                })
            ),
        mintToken: async ({ installationId, repoName }) =>
            (await createInstallationToken({ ...keys, installationId, repositories: [repoName] }))
                .token,
    }
}

/**
 * A December GitHub App token for one repo, for this user only: the install that holds the
 * repo must be one of the user's own (a GithubAppInstallation row), so a session can never
 * read a repo through someone else's install. The token works on that one repo and lasts
 * one hour, so each git step asks for a new one. null when there is no such install, or
 * when GitHub does not answer.
 */
export const resolveUserAppToken = async (data: {
    userId: string
    repoPath: string
    deps?: UserAppTokenDeps | null
}): Promise<string | null> => {
    const { userId, repoPath, deps = defaultUserAppTokenDeps() } = data
    const repoName = repoPath.split('/')[1]
    if (!deps || !repoName) return null
    try {
        const installationId = await deps.findInstallationId(repoPath)
        if (!installationId) return null
        if (!(await deps.userOwnsInstallation({ userId, installationId }))) return null
        return await deps.mintToken({ installationId, repoName })
    } catch (error) {
        // the message never holds a token
        console.warn(
            `[GIT] no app token for ${repoPath}:`,
            error instanceof Error ? error.message : String(error)
        )
        return null
    }
}

/**
 * The envs of one git command that talks to the git host. The token goes in a header for
 * that command only: it is never written to .git/config, so origin stays a plain https url
 * and the agent cannot read the token. Git never waits for a password.
 */
export const gitAuthEnv = (data: {
    token?: string | null
    provider: GitProviderName
}): Record<string, string> => {
    const { token, provider } = data
    if (!token) return { GIT_TERMINAL_PROMPT: '0' }
    const user = provider === 'GITLAB' ? 'oauth2' : 'x-access-token'
    const basic = Buffer.from(`${user}:${token}`).toString('base64')
    return {
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.extraHeader',
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    }
}

/** owner/name of a repo url on the provider's host, or null */
export const toRepoPath = (data: {
    repoUrl?: string | null
    provider: GitProviderName
}): string | null => {
    const { repoUrl, provider } = data
    if (!repoUrl) return null
    return getGitProvider(provider).parseRepoUrl(repoUrl)?.path ?? null
}

/** the clone url of a repo with no token in it: what origin holds in a sandbox (R4) */
export const plainRepoUrl = (data: { provider: GitProviderName; repoPath: string }): string => {
    const { provider, repoPath } = data
    const host = provider === 'GITLAB' ? 'gitlab.com' : 'github.com'
    return `https://${host}/${repoPath}.git`
}
