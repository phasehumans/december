import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import {
    notificationAPI,
    type InboxFilter,
    type Notification,
    type UnreadCount,
} from '../api/notification'
import { isWaitingItem } from '../lib/notificationLinks'

type NotificationPage = { notifications: Notification[] }
type NotificationCache = { pages: NotificationPage[] } | undefined

const mapPages = (old: NotificationCache, fn: (list: Notification[]) => Notification[]) => {
    if (!old?.pages) return old
    return {
        ...old,
        pages: old.pages.map((p) => ({ ...p, notifications: fn(p.notifications ?? []) })),
    }
}

const findCached = (queryClient: ReturnType<typeof useQueryClient>, id: string) => {
    for (const [, data] of queryClient.getQueriesData<NotificationCache>({
        queryKey: ['notifications'],
    })) {
        const hit = data?.pages?.flatMap((p) => p.notifications ?? []).find((n) => n.id === id)
        if (hit) return hit
    }
    return undefined
}

/** how long "Could not delete the notification" stays at the top of the list */
export const INBOX_NOTICE_MS = 4000

// inbox data for the desktop popover and the mobile inbox sheet. every filter lives under
// the ['notifications', filter] key, so reads and deletes stay in sync with the unread badge
export const useInbox = (enabled: boolean, filter: InboxFilter = 'all') => {
    const queryClient = useQueryClient()

    const query = useInfiniteQuery({
        queryKey: ['notifications', filter],
        queryFn: ({ pageParam = 1 }) =>
            notificationAPI.getNotifications({
                page: pageParam,
                limit: 20,
                ...(filter === 'mentions' ? { category: 'MENTION' as const } : {}),
            }),
        getNextPageParam: (lastPage) => {
            const { page, totalPages } = lastPage.pagination
            return page < totalPages ? page + 1 : undefined
        },
        initialPageParam: 1,
        enabled,
    })

    const notifications = React.useMemo(
        () => query.data?.pages.flatMap((p) => p.notifications) ?? [],
        [query.data]
    )

    // N4: why an action failed, one line at the top of the list for a few seconds
    const [notice, setNotice] = React.useState<string | null>(null)
    const noticeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const say = (text: string) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        setNotice(text)
        noticeTimer.current = setTimeout(() => setNotice(null), INBOX_NOTICE_MS)
    }
    React.useEffect(
        () => () => {
            if (noticeTimer.current) clearTimeout(noticeTimer.current)
        },
        []
    )

    const refresh = () => {
        queryClient.invalidateQueries({ queryKey: ['notifications'] })
        queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] })
    }

    // moves one item between read and unread in every cached list and in the unread counts,
    // keeping the { count, mentions, questions } shape the bell reads
    const setRead = (id: string, isRead: boolean) => {
        const cached = findCached(queryClient, id)
        const changes = cached ? cached.isRead !== isRead : isRead
        queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: NotificationCache) =>
            mapPages(old, (list) => list.map((n) => (n.id === id ? { ...n, isRead } : n)))
        )
        if (!changes) return
        const step = isRead ? -1 : 1
        const isMention = cached?.category === 'MENTION'
        const isQuestion = cached ? isWaitingItem(cached) : false
        queryClient.setQueryData(['notifications-unread-count'], (old: UnreadCount | undefined) =>
            old
                ? {
                      count: Math.max(0, old.count + step),
                      mentions: isMention ? Math.max(0, (old.mentions ?? 0) + step) : old.mentions,
                      questions: isQuestion
                          ? Math.max(0, (old.questions ?? 0) + step)
                          : old.questions,
                  }
                : old
        )
    }

    const markAsRead = useMutation({
        mutationFn: notificationAPI.markAsRead,
        onMutate: (id: string) => setRead(id, true),
        onSettled: refresh,
    })

    const markAsUnread = useMutation({
        mutationFn: notificationAPI.markAsUnread,
        onMutate: (id: string) => setRead(id, false),
        onSettled: refresh,
    })

    const markAllAsRead = useMutation({
        mutationFn: notificationAPI.markAllAsRead,
        onMutate: () => {
            queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: NotificationCache) =>
                mapPages(old, (list) => list.map((n) => ({ ...n, isRead: true })))
            )
            queryClient.setQueryData(['notifications-unread-count'], {
                count: 0,
                mentions: 0,
                questions: 0,
            })
        },
        onError: () => say('Could not mark all as read'),
        onSettled: refresh,
    })

    const remove = useMutation({
        mutationFn: notificationAPI.deleteNotification,
        onMutate: (id: string) => {
            queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: NotificationCache) =>
                mapPages(old, (list) => list.filter((n) => n.id !== id))
            )
        },
        onError: () => say('Could not delete the notification'),
        onSettled: refresh,
    })

    const clearRead = useMutation({
        mutationFn: notificationAPI.deleteAllRead,
        onMutate: () => {
            queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: NotificationCache) =>
                mapPages(old, (list) => list.filter((n) => !n.isRead))
            )
        },
        onError: () => say('Could not delete the read notifications'),
        onSettled: refresh,
    })

    // nothing under All. Mentions can be empty while All is not, so that list does not count
    const all = queryClient.getQueryData<NotificationCache>(['notifications', 'all'])
    const isInboxEmpty =
        all !== undefined && all.pages.every((page) => (page.notifications ?? []).length === 0)

    return {
        notifications,
        isInboxEmpty,
        isLoading: query.isLoading,
        // N1: the first load failed and there is nothing to show
        isError: query.isError && notifications.length === 0,
        refetch: query.refetch,
        notice,
        hasNextPage: query.hasNextPage,
        fetchNextPage: query.fetchNextPage,
        isFetchingNextPage: query.isFetchingNextPage,
        markAsRead,
        markAsUnread,
        markAllAsRead,
        remove,
        clearRead,
    }
}
