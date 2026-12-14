import { ZodError } from 'zod'

import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    updateNameSchema,
    changePasswordSchema,
    updateNotificationSchema,
    updateOnboardingSchema,
    updateSessionDefaultsSchema,
    updateToolDenyRulesSchema,
    updatePreferencesSchema,
    updatePullRequestSettingsSchema,
    updateSandboxSettingsSchema,
    submitFeedbackSchema,
    unsubscribeQuerySchema,
} from './setting.schema'
import { settingService } from './setting.service'

import type { Request, Response } from 'express'

const getMe = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.getMe({ userId })
    return sendSuccess(res, 'info fetched successfully', result)
})

const getProfile = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.getProfile({ userId })
    return sendSuccess(res, 'profile fetched successfully', result)
})

const updateName = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parseData = updateNameSchema.parse(req.body)
    const { name } = parseData

    const result = await settingService.updateName({ userId, name })
    return sendSuccess(res, 'name updated successfully', result)
})

const changePassword = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined
    const sessionId = req.user?.sessionId as string | undefined

    if (!userId || !sessionId) {
        throw new AppError('unauthorized', 401)
    }

    const parseData = changePasswordSchema.parse(req.body)

    const result = await settingService.changePassword({ ...parseData, userId, sessionId })
    return sendSuccess(res, 'password saved', result)
})

const updateNotifications = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const settings = updateNotificationSchema.parse(req.body)
    const result = await settingService.updateNotifications({ userId, settings })
    return sendSuccess(res, 'notifications preferences updated', result)
})

const updateSessionDefaults = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { defaultPlanFirst } = updateSessionDefaultsSchema.parse(req.body)
    const result = await settingService.updateSessionDefaults({ userId, defaultPlanFirst })
    return sendSuccess(res, 'session defaults updated', result)
})

const updatePreferences = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const preferences = updatePreferencesSchema.parse(req.body)
    const result = await settingService.updatePreferences({ userId, preferences })
    return sendSuccess(res, 'preferences updated', result)
})

const getToolDenyRules = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined
    if (!userId) {
        throw new AppError('unauthorized', 401)
    }
    const result = await settingService.getToolDenyRules({ userId })
    return sendSuccess(res, 'permission rules fetched', result)
})

const updateToolDenyRules = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined
    if (!userId) {
        throw new AppError('unauthorized', 401)
    }
    const { rules } = updateToolDenyRulesSchema.parse(req.body)
    const result = await settingService.updateToolDenyRules({ userId, rules })
    return sendSuccess(res, 'permission rules updated', result)
})

const getPullRequestSettings = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.getPullRequestSettings({ userId })
    return sendSuccess(res, 'pull request settings fetched successfully', result)
})

const updatePullRequestSettings = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const settings = updatePullRequestSettingsSchema.parse(req.body)
    const result = await settingService.updatePullRequestSettings({ userId, settings })
    return sendSuccess(res, 'pull request settings updated', result)
})

const getSandboxSettings = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.getSandboxSettings({ userId })
    return sendSuccess(res, 'sandbox settings fetched successfully', result)
})

const updateSandboxSettings = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const settings = updateSandboxSettingsSchema.parse(req.body)
    const result = await settingService.updateSandboxSettings({ userId, settings })
    return sendSuccess(res, 'sandbox settings updated', result)
})

const getOnboarding = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.getOnboarding({ userId })
    return sendSuccess(res, 'onboarding fetched successfully', result)
})

const updateOnboarding = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { step } = updateOnboardingSchema.parse(req.body)

    const result = await settingService.updateOnboarding({ userId, step })
    return sendSuccess(res, 'onboarding updated successfully', result)
})

const completeOnboarding = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await settingService.completeOnboarding({ userId })
    return sendSuccess(res, 'onboarding completed successfully', result)
})

const submitFeedback = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parseData = submitFeedbackSchema.parse(req.body)
    const { rating, feedback, kind, sessionId, reason, error } = parseData

    const result = await settingService.submitFeedback({
        userId,
        rating,
        feedback,
        kind,
        sessionId,
        reason,
        error,
    })
    return sendSuccess(res, 'feedback submitted successfully', result)
})

// the link in announcement emails opens a browser page, so these two answer with html,
// not json. the GET only asks; link scanners that open it change nothing
const simplePage = (title: string, content: string) =>
    `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${title}</title></head><body style="font-family: system-ui, sans-serif; background: #141414; color: #ededed; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0;">${content}</body></html>`

const unsubscribePage = (content: string) => simplePage('Unsubscribe', content)

const escapeAttr = (value: string) => value.replace(/[^A-Za-z0-9-]/g, '')

// a person opens the link in a browser: a link that is not valid gets a page, not JSON
const sendInvalidLinkPage = (res: Response, error: unknown) => {
    if (!(error instanceof ZodError) && !(error instanceof AppError && error.statusCode === 400)) {
        throw error
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res.status(400).send(unsubscribePage('<p>This unsubscribe link is not valid.</p>'))
}

const showUnsubscribe = asyncHandler(async (req: Request, res: Response) => {
    let link: { u: string; t: string }
    try {
        link = unsubscribeQuerySchema.parse(req.query)
        await settingService.checkUnsubscribe({ userId: link.u, token: link.t })
    } catch (error) {
        return sendInvalidLinkPage(res, error)
    }
    const { u, t } = link
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res
        .status(200)
        .send(
            unsubscribePage(
                `<form method="post" style="display: flex; flex-direction: column; align-items: center; gap: 16px;"><p style="margin: 0;">Stop product emails from December?</p><input type="hidden" name="u" value="${escapeAttr(u)}" /><input type="hidden" name="t" value="${escapeAttr(t)}" /><button type="submit" style="font: inherit; padding: 8px 16px; border-radius: 6px; border: 0; background: #ededed; color: #141414; cursor: pointer;">Unsubscribe</button></form>`
            )
        )
})

// the form on the page sends u and t in the body. a mail app's one-click unsubscribe
// (List-Unsubscribe-Post, RFC 8058) posts to the link itself, so they are in the query
const unsubscribe = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { u, t } = unsubscribeQuerySchema.parse({
            u: req.body?.u ?? req.query.u,
            t: req.body?.t ?? req.query.t,
        })
        await settingService.unsubscribe({ userId: u, token: t })
    } catch (error) {
        return sendInvalidLinkPage(res, error)
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res
        .status(200)
        .send(unsubscribePage('<p>You will not get product emails from December anymore.</p>'))
})

export const settingController = {
    showUnsubscribe,
    unsubscribe,
    getMe,
    getProfile,
    updateName,
    changePassword,
    updateNotifications,
    updateSessionDefaults,
    getToolDenyRules,
    updateToolDenyRules,
    updatePreferences,
    getPullRequestSettings,
    updatePullRequestSettings,
    getSandboxSettings,
    updateSandboxSettings,
    getOnboarding,
    updateOnboarding,
    completeOnboarding,
    submitFeedback,
}
