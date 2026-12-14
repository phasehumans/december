import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    NotificationParamsSchema,
    GetNotificationsQuerySchema,
    SessionReadParamsSchema,
    pushStatusSchema,
    pushSubscribeSchema,
    pushUnsubscribeSchema,
} from './notification.schema'
import { notificationService } from './notification.service'

import type { Request, Response } from 'express'

const getNotifications = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const query = GetNotificationsQuerySchema.parse(req.query)
    const result = await notificationService.getNotifications({
        userId,
        page: query.page,
        limit: query.limit,
        isRead: query.isRead,
        category: query.category,
    })
    return sendSuccess(res, 'notifications fetched successfully', result)
})

const getUnreadCount = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await notificationService.getUnreadCount({ userId })
    return sendSuccess(res, 'unread notification count fetched successfully', result)
})

const getNotificationById = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parsedParams = NotificationParamsSchema.parse(req.params)
    const { id } = parsedParams

    const notification = await notificationService.getNotificationById({ userId, id })

    if (!notification) {
        throw new AppError('notification not found', 404)
    }

    // mark as read when fetched in detail
    if (!notification.isRead) {
        await notificationService.markAsRead({ userId, id })
        notification.isRead = true
    }

    return sendSuccess(res, 'notification fetched successfully', notification)
})

const markAsRead = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parsedParams = NotificationParamsSchema.parse(req.params)
    const { id } = parsedParams

    const result = await notificationService.markAsRead({ userId, id })
    return sendSuccess(res, 'notification marked as read', result)
})

const markAsUnread = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parsedParams = NotificationParamsSchema.parse(req.params)
    const { id } = parsedParams

    const result = await notificationService.markAsUnread({ userId, id })
    return sendSuccess(res, 'notification marked as unread', result)
})

const deleteNotification = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const parsedParams = NotificationParamsSchema.parse(req.params)
    const { id } = parsedParams

    await notificationService.deleteNotification({ userId, id })
    return sendSuccess(res, 'notification deleted successfully', null)
})

const deleteAllReadNotification = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    await notificationService.deleteAllReadNotification({ userId })
    return sendSuccess(res, 'read notifications deleted successfully', null)
})

const markAllAsRead = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await notificationService.markAllAsRead({ userId })
    return sendSuccess(res, 'notifications marked as read', result)
})

// N6: the user opened a session, so its unread items are read
const markSessionRead = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { sessionId } = SessionReadParamsSchema.parse(req.params)
    const result = await notificationService.markSessionRead({ userId, sessionId })
    return sendSuccess(res, 'session notifications marked as read', result)
})

const getPushConfig = asyncHandler(async (_req: Request, res: Response) => {
    const result = await notificationService.getPushConfig({})
    return sendSuccess(res, 'push config fetched', result)
})

const getPushStatus = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { endpoint } = pushStatusSchema.parse(req.body)
    const result = await notificationService.getPushStatus({ userId, endpoint })
    return sendSuccess(res, 'push status fetched', result)
})

const subscribePush = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { endpoint, keys } = pushSubscribeSchema.parse(req.body)
    const result = await notificationService.subscribePush({
        userId,
        authSessionId: req.user?.sessionId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent: req.get('user-agent'),
    })
    return sendSuccess(res, 'push turned on for this browser', result, 201)
})

const unsubscribePush = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { endpoint } = pushUnsubscribeSchema.parse(req.body)
    const result = await notificationService.unsubscribePush({ userId, endpoint })
    return sendSuccess(res, 'push turned off for this browser', result)
})

export const notificationController = {
    getPushConfig,
    getPushStatus,
    subscribePush,
    unsubscribePush,
    getNotifications,
    getUnreadCount,
    getNotificationById,
    markAsRead,
    markAsUnread,
    deleteNotification,
    deleteAllReadNotification,
    markAllAsRead,
    markSessionRead,
}
