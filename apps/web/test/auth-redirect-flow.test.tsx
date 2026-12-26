import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, beforeEach, afterEach, mock } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

import App from '../src/App'
import { useAppStore } from '../src/app/store'
import { useNavigationController } from '../src/features/navigation/hooks/useNavigationController'
import { profileAPI } from '../src/features/profile/api/profile'
import { getWebUrl } from '../src/shared/config/env'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, screen, fireEvent } = await import('@testing-library/react')

describe('Authentication & Multi-Domain Redirection Flow', () => {
    let queryClient: QueryClient
    let originalReplace: typeof window.location.replace

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
        originalReplace = window.location.replace
        window.location.replace = mock((url: string) => {})
    })

    afterEach(() => {
        cleanup()
        window.location.replace = originalReplace
        useAppStore.setState({
            isAuthenticated: false,
            isAuthRestored: false,
            showAuthModal: false,
        })
    })

    test('renders only loading screen while session is being restored (isAuthRestored: false)', () => {
        useAppStore.setState({
            isAuthenticated: false,
            isAuthRestored: false,
        })

        const { container } = render(
            <MemoryRouter initialEntries={['/']}>
                <QueryClientProvider client={queryClient}>
                    <GoogleOAuthProvider clientId="test-client-id">
                        <App />
                    </GoogleOAuthProvider>
                </QueryClientProvider>
            </MemoryRouter>
        )

        // Must NOT render navigation or content view
        expect(container.querySelector('[aria-label="New Thread"]')).toBeNull()
        // Must render minimalist dark loader
        expect(container.querySelector('.fixed.inset-0.z-\\[100\\]')).not.toBeNull()
    })

    test('renders standalone login modal and no application frame when unauthenticated on /login', () => {
        useAppStore.setState({
            isAuthenticated: false,
            isAuthRestored: true,
        })

        const { container } = render(
            <MemoryRouter initialEntries={['/login']}>
                <QueryClientProvider client={queryClient}>
                    <GoogleOAuthProvider clientId="test-client-id">
                        <App />
                    </GoogleOAuthProvider>
                </QueryClientProvider>
            </MemoryRouter>
        )

        // Must render login modal
        expect(screen.getByText(/Don't have an account\?/i)).not.toBeNull()
        // Must NOT render sidebar or workspace
        expect(container.querySelector('[aria-label="New Thread"]')).toBeNull()
        expect(container.querySelector('nav')).toBeNull()
    })

    test('unauthenticated visitor on / redirects to /signup and renders signup modal without application frame', () => {
        useAppStore.setState({
            isAuthenticated: false,
            isAuthRestored: true,
        })

        const { container } = render(
            <MemoryRouter initialEntries={['/']}>
                <QueryClientProvider client={queryClient}>
                    <GoogleOAuthProvider clientId="test-client-id">
                        <App />
                    </GoogleOAuthProvider>
                </QueryClientProvider>
            </MemoryRouter>
        )

        expect(screen.getByText(/Already have an account\?/i)).not.toBeNull()
        expect(container.querySelector('[aria-label="New Thread"]')).toBeNull()
        expect(container.querySelector('nav')).toBeNull()
    })

    test('signout clears cookies and instantly redirects to landingUrl (trydecember.com)', async () => {
        const signoutMock = mock(() => Promise.resolve())
        const originalSignout = profileAPI.signout
        profileAPI.signout = signoutMock as any

        useAppStore.setState({
            isAuthenticated: true,
            isAuthRestored: true,
        })

        let capturedSignOut: (() => Promise<void>) | null = null
        const TestComponent = () => {
            const { handleSignOut } = useNavigationController()
            capturedSignOut = handleSignOut
            return null
        }

        render(
            <MemoryRouter initialEntries={['/']}>
                <QueryClientProvider client={queryClient}>
                    <TestComponent />
                </QueryClientProvider>
            </MemoryRouter>
        )

        expect(capturedSignOut).not.toBeNull()
        await capturedSignOut!()

        const expectedLandingUrl = getWebUrl()

        expect(signoutMock).toHaveBeenCalledTimes(1)
        expect(useAppStore.getState().isAuthenticated).toBe(false)
        expect(window.location.replace).toHaveBeenCalledWith(expectedLandingUrl)

        profileAPI.signout = originalSignout
    })

    // S1-A, S2-A, S3-A: the installed app has no site behind it. a browser tab keeps its flow
    describe('the installed app stays in the app when nobody is signed in', () => {
        const realMatchMedia = window.matchMedia
        const realAssign = window.location.assign

        const setInstalled = (installed: boolean) => {
            window.matchMedia = ((query: string) => ({
                matches: query.includes('standalone') ? installed : false,
                media: query,
                addEventListener: () => {},
                removeEventListener: () => {},
            })) as unknown as typeof window.matchMedia
        }

        const renderApp = (path: string) => {
            useAppStore.setState({ isAuthenticated: false, isAuthRestored: true })
            return render(
                <MemoryRouter initialEntries={[path]}>
                    <QueryClientProvider client={queryClient}>
                        <GoogleOAuthProvider clientId="test-client-id">
                            <App />
                        </GoogleOAuthProvider>
                    </QueryClientProvider>
                </MemoryRouter>
            )
        }

        const signOut = async () => {
            const originalSignout = profileAPI.signout
            profileAPI.signout = mock(() => Promise.resolve()) as any
            useAppStore.setState({ isAuthenticated: true, isAuthRestored: true })
            let capturedSignOut: (() => Promise<void>) | null = null
            const TestComponent = () => {
                capturedSignOut = useNavigationController().handleSignOut
                return null
            }
            render(
                <MemoryRouter initialEntries={['/settings/account']}>
                    <QueryClientProvider client={queryClient}>
                        <TestComponent />
                    </QueryClientProvider>
                </MemoryRouter>
            )
            await capturedSignOut!()
            profileAPI.signout = originalSignout
        }

        beforeEach(() => {
            window.location.assign = mock((url: string) => {})
        })

        afterEach(() => {
            window.matchMedia = realMatchMedia
            window.location.assign = realAssign
        })

        test('sign out opens Sign in in the installed app', async () => {
            setInstalled(true)
            await signOut()
            expect(useAppStore.getState().isAuthenticated).toBe(false)
            expect(window.location.replace).toHaveBeenCalledTimes(1)
            expect(window.location.replace).toHaveBeenCalledWith('/login')
        })

        test('sign out opens the site in a browser tab', async () => {
            setInstalled(false)
            await signOut()
            expect(window.location.replace).toHaveBeenCalledTimes(1)
            expect(window.location.replace).toHaveBeenCalledWith(getWebUrl())
        })

        test('the installed app opens on Sign in', () => {
            setInstalled(true)
            renderApp('/')
            expect(screen.getByText(/Don't have an account\?/i)).not.toBeNull()
            expect(screen.queryByText(/Already have an account\?/i)).toBeNull()
        })

        test('a browser tab opens on Sign up', () => {
            setInstalled(false)
            renderApp('/')
            expect(screen.getByText(/Already have an account\?/i)).not.toBeNull()
            expect(screen.queryByText(/Don't have an account\?/i)).toBeNull()
        })

        test('the sign-in page has no × in the installed app', () => {
            setInstalled(true)
            renderApp('/login')
            expect(screen.getByText(/Don't have an account\?/i)).not.toBeNull()
            expect(screen.queryByTitle('Close')).toBeNull()
        })

        test('the sign-in page keeps its × in a browser tab, and it opens the site', () => {
            setInstalled(false)
            renderApp('/login')
            fireEvent.click(screen.getByTitle('Close'))
            expect(window.location.replace).toHaveBeenCalledWith(getWebUrl())
        })

        test('signed out on an unknown path: Go home opens Sign in in the installed app', () => {
            setInstalled(true)
            renderApp('/no-such-page')
            fireEvent.click(screen.getByText('Go home'))
            expect(window.location.assign).not.toHaveBeenCalled()
            expect(screen.getByText(/Don't have an account\?/i)).not.toBeNull()
        })

        test('signed out on an unknown path: Go home opens the site in a browser tab', () => {
            setInstalled(false)
            renderApp('/no-such-page')
            fireEvent.click(screen.getByText('Go home'))
            expect(window.location.assign).toHaveBeenCalledWith(getWebUrl())
        })
    })
})
