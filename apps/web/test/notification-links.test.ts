import { describe, expect, test } from 'bun:test'

import { isWaitingItem } from '@/features/notification/lib/notificationLinks'

describe('isWaitingItem', () => {
    test('a WARNING that opens a session waits for the user, like the bell counts it', () => {
        expect(isWaitingItem({ type: 'WARNING', link: '/sessions/s1' })).toBe(true)
        expect(isWaitingItem({ type: 'WARNING', link: '/session/s1' })).toBe(true)
    })

    test('other items do not wait', () => {
        expect(isWaitingItem({ type: 'WARNING', link: '/settings/billing' })).toBe(false)
        expect(isWaitingItem({ type: 'WARNING', link: null })).toBe(false)
        expect(isWaitingItem({ type: 'SUCCESS', link: '/sessions/s1' })).toBe(false)
        expect(isWaitingItem({ type: 'ERROR', link: '/sessions/s1' })).toBe(false)
    })
})
