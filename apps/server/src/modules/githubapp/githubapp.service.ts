import crypto from 'crypto'

import { toPullRequestSettings } from '@december/shared'
import { MAX_REPO_LIST_PAGES, MAX_REPO_LIST_SIZE } from '@december/shared/git'
import { enqueueJob } from '@december/shared/queue'

import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { appCache } from '../../shared/cache'
import { claimOnce, withClaim } from '../../shared/claim-once'
import { isRunMarked } from '../../shared/run-mark'
import { appUrl, billingUrl } from '../../shared/urls'
import { notificationService } from '../notification/notification.service'
import { sessionService } from '../session/session.service'
import { maskEmail } from '../team/team.utils'

import { githubAppRepository } from './githubapp.repository'
import {
    buildGithubFollowUpPrompt,
    buildGithubRunPrompt,
    MAX_AUTHORITY_PAGES,
    canClaimInstallation,
    canPushToAll,
    canPushWithRole,
    createCommentReaction,
    createIssueComment,
    createReviewCommentReaction,
    extractBotMention,
    generateAppJwt,
    getInstallationDetails,
    getPullRequest,
    getRepoPermission,
    isAuthorizedGithubSender,
    isDecemberBotLogin,
    listFailedCheckRuns,
    listReviewComments,
    minRunStartBalanceInCents,
    parseBotCommand,
    pickRunnableOwnKey,
    sessionLink,
    shouldAutoReview,
    toGithubRunTitle,
    toInboxPreview,
    toLinkOutcome,
} from './githubapp.utils'

import type {
    PullRequestStateEvent,
    ClaimInstallation,
    ClaimInstallationResult,
    FindInstallationOwner,
    GetInstallHolder,
    HasInstallAuthority,
    InstallHolder,
    InstallInUse,
    IsInstallationGone,
    RenameInstallationAccount,
    ListUserInstalls,
    FindPullRequestOwner,
    GetInstallationAccessToken,
    GetUserInstallationRepos,
    GetUserInstallationStatus,
    GetUserInstallationToken,
    GithubInstallationRepo,
    GithubUserInstallation,
    GithubUserInstallations,
    HandleCheckSuite,
    HandleGithubEventResult,
    ContinueGithubRun,
    HandleIssueComment,
    HandlePullRequestEvent,
    HandlePullRequestReview,
    HandleReviewComment,
    IsTrustedSender,
    RefuseStranger,
    InstallationAccess,
    InstallationRepoList,
    InstallationStatusResponse,
    LinkUserInstallations,
    LinkUserInstallationsResult,
    NotifyGithubActivity,
    ProcessInstallation,
    ProcessUninstallation,
    NotifyInstallationLost,
    ResolveRunModel,
    RunModelChoice,
    StartGithubRun,
    StartGithubRunResult,
    VerifyInstallationAccess,
    VerifySignature,
} from './githubapp.types'
import type { FailedCheckRun, GithubRun, PullRequestInfo } from '@december/shared'
import type { JobSecretScope } from '@december/shared/secret-scope'

// the profile and /setting/me answers are cached for 5 minutes: without this, a page
// opened right after the install still says GitHub is not connected
const clearSettingCache = async (userId: string | null | undefined) => {
    if (!userId) return
    await Promise.all([
        appCache.del(appCache.key('setting', 'me', userId)),
        appCache.del(appCache.key('setting', 'profile', userId)),
    ])
}

const processInstallation = async (data: ProcessInstallation) => {
    const { installationId, userId, accountLogin, accountType, targetType, permissions } = data
    const installation = await githubAppRepository.upsertInstallation({
        installationId,
        userId,
        accountLogin,
        accountType,
        targetType,
        permissions,
    })
    await clearSettingCache(installation.userId)
    return installation
}

const GITHUB_API_HEADERS = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'December-App',
}

// swaps a github user authorization code (from an install with user authorization, or
// from Connect GitHub's sign-in) for a user token, and asks github for that user's id and
// the installs of this app the user can see. null on any failure
const fetchUserInstallations = async (code: string): Promise<GithubUserInstallations> => {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        console.warn('[githubapp] cannot check a github code: GITHUB_CLIENT_ID/SECRET are not set')
        return null
    }

    try {
        const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: env.GITHUB_CLIENT_ID,
                client_secret: env.GITHUB_CLIENT_SECRET,
                code,
            }),
            signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
        })
        const tokenData = (await tokenResponse.json()) as { access_token?: string }
        const token = tokenData.access_token
        if (!token) return null

        const auth = { ...GITHUB_API_HEADERS, Authorization: `Bearer ${token}` }
        const userResponse = await fetch('https://api.github.com/user', {
            headers: auth,
            signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
        })
        const githubUser = userResponse.ok ? ((await userResponse.json()) as { id?: number }) : {}
        const githubId = githubUser.id != null ? String(githubUser.id) : null

        const installations: GithubUserInstallation[] = []
        for (let page = 1; page <= MAX_REPO_LIST_PAGES; page++) {
            const response = await fetch(
                `https://api.github.com/user/installations?per_page=100&page=${page}`,
                { headers: auth, signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS) }
            )
            if (!response.ok) break
            const json = (await response.json()) as { installations?: GithubUserInstallation[] }
            const pageItems = json.installations ?? []
            installations.push(...pageItems)
            if (pageItems.length < 100) break
        }
        return { githubId, installations, token }
    } catch (error) {
        console.error(
            '[githubapp] github code check failed:',
            error instanceof Error ? error.message : error
        )
        return null
    }
}

// one GitHub call with the user token of a sign-in; null when GitHub does not answer with 200
const githubUserGet = async <T>(token: string, path: string): Promise<T | null> => {
    const response = await fetch(`https://api.github.com${path}`, {
        headers: { ...GITHUB_API_HEADERS, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
    })
    return response.ok ? ((await response.json()) as T) : null
}

/**
 * S3: github lists an install for every user who can reach one repository of it (a member
 * of the organisation, an outside collaborator). A link gives December every repository of
 * the install, so the user must hold it:
 * - the install is on the user's own github account, or
 * - the user is an owner of the organisation, or
 * - the user can push to each repository of the install.
 * Any failure is "no".
 */
const hasInstallAuthority = async (data: HasInstallAuthority): Promise<boolean> => {
    const { token, githubId, installation } = data
    const installationId = String(installation.id)
    const account = installation.account
    const accountType = account?.type || installation.target_type

    try {
        if (accountType === 'User' && githubId && account?.id != null) {
            if (String(account.id) === githubId) return true
        }

        if (accountType === 'Organization' && account?.login) {
            const membership = await githubUserGet<{ role?: string; state?: string }>(
                token,
                `/user/memberships/orgs/${encodeURIComponent(account.login)}`
            )
            if (membership?.role === 'admin' && membership.state === 'active') return true
        }

        // the repositories of the install the user can reach, with the user's own rights
        const repositories: Array<{ permissions?: { push?: boolean } | null }> = []
        let userTotal: number | null = null
        for (let page = 1; page <= MAX_AUTHORITY_PAGES; page++) {
            const json = await githubUserGet<{
                total_count?: number
                repositories?: Array<{ permissions?: { push?: boolean } | null }>
            }>(
                token,
                `/user/installations/${encodeURIComponent(installationId)}/repositories?per_page=100&page=${page}`
            )
            if (!json) return false
            userTotal = typeof json.total_count === 'number' ? json.total_count : null
            const pageItems = json.repositories ?? []
            repositories.push(...pageItems)
            if (pageItems.length < 100) break
        }

        // what the install itself holds
        const { token: installToken } = await getInstallationAccessToken({ installationId })
        const own = await githubUserGet<{ total_count?: number }>(
            installToken,
            '/installation/repositories?per_page=1'
        )
        const installTotal = typeof own?.total_count === 'number' ? own.total_count : null

        return canPushToAll({ userTotal, installTotal, repositories })
    } catch (error) {
        console.error(
            `[githubapp] could not check who holds installation ${installationId}:`,
            error instanceof Error ? error.message : error
        )
        return false
    }
}

// V1: the code github sends with an install (the app asks the user to authorize it during the
// install). Only an install github lists for that user, and that the user holds (S3), counts
// as proof. Any failure is "no proof"
const verifyInstallationAccess = async (
    data: VerifyInstallationAccess
): Promise<InstallationAccess> => {
    const { code, installationId } = data
    const seen = await fetchUserInstallations(code)
    if (!seen) return { hasAccess: false, isListed: false, githubId: null }
    const installation = seen.installations.find((item) => String(item.id) === installationId)
    if (!installation) return { hasAccess: false, isListed: false, githubId: seen.githubId }
    const hasAccess = await hasInstallAuthority({
        token: seen.token,
        githubId: seen.githubId,
        installation,
    })
    return { hasAccess, isListed: true, githubId: seen.githubId }
}

// Connect GitHub: after a github sign-in, links every install the user holds on github (S3)
// that no live december account holds. An app that is already installed is linked here,
// because github's Configure page never sends the user back to us.
// An install of another account stops the connect only when it is on the user's own github
// account. An organisation a teammate connected does not: the user can still install
// December on their own account, so they go on to the install page
const linkUserInstallations = async (
    data: LinkUserInstallations
): Promise<LinkUserInstallationsResult> => {
    const { userId, code } = data

    const user = await githubAppRepository.findUserGithubId(userId)
    if (!user || user.isDeleted) {
        return { outcome: 'unverified', linkedCount: 0, noAuthorityIds: [], inUse: null }
    }

    const seen = await fetchUserInstallations(code)
    if (!seen) return { outcome: 'unverified', linkedCount: 0, noAuthorityIds: [], inUse: null }

    // the proven github id lets the webhook link this user's next installs by itself
    if (seen.githubId && !user.githubId) {
        await githubAppRepository.saveUserGithubId({ userId, githubId: seen.githubId })
    }

    let linked = 0
    let alreadyOwned = 0
    let inUse: InstallInUse | null = null
    const noAuthorityIds: string[] = []
    for (const item of seen.installations) {
        const installationId = String(item.id)
        const existing = await githubAppRepository.findByInstallationId(installationId)
        const owner = existing?.userId && existing.userId !== 'system' ? existing.userId : null
        if (owner === userId) {
            alreadyOwned++
            continue
        }
        if (owner) {
            // a deleted account owns nothing: its install is free to link
            const ownerUser = await githubAppRepository.findUserGithubId(owner)
            if (ownerUser && !ownerUser.isDeleted) {
                console.warn(
                    `[githubapp] connect: installation ${installationId} stays with user ${owner}, not ${userId}`
                )
                const isOwnAccount =
                    seen.githubId !== null &&
                    item.account?.id != null &&
                    String(item.account.id) === seen.githubId
                if (isOwnAccount) {
                    inUse = { installationId, holderEmail: maskEmail(ownerUser.email) }
                }
                continue
            }
        }

        // listed is not enough: the user must hold the install (S3)
        const holdsIt = await hasInstallAuthority({
            token: seen.token,
            githubId: seen.githubId,
            installation: item,
        })
        if (!holdsIt) {
            console.warn(
                `[githubapp] connect: user ${userId} does not hold installation ${installationId}`
            )
            noAuthorityIds.push(installationId)
            continue
        }

        await githubAppRepository.upsertInstallation({
            installationId,
            userId,
            ...(item.account?.login ? { accountLogin: item.account.login } : {}),
            ...(item.account?.type ? { accountType: item.account.type } : {}),
            ...(item.target_type ? { targetType: item.target_type } : {}),
            ...(item.permissions ? { permissions: item.permissions } : {}),
        })
        linked++
    }

    if (linked > 0) await clearSettingCache(userId)

    return {
        outcome: toLinkOutcome({ linked, alreadyOwned, inUse: inUse ? 1 : 0 }),
        linkedCount: linked,
        noAuthorityIds,
        inUse,
    }
}

/** who holds an install now. A deleted account holds nothing */
const getInstallHolder = async (data: GetInstallHolder): Promise<InstallHolder> => {
    const { userId, installationId } = data
    const row = await githubAppRepository.findByInstallationId(installationId)
    const owner = row?.userId && row.userId !== 'system' ? row.userId : null
    if (!owner) return 'none'
    if (owner === userId) return 'mine'
    const ownerUser = await githubAppRepository.findUserGithubId(owner)
    return ownerUser && !ownerUser.isDeleted ? 'other' : 'none'
}

const claimInstallation = async (data: ClaimInstallation): Promise<ClaimInstallationResult> => {
    const { installationId, userId, code } = data

    const user = await githubAppRepository.findUserGithubId(userId)
    if (!user || user.isDeleted) {
        return { linked: false, reason: 'unverified' }
    }

    const existing = await githubAppRepository.findByInstallationId(installationId)
    let existingOwner = existing?.userId && existing.userId !== 'system' ? existing.userId : null
    // a deleted account owns nothing: the install is free to claim, with the same proof
    if (existingOwner && existingOwner !== userId) {
        const owner = await githubAppRepository.findUserGithubId(existingOwner)
        if (!owner || owner.isDeleted) existingOwner = null
    }

    // only ask github when the database alone cannot decide
    const details = existingOwner ? null : await getInstallationDetails(installationId)
    const access =
        !existingOwner && code ? await verifyInstallationAccess({ code, installationId }) : null

    const decision = canClaimInstallation({
        existingUserId: existingOwner,
        userId,
        userGithubId: user.githubId,
        details,
        userHasAccess: access?.hasAccess,
        userIsListed: access?.isListed,
    })

    if (!decision.linked) {
        console.warn(
            `[githubapp] refused to link installation ${installationId} to user ${userId}: ${decision.reason}`
        )
        return decision
    }

    // the proven github id lets the webhook link this user's next installs by itself
    if (access?.hasAccess && access.githubId && !user.githubId) {
        await githubAppRepository.saveUserGithubId({ userId, githubId: access.githubId })
    }

    await githubAppRepository.upsertInstallation({
        installationId,
        userId,
        ...(details?.account?.login ? { accountLogin: details.account.login } : {}),
        ...(details?.account?.type ? { accountType: details.account.type } : {}),
        ...(details?.target_type ? { targetType: details.target_type } : {}),
        ...(details?.permissions ? { permissions: details.permissions } : {}),
    })
    await clearSettingCache(userId)

    return decision
}

// Webhook installs: find the December user by github id only. Usernames can be
// renamed and taken by someone else, so they never decide who owns access.
/** the GitHub App installs linked to a user, newest first */
const listUserInstalls = async (data: ListUserInstalls) => {
    const { userId } = data
    const rows = await githubAppRepository.findAllByUserId(userId)
    return rows.map((row) => ({
        installationId: row.installationId,
        accountType: row.accountType,
        accountLogin: row.accountLogin,
    }))
}

const findInstallationOwner = async (data: FindInstallationOwner): Promise<string | null> => {
    const { accountId, accountType, senderId } = data

    if (accountType === 'User' && accountId) {
        const owner = await githubAppRepository.findUserIdByGithubId(accountId)
        if (owner) return owner
    }

    // B3: an install an owner approved for a member stays unlinked when the owner has no
    // December account. The member links it by connecting GitHub, which checks that the
    // member may use it (S3); the requester alone does not prove that
    if (senderId) return githubAppRepository.findUserIdByGithubId(senderId)
    return null
}

/** B4: the account of an install got a new name on github */
const renameInstallationAccount = async (data: RenameInstallationAccount) => {
    const { installationId, accountLogin } = data
    const updated = await githubAppRepository.updateAccountLogin({ installationId, accountLogin })
    return updated > 0
}

/**
 * B8: true only when github says the install is gone (404). A removed install whose
 * webhook never came is taken away here too. Unknown (github down) is "not gone".
 */
const isInstallationGone = async (data: IsInstallationGone): Promise<boolean> => {
    const { installationId } = data
    try {
        const response = await fetch(
            `https://api.github.com/app/installations/${encodeURIComponent(installationId)}`,
            {
                headers: { ...GITHUB_API_HEADERS, Authorization: `Bearer ${generateAppJwt()}` },
                signal: AbortSignal.timeout(env.GITHUB_INSTALLATION_TIMEOUT_MS),
            }
        )
        if (response.status !== 404) return false
        await processUninstallation({ installationId })
        return true
    } catch (error) {
        console.warn(
            `[githubapp] could not ask github for installation ${installationId}:`,
            error instanceof Error ? error.message : error
        )
        return false
    }
}

/**
 * N4: the app was removed from (or suspended on) a GitHub account. December's runs on its
 * repositories fail until it is back, so the owner gets a warning in the inbox. Never
 * blocks the webhook.
 */
const notifyInstallationLost = async (data: NotifyInstallationLost) => {
    const { installationId, reason } = data
    try {
        const installation = await githubAppRepository.findByInstallationId(installationId)
        if (!installation?.userId) return false
        const account = installation.accountLogin ? ` from ${installation.accountLogin}` : ''
        await notificationService.sendNotificationToUser({
            userId: installation.userId,
            title: reason === 'suspended' ? 'GitHub App suspended' : 'GitHub App removed',
            message: `The December app was ${reason}${account}. Runs on those repositories will fail until you install it again.`,
            type: 'WARNING',
            link: '/settings/connections',
        })
        return true
    } catch (error) {
        console.error('[GitHubApp] installation notice failed:', error)
        return false
    }
}

const processUninstallation = async (data: ProcessUninstallation) => {
    const { installationId } = data
    // before the row goes: it holds the owner
    await notifyInstallationLost({ installationId, reason: 'removed' })
    const deleted = await githubAppRepository.deleteInstallation(installationId)
    await clearSettingCache(deleted?.userId)
    return deleted
}

const verifySignature = (data: VerifySignature): boolean => {
    const { payload, signature } = data
    const secret = env.GITHUB_APP_WEBHOOK_SECRET || (env.NODE_ENV !== 'production' ? 'secret' : '')
    if (!secret) {
        return false
    }
    const hmac = crypto.createHmac('sha256', secret)
    hmac.update(payload)
    const expected = `sha256=${hmac.digest('hex')}`
    if (signature.length !== expected.length) {
        return false
    }
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
}

const getInstallationAccessToken = async (
    data: GetInstallationAccessToken
): Promise<{ token: string; expiresAt: string }> => {
    const { installationId } = data
    const appJwt = generateAppJwt()

    const response = await fetch(
        `https://api.github.com/app/installations/${installationId}/access_tokens`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${appJwt}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'December-App',
            },
            // B5: a slow github does not hold the request
            signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new AppError(
            `Failed to create installation access token: ${errorText}`,
            response.status
        )
    }

    const json = (await response.json()) as any
    return {
        token: json.token,
        expiresAt: json.expires_at,
    }
}

/**
 * A token of one of the user's own installs (S2): never the install of another account, even
 * when it has the owner name that was asked for.
 * - the user's install on that owner, by the saved account name
 * - with several installs and no name match (the account got a new name on github, B4):
 *   github says which install holds the repository; it counts only when it is the user's
 * - else the user's newest install: it still reads public repositories
 */
const getUserInstallationToken = async (data: GetUserInstallationToken): Promise<string> => {
    const { userId, owner, name } = data
    const installations = await githubAppRepository.findAllByUserId(userId)
    const newest = installations[0]
    if (!newest) {
        throw new AppError('GitHub App is not installed for this account', 400)
    }

    const wanted = owner?.toLowerCase()
    let installation = wanted
        ? installations.find((row) => row.accountLogin?.toLowerCase() === wanted)
        : undefined

    if (!installation && owner && name && installations.length > 1) {
        const holder = await findRepoInstallation({ owner, name })
        installation = holder
            ? installations.find((row) => row.installationId === holder.installationId)
            : undefined
        // keep the new account name, so the next call needs no question to github
        if (installation && holder?.accountLogin) {
            await githubAppRepository.updateAccountLogin({
                installationId: installation.installationId,
                accountLogin: holder.accountLogin,
            })
        }
    }

    const { token } = await getInstallationAccessToken({
        installationId: (installation ?? newest).installationId,
    })
    return token
}

// the install that holds one repository, asked as the app; null when github has none or
// does not answer
const findRepoInstallation = async (data: {
    owner: string
    name: string
}): Promise<{ installationId: string; accountLogin: string | null } | null> => {
    const { owner, name } = data
    try {
        const response = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/installation`,
            {
                headers: { ...GITHUB_API_HEADERS, Authorization: `Bearer ${generateAppJwt()}` },
                signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
            }
        )
        if (!response.ok) return null
        const json = (await response.json()) as {
            id?: number | string
            account?: { login?: string } | null
        }
        if (json.id == null) return null
        return { installationId: String(json.id), accountLogin: json.account?.login ?? null }
    } catch (error) {
        console.warn(
            `[githubapp] could not find the install of ${owner}/${name}:`,
            error instanceof Error ? error.message : error
        )
        return null
    }
}

const getUserInstallationRepos = async (
    data: GetUserInstallationRepos
): Promise<InstallationRepoList> => {
    const { userId, page: requestedPage, limit: requestedLimit, search } = data
    let installations = await githubAppRepository.findAllByUserId(userId)

    if (!installations || installations.length === 0) {
        const single = await githubAppRepository.findByUserId(userId)
        if (single) {
            installations = [single]
        } else {
            return { repos: [], unavailable: [], partial: [] }
        }
    }

    const allRepos: GithubInstallationRepo[] = []
    const seenRepoIds = new Set<number>()
    // installs that could not be read (removed or suspended on github): the page names them
    const unavailable: string[] = []
    // installs whose list stopped part way (B5): github failed on a later page
    const partial: string[] = []
    const query = search?.toLowerCase()

    for (const installation of installations) {
        const label = installation.accountLogin || `install ${installation.installationId}`
        let token: string
        try {
            token = (
                await getInstallationAccessToken({ installationId: installation.installationId })
            ).token
        } catch {
            // the install token could not be made: the install is gone or suspended
            unavailable.push(label)
            continue
        }

        const firstPage = requestedPage || 1
        let page = firstPage
        const perPage = requestedLimit ? Math.min(requestedLimit, 100) : 100

        for (;;) {
            // a page github refuses, or that does not come in time, reads as failed
            const repositories = await fetch(
                `https://api.github.com/installation/repositories?per_page=${perPage}&page=${page}`,
                {
                    method: 'GET',
                    headers: { ...GITHUB_API_HEADERS, Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(env.GITHUB_API_TIMEOUT_MS),
                }
            )
                .then(async (response) =>
                    response.ok ? (((await response.json()) as any).repositories ?? []) : null
                )
                .catch(() => null)

            if (!repositories) {
                // nothing of this install loaded, or only its first pages
                if (page === firstPage) unavailable.push(label)
                else partial.push(label)
                break
            }

            for (const repo of repositories) {
                if (
                    query &&
                    !repo.name?.toLowerCase().includes(query) &&
                    !repo.full_name?.toLowerCase().includes(query)
                ) {
                    continue
                }

                if (!seenRepoIds.has(repo.id)) {
                    seenRepoIds.add(repo.id)
                    allRepos.push({
                        id: repo.id,
                        name: repo.name,
                        fullName: repo.full_name,
                        private: repo.private,
                        defaultBranch: repo.default_branch,
                        updatedAt: repo.updated_at,
                        htmlUrl: repo.html_url,
                        cloneUrl: repo.clone_url,
                        language: repo.language ?? null,
                        description: repo.description ?? null,
                        owner: {
                            login: repo.owner?.login,
                            avatarUrl: repo.owner?.avatar_url,
                        },
                        provider: 'GITHUB',
                    })
                }
            }

            // one page when one was asked for, else every page up to the cap (B1, V6)
            if (repositories.length < perPage || requestedPage !== undefined) break
            if (page - firstPage + 1 >= MAX_REPO_LIST_PAGES) break
            if (allRepos.length >= MAX_REPO_LIST_SIZE) break
            page++
        }
        if (allRepos.length >= MAX_REPO_LIST_SIZE) break
    }

    return { repos: allRepos.slice(0, MAX_REPO_LIST_SIZE), unavailable, partial }
}

const getUserInstallationStatus = async (
    data: GetUserInstallationStatus
): Promise<InstallationStatusResponse> => {
    const { userId } = data
    const installation = await githubAppRepository.findByUserId(userId)

    if (!installation) {
        return {
            installed: false,
            installationId: null,
            accountLogin: null,
            accountType: null,
            targetType: null,
        }
    }

    return {
        installed: true,
        installationId: installation.installationId,
        accountLogin: installation.accountLogin,
        accountType: installation.accountType,
        targetType: installation.targetType,
    }
}

// the model a github run uses: December credits. when the installer has no credits left and
// a saved key can run, the run uses that key (the one used last first) with its default
// model. with neither, the run starts on credits and the session start says "add credits".
const resolveRunModel = async (data: ResolveRunModel): Promise<RunModelChoice> => {
    const { userId, creditBalance } = data
    if (creditBalance >= minRunStartBalanceInCents()) {
        return { billingSource: 'CREDITS' }
    }
    const key = pickRunnableOwnKey(await githubAppRepository.findOwnKeys(userId))
    if (!key) return { billingSource: 'CREDITS' }
    return { billingSource: 'OWN_KEY', provider: key.provider, model: key.model }
}

const replyOnGithub = async (data: { token: string; run: GithubRun; body: string }) => {
    const { token, run, body } = data
    try {
        await createIssueComment({
            token,
            owner: run.repoOwner,
            repo: run.repoName,
            issueNumber: run.number,
            body,
        })
    } catch (err) {
        console.error('[GitHubApp Service] could not post a reply on GitHub:', err)
    }
}

// the code of a pull request from a fork, or the text of an issue by someone outside the
// repository, is not trusted: it can tell the agent to print the environment. such a run gets
// no secrets. otherwise the worker reads the "all repositories" secrets plus the ones of this
// run's repository (K1-A: the job holds no values)
const toSecretScope = (run: GithubRun): JobSecretScope =>
    run.fromFork || run.noSecrets ? { none: true } : { repoFullName: run.repoFullName }

/**
 * Whether a person may start runs. The role in the webhook first; when it says CONTRIBUTOR
 * or NONE, GitHub is asked whether they can push, since a private member of an organisation
 * can show up with no role (R3).
 */
const isTrustedSender = async (data: IsTrustedSender): Promise<boolean> => {
    const { token, repoOwner, repoName, login, association } = data
    if (isAuthorizedGithubSender(association)) return true
    if (!login) return false
    try {
        const role = await getRepoPermission({
            token,
            owner: repoOwner,
            repo: repoName,
            username: login,
        })
        return canPushWithRole(role)
    } catch (err) {
        console.warn('[GitHubApp Service] could not read the role of a GitHub user:', err)
        return false
    }
}

const REFUSAL_SECONDS = 30 * 24 * 60 * 60

/**
 * A mention by someone outside the repository (R2): one reply on an issue or pull request
 * says why nothing happens. Later mentions there only get a thumbs down, so nobody can make
 * December post comment after comment.
 */
const refuseStranger = async (data: RefuseStranger) => {
    const { token, run, login, comment } = data
    const key = `github-refused:${run.repoFullName.toLowerCase()}#${run.number}`
    if (await claimOnce(key, REFUSAL_SECONDS)) {
        await replyOnGithub({
            token,
            run,
            body: `@${login} December only runs tasks that repository collaborators ask for.`,
        })
        return
    }
    if (!comment) return
    const reaction = {
        token,
        owner: run.repoOwner,
        repo: run.repoName,
        commentId: comment.id,
        reaction: '-1',
    }
    try {
        if (comment.kind === 'review') await createReviewCommentReaction(reaction)
        else await createCommentReaction(reaction)
    } catch {
        // Intentionally swallowed: the reaction is only an answer to a stranger
    }
}

/**
 * Runs the start of a github run. A failure that is not our own message (the database, the
 * queue) still gets a reply on GitHub, so a person never sees only the eyes reaction (B4).
 */
const guardRun = async (
    data: StartGithubRun,
    fn: () => Promise<StartGithubRunResult>
): Promise<StartGithubRunResult> => {
    const { token, run, announce } = data
    try {
        return await fn()
    } catch (err) {
        console.error('[GitHubApp Service] could not start a github run:', err)
        if (announce) {
            const message =
                err instanceof AppError
                    ? err.message
                    : 'December could not start this run. Try again in a minute.'
            await replyOnGithub({ token, run, body: message })
        }
        return { started: false, reason: 'start_error' }
    }
}

/**
 * Starts one github run as a normal cloud session for the installer: the session pays from
 * their wallet (or own key), shows in their recent list, and the worker does the GitHub part
 * (push, pull request, review, reply) when the agent ends.
 */
const startGithubRun = async (data: StartGithubRun): Promise<StartGithubRunResult> => {
    const { token, userId, run, body, instruction, context, announce } = data

    const owner = await githubAppRepository.findRunOwner(userId)
    if (!owner) return { started: false, reason: 'no_owner' }

    const choice = await resolveRunModel({ userId, creditBalance: owner.creditBalance })

    const prompt = buildGithubRunPrompt({ run, body, instruction, context })
    // review runs start on the base branch; the worker checks out the pull request head
    const branch = run.mode === 'change' ? run.headRef : run.baseRef

    let session: { id: string }
    try {
        session = await sessionService.createSession({
            userId,
            title: toGithubRunTitle(run),
            prompt,
            repoUrl: `https://github.com/${run.repoFullName}`,
            branch,
            issueNumber: run.number,
            billingSource: choice.billingSource,
            provider: choice.provider,
            model: choice.model,
        })
    } catch (err) {
        // our own errors (no balance, too many running sessions, a bad key) are meant for people
        if (err instanceof AppError) {
            const billing = billingUrl()
            const message =
                err.statusCode === 402 ? `${err.message} Add credits: ${billing}` : err.message
            if (announce) await replyOnGithub({ token, run, body: message })
            return { started: false, reason: `session_${err.statusCode}` }
        }
        throw err
    }

    await githubAppRepository.setSessionGithubRun(session.id, { ...run })

    const secretScope = toSecretScope(run)

    // one run for a session: the run of this new session claims it like any other run
    const runId = await sessionService.claimSessionRun({ sessionId: session.id })
    if (!runId) {
        if (announce) {
            await replyOnGithub({
                token,
                run,
                body: `December could not start this run. Try again in a minute. [Session](${sessionLink(session.id)})`,
            })
        }
        return { started: false, reason: 'session_busy', sessionId: session.id }
    }
    try {
        await enqueueJob('run_agent', {
            sessionId: session.id,
            projectId: session.id,
            userId,
            runId,
            prompt,
            secretScope,
            model: choice.model,
            provider: choice.provider,
            billingSource: choice.billingSource,
        })
    } catch (err) {
        // no run was queued: the session is free again
        await sessionService.releaseRun({ sessionId: session.id, runId })
        throw err
    }

    if (announce) {
        const what = run.mode === 'review' ? 'Reviewing' : 'On it'
        await replyOnGithub({
            token,
            run,
            body: `${what}. Follow the session: ${sessionLink(session.id)}`,
        })
    }

    return { started: true, sessionId: session.id }
}

// a new request continues the session of its issue or pull request for this long
const CONTINUE_WITHIN_MS = 30 * 24 * 60 * 60 * 1000

/**
 * The session a new request on an issue or pull request goes on in (B1, B2): the newest one
 * of the same kind that is not archived. An issue whose pull request was merged or closed
 * starts again. Reviews never go on: each one reads the code as it is.
 */
const findContinuableSession = async (data: { userId: string; run: GithubRun }) => {
    const { userId, run } = data
    if (run.mode === 'review') return null
    const sessions = await githubAppRepository.findGithubRuns({
        userId,
        repoFullName: run.repoFullName,
        number: run.number,
        since: new Date(Date.now() - CONTINUE_WITHIN_MS),
    })
    const latest = sessions.find((s) => {
        const previous = s.githubRun as GithubRun | null
        return previous?.mode === run.mode && !s.isArchived
    })
    if (!latest) return null
    const previous = latest.githubRun as unknown as GithubRun
    if (
        run.mode === 'issue' &&
        latest.prNumber &&
        !['open', 'draft'].includes(latest.prState ?? '')
    ) {
        return null
    }
    if (
        run.mode === 'change' &&
        previous.headRef &&
        run.headRef &&
        previous.headRef !== run.headRef
    ) {
        return null
    }
    return { id: latest.id, githubRun: previous }
}

/**
 * A new request in the session of its issue or pull request. A running agent gets it as a
 * message at its next turn, and pushes it with the rest. A session that waits gets a run of
 * its own: same branch, same pull request, the conversation so far.
 */
const continueGithubRun = async (data: ContinueGithubRun): Promise<StartGithubRunResult> => {
    const { token, userId, session, run, instruction, context, announce } = data

    const githubRun: GithubRun = {
        ...session.githubRun,
        requestedBy: run.requestedBy,
        ...(run.trigger ? { trigger: run.trigger } : {}),
        ...(run.headSha ? { headSha: run.headSha } : {}),
        ...(session.githubRun.noSecrets || run.noSecrets ? { noSecrets: true } : {}),
    }
    await githubAppRepository.setSessionGithubRun(session.id, { ...githubRun })

    const prompt = buildGithubFollowUpPrompt({ run: githubRun, instruction, context })
    const userMessageSequence = await sessionService.recordUserPrompt({
        userId,
        sessionId: session.id,
        prompt,
    })
    const delivery = await sessionService.deliverSteering({
        sessionId: session.id,
        message: { prompt, ...(userMessageSequence ? { userMessageSequence } : {}) },
    })

    if (delivery.delivery === 'steered') {
        if (announce) {
            await replyOnGithub({
                token,
                run: githubRun,
                body: `Added to the running session: ${sessionLink(session.id)}`,
            })
        }
        return { started: true, reason: 'joined', sessionId: session.id }
    }

    const runId = delivery.runId
    const owner = await githubAppRepository.findRunOwner(userId)
    if (!owner || !runId) {
        if (runId) await sessionService.releaseRun({ sessionId: session.id, runId })
        return { started: false, reason: 'no_owner' }
    }
    const choice = await resolveRunModel({ userId, creditBalance: owner.creditBalance })
    if (choice.billingSource === 'CREDITS' && owner.creditBalance < minRunStartBalanceInCents()) {
        await sessionService.releaseRun({ sessionId: session.id, runId })
        if (announce) {
            await replyOnGithub({
                token,
                run: githubRun,
                body: `Insufficient wallet credits. Add credits: ${billingUrl()}`,
            })
        }
        return { started: false, reason: 'session_402', sessionId: session.id }
    }

    try {
        await enqueueJob('run_agent', {
            sessionId: session.id,
            projectId: session.id,
            userId,
            runId,
            prompt,
            secretScope: toSecretScope(githubRun),
            model: choice.model,
            provider: choice.provider,
            billingSource: choice.billingSource,
            ...(userMessageSequence ? { userMessageSequence } : {}),
        })
    } catch (err) {
        await sessionService.releaseRun({ sessionId: session.id, runId })
        throw err
    }

    if (announce) {
        await replyOnGithub({
            token,
            run: githubRun,
            body: `On it. Follow the session: ${sessionLink(session.id)}`,
        })
    }
    return { started: true, sessionId: session.id }
}

/**
 * A task on an issue or pull request: one at a time for each (B1). Webhooks for one issue
 * or pull request wait for each other, so the comments of one review all go into the
 * session the first one starts.
 */
const runGithubTask = async (data: StartGithubRun): Promise<StartGithubRunResult> => {
    const { userId, run } = data
    const key = `github-run:${run.repoFullName.toLowerCase()}#${run.number}`
    return withClaim(key, () =>
        guardRun(data, async () => {
            const session = await findContinuableSession({ userId, run })
            if (session) return continueGithubRun({ ...data, session })
            return startGithubRun(data)
        })
    )
}

const installationToken = async (installationId: string): Promise<string | null> => {
    try {
        const { token } = await getInstallationAccessToken({ installationId })
        return token
    } catch (err) {
        console.error('[GitHubApp Service] Failed to obtain installation access token:', err)
        return null
    }
}

// the installer and their settings, or null when the installation has no linked account
const loadInstallationOwner = async (installationId: string) => {
    const installation = await githubAppRepository.findByInstallationId(installationId)
    if (!installation?.userId || installation.userId === 'system') return null
    const row = await githubAppRepository.findPullRequestSettings(installation.userId)
    return {
        userId: installation.userId,
        settings: toPullRequestSettings(row),
        accountLogin: installation.accountLogin,
    }
}

const claimLink = () => appUrl('/settings/repositories')

const isBotAuthor = (login?: string | null, type?: string | null) =>
    type === 'Bot' || isDecemberBotLogin(login) || Boolean(login?.endsWith('[bot]'))

/**
 * `@trydecember` in an issue or pull request comment. "review" on a pull request reviews it,
 * and so does the handle alone. A comment that only thanks gets a heart. Anything else is a
 * task: a pull request for an issue, or commits on a pull request.
 */
const handleIssueComment = async (data: HandleIssueComment): Promise<HandleGithubEventResult> => {
    const { installationId, repository, issue, comment } = data

    const command = parseBotCommand(comment.body)
    if (!command.isMentioned) {
        return { handled: false, reason: 'not_mentioned' }
    }
    // December's own comments quote the handle; never answer them
    if (isBotAuthor(comment.user.login, comment.user.type)) {
        return { handled: false, reason: 'bot' }
    }

    const token = await installationToken(installationId)
    if (!token) return { handled: false, reason: 'token_error' }

    const base = {
        installationId,
        repoFullName: repository.fullName,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        number: issue.number,
        title: issue.title,
        requestedBy: comment.user.login,
        trigger: 'comment' as const,
    }

    if (command.intent === 'thanks') {
        try {
            await createCommentReaction({
                token,
                owner: repository.owner.login,
                repo: repository.name,
                commentId: comment.id,
                reaction: 'heart',
            })
        } catch {
            // Intentionally swallowed: the reaction is only an acknowledgement
        }
        return { handled: false, reason: 'thanks' }
    }

    const trusted = await isTrustedSender({
        token,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        login: comment.user.login,
        association: comment.authorAssociation,
    })
    if (!trusted) {
        await refuseStranger({
            token,
            run: { ...base, mode: 'issue', baseRef: '' },
            login: comment.user.login,
            comment: { id: comment.id, kind: 'issue' },
        })
        return { handled: false, reason: 'unauthorized_sender' }
    }

    const owner = await loadInstallationOwner(installationId)
    if (!owner) {
        await replyOnGithub({
            token,
            run: { ...base, mode: 'issue', baseRef: '' },
            body: `@${comment.user.login} This GitHub App installation is not linked to a December account yet. Sign in and link it: ${claimLink()}`,
        })
        return { handled: false, reason: 'no_owner' }
    }
    // paused on the pull requests settings page: stay quiet
    if (!owner.settings.githubCommentsEnabled) {
        return { handled: false, reason: 'paused' }
    }

    const isPullRequest = Boolean(issue.pullRequest)
    // the handle alone on a pull request asks for a review: nothing is pushed
    const intent =
        isPullRequest && command.intent === 'task' && !command.instruction
            ? 'review'
            : command.intent
    if (intent === 'review' && !isPullRequest) {
        await replyOnGithub({
            token,
            run: { ...base, mode: 'issue', baseRef: '' },
            body: `@${comment.user.login} December reviews pull requests. Comment \`@trydecember review\` on a pull request, or \`@trydecember <task>\` here.`,
        })
        return { handled: false, reason: 'review_on_issue' }
    }

    try {
        await createCommentReaction({
            token,
            owner: repository.owner.login,
            repo: repository.name,
            commentId: comment.id,
            reaction: 'eyes',
        })
    } catch {
        // Intentionally swallowed: the reaction is only an acknowledgement
    }

    if (!isPullRequest) {
        // an issue written by someone outside the repository can carry text that tells the
        // agent to send the secrets somewhere: such a run gets none (R1)
        const issueTrusted =
            !issue.authorLogin ||
            issue.authorLogin.toLowerCase() === comment.user.login.toLowerCase() ||
            (await isTrustedSender({
                token,
                repoOwner: repository.owner.login,
                repoName: repository.name,
                login: issue.authorLogin,
                association: issue.authorAssociation,
            }))
        const result = await runGithubTask({
            token,
            userId: owner.userId,
            run: {
                ...base,
                mode: 'issue',
                baseRef: repository.defaultBranch || 'main',
                ...(issueTrusted ? {} : { noSecrets: true }),
            },
            body: issue.body || '',
            instruction: command.instruction,
            announce: true,
        })
        return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
    }

    let pr: PullRequestInfo
    try {
        pr = await getPullRequest({
            token,
            owner: repository.owner.login,
            repo: repository.name,
            pullNumber: issue.number,
        })
    } catch (err) {
        console.error('[GitHubApp Service] could not read the pull request:', err)
        await replyOnGithub({
            token,
            run: { ...base, mode: 'change', baseRef: '' },
            body: `@${comment.user.login} December could not read this pull request. Try again in a minute.`,
        })
        return { handled: false, reason: 'pull_request_error' }
    }

    const isFork =
        Boolean(pr.headRepoFullName) &&
        pr.headRepoFullName.toLowerCase() !== repository.fullName.toLowerCase()
    if (intent === 'task' && isFork) {
        await replyOnGithub({
            token,
            run: { ...base, mode: 'change', baseRef: pr.baseRef },
            body: `@${comment.user.login} This pull request comes from a fork, so December cannot push to it. December can still review it: \`@trydecember review\`.`,
        })
        return { handled: false, reason: 'fork' }
    }

    const run: GithubRun = {
        ...base,
        title: pr.title || issue.title,
        mode: intent === 'review' ? 'review' : 'change',
        baseRef: pr.baseRef,
        headRef: pr.headRef,
        headSha: pr.headSha,
        fromFork: isFork,
    }
    const request: StartGithubRun = {
        token,
        userId: owner.userId,
        run,
        body: pr.body,
        instruction: command.instruction,
        announce: true,
    }
    const result =
        run.mode === 'review'
            ? await guardRun(request, () => startGithubRun(request))
            : await runGithubTask(request)
    return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
}

// a review run already started for this commit (an automatic review runs once per commit)
const hasReviewedCommit = async (data: { userId: string; run: GithubRun }): Promise<boolean> => {
    const { userId, run } = data
    const runs = await githubAppRepository.findGithubRuns({
        userId,
        repoFullName: run.repoFullName,
        number: run.number,
        since: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    })
    return runs.some((s) => {
        const previous = s.githubRun as GithubRun | null
        return previous?.mode === 'review' && previous.headSha === run.headSha
    })
}

/** an automatic review on a new pull request, or on every push when the settings ask for it */
const handlePullRequestEvent = async (
    data: HandlePullRequestEvent
): Promise<HandleGithubEventResult> => {
    const { installationId, action, repository, pullRequest } = data

    const owner = await loadInstallationOwner(installationId)
    if (!owner) return { handled: false, reason: 'no_owner' }

    const ownerGithubLogin = await githubAppRepository.findUserGithubUsername(owner.userId)
    const review = {
        settings: owner.settings,
        action,
        draft: Boolean(pullRequest.draft),
        authorLogin: pullRequest.user.login,
        authorType: pullRequest.user.type,
        authorAssociation: pullRequest.authorAssociation,
        ownerGithubLogin,
    }
    let wanted = shouldAutoReview(review)

    let token: string | null = null
    // the role in the event can hide a member of the organisation (R3): when only the role
    // stops the review, GitHub is asked whether the author can push
    if (
        !wanted &&
        !isAuthorizedGithubSender(pullRequest.authorAssociation) &&
        shouldAutoReview({ ...review, authorAssociation: 'COLLABORATOR' })
    ) {
        token = await installationToken(installationId)
        wanted = Boolean(
            token &&
            (await isTrustedSender({
                token,
                repoOwner: repository.owner.login,
                repoName: repository.name,
                login: pullRequest.user.login,
            }))
        )
    }
    if (!wanted) return { handled: false, reason: 'not_wanted' }

    const run: GithubRun = {
        mode: 'review',
        installationId,
        repoFullName: repository.fullName,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        number: pullRequest.number,
        title: pullRequest.title,
        requestedBy: 'december',
        baseRef: pullRequest.base.ref,
        headRef: pullRequest.head.ref,
        headSha: pullRequest.head.sha,
        trigger: 'auto_review',
        fromFork:
            Boolean(pullRequest.head.repoFullName) &&
            pullRequest.head.repoFullName!.toLowerCase() !== repository.fullName.toLowerCase(),
    }
    if (run.headSha && (await hasReviewedCommit({ userId: owner.userId, run }))) {
        return { handled: false, reason: 'already_reviewed' }
    }

    token = token ?? (await installationToken(installationId))
    if (!token) return { handled: false, reason: 'token_error' }

    const request = {
        token,
        userId: owner.userId,
        run,
        body: pullRequest.body || '',
        instruction: '',
        announce: false,
    }
    const result = await guardRun(request, () => startGithubRun(request))
    return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
}

// whether a line comment or review summary without the handle still gets an answer: on
// December's own pull requests when the settings say "All"
const answersWithoutMention = async (data: {
    installationId: string
    repository: HandleReviewComment['repository']
    pullRequest: HandleReviewComment['pullRequest']
    ownerUserId: string
    reviewReplies: string
}): Promise<boolean> => {
    const { installationId, repository, pullRequest, ownerUserId, reviewReplies } = data
    if (reviewReplies !== 'all') return false
    const prOwner = await findPullRequestOwner({
        installationId,
        repoId: repository.id,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        prNumber: pullRequest.number,
        prAuthorLogin: pullRequest.authorLogin,
    })
    return prOwner === ownerUserId
}

/**
 * A comment on a line of a pull request. With "@trydecember" it is a command, on any pull
 * request. Without it, December answers only on its own pull requests when the settings say
 * "All". "Off" answers no line comments at all. Several comments of one review go into one
 * session: the first starts it, the others join it.
 */
const handleReviewComment = async (data: HandleReviewComment): Promise<HandleGithubEventResult> => {
    const { installationId, repository, pullRequest, comment } = data

    if (isDecemberBotLogin(comment.user.login)) return { handled: false, reason: 'own_comment' }

    const owner = await loadInstallationOwner(installationId)
    if (!owner) return { handled: false, reason: 'no_owner' }
    const { settings } = owner
    if (!settings.githubCommentsEnabled || settings.reviewReplies === 'off') {
        return { handled: false, reason: 'off' }
    }

    // bots are never answered: they have no role in the repository to check, and two bots
    // can answer each other without end
    if (isBotAuthor(comment.user.login, comment.user.type)) {
        return { handled: false, reason: 'bot' }
    }

    const command = parseBotCommand(comment.body)
    if (command.intent === 'thanks') return { handled: false, reason: 'thanks' }
    if (
        !command.isMentioned &&
        !(await answersWithoutMention({
            installationId,
            repository,
            pullRequest,
            ownerUserId: owner.userId,
            reviewReplies: settings.reviewReplies,
        }))
    ) {
        return {
            handled: false,
            reason:
                settings.reviewReplies === 'all' ? 'not_december_pull_request' : 'not_mentioned',
        }
    }

    const token = await installationToken(installationId)
    if (!token) return { handled: false, reason: 'token_error' }

    // people must be owners, members or collaborators
    const trusted = await isTrustedSender({
        token,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        login: comment.user.login,
        association: comment.authorAssociation,
    })
    if (!trusted) return { handled: false, reason: 'unauthorized_sender' }

    const isFork =
        Boolean(pullRequest.head.repoFullName) &&
        pullRequest.head.repoFullName!.toLowerCase() !== repository.fullName.toLowerCase()
    // the handle alone on a line asks for a review, like on the pull request
    const mode: GithubRun['mode'] =
        command.intent === 'review' || (command.isMentioned && !command.instruction)
            ? 'review'
            : 'change'
    if (mode === 'change' && isFork) return { handled: false, reason: 'fork' }

    try {
        await createReviewCommentReaction({
            token,
            owner: repository.owner.login,
            repo: repository.name,
            commentId: comment.id,
        })
    } catch {
        // Intentionally swallowed: the reaction is only an acknowledgement
    }

    const location = comment.path
        ? `${comment.path}${comment.line ? ` line ${comment.line}` : ''}`
        : 'the pull request'
    const context = [
        `The request is a review comment on ${location}.`,
        ...(comment.diffHunk
            ? ['The lines it points at:', '```diff', comment.diffHunk, '```']
            : []),
    ].join('\n')

    const request = {
        token,
        userId: owner.userId,
        run: {
            mode,
            installationId,
            repoFullName: repository.fullName,
            repoOwner: repository.owner.login,
            repoName: repository.name,
            number: pullRequest.number,
            title: pullRequest.title,
            requestedBy: comment.user.login,
            baseRef: pullRequest.base.ref,
            headRef: pullRequest.head.ref,
            headSha: pullRequest.head.sha,
            trigger: 'review_comment' as const,
            fromFork: isFork,
        },
        body: pullRequest.body || '',
        instruction: command.isMentioned ? command.instruction : comment.body,
        context,
        announce: true,
    }
    const result =
        mode === 'review'
            ? await guardRun(request, () => startGithubRun(request))
            : await runGithubTask(request)
    return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
}

/**
 * The summary of a pull request review (G1): "@trydecember address these" with "Request
 * changes". The line comments of the review go with it, except the ones that start or join
 * a run on their own (a mention, or "All" on December's pull request).
 */
const handlePullRequestReview = async (
    data: HandlePullRequestReview
): Promise<HandleGithubEventResult> => {
    const { installationId, repository, pullRequest, review } = data

    if (isBotAuthor(review.user.login, review.user.type)) return { handled: false, reason: 'bot' }
    if (review.state.toLowerCase() === 'approved' && !extractBotMention(review.body).isMentioned) {
        return { handled: false, reason: 'approved' }
    }

    const command = parseBotCommand(review.body)
    if (command.intent === 'thanks') return { handled: false, reason: 'thanks' }
    // a review with only line comments (or a reply in a thread) has no summary: the line
    // comments answer for themselves
    if (!review.body.trim()) return { handled: false, reason: 'no_summary' }

    const owner = await loadInstallationOwner(installationId)
    if (!owner) return { handled: false, reason: 'no_owner' }
    const { settings } = owner
    if (!settings.githubCommentsEnabled || settings.reviewReplies === 'off') {
        return { handled: false, reason: 'off' }
    }

    const ownPullRequest = await answersWithoutMention({
        installationId,
        repository,
        pullRequest,
        ownerUserId: owner.userId,
        reviewReplies: settings.reviewReplies,
    })
    if (!command.isMentioned && !ownPullRequest) {
        return { handled: false, reason: 'not_mentioned' }
    }

    const token = await installationToken(installationId)
    if (!token) return { handled: false, reason: 'token_error' }

    const trusted = await isTrustedSender({
        token,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        login: review.user.login,
        association: review.authorAssociation,
    })
    const run: GithubRun = {
        mode: 'change',
        installationId,
        repoFullName: repository.fullName,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        number: pullRequest.number,
        title: pullRequest.title,
        requestedBy: review.user.login,
        baseRef: pullRequest.base.ref,
        headRef: pullRequest.head.ref,
        headSha: pullRequest.head.sha,
        trigger: 'review',
    }
    if (!trusted) {
        if (command.isMentioned) {
            await refuseStranger({ token, run, login: review.user.login })
        }
        return { handled: false, reason: 'unauthorized_sender' }
    }

    const isFork =
        Boolean(pullRequest.head.repoFullName) &&
        pullRequest.head.repoFullName!.toLowerCase() !== repository.fullName.toLowerCase()
    const mode: GithubRun['mode'] =
        command.intent === 'review' || (command.isMentioned && !command.instruction)
            ? 'review'
            : 'change'
    if (mode === 'change' && isFork) {
        await replyOnGithub({
            token,
            run,
            body: `@${review.user.login} This pull request comes from a fork, so December cannot push to it. December can still review it: \`@trydecember review\`.`,
        })
        return { handled: false, reason: 'fork' }
    }

    let lineComments: { path: string; line: number | null; body: string }[] = []
    try {
        lineComments = (
            await listReviewComments({
                token,
                owner: repository.owner.login,
                repo: repository.name,
                pullNumber: pullRequest.number,
                reviewId: review.id,
            })
        ).filter((c) => !parseBotCommand(c.body).isMentioned && !ownPullRequest)
    } catch (err) {
        console.warn('[GitHubApp Service] could not read the comments of the review:', err)
    }
    const context = lineComments.length
        ? [
              'The review has these line comments:',
              ...lineComments.map(
                  (c) => `- ${c.path}${c.line ? ` line ${c.line}` : ''}: ${c.body.trim()}`
              ),
          ].join('\n')
        : undefined

    const request = {
        token,
        userId: owner.userId,
        run: { ...run, mode, fromFork: isFork },
        body: pullRequest.body || '',
        instruction: command.isMentioned ? command.instruction : review.body,
        context,
        announce: true,
    }
    const result =
        mode === 'review'
            ? await guardRun(request, () => startGithubRun(request))
            : await runGithubTask(request)
    return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
}

// a failing check can fail again after a fix: at most this many fix runs per pull request a day
const MAX_CHECK_FIXES_PER_DAY = 3

/** checks failed on a December pull request: start a run that fixes them, when turned on */
const handleCheckSuite = async (data: HandleCheckSuite): Promise<HandleGithubEventResult> => {
    const { installationId, repository, conclusion, headSha, pullRequestNumbers } = data

    if (!conclusion || !['failure', 'timed_out'].includes(conclusion)) {
        return { handled: false, reason: 'not_failed' }
    }
    const prNumber = pullRequestNumbers[0]
    if (!prNumber || !headSha) return { handled: false, reason: 'no_pull_request' }

    const owner = await loadInstallationOwner(installationId)
    if (!owner) return { handled: false, reason: 'no_owner' }
    if (!owner.settings.githubCommentsEnabled || !owner.settings.fixFailedChecks) {
        return { handled: false, reason: 'off' }
    }

    const token = await installationToken(installationId)
    if (!token) return { handled: false, reason: 'token_error' }

    let pr: PullRequestInfo
    try {
        pr = await getPullRequest({
            token,
            owner: repository.owner.login,
            repo: repository.name,
            pullNumber: prNumber,
        })
    } catch (err) {
        console.error('[GitHubApp Service] could not read the pull request:', err)
        return { handled: false, reason: 'pull_request_error' }
    }

    const opener = await githubAppRepository.findSessionByPullRequest({
        repoId: repository.id,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        prNumber,
    })
    const prOwner = await findPullRequestOwner({
        installationId,
        repoId: repository.id,
        repoOwner: repository.owner.login,
        repoName: repository.name,
        prNumber,
        prAuthorLogin: pr.authorLogin,
    })
    if (prOwner !== owner.userId) return { handled: false, reason: 'not_december_pull_request' }
    if (pr.headSha && pr.headSha !== headSha) return { handled: false, reason: 'stale_commit' }

    const runs = await githubAppRepository.findGithubRuns({
        userId: owner.userId,
        repoFullName: repository.fullName,
        number: prNumber,
        since: new Date(Date.now() - 24 * 60 * 60 * 1000),
    })
    const fixes = runs.filter((s) => (s.githubRun as GithubRun | null)?.trigger === 'failed_checks')
    if (fixes.some((s) => (s.githubRun as GithubRun | null)?.headSha === headSha)) {
        return { handled: false, reason: 'already_fixing' }
    }
    if (fixes.length >= MAX_CHECK_FIXES_PER_DAY) return { handled: false, reason: 'limit' }

    // a run still works on this pull request (B1): it pushes again, and the checks run again
    const working = [
        ...(opener && 'id' in opener && opener.id ? [String(opener.id)] : []),
        ...runs
            .filter((s) => (s.githubRun as GithubRun | null)?.mode !== 'review')
            .map((s) => s.id),
    ]
    for (const sessionId of working) {
        if (await isRunMarked(sessionId)) return { handled: false, reason: 'busy' }
    }

    let failed: FailedCheckRun[] = []
    try {
        failed = await listFailedCheckRuns({
            token,
            owner: repository.owner.login,
            repo: repository.name,
            sha: headSha,
        })
    } catch (err) {
        console.warn('[GitHubApp Service] could not list the failed checks:', err)
    }
    const context = failed.length
        ? [
              'Failed checks on the latest commit:',
              ...failed.map(
                  (c) => `- ${c.name} (${c.conclusion})${c.summary ? `: ${c.summary}` : ''}`
              ),
          ].join('\n')
        : undefined

    const result = await runGithubTask({
        token,
        userId: owner.userId,
        run: {
            mode: 'change',
            installationId,
            repoFullName: repository.fullName,
            repoOwner: repository.owner.login,
            repoName: repository.name,
            number: prNumber,
            title: pr.title,
            requestedBy: 'december',
            baseRef: pr.baseRef,
            headRef: pr.headRef,
            headSha,
            trigger: 'failed_checks',
        },
        body: pr.body,
        instruction:
            'The checks failed on the latest push to this pull request. Find the commands the CI runs (see the workflow files in .github/workflows), run the failing ones, fix the cause, and run them again.',
        context,
        announce: false,
    })
    return { handled: result.started, reason: result.reason, sessionId: result.sessionId }
}

// who owns December's pull request: the session that opened it, else (for PRs opened from an
// @trydecember issue comment, which have no session) the owner of the installation
const findPullRequestOwner = async (data: FindPullRequestOwner): Promise<string | null> => {
    const { installationId, repoId, repoOwner, repoName, prNumber, prAuthorLogin } = data
    const session = await githubAppRepository.findSessionByPullRequest({
        repoId,
        repoOwner,
        repoName,
        prNumber,
    })
    if (session?.userId) return session.userId
    if (installationId && isDecemberBotLogin(prAuthorLogin)) {
        const installation = await githubAppRepository.findByInstallationId(installationId)
        return installation?.userId ?? null
    }
    return null
}

// puts replies, review comments, @trydecember mentions and failed checks into the inbox (K2)
const notifyGithubActivity = async (data: NotifyGithubActivity) => {
    const {
        installationId,
        repoId,
        repoOwner,
        repoName,
        number,
        actorLogin,
        actorType,
        prAuthorLogin,
        activity,
    } = data

    // December's own comments and other bots (CI, dependabot) never notify
    if (actorType === 'Bot' || isDecemberBotLogin(actorLogin) || actorLogin?.endsWith('[bot]')) {
        return { notified: false, reason: 'bot' }
    }

    const repoLink = `https://github.com/${repoOwner}/${repoName}`
    const actor = actorLogin || 'someone'
    const send = async (input: {
        userId: string
        title: string
        message: string
        link: string
        category: 'GENERAL' | 'MENTION'
        type?: 'INFO' | 'WARNING' | 'ERROR'
        toast: boolean
    }) => {
        // your own comments on December's pull request are not news to you
        const username = await githubAppRepository.findUserGithubUsername(input.userId)
        if (username && actorLogin && username.toLowerCase() === actorLogin.toLowerCase()) {
            return { notified: false, reason: 'own_comment' }
        }
        await notificationService.sendNotificationToUser({
            userId: input.userId,
            title: input.title,
            message: input.message,
            link: input.link,
            category: input.category,
            type: input.type ?? 'INFO',
            toast: input.toast,
        })
        return { notified: true }
    }

    if (activity.kind === 'comment') {
        const { isMentioned } = extractBotMention(activity.body)
        if (isMentioned) {
            if (!installationId) return { notified: false, reason: 'no_installation' }
            const installation = await githubAppRepository.findByInstallationId(installationId)
            if (!installation?.userId) return { notified: false, reason: 'no_owner' }
            return send({
                userId: installation.userId,
                title: `${actor} mentioned December on #${number}`,
                message: toInboxPreview(activity.body),
                link: activity.url || `${repoLink}/issues/${number}`,
                category: 'MENTION',
                toast: true,
            })
        }
        if (!activity.isPullRequest) return { notified: false, reason: 'not_pull_request' }
    }

    if (activity.kind === 'review' && activity.state === 'commented' && !activity.body.trim()) {
        // an empty "commented" review only wraps review comments, which notify on their own
        return { notified: false, reason: 'empty_review' }
    }

    const userId = await findPullRequestOwner({
        installationId,
        repoId,
        repoOwner,
        repoName,
        prNumber: number,
        prAuthorLogin,
    })
    if (!userId) return { notified: false, reason: 'not_december_pull_request' }

    switch (activity.kind) {
        case 'comment':
        case 'review_comment': {
            return send({
                userId,
                title: `${actor} commented on #${number}`,
                message: toInboxPreview(activity.body),
                link: activity.url || `${repoLink}/pull/${number}`,
                category: 'MENTION',
                toast: true,
            })
        }
        case 'review': {
            const state = activity.state.toLowerCase()
            const title =
                state === 'changes_requested'
                    ? `${actor} requested changes on #${number}`
                    : state === 'approved'
                      ? `${actor} approved #${number}`
                      : `${actor} reviewed #${number}`
            const isApproval = state === 'approved'
            return send({
                userId,
                title,
                message: toInboxPreview(activity.body) || title,
                link: activity.url || `${repoLink}/pull/${number}`,
                category: isApproval ? 'GENERAL' : 'MENTION',
                type: state === 'changes_requested' ? 'WARNING' : 'INFO',
                toast: !isApproval,
            })
        }
        case 'checks_failed': {
            const title = `Checks failed on #${number}`
            const since = new Date(Date.now() - 30 * 60 * 1000)
            if (await githubAppRepository.hasUnreadNotification({ userId, title, since })) {
                return { notified: false, reason: 'duplicate' }
            }
            await notificationService.sendNotificationToUser({
                userId,
                title,
                message: `${repoOwner}/${repoName}: one or more checks failed on the latest push.`,
                link: `${repoLink}/pull/${number}/checks`,
                category: 'GENERAL',
                type: 'ERROR',
                toast: false,
            })
            return { notified: true }
        }
        default:
            return { notified: false, reason: 'unknown' }
    }
}

/** a pull request changed on github: every december session that opened it follows */
const syncPullRequestState = async (data: PullRequestStateEvent) => {
    const { gitProvider, repoOwner, repoName, number, state, ...details } = data
    return sessionService.applyPullRequestEvent({
        gitProvider,
        repoOwner,
        repoName,
        number,
        state,
        ...details,
    })
}

export const githubAppService = {
    syncPullRequestState,
    claimInstallation,
    linkUserInstallations,
    getInstallHolder,
    listUserInstalls,
    findInstallationOwner,
    renameInstallationAccount,
    isInstallationGone,
    processInstallation,
    processUninstallation,
    notifyInstallationLost,
    verifySignature,
    getInstallationAccessToken,
    getUserInstallationToken,
    getUserInstallationRepos,
    getUserInstallationStatus,
    handleIssueComment,
    handlePullRequestEvent,
    handleReviewComment,
    handlePullRequestReview,
    handleCheckSuite,
    startGithubRun,
    notifyGithubActivity,
}
