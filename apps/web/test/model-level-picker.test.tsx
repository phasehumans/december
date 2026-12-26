import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, renderHook, act, fireEvent, cleanup, within } =
    await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { ErrorCard } = await import('../src/features/chat/components/ErrorCard')
const { PromptInput } = await import('../src/features/home/components/PromptInput')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { BASE_PROMPT_CONFIG, usePromptConfig } = await import('../src/features/home/promptConfig')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { usePreferences } = await import('../src/features/profile/lib/preferences')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')

const OPENAI_KEY = {
    provider: 'openai',
    keyHint: '1111',
    models: ['gpt-5.1', 'gpt-5-mini'],
    defaultModel: 'gpt-5.1',
    verifiedAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: null,
}
const GROQ_KEY = {
    provider: 'groq',
    keyHint: '2222',
    models: ['llama-3.3-70b-versatile'],
    defaultModel: 'llama-3.3-70b-versatile',
    verifiedAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: null,
}
const PROVIDERS = [
    { id: 'openai', name: 'OpenAI', keyUrl: '' },
    { id: 'groq', name: 'Groq', keyUrl: '' },
]

type Keys = 'none' | 'openai' | 'groq' | 'both'
const keyList = (keys: Keys) => ({
    providers: PROVIDERS,
    credentials:
        keys === 'none'
            ? []
            : keys === 'openai'
              ? [OPENAI_KEY]
              : keys === 'groq'
                ? [GROQ_KEY]
                : [OPENAI_KEY, GROQ_KEY],
})

/** a query client whose cache answers the saved keys, so nothing goes to the network */
const seededClient = (keys: Keys) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['byok'], keyList(keys))
    client.setQueryData(['connections', 'prompt-box'], { skills: [], plugins: [], mcps: [] })
    client.setQueryData(['profile'], { id: 'user-1', creditBalance: 500 })
    return client
}

const wrap = (ui: React.ReactNode, keys: Keys = 'none') =>
    render(
        <QueryClientProvider client={seededClient(keys)}>
            <MemoryRouter>{ui}</MemoryRouter>
        </QueryClientProvider>
    )

const footer = (
    props: Partial<React.ComponentProps<typeof PromptFooter>> = {},
    keys: Keys = 'none'
) =>
    wrap(
        <PromptFooter
            onUpload={() => {}}
            onSubmit={() => {}}
            hasInput={false}
            isLoading={false}
            isAuthenticated
            {...props}
        />,
        keys
    )

/** runs the checks at phone width, where menus are bottom sheets */
const onPhone = async (run: () => void | Promise<void>) => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as never
    try {
        await run()
    } finally {
        window.matchMedia = original
    }
}

const ALL_LEVELS = ['Low', 'Medium', 'High', 'Extra high', 'Max']

let profileSpy: { mockRestore: () => void } | null = null

beforeEach(() => {
    cleanup()
    useModelSelection.getState().reset()
    usePromptConfig.setState({
        values: BASE_PROMPT_CONFIG,
        pluginsOff: [],
        mcpsOff: [],
        sessionSwitches: {},
    })
    usePreferences.setState({ sendKey: 'enter', soundOnFinish: false })
    profileSpy = spyOn(profileAPI, 'getProfile').mockImplementation(
        async () => ({ id: 'user-1', creditBalance: 500 }) as any
    )
})

afterEach(() => {
    cleanup()
    profileSpy?.mockRestore()
    useModelSelection.getState().reset()
})

describe('the model button text', () => {
    const cases: Array<{
        name: string
        props: Partial<React.ComponentProps<typeof PromptFooter>>
        keys: Keys
        text: string
    }> = [
        {
            name: 'credits with no model or level read as the start: Opus 5.5 at Medium',
            props: {},
            keys: 'none',
            text: 'Opus 5.5 · Medium',
        },
        {
            name: 'credits on Opus 5.5 at High',
            props: { selectedModel: 'claude-opus-5-5', selectedLevel: 'high' },
            keys: 'none',
            text: 'Opus 5.5 · High',
        },
        {
            name: 'credits on Haiku 5.5 at Extra high',
            props: { selectedModel: 'claude-haiku-5-5', selectedLevel: 'xhigh' },
            keys: 'none',
            text: 'Haiku 5.5 · Extra high',
        },
        {
            name: 'a key model with a provider prefix reads as the bare id with its level',
            props: {
                selectedSource: 'OWN_KEY',
                selectedModel: 'openai/gpt-5.1',
                selectedProvider: 'openai',
                selectedLevel: 'low',
            },
            keys: 'openai',
            text: 'gpt-5.1 · Low',
        },
        {
            name: 'a level the key model does not have is not shown',
            props: {
                selectedSource: 'OWN_KEY',
                selectedModel: 'gpt-5.1',
                selectedProvider: 'openai',
                selectedLevel: 'max',
            },
            keys: 'openai',
            text: 'gpt-5.1',
        },
        {
            name: 'a key model with no reasoning control reads as the model only',
            props: {
                selectedSource: 'OWN_KEY',
                selectedModel: 'llama-3.3-70b-versatile',
                selectedProvider: 'groq',
                selectedLevel: 'medium',
            },
            keys: 'groq',
            text: 'llama-3.3-70b-versatile',
        },
    ]

    for (const { name, props, keys, text } of cases) {
        test(name, () => {
            const { container } = footer(props, keys)
            const button = within(container).getByRole('button', { name: 'Select model' })
            expect(button.textContent).toBe(text)
        })
    }
})

describe('the model menu on desktop', () => {
    test('on credits it marks the picked Claude model and the picked level', () => {
        const { container } = footer({ selectedModel: 'claude-haiku-5-5', selectedLevel: 'low' })
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        const menu = within(box.getByRole('menu', { name: 'Models' }))
        expect(
            menu
                .getByRole('menuitemradio', { name: 'Claude Haiku 5.5' })
                .getAttribute('aria-checked')
        ).toBe('true')
        expect(
            menu
                .getByRole('menuitemradio', { name: 'Claude Sonnet 5.5' })
                .getAttribute('aria-checked')
        ).toBe('false')
        const levels = within(menu.getByRole('group', { name: 'Reasoning' }))
        expect(
            levels.getByRole('menuitemradio', { name: 'Low' }).getAttribute('aria-checked')
        ).toBe('true')
        // no key rows on credits
        expect(menu.queryByText('Manage keys')).toBeNull()
    })

    test('on credits the Claude models come first, then the levels', () => {
        const { container } = footer()
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        const names = box.getAllByRole('menuitemradio').map((item) => item.textContent?.trim())
        expect(names).toEqual([
            'Claude Opus 5.5',
            'Claude Fable 5.2',
            'Claude Sonnet 5.5',
            'Claude Haiku 5.5',
            ...ALL_LEVELS,
        ])
    })

    test('a pick of a Claude model closes the menu', () => {
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        const { container } = footer({ onSelectModel })
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        fireEvent.click(box.getByRole('menuitemradio', { name: 'Claude Haiku 5.5' }))
        expect(onSelectModel).toHaveBeenCalledWith('claude-haiku-5-5', 'anthropic', 'CREDITS')
        expect(box.queryByRole('menu', { name: 'Models' })).toBeNull()
    })

    test('Escape closes the menu and picks nothing', () => {
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        const onSelectLevel = mock((_level: string) => {})
        const { container } = footer({ onSelectModel, onSelectLevel })
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        expect(box.queryByRole('menu', { name: 'Models' })).not.toBeNull()
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(box.queryByRole('menu', { name: 'Models' })).toBeNull()
        expect(onSelectModel).not.toHaveBeenCalled()
        expect(onSelectLevel).not.toHaveBeenCalled()
        // another key does not close it
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        fireEvent.keyDown(document.body, { key: 'a' })
        expect(box.queryByRole('menu', { name: 'Models' })).not.toBeNull()
    })

    test('a pick of a level calls onSelectLevel once, picks no model and closes the menu', () => {
        const onSelectLevel = mock((_level: string) => {})
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        const { container } = footer({ onSelectLevel, onSelectModel, selectedLevel: 'medium' })
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        fireEvent.click(box.getByRole('menuitemradio', { name: 'Max' }))
        expect(onSelectLevel).toHaveBeenCalledTimes(1)
        expect(onSelectLevel).toHaveBeenCalledWith('max')
        expect(onSelectModel).not.toHaveBeenCalled()
        expect(box.queryByRole('menu', { name: 'Models' })).toBeNull()
    })

    test('on a key with gpt-5.1 only Low, Medium and High show', () => {
        const onSelectLevel = mock((_level: string) => {})
        const { container } = footer(
            {
                onSelectLevel,
                selectedSource: 'OWN_KEY',
                selectedModel: 'gpt-5.1',
                selectedProvider: 'openai',
                selectedLevel: 'medium',
            },
            'openai'
        )
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        const menu = within(box.getByRole('menu', { name: 'Models' }))
        // one key: its models open at once, then the levels, then Manage keys
        expect(menu.getByText('gpt-5-mini')).not.toBeNull()
        expect(menu.getByText('Manage keys')).not.toBeNull()
        const levels = within(menu.getByRole('group', { name: 'Reasoning' }))
        expect(levels.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
            'Low',
            'Medium',
            'High',
        ])
        expect(levels.queryByRole('menuitemradio', { name: 'Extra high' })).toBeNull()
        expect(levels.queryByRole('menuitemradio', { name: 'Max' })).toBeNull()
        // no Claude models on a key
        expect(menu.queryByText('Claude Sonnet 5.5')).toBeNull()

        fireEvent.click(levels.getByRole('menuitemradio', { name: 'High' }))
        expect(onSelectLevel).toHaveBeenCalledWith('high')
    })

    test('on a key with a model that has no reasoning control there is no Reasoning group', () => {
        const { container } = footer(
            {
                selectedSource: 'OWN_KEY',
                selectedModel: 'llama-3.3-70b-versatile',
                selectedProvider: 'groq',
            },
            'groq'
        )
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        expect(box.getByRole('menu', { name: 'Models' })).not.toBeNull()
        expect(box.queryByRole('group', { name: 'Reasoning' })).toBeNull()
    })

    test('with two keys the levels of the picked model sit in the menu footer', () => {
        const onSelectLevel = mock((_level: string) => {})
        const { container } = footer(
            {
                onSelectLevel,
                selectedSource: 'OWN_KEY',
                selectedModel: 'gpt-5.1',
                selectedProvider: 'openai',
                selectedLevel: 'low',
            },
            'both'
        )
        const box = within(container)
        fireEvent.click(box.getByRole('button', { name: 'Select model' }))
        // the keys come first
        expect(box.getByText('OpenAI')).not.toBeNull()
        expect(box.getByText('Groq')).not.toBeNull()
        const levels = within(box.getByRole('group', { name: 'Reasoning' }))
        expect(levels.getAllByRole('menuitemradio')).toHaveLength(3)
        expect(
            levels.getByRole('menuitemradio', { name: 'Low' }).getAttribute('aria-checked')
        ).toBe('true')
        fireEvent.click(levels.getByRole('menuitemradio', { name: 'Medium' }))
        expect(onSelectLevel).toHaveBeenCalledWith('medium')
    })
})

describe('the model on a phone', () => {
    test('the text beside the mic reads the model only, and the Model row the model and level', () =>
        onPhone(() => {
            const { container } = footer({ selectedModel: 'claude-opus-5-5', selectedLevel: 'max' })
            const box = within(container)
            const text = box.getByRole('button', { name: 'Select model' })
            expect(text.textContent).toBe('Opus 5.5')

            fireEvent.click(box.getByRole('button', { name: 'Configuration' }))
            const sheet = within(
                within(document.body).getByRole('dialog', { name: 'Configuration' })
            )
            expect(sheet.getByText('Opus 5.5 · Max')).not.toBeNull()
        }))

    test('the Model row opens the Claude models with the levels under them on credits', () =>
        onPhone(() => {
            const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
            const { container } = footer({ onSelectModel, selectedLevel: 'high' })
            fireEvent.click(within(container).getByRole('button', { name: 'Configuration' }))
            const page = within(document.body)
            fireEvent.click(
                within(page.getByRole('dialog', { name: 'Configuration' })).getByText('Model')
            )
            const models = within(page.getByRole('dialog', { name: 'Models' }))
            for (const name of [
                'Claude Opus 5.5',
                'Claude Fable 5.2',
                'Claude Sonnet 5.5',
                'Claude Haiku 5.5',
            ]) {
                expect(models.getByRole('menuitemradio', { name })).not.toBeNull()
            }
            const levels = within(models.getByRole('group', { name: 'Reasoning' }))
            expect(levels.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(
                ALL_LEVELS
            )
            expect(
                levels.getByRole('menuitemradio', { name: 'High' }).getAttribute('aria-checked')
            ).toBe('true')

            // a Claude model pick closes the sheet
            fireEvent.click(models.getByRole('menuitemradio', { name: 'Claude Haiku 5.5' }))
            expect(onSelectModel).toHaveBeenCalledWith('claude-haiku-5-5', 'anthropic', 'CREDITS')
            expect(page.queryByRole('dialog', { name: 'Models' })).toBeNull()
        }))

    test('a level picked in the phone models list calls onSelectLevel and closes the sheet', () =>
        onPhone(() => {
            const onSelectLevel = mock((_level: string) => {})
            const { container } = footer({ onSelectLevel })
            fireEvent.click(within(container).getByRole('button', { name: 'Select model' }))
            const page = within(document.body)
            const models = within(page.getByRole('dialog', { name: 'Models' }))
            fireEvent.click(models.getByRole('menuitemradio', { name: 'Extra high' }))
            expect(onSelectLevel).toHaveBeenCalledWith('xhigh')
            expect(page.queryByRole('dialog', { name: 'Models' })).toBeNull()
        }))

    test('on a key with gpt-5.1 the phone list shows its models and only its three levels', () =>
        onPhone(() => {
            const { container } = footer(
                {
                    selectedSource: 'OWN_KEY',
                    selectedModel: 'gpt-5.1',
                    selectedProvider: 'openai',
                    selectedLevel: 'medium',
                },
                'openai'
            )
            const box = within(container)
            expect(box.getByRole('button', { name: 'Select model' }).textContent).toBe('gpt-5.1')

            fireEvent.click(box.getByRole('button', { name: 'Configuration' }))
            const page = within(document.body)
            const sheet = within(page.getByRole('dialog', { name: 'Configuration' }))
            expect(sheet.getByText('gpt-5.1 · Medium')).not.toBeNull()
            fireEvent.click(sheet.getByText('Model'))

            const models = within(page.getByRole('dialog', { name: 'Models' }))
            expect(models.getByText('gpt-5-mini')).not.toBeNull()
            expect(models.queryByText('Claude Sonnet 5.5')).toBeNull()
            const levels = within(models.getByRole('group', { name: 'Reasoning' }))
            expect(levels.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
                'Low',
                'Medium',
                'High',
            ])
        }))

    test('on a key with a model with no reasoning control the Model row reads the model only', () =>
        onPhone(() => {
            const { container } = footer(
                {
                    selectedSource: 'OWN_KEY',
                    selectedModel: 'llama-3.3-70b-versatile',
                    selectedProvider: 'groq',
                },
                'groq'
            )
            fireEvent.click(within(container).getByRole('button', { name: 'Configuration' }))
            const page = within(document.body)
            const sheet = within(page.getByRole('dialog', { name: 'Configuration' }))
            expect(sheet.getByText('llama-3.3-70b-versatile')).not.toBeNull()
            fireEvent.click(sheet.getByText('Model'))
            const models = within(page.getByRole('dialog', { name: 'Models' }))
            expect(models.queryByRole('group', { name: 'Reasoning' })).toBeNull()
        }))

    test('signed out, the model text opens sign-in and not the models list', () =>
        onPhone(() => {
            const onOpenAuth = mock(() => {})
            const { container } = footer({ isAuthenticated: false, onOpenAuth })
            fireEvent.click(within(container).getByRole('button', { name: 'Select model' }))
            expect(onOpenAuth).toHaveBeenCalledTimes(1)
            expect(within(document.body).queryByRole('dialog', { name: 'Models' })).toBeNull()
        }))
})

describe('the prompt controller and the level', () => {
    const openBox = (
        onSubmit = mock((_prompt: string, _options?: any) => {}),
        keys: Keys = 'openai'
    ) => {
        const client = seededClient(keys)
        return renderHook(
            () => usePromptInputController({ onSubmit, isAuthenticated: true, mode: 'agent' }),
            {
                wrapper: ({ children }: { children: React.ReactNode }) => (
                    <QueryClientProvider client={client}>{children}</QueryClientProvider>
                ),
            }
        )
    }

    test('handleSelectCredits with no model goes back to the last credits model', () => {
        const { result } = openBox()
        act(() => result.current.handleSelectModel('claude-opus-5-5', 'anthropic', 'CREDITS'))
        act(() => result.current.handleSelectModel('gpt-5.1', 'openai', 'OWN_KEY'))
        expect(result.current.selectedSource).toBe('OWN_KEY')

        act(() => result.current.handleSelectCredits())
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')
        expect(result.current.selectedProvider).toBe('anthropic')
    })

    test('a credits pick of a model of another provider stays on the last Claude model', () => {
        const { result } = openBox()
        act(() => result.current.handleSelectModel('gpt-5.1', 'openai', 'CREDITS'))
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-opus-5-5')
        expect(result.current.selectedProvider).toBe('anthropic')
    })

    test('a key model with fewer levels moves the level the box shows', () => {
        const { result } = openBox()
        act(() => result.current.handleSelectLevel('xhigh'))
        act(() => result.current.handleSelectModel('gpt-5.1', 'openai', 'OWN_KEY'))
        expect(result.current.selectedLevel).toBe('high')
    })

    test('the level is sent as the run effort on a key', () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit)
        act(() => result.current.handleSelectModel('gpt-5.1', 'openai', 'OWN_KEY'))
        act(() => result.current.handleSelectLevel('medium'))
        act(() => result.current.handleInputChange('fix the build'))
        act(() => result.current.handleSubmit())
        expect(onSubmit.mock.calls[0][1]).toMatchObject({
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            runConfig: { effort: 'medium' },
        })
    })

    test('a level set on a model with no reasoning control still goes out as it is', () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        const { result } = openBox(onSubmit, 'groq')
        act(() => result.current.handleSelectModel('llama-3.3-70b-versatile', 'groq', 'OWN_KEY'))
        act(() => result.current.handleSelectLevel('low'))
        expect(result.current.selectedLevel).toBe('low')
        act(() => result.current.handleInputChange('hello'))
        act(() => result.current.handleSubmit())
        // the box shows no level for this model; the server decides what to do with it
        expect(onSubmit.mock.calls[0][1]).toMatchObject({
            model: 'llama-3.3-70b-versatile',
            provider: 'groq',
            billingSource: 'OWN_KEY',
            runConfig: { effort: 'low' },
        })
    })

    test('a model picked in another box shows in this one', () => {
        const { result } = openBox()
        act(() =>
            useModelSelection
                .getState()
                .select({ model: 'claude-haiku-5-5', provider: 'anthropic', source: 'CREDITS' })
        )
        expect(result.current.selectedModel).toBe('claude-haiku-5-5')
        expect(result.current.selectedSource).toBe('CREDITS')
    })
})

/** the error card of a failed own-key run: it holds Switch to December credits */
const OwnKeyCard: React.FC = () => (
    <ErrorCard
        error="401 invalid x-api-key"
        facts={{ code: 'BYOK_KEY_FAILED', keyFailure: 'bad_key', provider: 'openai' }}
    />
)

describe('Switch to December credits under an own-key error', () => {
    test('picks credits on the last Claude model used on credits, and says so once', () => {
        const store = useModelSelection.getState()
        store.select({ model: 'claude-opus-5-5', provider: 'anthropic', source: 'CREDITS' })
        store.select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })

        const { container } = render(<OwnKeyCard />)
        const button = within(container).getByRole('button', {
            name: 'Switch to December credits',
        })
        fireEvent.click(button)

        expect(useModelSelection.getState()).toMatchObject({
            source: 'CREDITS',
            model: 'claude-opus-5-5',
            provider: 'anthropic',
            // the key stays remembered for the switch back
            lastOwnKey: { model: 'gpt-5.1', provider: 'openai' },
        })
        // the card says it switched; the button is gone
        expect(within(container).getByText('Switched to December credits')).not.toBeNull()
        expect(
            within(container).queryByRole('button', { name: 'Switch to December credits' })
        ).toBeNull()
    })

    test('with no credits model used yet it picks Claude Opus 5.5, and keeps the level when it fits', () => {
        const store = useModelSelection.getState()
        store.select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        store.setLevel('low')

        const { container } = render(<OwnKeyCard />)
        fireEvent.click(
            within(container).getByRole('button', { name: 'Switch to December credits' })
        )
        expect(useModelSelection.getState()).toMatchObject({
            source: 'CREDITS',
            model: 'claude-opus-5-5',
            level: 'low',
        })
    })

    test('the open prompt box follows the switch', () => {
        const client = seededClient('openai')
        const { result } = renderHook(
            () =>
                usePromptInputController({
                    onSubmit: () => {},
                    isAuthenticated: true,
                    mode: 'chat',
                    sessionId: 'session-1',
                }),
            {
                wrapper: ({ children }: { children: React.ReactNode }) => (
                    <QueryClientProvider client={client}>{children}</QueryClientProvider>
                ),
            }
        )
        act(() => result.current.handleSelectModel('claude-haiku-5-5', 'anthropic', 'CREDITS'))
        act(() => result.current.handleSelectModel('gpt-5.1', 'openai', 'OWN_KEY'))

        const { container } = render(<OwnKeyCard />)
        act(() => {
            fireEvent.click(
                within(container).getByRole('button', { name: 'Switch to December credits' })
            )
        })
        expect(result.current.selectedSource).toBe('CREDITS')
        expect(result.current.selectedModel).toBe('claude-haiku-5-5')
    })
})

describe('the slash menu and the model', () => {
    const HomeBox: React.FC = () => {
        const [value, setValue] = React.useState('')
        return (
            <PromptInput
                value={value}
                onChange={setValue}
                onSubmit={() => {}}
                isLoading={false}
                isAuthenticated
                mode="agent"
            />
        )
    }

    const textarea = (container: HTMLElement) =>
        container.querySelector('textarea') as HTMLTextAreaElement

    /** types text with the caret at the end, the way a keyboard does */
    const typeIn = (container: HTMLElement, value: string) => {
        const el = textarea(container)
        fireEvent.focusIn(el)
        fireEvent.change(el, { target: { value } })
        el.setSelectionRange(value.length, value.length)
        fireEvent.keyUp(el)
    }
    const press = (container: HTMLElement, key: string) =>
        fireEvent.keyDown(textarea(container), { key })

    const optionNames = (container: HTMLElement) =>
        within(within(container).getByRole('listbox'))
            .getAllByRole('option')
            .map((option) => option.textContent?.trim() ?? '')

    test('/effort on a key with gpt-5.1 lists Low, Medium and High only', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        const { container } = wrap(<HomeBox />, 'openai')
        typeIn(container, '/effort')
        press(container, 'Enter')
        const names = optionNames(container)
        expect(names.some((name) => name.startsWith('Low'))).toBe(true)
        expect(names.some((name) => name.startsWith('Medium'))).toBe(true)
        expect(names.some((name) => name.startsWith('High'))).toBe(true)
        expect(names.some((name) => name.startsWith('Extra high'))).toBe(false)
        expect(names.some((name) => name.startsWith('Max'))).toBe(false)
        expect(names).toHaveLength(3)
    })

    test('/effort opens on the picked level, and a pick sets it', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        useModelSelection.getState().setLevel('high')
        const { container } = wrap(<HomeBox />, 'openai')
        typeIn(container, '/effort')
        press(container, 'Enter')
        const selected = within(container)
            .getAllByRole('option')
            .find((option) => option.getAttribute('aria-selected') === 'true')
        expect(selected?.textContent).toContain('High')

        fireEvent.click(within(within(container).getByRole('listbox')).getByText('Low'))
        expect(useModelSelection.getState().level).toBe('low')
    })

    test('/effort on a model with no reasoning control offers no level', () => {
        useModelSelection
            .getState()
            .select({ model: 'llama-3.3-70b-versatile', provider: 'groq', source: 'OWN_KEY' })
        const { container } = wrap(<HomeBox />, 'groq')
        typeIn(container, '/effort')
        press(container, 'Enter')
        const list = within(within(container).getByRole('listbox'))
        expect(list.queryAllByRole('option')).toHaveLength(0)
        expect(list.queryByText('Low')).toBeNull()
    })

    test('/model on credits lists the four Claude models with the picked one selected', () => {
        useModelSelection
            .getState()
            .select({ model: 'claude-haiku-5-5', provider: 'anthropic', source: 'CREDITS' })
        const { container } = wrap(<HomeBox />, 'openai')
        typeIn(container, '/model')
        press(container, 'Enter')
        const names = optionNames(container)
        expect(names).toHaveLength(4)
        expect(names[0]).toContain('Claude Opus 5.5')
        expect(names[1]).toContain('Claude Fable 5.2')
        expect(names[2]).toContain('Claude Sonnet 5.5')
        expect(names[3]).toContain('Claude Haiku 5.5')
        // the key models are not on the credits list
        expect(names.some((name) => name.includes('gpt-5.1'))).toBe(false)
        const selected = within(container)
            .getAllByRole('option')
            .find((option) => option.getAttribute('aria-selected') === 'true')
        expect(selected?.textContent).toContain('Claude Haiku 5.5')
    })

    test('/model on credits keeps the level when the picked Claude model has it', () => {
        useModelSelection.getState().setLevel('xhigh')
        const { container } = wrap(<HomeBox />)
        typeIn(container, '/model')
        press(container, 'Enter')
        fireEvent.click(
            within(within(container).getByRole('listbox')).getByText('Claude Haiku 5.5')
        )
        expect(useModelSelection.getState()).toMatchObject({
            source: 'CREDITS',
            model: 'claude-haiku-5-5',
            level: 'xhigh',
        })
        expect(
            within(container).getByRole('button', { name: 'Select model' }).textContent
        ).toContain('Haiku 5.5 · Extra high')
    })

    test('/model on a key lists the key models and no Claude credits model', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        const { container } = wrap(<HomeBox />, 'openai')
        typeIn(container, '/model')
        press(container, 'Enter')
        const names = optionNames(container)
        expect(names.some((name) => name.includes('gpt-5-mini'))).toBe(true)
        expect(names.some((name) => name.includes('Claude Sonnet 5.5'))).toBe(false)
    })
})
