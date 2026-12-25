import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { notificationAPI } from '../api/notification'

import { canShowAppBadge, setAppBadge } from '@/shared/lib/appBadge'
import { unreadRefetchInterval } from '@/shared/lib/liveSocket'

/** the icon number of the installed app: questions and spend limit pauses that wait (W5-A) */
export const useAppBadge = (isAuthenticated: boolean) => {
    const isOn = isAuthenticated && canShowAppBadge()
    const { data } = useQuery({
        queryKey: ['notifications-unread-count'],
        queryFn: notificationAPI.getUnreadCount,
        enabled: isOn,
        refetchInterval: unreadRefetchInterval,
    })
    const waiting = data ? (data.questions ?? 0) : null

    React.useEffect(() => {
        if (isOn && waiting !== null) void setAppBadge(waiting)
    }, [isOn, waiting])
}
