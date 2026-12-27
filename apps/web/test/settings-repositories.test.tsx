import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent, act, waitFor } = await import('@testing-library/react')
const { MemoryRouter, useLocation } = await import('react-router-dom')

const { profileAPI } = await import('../src/features/profile/api/profile')
const { ApiError } = await import('../src/shared/api/client')
const { ProfileRepositoriesSettings } =
    await import('../src/features/profile/components/ProfileRepositoriesSettings')
const { readGithubConnectError } = await import('../src/features/profile/hooks/useGithubConnection')
const { setSkeletonPreview } = await import('../src/shared/lib/skeletonPreview')

import type { GithubRepo, RepoList } from '../src/features/profile/api/profile'

const repo = (overrides: Partial<GithubRepo>): GithubRepo => ({
    id: 1,
    name: 'web',
    fullName: 'acme/web',
    private: true,
    defaultBranch: 'main',
    updatedAt: '2026-11-01T00:00:00Z',
    htmlUrl: 'https://github.com/acme/web',
    cloneUrl: 'https://github.com/acme/web.git',
    language: 'TypeScript',
    description: 'The web app',
    owner: { login: 'acme', avatarUrl: '' },
    provider: 'GITHUB',
    ...overrides,
})

const list = (repos: GithubRepo[], extra: Partial<RepoList> = {}): RepoList => ({
    repos,
    unavailable: [],
    partial: [],
    truncated: false,
    ...extra,
})

// react reads a typed value only after this full sequence in happy-dom
const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

let lastSearch = ''
const LocationProbe = () => {
    lastSearch = useLocation().search
    return null
}

const renderPage = (opts: { isGithubConnected: boolean; path?: string }) => {
    const onConnectGithub = mock(() => {})
    const path = opts.path ?? '/settings/repositories'
    // the page reads connect errors from the address itself
    ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
        `http://localhost${path}`
    )
    const view = render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <MemoryRouter initialEntries={[path]}>
                <ProfileRepositoriesSettings
                    isGithubConnected={opts.isGithubConnected}
                    onConnectGithub={onConnectGithub}
                />
                <LocationProbe />
            </MemoryRouter>
        </QueryClientProvider>
    )
    return { ...view, onConnectGithub }
}

/**
 * GitLab is connected on the server, with a repository: the page shows GitHub only, so it
 * must not ask for either
 */
const gitlabSpies = () => ({
    status: spyOn(profileAPI, 'getGitlabStatus').mockImplementation(async () => ({
        available: true,
        connected: true,
        username: 'me',
    })),
    repos: spyOn(profileAPI, 'getGitlabRepos').mockImplementation(async () =>
        list([
            repo({
                id: 9,
                name: 'infra',
                fullName: 'group/sub/infra',
                owner: { login: 'group/sub', avatarUrl: '' },
                provider: 'GITLAB',
                htmlUrl: 'https://gitlab.com/group/sub/infra',
                updatedAt: '2026-06-01T00:00:00Z',
            }),
        ])
    ),
})

describe('repositories settings page', () => {
    let gitlab: ReturnType<typeof gitlabSpies>

    beforeEach(() => {
        cleanup()
        setSkeletonPreview(false)
        lastSearch = ''
        gitlab = gitlabSpies()
    })

    afterEach(() => {
        cleanup()
        mock.restore()
        ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
            'http://localhost/'
        )
    })

    test('nothing connected: drawing, Connect GitHub, no search and no GitLab (E1)', async () => {
        const githubRepos = spyOn(profileAPI, 'getGithubRepos')
        const { container, onConnectGithub } = renderPage({ isGithubConnected: false })

        expect(await screen.findByText('Connect GitHub to see your repositories')).toBeDefined()
        expect(container.querySelector('svg')).not.toBeNull()
        expect(screen.queryByPlaceholderText('Search repositories')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Connect GitLab' })).toBeNull()
        expect(screen.getAllByRole('button', { name: 'Connect GitHub' })).toHaveLength(1)
        fireEvent.click(screen.getByRole('button', { name: 'Connect GitHub' }))
        expect(onConnectGithub).toHaveBeenCalledTimes(1)
        expect(githubRepos).not.toHaveBeenCalled()
        expect(gitlab.status).not.toHaveBeenCalled()
    })

    test('has no Accounts section and no Repositories heading (RP3)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([repo({})]))
        renderPage({ isGithubConnected: true })
        await screen.findByText('web')
        expect(screen.queryByRole('region', { name: 'Accounts' })).toBeNull()
        expect(screen.queryByText('Where your repositories come from.')).toBeNull()
        expect(screen.queryByRole('heading', { name: 'Accounts' })).toBeNull()
        // the page heading is the only "Repositories" heading
        expect(screen.getAllByRole('heading', { name: 'Repositories' })).toHaveLength(1)
        expect(screen.queryByRole('link', { name: 'Manage GitHub' })).toBeNull()
    })

    test('shows GitHub repositories newest first as links, with the host and no language', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () =>
            list([
                repo({
                    id: 1,
                    name: 'old',
                    fullName: 'acme/old',
                    htmlUrl: 'https://github.com/acme/old',
                    updatedAt: '2026-01-01T00:00:00Z',
                }),
                repo({
                    id: 2,
                    name: 'new',
                    fullName: 'acme/new',
                    private: false,
                    htmlUrl: 'https://github.com/acme/new',
                    updatedAt: '2026-11-20T00:00:00Z',
                }),
            ])
        )
        renderPage({ isGithubConnected: true })

        await screen.findByText('new')
        const links = Array.from(
            screen.getByRole('region', { name: 'Repositories' }).querySelectorAll('a')
        )
        expect(links.map((a) => a.getAttribute('href'))).toEqual([
            'https://github.com/acme/new',
            'https://github.com/acme/old',
        ])
        for (const link of links) {
            expect(link.getAttribute('target')).toBe('_blank')
            expect(link.getAttribute('rel')).toBe('noopener noreferrer')
        }
        expect(screen.getAllByText('acme · GitHub').length).toBe(2)
        expect(screen.getByText('Public')).toBeDefined()
        expect(screen.queryByText('TypeScript')).toBeNull()
        expect(screen.getByRole('button', { name: 'Add from GitHub' })).toBeDefined()
        // GitLab is connected on the server, but this page does not read or show it
        expect(screen.queryByText('infra')).toBeNull()
        expect(screen.queryByText(/GitLab/)).toBeNull()
        expect(gitlab.status).not.toHaveBeenCalled()
        expect(gitlab.repos).not.toHaveBeenCalled()
    })

    test('a repository link that is not https is not a link', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () =>
            list([repo({ htmlUrl: 'javascript:alert(1)' })])
        )
        renderPage({ isGithubConnected: true })
        await screen.findByText('web')
        expect(screen.getByRole('region', { name: 'Repositories' }).querySelector('a')).toBeNull()
    })

    test('a search with no match says so (B2)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([repo({})]))
        renderPage({ isGithubConnected: true })
        await screen.findByText('web')
        typeInto(screen.getByPlaceholderText('Search repositories'), 'zzz')
        expect(await screen.findByText('No repositories match')).toBeDefined()
    })

    test('a refused GitHub token asks to reconnect (B9, E5)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => {
            throw new ApiError('GitHub needs to be connected again', 409)
        })
        const { onConnectGithub } = renderPage({ isGithubConnected: true })
        expect(await screen.findByText('GitHub needs to be connected again')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Reconnect GitHub' }))
        expect(onConnectGithub).toHaveBeenCalled()
    })

    test('every host failing shows the cloud drawing and Try again (E4)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => {
            throw new ApiError('GitHub repositories could not load', 502)
        })
        renderPage({ isGithubConnected: true })
        expect(await screen.findByText('Could not load repositories')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
    })

    test('names installs that could not load and a list over 1,000 (B12, S8)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () =>
            list([repo({})], { unavailable: ['acme-org'], truncated: true })
        )
        renderPage({ isGithubConnected: true })
        expect(await screen.findByText('Repositories of acme-org could not load.')).toBeDefined()
        expect(screen.getByText('Showing the first 1,000 repositories.')).toBeDefined()
    })

    test('names an install whose list stopped part way, with Try again', async () => {
        const reads = spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () =>
            list([repo({})], { partial: ['acme-org'] })
        )
        renderPage({ isGithubConnected: true })
        expect(
            await screen.findByText('Some repositories of acme-org could not load.')
        ).toBeDefined()
        const before = reads.mock.calls.length
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before))
    })

    test('connected with no repositories shows the book drawing (E3)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([]))
        renderPage({ isGithubConnected: true })
        expect(await screen.findByText('No repositories yet')).toBeDefined()
        expect(screen.getAllByRole('button', { name: 'Add from GitHub' }).length).toBe(2)
    })

    test('Add from GitHub opens the install page in a new tab and reloads the list on return (G1-A)', async () => {
        const reads = spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () =>
            list([repo({})])
        )
        const opened: string[] = []
        const features: unknown[] = []
        // a real new tab: it knows the tab that opened it until the page lets go of it
        const newTab = { opener: window } as unknown as Window
        const originalOpen = window.open
        window.open = ((url: string, _target?: string, feature?: string) => {
            opened.push(url)
            features.push(feature)
            return newTab
        }) as typeof window.open
        try {
            const { onConnectGithub } = renderPage({ isGithubConnected: true })
            const button = await screen.findByRole('button', { name: 'Add from GitHub' })
            const hrefBefore = window.location.href
            fireEvent.click(button)
            expect(opened.length).toBe(1)
            expect(opened[0]).toContain('/githubapp/connect?')
            expect(opened[0]).toContain('mode=add')
            expect(onConnectGithub).not.toHaveBeenCalled()
            // "noopener" in the call makes window.open answer null in a browser: this tab
            // then went to GitHub too. the new tab is cut off after it opens instead
            expect(features).toEqual([undefined])
            expect(newTab.opener).toBeNull()
            expect(window.location.href).toBe(hrefBefore)

            const before = reads.mock.calls.length
            await act(async () => {
                window.dispatchEvent(new Event('focus'))
            })
            await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before))
        } finally {
            window.open = originalOpen
        }
    })

    test('an old cached plain array still reads as a list', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(
            async () => [repo({ name: 'cached' })] as unknown as RepoList
        )
        renderPage({ isGithubConnected: true })
        expect(await screen.findByText('cached')).toBeDefined()
    })

    test('an owner approval request is a grey note, and the address is cleaned (B6)', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([repo({})]))
        renderPage({ isGithubConnected: true, path: '/settings/repositories?github=requested' })
        const note = await screen.findByText(
            'GitHub sent your request to the organization owner to approve.'
        )
        expect(note.getAttribute('role')).toBeNull()
        await screen.findByText('web')
        expect(lastSearch).toBe('')
    })

    test('a failed connect is a red alert once', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([repo({})]))
        renderPage({ isGithubConnected: true, path: '/settings/repositories?github=in_use' })
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toBe(
            'GitHub is connected to another December account. Sign in with that account, or remove the December app on GitHub and connect again.'
        )
        await screen.findByText('web')
        expect(lastSearch).toBe('')
    })

    test('an install of another account names it, and only as a masked email', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([repo({})]))
        renderPage({
            isGithubConnected: true,
            path: '/settings/repositories?github=in_use&github_account=c***%40example.com',
        })
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toStartWith('GitHub is connected to c***@example.com. Sign in')
        await screen.findByText('web')
        expect(lastSearch).toBe('')
        // text someone else put in the address is not shown
        expect(readGithubConnectError('?github=in_use&github_account=call%20us')).toStartWith(
            'GitHub is connected to another December account.'
        )
    })

    test('an install the user does not hold says who can connect it', async () => {
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => list([]))
        renderPage({ isGithubConnected: false, path: '/settings/repositories?github=not_owner' })
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toBe(
            'Only an owner of this GitHub account can connect it. Ask an owner to connect it, or install December on your own account.'
        )
    })
})
