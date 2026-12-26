import { SETUP_SUGGESTED_RESULT } from '@december/shared/repository-setup'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { AssistantTurn } = await import('../src/features/chat/components/AssistantTurn')
const { PullRequestNoticeCard } =
    await import('../src/features/chat/components/PullRequestNoticeCard')
const { repositorySetupAPI } = await import('../src/features/profile/api/repositorySetup')
const { sessionAPI } = await import('../src/features/sessions/api/session')

import type { Message } from '../src/features/chat/types'

const EMPTY = {
    commands: [],
    testCommand: null,
    lintCommand: null,
    typecheckCommand: null,
    devCommand: null,
}
const setup = { ...EMPTY, commands: ['bun install', 'cp a b'], testCommand: 'bun test' }

const showTurn = (output = SETUP_SUGGESTED_RESULT) => {
    const message: Message = {
        id: 'a1',
        role: 'assistant',
        content: 'Done.',
        status: 'done',
        blocks: [
            {
                type: 'command',
                toolCallId: 's1',
                toolName: 'suggest_setup',
                toolInput: { commands: [' bun install ', 'cp a b'], testCommand: 'bun test' },
                status: 'success',
                output,
            },
            { type: 'text', content: 'Done.' },
        ],
    }
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <AssistantTurn
                messages={[message]}
                live={false}
                planOpenBefore={false}
                finishesPlan={false}
                sessionId="s-1"
            />
        </QueryClientProvider>
    )
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('setup suggestion card (#692)', () => {
    afterEach(() => {
        cleanup()
        mock.restore()
    })

    test('saves exactly the commands it shows', async () => {
        spyOn(repositorySetupAPI, 'getSuggestion').mockImplementation(async () => ({
            answered: false,
            setup: EMPTY,
        }))
        const answer = spyOn(repositorySetupAPI, 'answerSuggestion').mockImplementation(
            async () => ({ answered: true, setup })
        )
        showTurn()
        expect(screen.getByText('bun test')).not.toBeNull()
        await waitFor(() => expect(button('Save').disabled).toBe(false))
        fireEvent.click(button('Save'))
        await screen.findByText('Saved')
        expect(answer).toHaveBeenCalledWith('s-1', setup)
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    })

    test('a refusal sends no commands', async () => {
        spyOn(repositorySetupAPI, 'getSuggestion').mockImplementation(async () => ({
            answered: false,
            setup: EMPTY,
        }))
        const answer = spyOn(repositorySetupAPI, 'answerSuggestion').mockImplementation(
            async () => ({ answered: true, setup: EMPTY })
        )
        showTurn()
        await waitFor(() => expect(button('No thanks').disabled).toBe(false))
        fireEvent.click(button('No thanks'))
        await screen.findByText('Not saved')
        expect(answer).toHaveBeenCalledWith('s-1', null)
    })

    test('says when the user saved another setup, and stays open after an error', async () => {
        spyOn(repositorySetupAPI, 'getSuggestion').mockImplementation(async () => ({
            answered: true,
            setup: { ...EMPTY, commands: ['make'] },
        }))
        showTurn()
        await screen.findByText('Another setup is saved')
        cleanup()

        spyOn(repositorySetupAPI, 'getSuggestion').mockImplementation(async () => {
            throw new Error('offline')
        })
        spyOn(repositorySetupAPI, 'answerSuggestion').mockImplementation(async () => {
            throw new Error('Try again later.')
        })
        showTurn()
        await waitFor(() => expect(button('Save').disabled).toBe(false))
        fireEvent.click(button('Save'))
        await screen.findByText('Try again later.')
        expect(button('Save').disabled).toBe(false)
    })

    test('C10: Save says "Saving…" with the spinner while its request runs', async () => {
        spyOn(repositorySetupAPI, 'getSuggestion').mockImplementation(async () => ({
            answered: false,
            setup: EMPTY,
        }))
        let finish: () => void = () => {}
        spyOn(repositorySetupAPI, 'answerSuggestion').mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = () => resolve({ answered: true, setup })
                })
        )
        showTurn()
        await waitFor(() => expect(button('Save').disabled).toBe(false))
        fireEvent.click(button('Save'))
        const saving = await screen.findByRole('button', { name: 'Saving…' })
        expect((saving as HTMLButtonElement).disabled).toBe(true)
        expect(saving.querySelector('.animate-spin')).not.toBeNull()
        // the other button only dims: it is not the one at work
        expect(button('No thanks').disabled).toBe(true)
        expect(button('No thanks').querySelector('.animate-spin')).toBeNull()
        finish()
        await screen.findByText('Saved')
    })

    test('a suggestion the tool refused shows no card', () => {
        showTurn('Error: Give at least one command.')
        expect(document.querySelector('[data-setup-suggestion-card]')).toBeNull()
    })
})

describe('pull request notice card', () => {
    afterEach(() => {
        cleanup()
        mock.restore()
    })

    test('C10: "Open pull request" says "Opening pull request…" with the spinner from the click', async () => {
        let finish: () => void = () => {}
        const push = spyOn(sessionAPI, 'retryPush').mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = () => resolve(undefined as never)
                })
        )
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <PullRequestNoticeCard
                    notice={{ kind: 'no_access', host: 'GitLab' }}
                    sessionId="s-1"
                />
            </QueryClientProvider>
        )
        fireEvent.click(button('Open pull request'))
        // a second click while it runs sends nothing more
        const opening = await screen.findByRole('button', { name: 'Opening pull request…' })
        fireEvent.click(opening)
        expect(push).toHaveBeenCalledTimes(1)
        expect((opening as HTMLButtonElement).disabled).toBe(true)
        expect(opening.querySelector('.animate-spin')).not.toBeNull()
        finish()
        // sent: the agent opens the pull request, the button keeps its words
        await waitFor(() => expect(button('Opening pull request…').disabled).toBe(true))
    })
})
