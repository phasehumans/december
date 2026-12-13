import { describe, expect, test } from 'bun:test'

import { isInAppLink, shouldOpenAnnouncement } from './rules'

const base = {
    isAuthenticated: true,
    isHome: true,
    isPhone: false,
    isSuperCrewOpen: false,
    isDone: false,
    isPictureSettled: true,
}

describe('shouldOpenAnnouncement', () => {
    test('opens on Home on a computer', () => {
        expect(shouldOpenAnnouncement(base)).toBe(true)
    })

    test('stays closed off Home, signed out and on phones', () => {
        expect(shouldOpenAnnouncement({ ...base, isHome: false })).toBe(false)
        expect(shouldOpenAnnouncement({ ...base, isAuthenticated: false })).toBe(false)
        expect(shouldOpenAnnouncement({ ...base, isPhone: true })).toBe(false)
    })

    test('waits while Super Crew is open, after a close in this visit, and for the picture', () => {
        expect(shouldOpenAnnouncement({ ...base, isSuperCrewOpen: true })).toBe(false)
        expect(shouldOpenAnnouncement({ ...base, isDone: true })).toBe(false)
        expect(shouldOpenAnnouncement({ ...base, isPictureSettled: false })).toBe(false)
    })
})

describe('isInAppLink', () => {
    test('app paths stay in the app, other hosts do not', () => {
        expect(isInAppLink('/settings/models')).toBe(true)
        expect(isInAppLink('//evil.example.com')).toBe(false)
        expect(isInAppLink('https://github.com/apps/trydecember')).toBe(false)
    })
})
