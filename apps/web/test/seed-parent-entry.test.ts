import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

import { parentPathFor, seedParentEntry } from '../src/shared/lib/seedParentEntry'

const realMatchMedia = window.matchMedia

// history needs a real origin: about:blank ignores pushState and replaceState
;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
    'http://localhost:3000/'
)

const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
}

// a fresh entry, as a new tab or a link from another site opens it
const openFresh = (path: string) => {
    window.history.replaceState(null, '', path)
}

afterEach(() => {
    window.matchMedia = realMatchMedia
})

describe('parentPathFor', () => {
    test('a session sits on the sessions list', () => {
        expect(parentPathFor('/sessions/fix-login')).toBe('/sessions')
        expect(parentPathFor('/session/abc')).toBe('/sessions')
        expect(parentPathFor('/project/abc')).toBe('/sessions')
    })

    test('a settings page sits on home', () => {
        expect(parentPathFor('/settings/account')).toBe('/')
        expect(parentPathFor('/profile/billing')).toBe('/')
    })

    test('top-level pages have no parent', () => {
        for (const path of ['/', '/sessions', '/pull-requests', '/settings', '/activate']) {
            expect(parentPathFor(path)).toBeNull()
        }
    })
})

describe('seedParentEntry', () => {
    test('phone, fresh session link: the list goes behind it', () => {
        setPhone(true)
        openFresh('/sessions/fix-login?tab=changes#x')
        const replace = spyOn(History.prototype, 'replaceState')
        seedParentEntry()
        expect(replace.mock.calls.map((call) => call[2])).toEqual(['/sessions'])
        replace.mockRestore()
        expect(window.location.pathname).toBe('/sessions/fix-login')
        expect(window.location.search).toBe('?tab=changes')
        expect(window.location.hash).toBe('#x')
        expect(window.history.state.idx).toBe(1)
    })

    test('a reload keeps the router state and adds nothing', () => {
        setPhone(true)
        window.history.replaceState({ usr: null, key: 'k', idx: 3 }, '', '/sessions/fix-login')
        seedParentEntry()
        expect(window.history.state.idx).toBe(3)
    })

    test('desktop adds nothing', () => {
        setPhone(false)
        openFresh('/sessions/fix-login')
        seedParentEntry()
        expect(window.history.state).toBeNull()
    })

    test('a top-level page adds nothing', () => {
        setPhone(true)
        openFresh('/pull-requests')
        seedParentEntry()
        expect(window.history.state).toBeNull()
    })
})
