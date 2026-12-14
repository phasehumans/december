import { describe, it, expect } from 'bun:test'

import { notificationRepository } from '../../src/modules/notification/notification.repository'
import { notificationService } from '../../src/modules/notification/notification.service'
import { AppError } from '../../src/shared/appError'

describe('Notification Service - Unit Tests', () => {
    describe('getNotifications', () => {
        it('should return paginated notifications for user', async () => {
            const original = notificationRepository.findManyNotifications
            const mockResult = {
                notifications: [
                    {
                        id: 'notif-1',
                        title: 'Welcome',
                        message: 'Hello world',
                        isRead: false,
                        type: 'INFO' as const,
                        link: null,
                        createdAt: new Date(),
                    },
                ],
                pagination: {
                    total: 1,
                    page: 1,
                    limit: 20,
                    totalPages: 1,
                },
            }
            notificationRepository.findManyNotifications = (async () => mockResult) as any

            try {
                const res = await notificationService.getNotifications({ userId: 'user-1' })
                expect(res as any).toEqual(mockResult)
            } finally {
                notificationRepository.findManyNotifications = original
            }
        })
    })

    describe('getUnreadCount', () => {
        it('should return unread notification count for user', async () => {
            const original = notificationRepository.countUnreadNotifications
            const originalWaiting = notificationRepository.countUnreadWaiting
            notificationRepository.countUnreadNotifications = (async (
                _userId: string,
                category?: string
            ) => (category === 'MENTION' ? 2 : 5)) as any
            notificationRepository.countUnreadWaiting = (async () => 1) as any

            try {
                const res = await notificationService.getUnreadCount({ userId: 'user-1' })
                expect(res).toEqual({ count: 5, mentions: 2, questions: 1 })
            } finally {
                notificationRepository.countUnreadNotifications = original
                notificationRepository.countUnreadWaiting = originalWaiting
            }
        })
    })

    describe('getNotificationById', () => {
        it('should return notification by id', async () => {
            const original = notificationRepository.findNotificationById
            const mockNotification = {
                id: 'notif-1',
                title: 'Welcome',
                message: 'Hello world',
                isRead: false,
                type: 'INFO' as const,
                link: null,
                createdAt: new Date(),
            }
            notificationRepository.findNotificationById = (async () => mockNotification) as any

            try {
                const res = await notificationService.getNotificationById({
                    userId: 'user-1',
                    id: 'notif-1',
                })
                expect(res as any).toEqual(mockNotification)
            } finally {
                notificationRepository.findNotificationById = original
            }
        })
    })

    describe('markAsRead', () => {
        it('should throw AppError 404 if notification not found', async () => {
            const originalFindFirst = notificationRepository.findFirstNotification
            notificationRepository.findFirstNotification = (async () => null) as any

            try {
                await expect(
                    notificationService.markAsRead({ userId: 'user-1', id: 'non-existent' })
                ).rejects.toThrow(new AppError('notification not found', 404))
            } finally {
                notificationRepository.findFirstNotification = originalFindFirst
            }
        })

        it('should update notification read status if exists', async () => {
            const originalFindFirst = notificationRepository.findFirstNotification
            const originalUpdate = notificationRepository.updateNotificationRead

            notificationRepository.findFirstNotification = (async () => ({ id: 'notif-1' })) as any
            notificationRepository.updateNotificationRead = (async () => ({
                id: 'notif-1',
                isRead: true,
            })) as any

            try {
                const res = await notificationService.markAsRead({
                    userId: 'user-1',
                    id: 'notif-1',
                })
                expect(res as any).toEqual({ id: 'notif-1', isRead: true })
            } finally {
                notificationRepository.findFirstNotification = originalFindFirst
                notificationRepository.updateNotificationRead = originalUpdate
            }
        })
    })

    describe('markAsUnread', () => {
        it('should throw AppError 404 if notification not found', async () => {
            const originalFindFirst = notificationRepository.findFirstNotification
            notificationRepository.findFirstNotification = (async () => null) as any

            try {
                await expect(
                    notificationService.markAsUnread({ userId: 'user-1', id: 'non-existent' })
                ).rejects.toThrow(new AppError('notification not found', 404))
            } finally {
                notificationRepository.findFirstNotification = originalFindFirst
            }
        })
    })

    describe('deleteNotification', () => {
        it('should throw AppError 404 if notification to delete does not exist', async () => {
            const originalFindFirst = notificationRepository.findFirstNotification
            notificationRepository.findFirstNotification = (async () => null) as any

            try {
                await expect(
                    notificationService.deleteNotification({ userId: 'user-1', id: 'notif-999' })
                ).rejects.toThrow(new AppError('notification not found', 404))
            } finally {
                notificationRepository.findFirstNotification = originalFindFirst
            }
        })

        it('should delete notification if exists', async () => {
            const originalFindFirst = notificationRepository.findFirstNotification
            const originalDelete = notificationRepository.deleteNotification

            notificationRepository.findFirstNotification = (async () => ({ id: 'notif-1' })) as any
            notificationRepository.deleteNotification = (async () => ({ id: 'notif-1' })) as any

            try {
                const res = await notificationService.deleteNotification({
                    userId: 'user-1',
                    id: 'notif-1',
                })
                expect(res as any).toEqual({ id: 'notif-1' })
            } finally {
                notificationRepository.findFirstNotification = originalFindFirst
                notificationRepository.deleteNotification = originalDelete
            }
        })
    })

    describe('sendNotificationToUser', () => {
        it('should create a notification with default type INFO', async () => {
            const originalCreate = notificationRepository.createNotification
            let createdPayload: any = null

            notificationRepository.createNotification = (async (data: any) => {
                createdPayload = data
                return { id: 'notif-new', ...data }
            }) as any

            try {
                const res = await notificationService.sendNotificationToUser({
                    userId: 'user-1',
                    title: 'Alert',
                    message: 'System notification',
                })

                expect(createdPayload.type).toBe('INFO')
                expect(res.title).toBe('Alert')
            } finally {
                notificationRepository.createNotification = originalCreate
            }
        })
    })

    describe('deleteAllReadNotification', () => {
        it('should delete all read notifications for a user', async () => {
            const originalDeleteMany = notificationRepository.deleteManyReadNotifications
            notificationRepository.deleteManyReadNotifications = (async (userId: string) => ({
                count: 3,
            })) as any

            try {
                const res = await notificationService.deleteAllReadNotification({
                    userId: 'user-1',
                })
                expect(res).toEqual({ count: 3 })
            } finally {
                notificationRepository.deleteManyReadNotifications = originalDeleteMany
            }
        })
    })

    describe('markAllAsRead', () => {
        it('should mark every unread notification of the user as read', async () => {
            const original = notificationRepository.updateAllNotificationsRead
            let calledWith: string | null = null
            notificationRepository.updateAllNotificationsRead = (async (userId: string) => {
                calledWith = userId
                return { count: 4 }
            }) as any

            try {
                const res = await notificationService.markAllAsRead({ userId: 'user-1' })
                expect(calledWith as unknown as string).toBe('user-1')
                expect(res).toEqual({ updated: 4 })
            } finally {
                notificationRepository.updateAllNotificationsRead = original
            }
        })
    })

    describe('sendNotificationToUser category', () => {
        it('should save the category and default to GENERAL', async () => {
            const originalCreate = notificationRepository.createNotification
            const payloads: any[] = []
            notificationRepository.createNotification = (async (data: any) => {
                payloads.push(data)
                return { id: `notif-${payloads.length}`, ...data }
            }) as any

            try {
                await notificationService.sendNotificationToUser({
                    userId: 'user-1',
                    title: 'maya-k commented on #482',
                    message: 'Can we keep the old retry count?',
                    category: 'MENTION',
                    toast: true,
                })
                await notificationService.sendNotificationToUser({
                    userId: 'user-1',
                    title: 'Credits Added',
                    message: 'Added $5.00',
                })
                expect(payloads[0].category).toBe('MENTION')
                expect(payloads[1].category).toBe('GENERAL')
            } finally {
                notificationRepository.createNotification = originalCreate
            }
        })
    })
})
