import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { renderHook, act, waitFor } = await import('@testing-library/react')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { BASE_PROMPT_CONFIG, usePromptConfig } = await import('../src/features/home/promptConfig')
const { byokAPI } = await import('../src/features/profile/api/byok')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { sessionAPI } = await import('../src/features/sessions/api/session')

import type { Profile } from '../src/features/profile/api/profile'

const repo = (name: string, defaultBranch = 'main') => ({
    id: name.length,
    name,
    fullName: `acme/${name}`,
    private: true,
    defaultBranch,
    updatedAt: '2026-11-25T00:00:00.000Z',
    htmlUrl: `https://github.com/acme/${name}`,
    cloneUrl: `https://github.com/acme/${name}.git`,
    language: null,
    description: null,
    owner: { login: 'acme', avatarUrl: '' },
    provider: 'GITHUB' as const,
})

// a new prompt box starts on Claude Opus 5.5 at Medium on december credits, with plan first off: /plan turns
// it on. there is no saved default for it any more
describe('the prompt box start values', () => {
    let queryClient: QueryClient
    let account: Partial<Profile>

    beforeEach(() => {
        // the stores are shared across tests in one bun process
        useModelSelection.getState().reset()
        usePromptConfig.setState({
            values: BASE_PROMPT_CONFIG,
            pluginsOff: [],
            mcpsOff: [],
            sessionSwitches: {},
        })
        queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        account = { id: 'user-1', githubConnected: true }

        spyOn(profileAPI, 'getProfile').mockImplementation(async () => account as Profile)
        spyOn(profileAPI, 'getGithubRepos').mockImplementation(async () => ({
            repos: [repo('web'), repo('api', 'trunk')],
            unavailable: [],
            truncated: false,
        }))
        spyOn(profileAPI, 'getGitlabStatus').mockImplementation(async () => ({
            available: false,
            connected: false,
            username: null,
        }))
        spyOn(byokAPI, 'list').mockImplementation(async () => ({
            providers: [
                { id: 'openai', name: 'OpenAI', keyUrl: '' },
                { id: 'groq', name: 'Groq', keyUrl: '' },
            ],
            credentials: [
                {
                    provider: 'openai',
                    keyHint: '1111',
                    models: ['gpt-5', 'gpt-5-mini'],
                    defaultModel: 'gpt-5',
                    verifiedAt: '2026-11-25T00:00:00.000Z',
                    lastUsedAt: null,
                },
                {
                    provider: 'groq',
                    keyHint: '2222',
                    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
                    defaultModel: 'llama-3.3-70b-versatile',
                    verifiedAt: '2026-11-25T00:00:00.000Z',
                    lastUsedAt: null,
                },
            ],
        }))
    })

    afterEach(() => {
        mock.restore()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    const openBox = (onSubmit = mock((_prompt: string, _options?: any) => {})) =>
        renderHook(
            () => usePromptInputController({ onSubmit, isAuthenticated: true, mode: 'agent' }),
            { wrapper }
        )

    it('starts on Claude Opus 5.5 at Medium on December credits, and sends them', async () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit)

        await waitFor(() => expect(profileAPI.getProfile).toHaveBeenCalled())
        expect(result.current.selectedLevel).toBe('medium')
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')

        act(() => result.current.handleInputChange('add a login page'))
        act(() => result.current.handleSubmit())
        expect(onSubmit.mock.calls[0][1].runConfig.effort).toBe('medium')
        expect(onSubmit.mock.calls[0][1].model).toBe('claude-opus-5-5')
    })

    it('the user can pick another level in the box', async () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit)
        act(() => result.current.handleSelectLevel('max'))
        expect(result.current.selectedLevel).toBe('max')

        act(() => result.current.handleInputChange('a hard refactor'))
        act(() => result.current.handleSubmit())
        expect(onSubmit.mock.calls[0][1].runConfig.effort).toBe('max')
    })

    it('an old saved plan first default is not used, and no pull request switch is sent', async () => {
        account = { ...account, defaultPlanFirst: true }
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit)

        await waitFor(() => expect(profileAPI.getProfile).toHaveBeenCalled())
        act(() => result.current.handleInputChange('add a login page'))
        act(() => result.current.handleSubmit())
        expect(onSubmit.mock.calls[0][1].runConfig).toEqual({
            planFirst: false,
            effort: 'medium',
        })
    })

    it('stays on credits with saved keys while the user has credits', async () => {
        account = { ...account, creditBalance: 500 }
        const { result } = openBox()

        await waitFor(() => expect(profileAPI.getProfile).toHaveBeenCalled())
        await waitFor(() => expect(byokAPI.list).toHaveBeenCalled())
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')
    })

    it('starts on the first key and its default model when the credits are gone', async () => {
        account = { ...account, creditBalance: 0 }
        const { result } = openBox()

        await waitFor(() => expect(result.current.selectedSource).toBe('OWN_KEY'))
        expect(result.current.selectedProvider).toBe('openai')
        expect(result.current.selectedModel).toBe('gpt-5')
    })

    it('starts on a key when the balance is under the start balance', async () => {
        account = { ...account, creditBalance: 49 }
        const { result } = openBox()
        await waitFor(() => expect(result.current.selectedSource).toBe('OWN_KEY'))
    })

    it('starts with no repository and does not load the list', async () => {
        const { result } = openBox()

        await waitFor(() => expect(profileAPI.getProfile).toHaveBeenCalled())
        expect(result.current.selectedRepos).toEqual([])
        expect(result.current.selectedBranch).toBe('')
        expect(profileAPI.getGithubRepos).not.toHaveBeenCalled()
    })

    it('a repository picked by hand starts on its default branch', async () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit)

        act(() => result.current.handleSelectRepo(repo('api', 'trunk')))
        expect(result.current.selectedRepos[0].fullName).toBe('acme/api')
        expect(result.current.selectedBranch).toBe('trunk')

        // a new session with a repo is made by the box first (S2)
        const create = spyOn(sessionAPI, 'createSession').mockResolvedValue({
            id: 's-1',
            title: null,
            type: 'WEB',
            createdAt: '2026-12-14T09:00:00.000Z',
            updatedAt: '2026-12-14T09:00:00.000Z',
            lastMessage: null,
        })
        act(() => result.current.handleInputChange('fix the tests'))
        act(() => result.current.handleSubmit())
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
        expect(onSubmit.mock.calls[0][1]).toMatchObject({
            repoUrl: 'https://github.com/acme/api',
            branch: 'trunk',
        })
        create.mockRestore()
    })

    it('a repository with no default branch starts empty: the server picks it (S4)', async () => {
        const { result } = openBox()
        act(() => result.current.handleSelectRepo({ ...repo('web'), defaultBranch: '' }))
        expect(result.current.selectedBranch).toBe('')
    })
})

// an open session: the + menu switches and @session: mentions go with each message
describe('the prompt box of an open session', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        useModelSelection.getState().reset()
        usePromptConfig.setState({
            values: BASE_PROMPT_CONFIG,
            pluginsOff: [],
            mcpsOff: [],
            sessionSwitches: {},
        })
        queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        spyOn(profileAPI, 'getProfile').mockImplementation(
            async () => ({ id: 'user-1', creditBalance: 500 }) as Profile
        )
        spyOn(byokAPI, 'list').mockImplementation(async () => ({ providers: [], credentials: [] }))
    })

    afterEach(() => {
        mock.restore()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    const openSession = (onSubmit = mock((_prompt: string, _options?: any) => {})) =>
        renderHook(
            () =>
                usePromptInputController({
                    onSubmit,
                    isAuthenticated: true,
                    mode: 'chat',
                    sessionId: 'session-1',
                }),
            { wrapper }
        )

    const send = (result: { current: any }, text: string) => {
        act(() => result.current.handleInputChange(text))
        act(() => result.current.handleSubmit())
    }

    it('sends the switches of this session, also when they are all on', () => {
        usePromptConfig.getState().loadSessionSwitches('session-1', {
            pluginsOff: ['release-kit'],
            mcpsOff: [],
        })
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openSession(onSubmit)

        send(result, 'go on')
        expect(onSubmit.mock.calls[0][1].runConfig).toMatchObject({
            disabledPlugins: ['release-kit'],
            disabledMcps: [],
        })
    })

    it('sends no switches before the session loaded them, and never the new session ones', () => {
        usePromptConfig.setState({ pluginsOff: ['from-home'], mcpsOff: ['linear'] })
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openSession(onSubmit)

        send(result, 'go on')
        const runConfig = onSubmit.mock.calls[0][1].runConfig
        expect(runConfig.disabledPlugins).toBeUndefined()
        expect(runConfig.disabledMcps).toBeUndefined()
    })

    it('a switch changed in this tab is kept when the saved ones load later', () => {
        usePromptConfig.getState().setMcpOff('sentry', true, 'session-1')
        usePromptConfig.getState().loadSessionSwitches('session-1', {
            pluginsOff: [],
            mcpsOff: [],
        })
        expect(usePromptConfig.getState().sessionSwitches['session-1'].mcpsOff).toEqual(['sentry'])
        // the switches of a new session stay as they were
        expect(usePromptConfig.getState().mcpsOff).toEqual([])
    })

    it('sends the sessions and secrets of the chips, but not one that was removed', () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openSession(onSubmit)

        act(() => result.current.handleSelectSession({ id: 'session-2', title: 'login fix' }))
        act(() => result.current.handleSelectSession({ id: 'session-3', title: 'old api' }))
        act(() => result.current.handleSelectSecret({ name: 'STRIPE_KEY' }))
        // the same pick again adds no second chip
        act(() => result.current.handleSelectSecret({ name: 'STRIPE_KEY' }))
        expect(result.current.input).toBe('')
        act(() => result.current.removeSession('session-3'))

        send(result, 'continue from it')
        expect(onSubmit.mock.calls[0][0]).toBe(
            'continue from it\n\n@session:login fix\n@secret:STRIPE_KEY'
        )
        expect(onSubmit.mock.calls[0][1].runConfig.sessionMentions).toEqual(['session-2'])

        // the chips are cleared after a send
        send(result, 'and one more thing')
        expect(onSubmit.mock.calls[1][0]).toBe('and one more thing')
        expect(onSubmit.mock.calls[1][1].runConfig.sessionMentions).toBeUndefined()
    })

    it('sends a chip with no text', () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openSession(onSubmit)
        expect(result.current.hasInput).toBe(false)
        act(() => result.current.handleSelectSecret({ name: 'STRIPE_KEY' }))
        expect(result.current.hasInput).toBe(true)
        act(() => result.current.handleSubmit())
        expect(onSubmit.mock.calls[0][0]).toBe('@secret:STRIPE_KEY')
        expect(result.current.hasInput).toBe(false)
    })

    it('takes three sessions, as the server does', () => {
        const { result } = openSession(mock(() => {}))
        for (const id of ['a', 'b', 'c', 'd']) {
            act(() => result.current.handleSelectSession({ id, title: id }))
        }
        expect(result.current.mentions.sessions.map((item) => item.id)).toEqual(['a', 'b', 'c'])
        expect(result.current.attachmentNote).toBe('Up to 3 sessions for each prompt.')
    })
})
