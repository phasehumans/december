import { describe, expect, test } from 'bun:test'

import { archivedTooltip } from '../src/features/sessions/lib/archiveDelete'

describe('archivedTooltip', () => {
    const DAY = 24 * 60 * 60 * 1000
    const now = Date.parse('2026-12-21T12:00:00.000Z')
    const daysAgo = (days: number) => new Date(now - days * DAY).toISOString()

    test('counts the days left of the 30', () => {
        expect(archivedTooltip({ archivedAt: daysAgo(0) }, now)).toBe(
            'Archived, deleted in 30 days'
        )
        expect(archivedTooltip({ archivedAt: daysAgo(18) }, now)).toBe(
            'Archived, deleted in 12 days'
        )
    })

    test('says within a day at the end', () => {
        expect(archivedTooltip({ archivedAt: daysAgo(29.5) }, now)).toBe(
            'Archived, deleted within a day'
        )
        expect(archivedTooltip({ archivedAt: daysAgo(31) }, now)).toBe(
            'Archived, deleted within a day'
        )
    })

    test('an open or draft pull request keeps the session', () => {
        expect(archivedTooltip({ archivedAt: daysAgo(40), prState: 'open' }, now)).toBe(
            'Archived, kept while its pull request is open'
        )
        expect(archivedTooltip({ archivedAt: daysAgo(40), prState: 'draft' }, now)).toBe(
            'Archived, kept while its pull request is open'
        )
    })

    test('no date: the plain text', () => {
        expect(archivedTooltip({ archivedAt: null }, now)).toBe('This session is archived')
    })
})
