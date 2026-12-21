import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { claimOnce, releaseClaim } from '../../shared/claim-once'
import { sendSuccess } from '../../shared/response'
import { pullRequestService } from '../pullrequest/pullrequest.service'

import { listInstallationReposQuerySchema } from './githubapp.schema'
import { githubAppService } from './githubapp.service'
import {
    readConnectState,
    resolveInstallReturnUrl,
    signConnectState,
    toConnectCallbackUrl,
    toInstallSettingsUrl,
    toInstallUrl,
    toGithubActivity,
    toInstallProblem,
    isNewBotRequest,
    toLocalCallbackUrl,
    withInstallProblem,
    toPullRequestStateEvent,
    toWebhookRepository,
} from './githubapp.utils'

import type { InstallProblem } from './githubapp.types'
import type { Request, Response } from 'express'

const startInstall = asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId || (req as any).user?.id
    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const appName = env.GITHUB_APP_NAME || 'trydecember'
    const returnUrl = (req.query.returnUrl as string) || '/settings/repositories'
    const state = encodeURIComponent(`${userId}|${returnUrl}`)

    return res.redirect(`https://github.com/apps/${appName}/installations/new?state=${state}`)
})

const handleCallback = asyncHandler(async (req: Request, res: Response) => {
    const installationId = req.query.installation_id as string
    const state = req.query.state as string

    // state is `<userId>|<returnUrl>` or just `<returnUrl>`. Only the return url
    // is used: anyone can write a state, so the user comes from the auth cookie.
    let returnUrl = '/settings/repositories'
    if (state) {
        const decoded = decodeURIComponent(state)
        const separator = decoded.indexOf('|')
        const statePath = separator === -1 ? decoded : decoded.slice(separator + 1)
        if (statePath) {
            returnUrl = statePath
        }
    }

    const setupAction = req.query.setup_action as string | undefined
    // the user authorization code github adds to an install (V1): the proof the user can see it
    const code = typeof req.query.code === 'string' ? req.query.code : undefined
    const localCallback = toLocalCallbackUrl({
        returnUrl,
        installationId,
        setupAction,
        state,
        code,
    })
    if (localCallback) {
        return res.redirect(localCallback)
    }

    const userId: string | undefined = (req as any).user?.userId
    let problem: InstallProblem | null = null
    if (installationId && userId) {
        const result = await githubAppService.claimInstallation({
            installationId: installationId.toString(),
            userId,
            code,
        })
        problem = toInstallProblem(result)
    } else if (installationId) {
        problem = 'signed_out'
    } else if (setupAction === 'request') {
        // an organisation member asked for the install: an owner must approve it on github
        problem = 'requested'
    }

    const redirectTarget = withInstallProblem(resolveInstallReturnUrl({ returnUrl }), problem)

    return res.redirect(redirectTarget)
})

// Connect GitHub: sign in with GitHub first (one click when the app was authorized before).
// /connect/callback then links an install the user already has, or sends them on to the
// install page. Without sign-in or a client id this is the old install page link
const startConnect = asyncHandler(async (req: Request, res: Response) => {
    const userId: string | undefined = (req as any).user?.userId
    const requested = typeof req.query.returnUrl === 'string' ? req.query.returnUrl : ''
    const returnUrl = resolveInstallReturnUrl({ returnUrl: requested || '/settings/repositories' })

    // Add from GitHub (G1-A): a user with an install picks repositories on GitHub at once
    if (userId && req.query.mode === 'add') {
        const installs = await githubAppService.listUserInstalls({ userId })
        if (installs.length > 0) {
            return res.redirect(toInstallSettingsUrl({ installs, returnUrl }))
        }
    }

    if (!userId || !env.GITHUB_CLIENT_ID) {
        return res.redirect(toInstallUrl(returnUrl))
    }

    const params = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        redirect_uri: toConnectCallbackUrl({ returnUrl }),
        state: signConnectState({ userId, returnUrl }),
    })
    return res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`)
})

const finishConnect = asyncHandler(async (req: Request, res: Response) => {
    const userId: string | undefined = (req as any).user?.userId
    const state = readConnectState({
        state: typeof req.query.state === 'string' ? req.query.state : null,
    })
    if (!state) {
        return res.redirect(
            withInstallProblem(
                resolveInstallReturnUrl({ returnUrl: '/settings/repositories' }),
                'unverified'
            )
        )
    }

    const returnUrl = resolveInstallReturnUrl({ returnUrl: state.returnUrl })
    // cancelled on github: back to the page, nothing changed
    if (req.query.error) {
        return res.redirect(returnUrl)
    }
    if (!userId) {
        return res.redirect(withInstallProblem(returnUrl, 'signed_out'))
    }
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    if (userId !== state.userId || !code) {
        return res.redirect(withInstallProblem(returnUrl, 'unverified'))
    }

    const { outcome } = await githubAppService.linkUserInstallations({ userId, code })
    if (outcome === 'none') {
        return res.redirect(toInstallUrl(returnUrl))
    }
    const problem: InstallProblem | null =
        outcome === 'in_use' ? 'in_use' : outcome === 'unverified' ? 'unverified' : null
    return res.redirect(withInstallProblem(returnUrl, problem))
})

// a delivery id is kept this long: GitHub keeps deliveries for redelivery for 3 days
const DELIVERY_SECONDS = 3 * 24 * 60 * 60

// the pull request fields of a review comment or review event
const toWebhookPullRequest = (payload: any) => ({
    number: payload.pull_request?.number,
    title: payload.pull_request?.title,
    body: payload.pull_request?.body,
    authorLogin: payload.pull_request?.user?.login,
    head: {
        ref: payload.pull_request?.head?.ref,
        sha: payload.pull_request?.head?.sha,
        repoFullName: payload.pull_request?.head?.repo?.full_name,
    },
    base: {
        ref: payload.pull_request?.base?.ref || 'main',
    },
})

/** the GitHub App part of one webhook event: installs, runs and reviews */
const dispatchWebhookEvent = async (event: unknown, payload: any) => {
    if (event === 'installation' && payload.action === 'created') {
        const installationId = payload.installation.id.toString()
        const accountLogin = payload.installation.account?.login
        const accountType = payload.installation.account?.type
        const targetType = payload.installation.target_type
        const permissions = payload.installation.permissions

        const userId = await githubAppService.findInstallationOwner({
            accountId: payload.installation.account?.id?.toString(),
            accountType,
            senderId: payload.sender?.id?.toString(),
        })

        await githubAppService.processInstallation({
            installationId,
            userId,
            ...(accountLogin ? { accountLogin } : {}),
            ...(accountType ? { accountType } : {}),
            ...(targetType ? { targetType } : {}),
            ...(permissions ? { permissions } : {}),
        })
    } else if (event === 'installation' && payload.action === 'deleted') {
        const installationId = payload.installation.id.toString()
        await githubAppService.processUninstallation({ installationId })
    } else if (event === 'installation' && payload.action === 'suspend') {
        // the row stays: an unsuspend makes it work again
        const installationId = payload.installation.id.toString()
        await githubAppService.notifyInstallationLost({ installationId, reason: 'suspended' })
    } else if (
        event === 'issue_comment' &&
        isNewBotRequest({
            action: payload.action,
            before: payload.changes?.body?.from,
            body: payload.comment?.body,
        })
    ) {
        const installationId = payload.installation?.id?.toString()
        if (installationId) {
            await githubAppService.handleIssueComment({
                installationId,
                repository: toWebhookRepository(payload),
                issue: {
                    number: payload.issue?.number,
                    title: payload.issue?.title,
                    body: payload.issue?.body,
                    pullRequest: payload.issue?.pull_request,
                    authorLogin: payload.issue?.user?.login,
                    authorAssociation: payload.issue?.author_association,
                },
                comment: {
                    id: payload.comment?.id,
                    body: payload.comment?.body,
                    user: {
                        login: payload.comment?.user?.login,
                        id: payload.comment?.user?.id,
                        type: payload.comment?.user?.type,
                    },
                    authorAssociation: payload.comment?.author_association || 'NONE',
                },
            })
        }
    } else if (
        event === 'pull_request' &&
        ['opened', 'synchronize', 'ready_for_review'].includes(payload.action)
    ) {
        const installationId = payload.installation?.id?.toString()
        if (installationId) {
            await githubAppService.handlePullRequestEvent({
                installationId,
                action: payload.action,
                repository: toWebhookRepository(payload),
                pullRequest: {
                    number: payload.pull_request?.number,
                    title: payload.pull_request?.title,
                    body: payload.pull_request?.body,
                    draft: Boolean(payload.pull_request?.draft),
                    head: {
                        ref: payload.pull_request?.head?.ref,
                        sha: payload.pull_request?.head?.sha,
                        repoFullName: payload.pull_request?.head?.repo?.full_name,
                    },
                    base: {
                        ref: payload.pull_request?.base?.ref || 'main',
                    },
                    user: {
                        login: payload.pull_request?.user?.login || '',
                        type: payload.pull_request?.user?.type,
                    },
                    authorAssociation: payload.pull_request?.author_association || 'NONE',
                },
            })
        }
    } else if (
        event === 'pull_request_review_comment' &&
        isNewBotRequest({
            action: payload.action,
            before: payload.changes?.body?.from,
            body: payload.comment?.body,
        })
    ) {
        const installationId = payload.installation?.id?.toString()
        if (installationId) {
            await githubAppService.handleReviewComment({
                installationId,
                repository: toWebhookRepository(payload),
                pullRequest: toWebhookPullRequest(payload),
                comment: {
                    id: payload.comment?.id,
                    body: payload.comment?.body || '',
                    path: payload.comment?.path,
                    line: payload.comment?.line ?? null,
                    diffHunk: payload.comment?.diff_hunk,
                    user: {
                        login: payload.comment?.user?.login,
                        type: payload.comment?.user?.type,
                    },
                    authorAssociation: payload.comment?.author_association || 'NONE',
                },
            })
        }
    } else if (
        event === 'pull_request_review' &&
        isNewBotRequest({
            action: payload.action === 'submitted' ? 'created' : payload.action,
            before: payload.changes?.body?.from,
            body: payload.review?.body,
        })
    ) {
        const installationId = payload.installation?.id?.toString()
        if (installationId) {
            await githubAppService.handlePullRequestReview({
                installationId,
                repository: toWebhookRepository(payload),
                pullRequest: toWebhookPullRequest(payload),
                review: {
                    id: payload.review?.id,
                    body: payload.review?.body || '',
                    state: payload.review?.state || '',
                    user: {
                        login: payload.review?.user?.login,
                        type: payload.review?.user?.type,
                    },
                    authorAssociation: payload.review?.author_association || 'NONE',
                },
            })
        }
    } else if (event === 'check_suite' && payload.action === 'completed') {
        const installationId = payload.installation?.id?.toString()
        if (installationId) {
            await githubAppService.handleCheckSuite({
                installationId,
                repository: toWebhookRepository(payload),
                conclusion: payload.check_suite?.conclusion,
                headSha: payload.check_suite?.head_sha,
                pullRequestNumbers: (payload.check_suite?.pull_requests || [])
                    .map((pr: any) => pr?.number)
                    .filter((n: unknown): n is number => typeof n === 'number'),
            })
        }
    }
}

const handleWebhook = asyncHandler(async (req: Request, res: Response) => {
    const signature = req.headers['x-hub-signature-256'] as string
    if (!signature) {
        throw new AppError('Missing signature', 401)
    }

    const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body)

    if (!githubAppService.verifySignature({ payload: rawBody, signature })) {
        throw new AppError('Invalid signature', 401)
    }

    const payload =
        typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : JSON.parse(rawBody)
    const event = req.headers['x-github-event']

    // G4: a delivery sent again (a redelivery on the app page, a proxy) starts nothing twice
    const deliveryId = req.headers['x-github-delivery']
    const deliveryKey =
        typeof deliveryId === 'string' && deliveryId ? `github-delivery:${deliveryId}` : null
    if (deliveryKey && !(await claimOnce(deliveryKey, DELIVERY_SECONDS))) {
        return sendSuccess(res, 'webhook already processed', null)
    }

    // B4: a failed event still updates the pull request state and the inbox below
    let failed = false
    try {
        await dispatchWebhookEvent(event, payload)
    } catch (err) {
        failed = true
        console.error('[GitHubApp Webhook] event handling failed:', err)
        // a redelivery from the app page can try it again
        if (deliveryKey) await releaseClaim(deliveryKey)
    }

    // the saved pull request state on december sessions (#632); never fails the webhook
    const stateEvent = toPullRequestStateEvent(event, payload)
    if (stateEvent) {
        try {
            await githubAppService.syncPullRequestState(stateEvent)
        } catch (err) {
            console.error('[GitHubApp Webhook] pull request state sync failed:', err)
        }
    }

    // inbox notices (replies, reviews, mentions, failed checks) never fail the webhook
    const activity = toGithubActivity(event, payload)
    if (activity) {
        try {
            await githubAppService.notifyGithubActivity(activity)
        } catch (err) {
            console.error('[GitHubApp Webhook] inbox notification failed:', err)
        }
    }

    // open pull request tabs read the pull request again (C11-A); never fails the webhook
    try {
        await pullRequestService.notifyPullRequestWebhook({ event: String(event), payload })
    } catch (err) {
        console.error('[GitHubApp Webhook] pull request live update failed:', err)
    }

    if (failed) throw new AppError('webhook event handling failed', 500)
    return sendSuccess(res, 'webhook processed successfully', null)
})

const getRepos = asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId || (req as any).user?.id
    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const { page, limit, search } = listInstallationReposQuerySchema.parse(req.query)

    // the cli reads a plain list here
    const { repos } = await githubAppService.getUserInstallationRepos({
        userId,
        page,
        limit,
        search,
    })
    return sendSuccess(res, 'repositories retrieved successfully', repos)
})

const getStatus = asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId || (req as any).user?.id
    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const status = await githubAppService.getUserInstallationStatus({ userId })
    return sendSuccess(res, 'installation status retrieved successfully', status)
})

export const githubAppController = {
    startInstall,
    startConnect,
    finishConnect,
    handleCallback,
    handleWebhook,
    getRepos,
    getStatus,
}
