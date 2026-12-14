import { describe, expect, test } from 'bun:test'

import type { Notification } from '@/features/notification/api/notification'

import {
    actionLabel,
    groupByDay,
    notificationKind,
} from '@/features/notification/lib/notificationKind'

const item = (patch: Partial<Notification>): Notification => ({
    id: 'n1',
    userId: 'u1',
    title: 'A session finished',
    message: '"Fix login" is done.',
    isRead: false,
    type: 'SUCCESS',
    category: 'GENERAL',
    link: '/sessions/s1',
    createdAt: new Date().toISOString(),
    ...patch,
})

describe('inbox kinds (D2-B)', () => {
    test('reads the kind from what the server writes', () => {
        expect(
            notificationKind(item({ title: 'December needs your input', type: 'WARNING' }))
        ).toBe('question')
        expect(notificationKind(item({ title: 'Reached $5. Continue?', type: 'WARNING' }))).toBe(
            'paused'
        )
        expect(
            notificationKind(
                item({ title: 'Your credits are low', type: 'WARNING', link: '/settings/billing' })
            )
        ).toBe('creditsLow')
        expect(notificationKind(item({ title: 'ravi commented on #4', category: 'MENTION' }))).toBe(
            'mention'
        )
        expect(notificationKind(item({ title: 'A session failed', type: 'ERROR' }))).toBe('failed')
        expect(
            notificationKind(
                item({
                    title: 'Checks failed on #4',
                    type: 'INFO',
                    link: 'https://github.com/a/b/pull/4/checks',
                })
            )
        ).toBe('failed')
        expect(notificationKind(item({ title: '#479 merged', link: '/pull-requests' }))).toBe('pr')
        expect(
            notificationKind(item({ title: 'New sign-in: Chrome', type: 'WARNING', link: null }))
        ).toBe('signin')
        expect(notificationKind(item({ title: 'Credits added', link: '/settings/billing' }))).toBe(
            'credits'
        )
        expect(notificationKind(item({}))).toBe('done')
        expect(
            notificationKind(
                item({ title: 'Reconnect GitLab', type: 'WARNING', link: '/settings/connections' })
            )
        ).toBe('warning')
    })

    test('D8-B: only waiting items with a link get a button', () => {
        expect(actionLabel(item({ title: 'December needs your input', type: 'WARNING' }))).toBe(
            'Answer'
        )
        expect(actionLabel(item({ title: 'Reached $5. Continue?', type: 'WARNING' }))).toBe(
            'Continue'
        )
        expect(
            actionLabel(
                item({ title: 'Your credits are low', type: 'WARNING', link: '/settings/billing' })
            )
        ).toBe('Add credits')
        expect(actionLabel(item({}))).toBeNull()
        expect(
            actionLabel(item({ title: 'December needs your input', type: 'WARNING', link: null }))
        ).toBeNull()
    })
})

describe('day groups (D5-B)', () => {
    test('Today, Yesterday, Earlier in list order, empty groups left out', () => {
        const now = new Date('2026-12-14T15:00:00')
        const at = (iso: string) => item({ id: iso, createdAt: new Date(iso).toISOString() })
        const groups = groupByDay(
            [at('2026-12-14T09:00:00'), at('2026-12-13T23:59:00'), at('2026-12-01T10:00:00')],
            now
        )
        expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'Earlier'])
        expect(groups[1].items[0].id).toBe('2026-12-13T23:59:00')
        expect(groupByDay([at('2026-12-01T10:00:00')], now).map((g) => g.label)).toEqual([
            'Earlier',
        ])
    })
})
