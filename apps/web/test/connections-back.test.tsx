import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'
import { BrowserRouter } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, act } = await import('@testing-library/react')

import { useConnectionsNav } from '../src/features/connections/hooks/useConnectionsNav'

const realMatchMedia = window.matchMedia
const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
}

let nav: ReturnType<typeof useConnectionsNav>
const Page: React.FC = () => {
    nav = useConnectionsNav()
    return null
}

const go = (step: () => void) =>
    act(async () => {
        step()
        await new Promise((resolve) => setTimeout(resolve, 30))
    })
const path = () => window.location.pathname
const back = () => go(() => window.history.back())

describe('back on the Connections page', () => {
    beforeEach(() => {
        ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
            'http://localhost/start'
        )
        window.history.replaceState(null, '', '/start')
        window.history.pushState(
            { usr: { fromSettingsSheet: true }, key: 'a', idx: 1 },
            '',
            '/settings/connections/plugins'
        )
    })
    afterEach(() => {
        cleanup()
        window.matchMedia = realMatchMedia
    })

    test('phones: the tabs share one back step and remember the Settings sheet (B9)', async () => {
        setPhone(true)
        render(<Page />, { wrapper: BrowserRouter })
        await go(() => nav.toTab('skills'))
        await go(() => nav.toTab('mcps'))
        expect(path()).toBe('/settings/connections/mcps')
        expect(window.history.state.usr.fromSettingsSheet).toBe(true)
        await back()
        expect(path()).toBe('/start')
    })

    test('phones: from an item back to its tab, then out', async () => {
        setPhone(true)
        render(<Page />, { wrapper: BrowserRouter })
        await go(() => nav.toTab('skills'))
        await go(() => nav.toItem('skills', 'one'))
        await go(() => nav.toItem('skills', 'renamed', { replace: true }))
        expect(path()).toBe('/settings/connections/skills/renamed')
        await go(() => nav.toTab('skills'))
        expect(path()).toBe('/settings/connections/skills')
        expect(window.history.state.usr.fromSettingsSheet).toBe(true)
        await back()
        expect(path()).toBe('/start')
    })

    test('desktop: every tab stays its own step', async () => {
        setPhone(false)
        render(<Page />, { wrapper: BrowserRouter })
        await go(() => nav.toTab('skills'))
        await back()
        expect(path()).toBe('/settings/connections/plugins')
    })
})
