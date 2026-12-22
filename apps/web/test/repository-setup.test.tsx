import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')

const { profileAPI } = await import('../src/features/profile/api/profile')
const { repositorySetupAPI } = await import('../src/features/profile/api/repositorySetup')
const { ApiError } = await import('../src/shared/api/client')
const { ProfileRepositoriesSettings } =
    await import('../src/features/profile/components/ProfileRepositoriesSettings')

import type { GithubRepo } from '../src/features/profile/api/profile'
import type { RepositorySetup } from '../src/features/profile/api/repositorySetup'

const web: GithubRepo = {
    id: 1,
    name: 'web',
    fullName: 'acme/web',
    private: true,
    defaultBranch: 'main',
    updatedAt: '2026-11-01T00:00:00Z',
    htmlUrl: 'https://github.com/acme/web',
    cloneUrl: 'https://github.com/acme/web.git',
    language: null,
    description: null,
    owner: { login: 'acme', avatarUrl: '' },
    provider: 'GITHUB',
}

const saved: RepositorySetup = {
    commands: ['bun install', 'cp .env.example .env'],
    testCommand: 'bun test',
    lintCommand: null,
    typecheckCommand: null,
    devCommand: null,
}

// react reads a typed value only after this full sequence in happy-dom
const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

const openSetup = async () => {
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <MemoryRouter>
                <ProfileRepositoriesSettings isGithubConnected onConnectGithub={() => {}} />
            </MemoryRouter>
        </QueryClientProvider>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Options for acme/web' }))
    fireEvent.click(await screen.findByText('Setup'))
}

describe('setup of a repository (#661)', () => {
    beforeEach(() => {
        cleanup()
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => ({
            repos: [web],
            unavailable: [],
            truncated: false,
        }))
    })
    afterEach(() => {
        cleanup()
        mock.restore()
    })

    test('the menu is not in the link of the card', async () => {
        spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => saved)
        await openSetup()
        expect(screen.getByRole('button', { name: 'Options for acme/web' }).closest('a')).toBeNull()
    })

    test('shows the saved setup and saves one command per line', async () => {
        const read = spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => saved)
        const save = spyOn(repositorySetupAPI, 'saveSetup').mockImplementation(
            async (_repo, setup) => setup
        )
        await openSetup()
        const commands = (await screen.findByLabelText('Setup commands')) as HTMLTextAreaElement
        expect(read.mock.calls[0]![0].fullName).toBe('acme/web')
        expect(commands.value).toBe('bun install\ncp .env.example .env')
        expect((screen.getByLabelText('Test') as HTMLInputElement).value).toBe('bun test')

        typeInto(commands, ' npm ci \n\nnpm run build\n')
        typeInto(screen.getByLabelText('Test'), ' ')
        typeInto(screen.getByLabelText('Dev server'), 'npm run dev')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        // a boolean: a failed expect on an element prints the whole page, which takes seconds
        await waitFor(() => expect(screen.queryByRole('dialog') === null).toBe(true))
        expect(save.mock.calls[0]![1]).toEqual({
            commands: ['npm ci', 'npm run build'],
            testCommand: null,
            lintCommand: null,
            typecheckCommand: null,
            devCommand: 'npm run dev',
        })
    })

    test('Cancel closes and saves nothing', async () => {
        spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => saved)
        const save = spyOn(repositorySetupAPI, 'saveSetup')
        await openSetup()
        fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(save).not.toHaveBeenCalled()
    })

    test('a failed save keeps the dialog and its text', async () => {
        spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => saved)
        spyOn(repositorySetupAPI, 'saveSetup').mockImplementation(async () => {
            throw new ApiError('Too many changes. Try again in a minute.', 429)
        })
        await openSetup()
        typeInto(await screen.findByLabelText('Lint'), 'eslint .')
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        expect((await screen.findByRole('alert')).textContent).toContain('Too many changes')
        expect((screen.getByLabelText('Lint') as HTMLInputElement).value).toBe('eslint .')
    })

    test('a failed load offers Try again, with no form to save over the setup', async () => {
        let fails = true
        spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => {
            if (fails) throw new ApiError('down', 502)
            return saved
        })
        await openSetup()
        expect(await screen.findByText('Could not load the setup.')).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
        fails = false
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByLabelText('Setup commands')).toBeDefined()
    })

    test('more than 20 commands cannot be saved', async () => {
        spyOn(repositorySetupAPI, 'getSetup').mockImplementation(async () => saved)
        await openSetup()
        typeInto(await screen.findByLabelText('Setup commands'), 'ls\n'.repeat(21))
        expect(await screen.findByText('Up to 20 commands.')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    })
})
