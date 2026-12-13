import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, mock, beforeEach, spyOn } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { renderHook, act } = await import('@testing-library/react')
const { render, fireEvent, screen, waitFor, within } = await import('@testing-library/react')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')
const { useModelSelection } = await import('../src/features/home/model-selection')

describe('model, reasoning level and provider routing', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        // the picked model is shared across tests in one bun process
        useModelSelection.getState().reset()
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <MemoryRouter>
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </MemoryRouter>
    )

    it('on December credits the prompt goes out with the Claude model and the level', () => {
        const onSubmit = mock((prompt: string, options?: any) => {})

        const { result } = renderHook(
            () =>
                usePromptInputController({
                    onSubmit,
                    isAuthenticated: true,
                    mode: 'agent',
                }),
            { wrapper }
        )

        // credits on Claude Opus 5.5 at Medium are the start
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')
        expect(result.current.selectedLevel).toBe('medium')

        act(() => {
            result.current.handleSelectModel('claude-opus-5-5', 'anthropic', 'CREDITS')
        })
        act(() => {
            result.current.handleSelectLevel('xhigh')
        })
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')
        expect(result.current.selectedLevel).toBe('xhigh')

        act(() => {
            result.current.handleInputChange('Analyze code architecture')
        })
        act(() => {
            result.current.handleSubmit()
        })

        expect(onSubmit).toHaveBeenCalledTimes(1)
        const [submittedPrompt, submittedOptions] = onSubmit.mock.calls[0]
        expect(submittedPrompt).toBe('Analyze code architecture')
        expect(submittedOptions).toEqual({
            repoUrl: undefined,
            branch: undefined,
            issueNumber: undefined,
            model: 'claude-opus-5-5',
            provider: 'anthropic',
            billingSource: 'CREDITS',
            runConfig: { planFirst: false, effort: 'xhigh' },
        })
    })

    it('on your own key the prompt goes out with the model, the provider and the level', () => {
        const onSubmit = mock((prompt: string, options?: any) => {})

        const { result } = renderHook(
            () =>
                usePromptInputController({
                    onSubmit,
                    isAuthenticated: true,
                    mode: 'agent',
                }),
            { wrapper }
        )

        act(() => {
            result.current.handleSelectModel('gpt-5.1', 'openai', 'OWN_KEY')
        })
        expect(result.current.selectedModel).toBe('gpt-5.1')
        expect(result.current.selectedProvider).toBe('openai')

        act(() => {
            result.current.handleSelectLevel('low')
        })
        act(() => {
            result.current.handleInputChange('Analyze code architecture')
        })
        act(() => {
            result.current.handleSubmit()
        })

        expect(onSubmit.mock.calls[0][1]).toEqual({
            repoUrl: undefined,
            branch: undefined,
            issueNumber: undefined,
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            runConfig: { planFirst: false, effort: 'low' },
        })
    })

    it('a model with fewer levels moves the level to the nearest one it has', () => {
        // Claude Sonnet 4.6 has no Extra high: it runs at High
        useModelSelection.getState().setLevel('xhigh')
        useModelSelection
            .getState()
            .select({ model: 'claude-sonnet-4-6', provider: 'anthropic', source: 'OWN_KEY' })
        expect(useModelSelection.getState().level).toBe('high')
    })

    it('the switch back to credits keeps the Claude model last used on credits', () => {
        const store = useModelSelection.getState()
        store.select({ model: 'claude-haiku-5-5', provider: 'anthropic', source: 'CREDITS' })
        store.select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        store.select({ model: '', provider: '', source: 'CREDITS' })
        expect(useModelSelection.getState().model).toBe('claude-haiku-5-5')
        // a model of another provider is never a credits model
        store.select({ model: 'gpt-5.1', provider: 'openai', source: 'CREDITS' })
        expect(useModelSelection.getState().model).toBe('claude-haiku-5-5')
    })

    it('the model button on credits lists the Claude models and the levels of the model', async () => {
        const onSelectModel = mock((model: string, provider?: string, source?: string) => {})
        const onSelectLevel = mock((level: string) => {})

        render(
            <MemoryRouter>
                <QueryClientProvider client={queryClient}>
                    <PromptFooter
                        onUpload={() => {}}
                        onSubmit={() => {}}
                        hasInput={true}
                        isLoading={false}
                        isAuthenticated={true}
                        selectedModel="claude-sonnet-5-5"
                        selectedProvider="anthropic"
                        selectedLevel="medium"
                        onSelectModel={onSelectModel}
                        onSelectLevel={onSelectLevel}
                    />
                </QueryClientProvider>
            </MemoryRouter>
        )

        // no Fast | Deep switch any more
        expect(screen.queryByRole('radio', { name: 'Fast' })).toBeNull()
        const button = screen.getByRole('button', { name: /Select Model/i })
        expect(button.textContent).toContain('Sonnet 5.5 · Medium')

        fireEvent.click(button)
        for (const name of [
            'Claude Opus 5.5',
            'Claude Fable 5.2',
            'Claude Sonnet 5.5',
            'Claude Haiku 5.5',
        ]) {
            expect(screen.getByRole('menuitemradio', { name })).toBeTruthy()
        }
        for (const name of ['Low', 'Medium', 'High', 'Extra high', 'Max']) {
            expect(screen.getByRole('menuitemradio', { name })).toBeTruthy()
        }
        expect(
            screen.getByRole('menuitemradio', { name: 'Medium' }).getAttribute('aria-checked')
        ).toBe('true')

        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Claude Opus 5.5' }))
        expect(onSelectModel).toHaveBeenCalledWith('claude-opus-5-5', 'anthropic', 'CREDITS')

        fireEvent.click(screen.getByRole('button', { name: /Select Model/i }))
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Extra high' }))
        expect(onSelectLevel).toHaveBeenCalledWith('xhigh')
    })

    it('a model with no reasoning control shows no levels', () => {
        const { container } = render(
            <MemoryRouter>
                <QueryClientProvider client={queryClient}>
                    <PromptFooter
                        onUpload={() => {}}
                        onSubmit={() => {}}
                        hasInput={true}
                        isLoading={false}
                        isAuthenticated={true}
                        selectedModel="claude-3-5-haiku-latest"
                        selectedProvider="anthropic"
                        selectedLevel="medium"
                    />
                </QueryClientProvider>
            </MemoryRouter>
        )
        const box = within(container)
        const button = box.getByRole('button', { name: /Select Model/i })
        expect(button.textContent).not.toContain('Medium')
        fireEvent.click(button)
        expect(box.queryByRole('group', { name: 'Reasoning' })).toBeNull()
    })

    it('on credits send_prompt has the Claude model and the level', async () => {
        const { generationAPI, getSharedSocket } =
            await import('../src/features/generation/api/generation')
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', {
            get: () => true,
            configurable: true,
        })
        let emittedPromptData: any = null
        socket.emit = mock((event: string, data: any) => {
            if (event === 'send_prompt') {
                emittedPromptData = data
            }
        }) as any

        useModelSelection.getState().setLevel('high')
        void generationAPI.generateProjectStream({
            prompt: 'Test prompt',
            sessionId: 'test-session-123',
            billingSource: 'CREDITS',
            onEvent: () => {},
        })

        expect(emittedPromptData).toEqual({
            sessionId: 'test-session-123',
            projectId: 'test-session-123',
            prompt: 'Test prompt',
            billingSource: 'CREDITS',
            model: 'claude-opus-5-5',
            effort: 'high',
        })
    })

    it('on credits a new session is created with the Claude model and the level', async () => {
        const { generationAPI, getSharedSocket } =
            await import('../src/features/generation/api/generation')
        const { sessionAPI } = await import('../src/features/sessions/api/session')
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', {
            get: () => true,
            configurable: true,
        })
        socket.emit = mock(() => {}) as any
        let createdWith: any = null
        const create = spyOn(sessionAPI, 'createSession').mockImplementation(async (data: any) => {
            createdWith = data
            return { id: 'session-credits' } as any
        })

        void generationAPI.generateProjectStream({
            prompt: 'Test prompt',
            model: 'claude-opus-5-5',
            billingSource: 'CREDITS',
            runConfig: { planFirst: false, effort: 'max' },
            onEvent: () => {},
        })

        await waitFor(() => expect(createdWith).not.toBeNull())
        expect(createdWith).toEqual({
            prompt: 'Test prompt',
            type: 'WEB',
            repoUrl: undefined,
            branch: undefined,
            gitRef: undefined,
            issueNumber: undefined,
            model: 'claude-opus-5-5',
            planFirst: false,
            effort: 'max',
        })
        create.mockRestore()
    })
})
