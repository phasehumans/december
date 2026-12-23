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
const { repositorySetupAPI } = await import('../src/features/profile/api/repositorySetup')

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

    test('a suggestion the tool refused shows no card', () => {
        showTurn('Error: Give at least one command.')
        expect(document.querySelector('[data-setup-suggestion-card]')).toBeNull()
    })
})
