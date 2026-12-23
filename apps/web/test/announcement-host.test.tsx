import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, act } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { AnnouncementHost } =
    await import('../src/features/announcements/components/AnnouncementHost')

const host = (isHome: boolean) => (
    <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
            <AnnouncementHost isHome={isHome} />
        </MemoryRouter>
    </QueryClientProvider>
)

describe('AnnouncementHost', () => {
    afterEach(() => {
        cleanup()
        useAppStore.setState({ isSuperCrewOpen: false })
    })

    test('the Super Crew card stays on Home and closes when Home is left (#679)', () => {
        useAppStore.setState({ isAuthenticated: false, isSuperCrewOpen: true })
        const view = render(host(true))
        expect(useAppStore.getState().isSuperCrewOpen).toBe(true)
        act(() => view.rerender(host(false)))
        expect(useAppStore.getState().isSuperCrewOpen).toBe(false)
    })
})
