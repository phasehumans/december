import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, afterEach } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

import { useAppStore } from '../src/app/store'
import { HomeHeader } from '../src/features/home/components/HomeHeader'
import { NotificationsPopover } from '../src/features/navigation/components/NotificationsPopover'
import { ProfileBillingSettings } from '../src/features/profile/components/ProfileBillingSettings'
import { ProfileRepositoriesSettings } from '../src/features/profile/components/ProfileRepositoriesSettings'
import { ProfileSecretsSettings } from '../src/features/profile/components/ProfileSecretsSettings'
import { ProfileSettingsContent } from '../src/features/profile/components/ProfileSettingsContent'
import { ProfileRepositoriesPageSkeleton } from '../src/features/profile/components/ProfileSettingsSkeleton'
import { ProfileUsageSettings } from '../src/features/profile/components/ProfileUsageSettings'
import { SECRETS_GRID } from '../src/features/profile/components/settingsStyles'
import { SessionListSkeleton } from '../src/features/sessions/components/SessionListSkeleton'
import {
    isSkeletonPreviewActive,
    setSkeletonPreview,
    FORCE_SKELETON_PREVIEW,
} from '../src/shared/lib/skeletonPreview'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

/** the desktop skeleton rows of the Secrets list: hidden on phones, on the SECRETS_GRID columns */
const secretsDesktopRows = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.hidden.lg\\:grid')).filter((row) =>
        row.className.includes(SECRETS_GRID)
    )

const { render, cleanup } = await import('@testing-library/react')

afterEach(() => {
    cleanup()
    setSkeletonPreview(null)
    useAppStore.setState({
        isAuthenticated: false,
    })
})

describe('Skeleton UI Standards & Preview Mode', () => {
    test('skeleton preview helper is active when flag or override is enabled', () => {
        expect(FORCE_SKELETON_PREVIEW).toBe(false)
        setSkeletonPreview(true)
        expect(isSkeletonPreviewActive()).toBe(true)
        setSkeletonPreview(false)
        expect(isSkeletonPreviewActive()).toBe(false)
        setSkeletonPreview(null)
    })

    test('SessionListSkeleton renders two-line rows for desktop and phones', () => {
        const { container } = render(<SessionListSkeleton />)
        expect(container.querySelectorAll('[data-skeleton-row]').length).toBeGreaterThanOrEqual(7)
    })

    test('Account shows its real words while the profile loads; only the values are grey', () => {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false, queryFn: () => new Promise(() => {}) } },
        })
        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ProfileSettingsContent
                        isLoading
                        resolvedName=""
                        onOpenNameModal={() => undefined}
                        onNotificationChange={() => undefined}
                        onSignOut={() => undefined}
                        onOpenSignOutAllSessionsModal={() => undefined}
                        onOpenDeleteAccountModal={() => undefined}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )
        for (const words of ['Account', 'Profile', 'Notifications', 'Devices', 'Data']) {
            expect(container.textContent).toContain(words)
        }
        // no sample name or "No email set" before the answer
        expect(container.textContent).not.toContain('No email set')
        expect(container.querySelector('[data-words="name@example.com"]')).not.toBeNull()
    })

    test('The Repositories page skeleton has a real header, description, search input, Connect button, and skeleton cards only', () => {
        const { container } = render(<ProfileRepositoriesPageSkeleton />)

        // Real header and description
        expect(container.textContent).toContain('Repositories')
        expect(container.textContent).toContain(
            'Repositories December can work in. Use one as @repos:name.'
        )

        // Real search input and button
        const searchInput = container.querySelector('input[placeholder="Search repositories"]')
        expect(searchInput).not.toBeNull()
        expect(container.textContent).toContain('Add from GitHub')

        // Skeletons only for repository cards without harsh card borders
        const cardGrid = container.querySelector('.grid.grid-cols-1.md\\:grid-cols-2')
        expect(cardGrid).not.toBeNull()
        expect(cardGrid?.children.length).toBe(6)
        for (const card of Array.from(cardGrid?.children || [])) {
            expect((card as HTMLElement).className).not.toContain('border-[#242323]')
        }
    })

    test('HomeHeader shows the Docs pill to signed-in users, with no loader', () => {
        useAppStore.setState({ isAuthenticated: true })

        const queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
            },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <HomeHeader isAuthenticated={true} />
                </MemoryRouter>
            </QueryClientProvider>
        )

        // the pill is a plain link now: nothing loads, so no spinner and no skeleton
        expect(container.querySelector('.animate-spin')).toBeNull()
        const docs = Array.from(container.querySelectorAll('a')).find((a) =>
            a.textContent?.includes('Docs')
        )
        expect(docs?.getAttribute('href')).toBe('https://trydecember.com/docs/')
        expect(docs?.getAttribute('target')).toBe('_blank')
        expect(container.textContent).not.toContain('Credits:')
    })

    test('NotificationsPopover skeleton avoids conflicting animate-pulse on Skeleton items', () => {
        const queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
            },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <NotificationsPopover />
                </MemoryRouter>
            </QueryClientProvider>
        )

        // Should not have animate-pulse on elements that have shimmer
        const pulsingSkeletons = container.querySelectorAll(
            '.after\\:animate-\\[shimmer_2s_infinite\\].animate-pulse'
        )
        expect(pulsingSkeletons.length).toBe(0)
    })

    test('ProfileRepositoriesSettings in preview mode shows real header, description, search bar, and buttons with skeleton cards only', () => {
        setSkeletonPreview(true)
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ProfileRepositoriesSettings
                        isGithubConnected={true}
                        onConnectGithub={() => {}}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        expect(container.textContent).toContain('Repositories')
        expect(container.textContent).toContain(
            'Repositories December can work in. Use one as @repos:name.'
        )
        expect(container.querySelector('input[placeholder="Search repositories"]')).not.toBeNull()
        expect(container.textContent).toContain('Add from GitHub')

        const cardGrid = container.querySelector('.grid.grid-cols-1.md\\:grid-cols-2')
        expect(cardGrid).not.toBeNull()
        expect(cardGrid?.children.length).toBe(6)
        for (const card of Array.from(cardGrid?.children || [])) {
            expect((card as HTMLElement).className).not.toContain('border-[#242323]')
        }
    })

    test('ProfileBillingSettings in preview mode shows real Credits header, description, balance box with Add Credits button, Credits History, table header, and transaction skeletons', () => {
        setSkeletonPreview(true)
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ProfileBillingSettings
                        profile={{
                            name: 'Test',
                            email: 'test@example.com',
                            username: 'test',
                        }}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        expect(container.textContent).toContain('Billing')
        expect(container.textContent).not.toContain('Prepaid credits are used')
        expect(container.textContent).toContain('Balance')
        expect(container.textContent).not.toContain('Redeem code')
        expect(container.textContent).toContain('Add credits')
        expect(container.textContent).toContain('History')
        expect(container.textContent).toContain('Date')
        expect(container.textContent).toContain('Details')
        expect(container.textContent).toContain('Status')
        expect(container.textContent).toContain('Amount')

        const historyRows = container.querySelectorAll('[class*="grid-cols-[120px"]')
        expect(historyRows.length).toBeGreaterThanOrEqual(1)
    })

    test('ProfileSecretsSettings in preview mode shows real Secrets header, description, search bar, buttons, table header, and skeleton rows', () => {
        setSkeletonPreview(true)
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ProfileSecretsSettings />
                </MemoryRouter>
            </QueryClientProvider>
        )

        expect(container.textContent).toContain('Secrets')
        expect(container.textContent).toContain('Values your sessions read as $NAME.')
        expect(container.querySelector('input[placeholder="Search secrets"]')).not.toBeNull()
        expect(container.textContent).not.toContain('Bulk add')
        expect(container.textContent).toContain('Add secret')
        expect(container.textContent).toContain('Name')
        expect(container.textContent).toContain('Use in')
        expect(container.textContent).toContain('Note')
        expect(container.textContent).toContain('Updated')

        expect(secretsDesktopRows(container).length).toBeGreaterThanOrEqual(4)
    })

    test('ProfileUsageSettings in preview mode shows real Usage header, description, filter buttons, table header, and skeleton rows', () => {
        setSkeletonPreview(true)
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })

        const { container } = render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ProfileUsageSettings />
                </MemoryRouter>
            </QueryClientProvider>
        )

        expect(container.textContent).toContain('Usage')
        // the page has no explainer under the title (U1)
        expect(container.textContent).not.toContain('Track your token consumption')
        expect(container.textContent).toContain('1d')
        expect(container.textContent).toContain('7d')
        expect(container.textContent).toContain('30d')
        expect(container.textContent).toContain('90d')
        expect(container.textContent).not.toContain('Total spent')
        expect(container.textContent).toContain('Date')
        expect(container.textContent).toContain('Session')
        expect(container.textContent).toContain('Model')
        expect(container.textContent).toContain('Tokens')
        expect(container.textContent).toContain('Cost')

        const desktopRows = container.querySelectorAll('.hidden.lg\\:flex, .hidden.lg\\:grid')
        expect(desktopRows.length).toBeGreaterThanOrEqual(1)
    })
})
