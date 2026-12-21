import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, fireEvent, screen, cleanup, waitFor } = await import('@testing-library/react')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')
const { byokAPI } = await import('../src/features/profile/api/byok')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { generationAPI, getSharedSocket, isOwnKeyError } =
    await import('../src/features/generation/api/generation')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { useAppStore } = await import('../src/app/store')

const GROQ = {
    provider: 'groq',
    keyHint: 'abcd',
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
    defaultModel: 'llama-3.3-70b-versatile',
    verifiedAt: '2026-11-22T00:00:00.000Z',
    lastUsedAt: null,
}
const PROVIDERS = [
    { id: 'groq', name: 'Groq', keyUrl: 'https://console.groq.com/keys' },
    {
        id: 'watsonx',
        name: 'watsonx.ai',
        keyUrl: 'https://cloud.ibm.com/iam/apikeys',
        keyHint: 'Enter it as API_KEY:PROJECT_ID',
    },
]

const renderWithClient = (ui: React.ReactElement) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <MemoryRouter>
            <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
        </MemoryRouter>
    )
}

const spies: Array<{ mockRestore: () => void }> = []

beforeEach(() => {
    useModelSelection.getState().reset()
    spies.push(
        spyOn(profileAPI, 'getProfile').mockImplementation(
            async () => ({ id: 'u1', creditBalance: 500 }) as any
        )
    )
})

afterEach(() => {
    cleanup()
    useModelSelection.getState().reset()
    while (spies.length) spies.pop()!.mockRestore()
})

describe('model picker with own keys', () => {
    it('shows a source switch when a key is saved, and "API keys" selects that key as OWN_KEY', async () => {
        spies.push(
            spyOn(byokAPI, 'list').mockImplementation(async () => ({
                providers: PROVIDERS,
                credentials: [GROQ],
            }))
        )
        const onSelectModel = mock(() => {})
        renderWithClient(
            <PromptFooter
                onUpload={() => {}}
                onSubmit={() => {}}
                hasInput
                isLoading={false}
                isAuthenticated
                selectedModel="claude-sonnet-5-5"
                selectedProvider="anthropic"
                onSelectModel={onSelectModel}
            />
        )

        // on december credits the model button reads the Claude model
        expect(screen.getByRole('button', { name: /Select Model/i }).textContent).toContain(
            'Sonnet 5.5'
        )
        const yourKeys = await screen.findByRole('radio', { name: 'API keys' })

        fireEvent.click(yourKeys)
        expect(onSelectModel).toHaveBeenCalledWith(GROQ.defaultModel, 'groq', 'OWN_KEY')
    })

    it('keeps the source switch on credits when no key is saved', async () => {
        spies.push(
            spyOn(byokAPI, 'list').mockImplementation(async () => ({
                providers: PROVIDERS,
                credentials: [],
            }))
        )
        renderWithClient(
            <PromptFooter
                onUpload={() => {}}
                onSubmit={() => {}}
                hasInput
                isLoading={false}
                isAuthenticated
            />
        )
        const keys = await screen.findByRole('radio', { name: 'API keys' })
        expect(keys.getAttribute('aria-checked')).toBe('false')
        // credits always have a model to pick: the Claude models
        expect(screen.getByRole('button', { name: /Select Model/i })).toBeDefined()
    })
})

describe('sending a prompt on an own key', () => {
    it('creates the session with the own-key source and sends it with the prompt', async () => {
        useModelSelection
            .getState()
            .select({ model: 'llama-3.3-70b-versatile', provider: 'groq', source: 'OWN_KEY' })

        let createdWith: any = null
        spies.push(
            spyOn(sessionAPI, 'createSession').mockImplementation(async (data: any) => {
                createdWith = data
                return { id: 'session-own-key' } as any
            })
        )
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
        let emitted: any = null
        socket.emit = mock((event: string, data: any) => {
            if (event === 'send_prompt') emitted = data
        }) as any

        void generationAPI.generateProjectStream({
            prompt: 'build a todo app',
            model: 'llama-3.3-70b-versatile',
            provider: 'groq',
            billingSource: 'OWN_KEY',
            onEvent: () => {},
        })

        await waitFor(() => expect(emitted).not.toBeNull())
        expect(createdWith).toMatchObject({
            billingSource: 'OWN_KEY',
            provider: 'groq',
            model: 'llama-3.3-70b-versatile',
        })
        expect(emitted).toMatchObject({
            sessionId: 'session-own-key',
            model: 'llama-3.3-70b-versatile',
            provider: 'groq',
            billingSource: 'OWN_KEY',
        })
    })

    it('uses the picked model when a caller sends none (in-session prompt box)', async () => {
        useModelSelection
            .getState()
            .select({ model: 'qwen-qwq-32b', provider: 'groq', source: 'OWN_KEY' })
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
        let emitted: any = null
        socket.emit = mock((event: string, data: any) => {
            if (event === 'send_prompt') emitted = data
        }) as any

        void generationAPI.applyProjectEdit({
            sessionId: 'existing-session',
            prompt: 'add dark mode',
            onEvent: () => {},
        })

        await waitFor(() => expect(emitted).not.toBeNull())
        expect(emitted).toMatchObject({
            model: 'qwen-qwq-32b',
            provider: 'groq',
            billingSource: 'OWN_KEY',
        })
    })
})

describe('own-key errors in the chat', () => {
    it('keeps the provider message and offers to switch to december credits', () => {
        const messageId = 'assistant-own-key-error'
        useAppStore.setState({
            messages: [{ id: messageId, role: 'assistant', content: '', blocks: [] }] as any,
        } as any)

        useAppStore
            .getState()
            .setAssistantError(messageId, 'Groq says this account has no credits.', {
                code: 'BYOK_KEY_FAILED',
                keyFailure: 'no_credits',
                provider: 'groq',
            })
        const ownKey = useAppStore.getState().messages.find((m: any) => m.id === messageId) as any
        expect(ownKey.blocks.at(-1)).toEqual({
            type: 'error',
            error: 'Groq says this account has no credits.',
            code: 'BYOK_KEY_FAILED',
            keyFailure: 'no_credits',
            provider: 'groq',
        })

        // a turn keeps one error card, so the credits error is a turn of its own
        useAppStore.setState({
            messages: [{ id: messageId, role: 'assistant', content: '', blocks: [] }] as any,
        } as any)
        useAppStore.getState().setAssistantError(messageId, 'Insufficient wallet credits')
        const credits = useAppStore.getState().messages.find((m: any) => m.id === messageId) as any
        expect(credits.blocks.at(-1)).toEqual({
            type: 'error',
            error: 'Insufficient wallet credits',
        })
    })
})

describe('own-key failures over the socket', () => {
    // captures the agent_event handler a run registers, so a test can play server events
    const connectedSocketWithHandler = () => {
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
        socket.emit = mock(() => {}) as any
        const handlers: Record<string, (payload: any) => void> = {}
        const originalOn = socket.on.bind(socket)
        socket.on = ((event: string, handler: any) => {
            handlers[event] = handler
            return originalOn(event, handler)
        }) as any
        return { socket, handlers, restore: () => (socket.on = originalOn as any) }
    }

    it('rejects with an own-key error the chat does not show twice', async () => {
        const { handlers, restore } = connectedSocketWithHandler()
        try {
            const run = generationAPI.applyProjectEdit({
                sessionId: 'session-key-failed',
                prompt: 'add dark mode',
                model: 'gpt-5',
                provider: 'openai',
                billingSource: 'OWN_KEY',
                onEvent: () => {},
            })
            await waitFor(() => expect(handlers.agent_event).toBeDefined())
            handlers.agent_event!({
                type: 'AgentError',
                code: 'BYOK_KEY_FAILED',
                keyFailure: 'no_credits',
                error: 'OpenAI says this account has no credits.',
            })
            const error = await run.catch((e) => e)
            expect(isOwnKeyError(error)).toBe(true)
            expect(error.code).toBe('BYOK_KEY_FAILED')
        } finally {
            restore()
        }
    })

    it('shows a rejected new own-key session as an own-key error, once', async () => {
        const { ApiError } = await import('../src/shared/api/client')
        spies.push(
            spyOn(sessionAPI, 'createSession').mockImplementation(async () => {
                throw new ApiError('add your OpenAI key in settings first', 400)
            })
        )
        const events: any[] = []
        const error = await generationAPI
            .generateProjectStream({
                prompt: 'build a todo app',
                model: 'gpt-5',
                provider: 'openai',
                billingSource: 'OWN_KEY',
                onEvent: (event: any) => events.push(event),
            })
            .catch((e) => e)

        // the chat gets the error event with a BYOK_ code, so it offers "switch to december
        // credits", and the rejection is an own-key error, so the chat does not show it twice
        expect(events).toEqual([
            {
                type: 'AgentError',
                data: { error: 'add your OpenAI key in settings first', code: 'BYOK_KEY_MISSING' },
            },
        ])
        expect(isOwnKeyError(error)).toBe(true)
    })

    it('keeps streaming after the files the agent wrote arrive; only AgentEnd ends the run', async () => {
        const { handlers, restore } = connectedSocketWithHandler()
        try {
            const events: any[] = []
            let ended = false
            const run = generationAPI
                .applyProjectEdit({
                    sessionId: 'session-files-mid-run',
                    prompt: 'add dark mode',
                    onEvent: (event: any) => events.push(event),
                })
                .then(() => {
                    ended = true
                })
            await waitFor(() => expect(handlers.agent_event).toBeDefined())
            const files = { 'src/a.ts': 'export const a = 1' }
            // a worker from before FilesUpdated sends them as `result`; a new one as FilesUpdated
            handlers.agent_event!({ type: 'result', generatedFiles: files })
            handlers.agent_event!({ type: 'FilesUpdated', generatedFiles: files })
            await new Promise((resolve) => setTimeout(resolve, 10))
            expect(ended).toBe(false)
            expect(
                events.map((event) => event.type).filter((type) => type !== 'connected')
            ).toEqual(['FilesUpdated', 'FilesUpdated'])
            // text after them still reaches the chat
            handlers.agent_event!({ type: 'StreamChunk', content: 'done.' })
            expect(events.at(-1).type).toBe('StreamChunk')
            handlers.agent_event!({ type: 'AgentEnd' })
            await run
            expect(ended).toBe(true)
        } finally {
            restore()
        }
    })

    it('rejects other agent errors as before', async () => {
        const { handlers, restore } = connectedSocketWithHandler()
        try {
            const run = generationAPI.applyProjectEdit({
                sessionId: 'session-other-error',
                prompt: 'add dark mode',
                onEvent: () => {},
            })
            await waitFor(() => expect(handlers.agent_event).toBeDefined())
            handlers.agent_event!({ type: 'AgentError', error: 'Insufficient wallet credits' })
            const error = await run.catch((e) => e)
            expect(isOwnKeyError(error)).toBe(false)
            expect(error.message).toBe('Insufficient wallet credits')
        } finally {
            restore()
        }
    })
})
