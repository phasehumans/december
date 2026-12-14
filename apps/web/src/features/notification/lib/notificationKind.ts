import {
    AlertCircle,
    AtSign,
    Bell,
    CheckCircle2,
    GitPullRequest,
    LogIn,
    MessageCircleQuestion,
    PauseCircle,
    Wallet,
    XCircle,
    type LucideIcon,
} from 'lucide-react'

import type { Notification } from '../api/notification'

/**
 * What an inbox item is about (D2-B). The server saves no kind, so it comes from the
 * category, type, title and link that the server writes (notification.utils eventMessage,
 * githubapp, billing, auth).
 */
export type NotificationKind =
    | 'question'
    | 'paused'
    | 'failed'
    | 'mention'
    | 'pr'
    | 'done'
    | 'credits'
    | 'creditsLow'
    | 'signin'
    | 'warning'
    | 'info'

type KindInput = Pick<Notification, 'title' | 'type' | 'link' | 'category'>

const isSessionLink = (link: string | null) => !!link && /^\/sessions?\//.test(link)

export const notificationKind = (n: KindInput): NotificationKind => {
    const title = n.title ?? ''
    const link = n.link ?? null
    if (n.category === 'MENTION') return 'mention'
    // agent questions and spend limit pauses: the two WARNING items that open a session
    if (n.type === 'WARNING' && isSessionLink(link)) {
        return title === 'December needs your input' ? 'question' : 'paused'
    }
    if (title === 'Your credits are low') return 'creditsLow'
    if (title.startsWith('New sign-in')) return 'signin'
    if (n.type === 'ERROR' || title.startsWith('Checks failed')) return 'failed'
    if (/^#\d+\s/.test(title) || (link && /github\.com\/.+\/pull\//.test(link))) return 'pr'
    if (/credit/i.test(title) || (link && link.startsWith('/settings/billing'))) return 'credits'
    if (n.type === 'SUCCESS') return 'done'
    if (n.type === 'WARNING') return 'warning'
    return 'info'
}

export const KIND_ICON: Record<NotificationKind, LucideIcon> = {
    question: MessageCircleQuestion,
    paused: PauseCircle,
    failed: XCircle,
    mention: AtSign,
    pr: GitPullRequest,
    done: CheckCircle2,
    credits: Wallet,
    creditsLow: Wallet,
    signin: LogIn,
    warning: AlertCircle,
    info: Bell,
}

/** D8-B: one button on items that wait for the user. Each one opens the item's link */
export const actionLabel = (n: KindInput): string | null => {
    if (!n.link) return null
    switch (notificationKind(n)) {
        case 'question':
            return 'Answer'
        case 'paused':
            return 'Continue'
        case 'creditsLow':
            return 'Add credits'
        default:
            return null
    }
}

export type InboxGroup<T> = { label: 'Today' | 'Yesterday' | 'Earlier'; items: T[] }

/** D5-B: Today, Yesterday, Earlier, in the list's order. Empty groups are left out */
export const groupByDay = <T extends { createdAt: string }>(
    items: T[],
    now: Date = new Date()
): InboxGroup<T>[] => {
    const startOfToday = new Date(now)
    startOfToday.setHours(0, 0, 0, 0)
    const startOfYesterday = new Date(startOfToday)
    startOfYesterday.setDate(startOfYesterday.getDate() - 1)

    const groups: InboxGroup<T>[] = [
        { label: 'Today', items: [] },
        { label: 'Yesterday', items: [] },
        { label: 'Earlier', items: [] },
    ]
    for (const item of items) {
        const at = new Date(item.createdAt).getTime()
        if (at >= startOfToday.getTime()) groups[0].items.push(item)
        else if (at >= startOfYesterday.getTime()) groups[1].items.push(item)
        else groups[2].items.push(item)
    }
    return groups.filter((g) => g.items.length > 0)
}
