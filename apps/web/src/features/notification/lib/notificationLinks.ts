import { formatClock, formatListDate } from '@/shared/lib/format'
import { formatRelativeTime } from '@/shared/lib/relativeTime'

/** an app path (same tab) or a link to another site (new tab) */
export const isAppLink = (link: string) => link.startsWith('/')

/**
 * The Open button says where it goes (M3-b, I1). Same words on the phone sheet and the
 * desktop popover; unknown links fall back to "Open".
 */
export const openLabelForLink = (link: string) => {
    if (!isAppLink(link)) {
        if (/^https:\/\/github\.com\//.test(link)) return 'Open on GitHub'
        return 'Open'
    }
    if (link.startsWith('/pull-requests')) return 'View pull requests'
    if (link.startsWith('/settings/billing')) return 'Open billing'
    if (link.startsWith('/settings/usage')) return 'Open usage'
    if (link.startsWith('/settings/connections')) return 'Open connections'
    if (link.startsWith('/settings')) return 'Open settings'
    if (link.startsWith('/sessions/') || link.startsWith('/session/')) return 'Open session'
    if (link.startsWith('/sessions')) return 'View sessions'
    return 'Open'
}

/** I3: the short time beside a row's title: "now", "5m", "3h", "2d", then "Nov 24" */
export const shortTime = (iso?: string | null) => {
    const label = formatRelativeTime(iso)
    if (label === 'just now') return 'now'
    return label.replace(/ ago$/, '')
}

/**
 * an item that waits for the user: an agent question or a spend limit pause. the server
 * counts the same ones for the bell (a WARNING that opens a session)
 */
export const isWaitingItem = (n: { type: string; link: string | null }) =>
    n.type === 'WARNING' && !!n.link && /^\/sessions?\//.test(n.link)

/** exact time for an open notification (M1-a, N6): "Today, 2:14 PM", "Yesterday, 6:40 PM", "Nov 20, 9:02 AM" */
export const exactTime = (iso?: string | null) => {
    if (!iso) return ''
    const date = new Date(iso)
    if (isNaN(date.getTime())) return ''
    const time = formatClock(date)
    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    const days = Math.floor((startOfToday.getTime() - date.getTime()) / 86400000) + 1
    if (date >= startOfToday) return `Today, ${time}`
    if (days === 1) return `Yesterday, ${time}`
    return `${formatListDate(iso, startOfToday)}, ${time}`
}
