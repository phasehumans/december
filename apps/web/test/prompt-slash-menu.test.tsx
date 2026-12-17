import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { act, render, screen, fireEvent, cleanup, within, waitFor } =
    await import('@testing-library/react')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { ChatPromptInput } = await import('../src/features/chat/components/ChatPromptInput')
const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')
const { generationAPI, getSharedSocket } = await import('../src/features/generation/api/generation')
const { promptBoxConnectionsAPI } = await import('../src/features/home/api/promptBoxConnections')
const { PromptInput } = await import('../src/features/home/components/PromptInput')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { BASE_PROMPT_CONFIG, usePromptConfig } = await import('../src/features/home/promptConfig')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { useAddKeyDialog } = await import('../src/features/profile/lib/addKeyDialog')
const { usePreferences } = await import('../src/features/profile/lib/preferences')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')

const LocationProbe: React.FC = () => <div data-testid="location">{useLocation().pathname}</div>

const savedKeys = {
    providers: [
        { id: 'anthropic', name: 'Anthropic', keyUrl: '' },
        { id: 'openai', name: 'OpenAI', keyUrl: '' },
    ],
    credentials: [
        {
            provider: 'anthropic',
            keyHint: 'a1b2',
            models: ['claude-sonnet-5', 'claude-opus-5'],
            defaultModel: 'claude-sonnet-5',
            verifiedAt: '2026-11-01T00:00:00.000Z',
            lastUsedAt: null,
        },
        {
            provider: 'openai',
            keyHint: 'c3d4',
            models: ['gpt-5.6-sol'],
            defaultModel: 'gpt-5.6-sol',
            verifiedAt: '2026-11-01T00:00:00.000Z',
            lastUsedAt: null,
        },
    ],
}

/** what GET /connections/prompt-box answers for an account with no skills or MCP servers */
const noConnections = { skills: [], plugins: [], mcps: [] }

/** the skills of an account as GET /connections/prompt-box answers them */
const savedSkills = {
    skills: [
        { name: 'write-tests', description: 'Write unit tests for changed files', plugin: null },
        { name: 'pr-summary', description: 'Summarize the branch', plugin: null },
        { name: 'release-notes', description: 'Write release notes', plugin: 'release-kit' },
    ],
    plugins: [],
    mcps: [],
}

/** what the prompt box lists in the next render; a test sets it before wrap() */
let promptBoxSeed: typeof noConnections | typeof savedSkills = noConnections

const wrap = (ui: React.ReactNode, options: { keys?: boolean; connections?: 'api' } = {}) => {
    // the cache answers the saved-keys request, so nothing goes to the network
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['byok'], options.keys ? savedKeys : { providers: [], credentials: [] })
    // 'api': the test answers the request itself, at promptBoxConnectionsAPI
    if (options.connections !== 'api') {
        client.setQueryData(['connections', 'prompt-box'], promptBoxSeed)
    }
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                {ui}
                <LocationProbe />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

const HomeBox: React.FC<{
    onSubmit?: (prompt: string, options?: unknown) => void
    onModelChange?: (model: string, provider?: string) => void
    isAuthenticated?: boolean
    onOpenAuth?: () => void
}> = ({ onSubmit = () => {}, onModelChange, isAuthenticated = true, onOpenAuth }) => {
    const [value, setValue] = React.useState('')
    return (
        <PromptInput
            value={value}
            onChange={setValue}
            onSubmit={onSubmit}
            isLoading={false}
            isAuthenticated={isAuthenticated}
            onOpenAuth={onOpenAuth}
            onModelChange={onModelChange}
            mode="agent"
        />
    )
}

const SessionBox: React.FC<{ onSubmit?: () => void }> = ({ onSubmit = () => {} }) => {
    const [value, setValue] = React.useState('')
    return <ChatPromptInput value={value} onChange={setValue} onSubmit={onSubmit} isAuthenticated />
}

/** every send_prompt the socket sends from now on */
const capturePrompts = () => {
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
    const sent: any[] = []
    socket.emit = mock((event: string, data: any) => {
        if (event === 'send_prompt') sent.push(data)
    }) as any
    return sent
}

/** a Home box that starts a session with its prompt, the way the app does */
const HomeSender: React.FC = () => (
    <HomeBox
        onSubmit={(prompt, options) =>
            void generationAPI.generateProjectStream({
                prompt,
                ...(options as object),
                onEvent: () => {},
            })
        }
    />
)

/** a session box that sends its prompt to the open session, the way the app does */
const SessionSender: React.FC<{ sessionId: string }> = ({ sessionId }) => {
    const [value, setValue] = React.useState('')
    return (
        <ChatPromptInput
            value={value}
            onChange={setValue}
            isAuthenticated
            onSubmit={(options?: any, text = value) => {
                void generationAPI.applyProjectEdit({
                    sessionId,
                    prompt: text,
                    model: options?.model,
                    provider: options?.provider,
                    billingSource: options?.billingSource,
                    runConfig: options?.runConfig,
                    onEvent: () => {},
                })
                setValue('')
            }}
        />
    )
}

const box = () => document.querySelector('textarea') as HTMLTextAreaElement

/** types text with the caret at the end, the way a keyboard does */
const type = (value: string) => {
    const el = box()
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    el.setSelectionRange(value.length, value.length)
    fireEvent.keyUp(el)
}

const press = (key: string, options: { shiftKey?: boolean; ctrlKey?: boolean } = {}) =>
    fireEvent.keyDown(box(), { key, ...options })

const list = () => within(screen.getByRole('listbox'))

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
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    mock.restore()
})

describe('home prompt box placeholder', () => {
    test('desktop shows the CLI line', () => {
        wrap(<HomeBox />)
        expect(box().placeholder).toBe(
            'Ask December to build features, fix bugs, or work on your code…'
        )
    })

    test('a phone shows the short line', () =>
        onPhone(() => {
            wrap(<HomeBox />)
            expect(box().placeholder).toBe('Ask December to build or fix bugs…')
        }))

    test('with a repo picked the text asks for the change', () => {
        const client = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        })
        client.setQueryData(['byok'], { providers: [], credentials: [] })
        client.setQueryData(['profile'], { id: 'u1', githubConnected: true })
        client.setQueryData(['quickinfo'], { fullName: 'Test', githubConnected: true })
        client.setQueryData(
            ['github-repos'],
            [
                {
                    id: 123,
                    name: 'december',
                    fullName: 'phasehumans/december',
                    htmlUrl: 'https://github.com/phasehumans/december',
                    cloneUrl: 'https://github.com/phasehumans/december.git',
                    defaultBranch: 'main',
                    owner: { login: 'phasehumans' },
                },
            ]
        )
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <HomeBox />
                </MemoryRouter>
            </QueryClientProvider>
        )
        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Repositories' }))
        fireEvent.click(screen.getByText('december'))
        expect(screen.getByLabelText('Target branch')).not.toBeNull()
        expect(box().placeholder).toBe('Describe the change…')
    })

    test('a session asks for a follow-up', () => {
        wrap(<SessionBox />)
        expect(box().placeholder).toBe('Ask a follow-up…')
    })
})

describe('slash menu on Home', () => {
    test('is a small list of names with a few words each, and no tabs', () => {
        wrap(<HomeBox />)
        type('/')

        expect(list().getByText('/model')).not.toBeNull()
        expect(list().getByText('Pick a model')).not.toBeNull()
        expect(list().getByText('/effort')).not.toBeNull()
        expect(list().getByText('/help')).not.toBeNull()
        // /plan and /skills work for everyone: the server reads plan first and skills (#632)
        expect(list().getByText('/plan')).not.toBeNull()
        expect(list().getByText('/skills')).not.toBeNull()
        // session commands are not on Home
        expect(list().queryByText('/rename')).toBeNull()
        expect(screen.queryByRole('tablist')).toBeNull()
        // a list of commands only needs no group label
        expect(list().queryByText('Commands')).toBeNull()
    })

    test('the list narrows while typing, and nothing found still sends the prompt', () => {
        const onSubmit = mock((_prompt: string) => {})
        wrap(<HomeBox onSubmit={onSubmit} />)

        type('/mo')
        expect(list().getByText('/model')).not.toBeNull()
        expect(list().getByText('/memory')).not.toBeNull()
        expect(list().queryByText('/docs')).toBeNull()

        type('/xyz')
        expect(screen.getByText('No commands match')).not.toBeNull()
        press('Enter')
        expect(onSubmit).toHaveBeenCalledTimes(1)
        expect(onSubmit.mock.calls[0][0]).toBe('/xyz')
    })

    test('the Tab key does not pick a row', () => {
        wrap(<HomeBox />)
        type('/mcp')
        press('Tab')
        expect(box().value).toBe('/mcp')
        expect(screen.getByTestId('location').textContent).toBe('/')
    })

    test('/effort shows the levels of the model and /model the Claude models on credits', () => {
        const onModelChange = mock((_model: string, _provider?: string) => {})
        wrap(<HomeBox onModelChange={onModelChange} />)

        type('/effort')
        press('Enter')
        for (const level of ['Low', 'Medium', 'High', 'Extra high', 'Max']) {
            expect(list().getByText(level)).not.toBeNull()
        }
        // Medium is the start, so it is the selected row. Down moves to High
        press('ArrowDown')
        press('Enter')
        // the model button in the footer follows
        expect(useModelSelection.getState().level).toBe('high')
        expect(screen.getByRole('button', { name: 'Select model' }).textContent).toContain(
            'Opus 5.5 · High'
        )
        expect(onModelChange).not.toHaveBeenCalled()
        expect(box().value).toBe('')
        expect(screen.queryByRole('listbox')).toBeNull()

        type('/model')
        press('Enter')
        expect(list().getByText('Claude Opus 5.5')).not.toBeNull()
        expect(list().queryByText('GPT-4o')).toBeNull()
        fireEvent.click(list().getByText('Claude Fable 5.2'))
        expect(useModelSelection.getState()).toMatchObject({
            source: 'CREDITS',
            model: 'claude-fable-5-2',
        })
    })

    test('Esc goes back from the choices, then closes the menu', () => {
        wrap(<HomeBox />)
        type('/model')
        press('Enter')
        expect(list().getByText('Claude Sonnet 5.5')).not.toBeNull()

        press('Escape')
        expect(list().getByText('/model')).not.toBeNull()
        press('Escape')
        expect(screen.queryByRole('listbox')).toBeNull()
    })

    test('a menu closed with Esc opens again for the next slash', () => {
        for (const promptBox of [<HomeBox />, <SessionBox />]) {
            wrap(promptBox)
            type('/')
            expect(screen.queryAllByRole('listbox')).toHaveLength(1)
            press('Escape')
            expect(screen.queryAllByRole('listbox')).toHaveLength(0)
            type('')
            type('/')
            expect(screen.queryAllByRole('listbox')).toHaveLength(1)
            cleanup()
        }
    })

    test('/switch with no saved key offers to add one', () => {
        wrap(<HomeBox />)
        type('/switch')
        press('Enter')
        expect(list().getByText('December credits')).not.toBeNull()
        fireEvent.click(list().getByText('Add your own key'))
        expect(screen.getByTestId('location').textContent).toBe('/settings/models')
    })

    test('/switch with a saved key moves the run to that key and back', () => {
        wrap(<HomeBox />, { keys: true })
        type('/switch')
        press('Enter')
        fireEvent.click(list().getByText('API keys'))
        expect(useModelSelection.getState()).toMatchObject({
            source: 'OWN_KEY',
            model: 'claude-sonnet-5',
            provider: 'anthropic',
        })
        // /effort works on a key too: it sets how much the model reasons
        type('/effort')
        press('Enter')
        fireEvent.click(list().getByText('Low'))
        expect(useModelSelection.getState()).toMatchObject({ source: 'OWN_KEY', level: 'low' })
        // /model now lists the key models
        type('/model')
        press('Enter')
        expect(list().getByText('claude-opus-5')).not.toBeNull()
        expect(list().getByText('gpt-5.6-sol')).not.toBeNull()
    })

    test('a command that opens a page goes there', () => {
        wrap(<HomeBox />)
        type('/mcp')
        press('Enter')
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/mcps')
    })

    test('/help opens the help panel', () => {
        wrap(<HomeBox />)
        type('/help')
        press('Enter')
        expect(screen.getByText('Check your setup')).not.toBeNull()

        fireEvent.click(screen.getByRole('tab', { name: 'Shortcuts' }))
        expect(screen.getByText('Ctrl K')).not.toBeNull()
    })

    test('/check shows the one answer from the server', async () => {
        const check = spyOn(sessionAPI, 'getCheck').mockResolvedValue({
            github: { connected: true, appInstalled: true, accounts: ['acme'] },
            gitlab: { connected: false, username: null },
            credits: { balanceInCents: 1250, enoughToStart: true },
            keys: [],
            machine: null,
        })
        wrap(<HomeBox />)
        type('/check')
        press('Enter')
        expect(list().getByText('GitHub')).not.toBeNull()
        expect(await list().findByText('Connected')).not.toBeNull()
        expect(list().getByText('$12.50')).not.toBeNull()
        expect(list().getByText('None saved')).not.toBeNull()
        // an answer with no MCP servers in it adds no rows
        expect(list().queryByText(/^MCP:/)).toBeNull()
        check.mockRestore()
    })

    test('/check lists the MCP servers that are turned on, with what the last session found', async () => {
        const check = spyOn(sessionAPI, 'getCheck').mockResolvedValue({
            github: { connected: true, appInstalled: true, accounts: ['acme'] },
            gitlab: { connected: false, username: null },
            credits: { balanceInCents: 1250, enoughToStart: true },
            keys: [],
            machine: null,
            mcpServers: [
                {
                    name: 'linear',
                    enabled: true,
                    status: 'connected',
                    lastError: null,
                    toolCount: 12,
                    checkedAt: '2026-11-25T10:00:00.000Z',
                },
                {
                    name: 'sentry',
                    enabled: true,
                    status: 'error',
                    lastError: 'HTTP 401',
                    toolCount: 0,
                    checkedAt: '2026-11-25T10:00:00.000Z',
                },
                {
                    name: 'notion',
                    enabled: true,
                    status: 'unknown',
                    lastError: null,
                    toolCount: 0,
                    checkedAt: null,
                },
                {
                    name: 'old-wiki',
                    enabled: false,
                    status: 'unknown',
                    lastError: null,
                    toolCount: 0,
                    checkedAt: null,
                },
            ],
        })
        wrap(<HomeBox />)
        type('/check')
        press('Enter')

        const row = async (label: string) =>
            (await list().findByText(label)).closest('[role="option"]') as HTMLElement
        expect((await row('MCP: linear')).textContent).toContain('Connected · 12 tools')
        expect((await row('MCP: sentry')).textContent).toContain('HTTP 401')
        expect((await row('MCP: notion')).textContent).toContain('Not used yet')
        // a server that is turned off is not part of a session
        expect(list().queryByText('MCP: old-wiki')).toBeNull()

        // a server with an error opens the MCP servers page
        fireEvent.click(list().getByText('MCP: sentry'))
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/mcps')
        check.mockRestore()
    })

    test('/review with a link starts a review session that opens no pull request', () => {
        const onSubmit = mock((_prompt: string, _options?: unknown) => {})
        wrap(<HomeBox onSubmit={onSubmit} />)
        type('/review https://github.com/acme/shop/pull/42')
        press('Enter')
        expect(onSubmit).toHaveBeenCalledTimes(1)
        const [prompt, options] = onSubmit.mock.calls[0] as [string, any]
        expect(prompt).toContain('git fetch origin pull/42/head:review-42')
        expect(options.repoUrl).toBe('https://github.com/acme/shop')
        expect(options.runConfig).toEqual({ planFirst: false })
    })

    test('a slash in the middle of a sentence does not open the menu', () => {
        wrap(<HomeBox />)
        type('look in src /')
        expect(screen.queryByRole('listbox')).toBeNull()
    })

    test('the Commands row of the + menu opens the command list beside it', () => {
        wrap(<HomeBox />)
        // the / button beside + and the Commands row of the + menu both stay
        expect(screen.getByRole('button', { name: 'Commands' })).not.toBeNull()
        fireEvent.click(screen.getByLabelText('Add'))
        const row = screen.getByRole('menuitem', { name: 'Commands' })
        expect(row.getAttribute('aria-haspopup')).toBe('menu')

        fireEvent.click(row)
        // the main menu stays in view beside the list, and nothing is typed
        expect(screen.getByText('Upload attachment')).not.toBeNull()
        expect(box().value).toBe('')
        expect(screen.getByText('/model')).not.toBeNull()
        // home has no session commands
        expect(screen.queryByText('/rename')).toBeNull()

        // a short fixed list: no search box
        expect(screen.queryByLabelText('Search commands')).toBeNull()

        // a pick runs the command and closes the + menu
        fireEvent.click(screen.getByText('/mcp'))
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/mcps')
        expect(screen.queryByText('Upload attachment')).toBeNull()
    })

    test('a command with choices picked in the + menu opens its choices', () => {
        wrap(<HomeBox />)
        type('fix the tests')
        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Commands' }))
        fireEvent.click(screen.getByText('/effort'))

        // the command is typed after the prompt and its choices are open
        expect(box().value).toBe('fix the tests /effort')
        expect(list().getByText('High')).not.toBeNull()
        const medium = list().getByText('Medium').closest('[role="option"]')
        // the current value is the selected row
        expect(medium?.getAttribute('aria-selected')).toBe('true')

        // a pick takes the command out of the prompt again
        fireEvent.click(list().getByText('High'))
        expect(box().value).toBe('fix the tests ')
        expect(screen.queryByRole('listbox')).toBeNull()
    })

    test('signed out: the Commands row types a slash and opens the menu', () => {
        wrap(<HomeBox isAuthenticated={false} />)
        fireEvent.click(screen.getByLabelText('Add'))
        const row = screen.getByRole('menuitem', { name: 'Commands' })
        expect(row.getAttribute('aria-haspopup')).toBeNull()
        fireEvent.click(row)
        expect(box().value).toBe('/')
        expect(screen.getByRole('listbox')).not.toBeNull()
        expect(screen.queryByText('Upload attachment')).toBeNull()
    })

    test('signed out: the menu opens and a pick opens sign-up', () => {
        const onOpenAuth = mock(() => {})
        wrap(<HomeBox isAuthenticated={false} onOpenAuth={onOpenAuth} />)
        type('/mcp')
        press('Enter')
        expect(onOpenAuth).toHaveBeenCalledTimes(1)
        expect(screen.getByTestId('location').textContent).toBe('/')
    })
})

describe('skills and MCP servers from the server', () => {
    const answer = () =>
        spyOn(promptBoxConnectionsAPI, 'get').mockResolvedValue({
            skills: [
                { name: 'ship-notes', description: 'Write the release notes', plugin: null },
                { name: 'write-tests', description: 'Add tests for changed files', plugin: null },
            ],
            plugins: [
                { name: 'release-kit', enabled: true },
                { name: 'old-plugin', enabled: false },
            ],
            mcps: [
                { name: 'linear', enabled: true, status: 'connected', lastError: null },
                { name: 'sentry', enabled: true, status: 'error', lastError: 'HTTP 401' },
                { name: 'old-wiki', enabled: false, status: 'unknown', lastError: null },
            ],
        })

    test('the / button types a slash in the box and opens the slash menu', async () => {
        answer()
        wrap(<HomeBox />, { connections: 'api' })
        fireEvent.click(screen.getByRole('button', { name: 'Commands' }))
        expect(box().value).toBe('/')
        expect(await list().findByText('/ship-notes')).not.toBeNull()
    })

    test('with the demo flag off the skills in the slash menu come from the api', async () => {
        const get = answer()
        wrap(<HomeBox />, { connections: 'api' })
        type('/')

        expect(await list().findByText('/ship-notes')).not.toBeNull()
        expect(list().getByText('Write the release notes')).not.toBeNull()
        // the sample skills of the preview are not here
        expect(list().queryByText('/pr-summary')).toBeNull()
        expect(get).toHaveBeenCalledTimes(1)

        // /skills lists the same skills, and a pick adds a chip
        type('/skills')
        press('Enter')
        fireEvent.click(list().getByText('/ship-notes'))
        expect(screen.getByLabelText('Remove /ship-notes')).not.toBeNull()
    })

    test('the + menu lists the skills, plugins and MCP servers of the account', async () => {
        answer()
        wrap(<HomeBox />, { connections: 'api' })
        fireEvent.click(screen.getByLabelText('Add'))
        expect(screen.queryByText('Soon')).toBeNull()
        expect(
            screen.getByRole('menuitem', { name: /Plugins/ }).getAttribute('aria-disabled')
        ).toBeNull()
        expect(screen.queryByText('Demo')).toBeNull()

        fireEvent.click(screen.getByRole('menuitem', { name: 'Skills' }))
        fireEvent.click(await screen.findByText('ship-notes'))
        expect(screen.getByLabelText('Remove /ship-notes')).not.toBeNull()

        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'MCPs' }))
        const linear = await screen.findByLabelText('Use linear in this session')
        expect(linear.getAttribute('aria-checked')).toBe('true')
        // a server with an error says why. a server turned off on the account is not listed
        expect(screen.getByText('HTTP 401')).not.toBeNull()
        expect(screen.queryByText('old-wiki')).toBeNull()

        fireEvent.click(linear)
        expect(usePromptConfig.getState().mcpsOff).toEqual(['linear'])

        // installed plugins that are on, each with a switch for this session
        fireEvent.click(screen.getByRole('menuitem', { name: 'Plugins' }))
        const kit = await screen.findByLabelText('Use release-kit in this session')
        expect(kit.getAttribute('aria-checked')).toBe('true')
        expect(screen.queryByText('old-plugin')).toBeNull()
        fireEvent.click(kit)
        expect(usePromptConfig.getState().pluginsOff).toEqual(['release-kit'])
    })

    test('in a session the Plugins and MCPs switches belong to that session', async () => {
        answer()
        wrap(
            <PromptFooter
                onUpload={() => {}}
                onSubmit={() => {}}
                hasInput={false}
                isLoading={false}
                isAuthenticated
                mode="chat"
                sessionId="session-1"
            />,
            { connections: 'api' }
        )
        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'MCPs' }))
        fireEvent.click(await screen.findByLabelText('Use linear in this session'))
        expect(usePromptConfig.getState().sessionSwitches['session-1'].mcpsOff).toEqual(['linear'])

        fireEvent.click(screen.getByRole('menuitem', { name: 'Plugins' }))
        const kit = await screen.findByLabelText('Use release-kit in this session')
        fireEvent.click(kit)
        expect(usePromptConfig.getState().sessionSwitches['session-1'].pluginsOff).toEqual([
            'release-kit',
        ])
        expect(kit.getAttribute('aria-checked')).toBe('false')
        // the switches of a new session on home are not touched
        expect(usePromptConfig.getState().mcpsOff).toEqual([])
        expect(usePromptConfig.getState().pluginsOff).toEqual([])
    })

    test('a skill chip and an MCP server switched off go out with the first prompt', async () => {
        answer()
        const sent = capturePrompts()
        let createdWith: any = null
        spyOn(sessionAPI, 'createSession').mockImplementation(async (data: any) => {
            createdWith = data
            return { id: 'session-new' } as any
        })
        wrap(<HomeSender />, { connections: 'api' })

        // /ship-notes as a chip
        type('/ship')
        expect(await list().findByText('/ship-notes')).not.toBeNull()
        press('Enter')
        // linear off for this session, in the + menu
        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'MCPs' }))
        fireEvent.click(await screen.findByLabelText('Use linear in this session'))
        // the list stays open while switches are flipped: close the menu, then type
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        type('write the notes for 2.4')
        press('Enter')

        await waitFor(() => expect(sent).toHaveLength(1))
        // the session keeps the switch. skills go with each message
        expect(createdWith).toEqual({
            prompt: 'write the notes for 2.4',
            type: 'WEB',
            repoUrl: undefined,
            branch: undefined,
            gitRef: undefined,
            issueNumber: undefined,
            model: 'claude-opus-5-5',
            planFirst: false,
            effort: 'medium',
            disabledMcps: ['linear'],
        })
        expect(sent[0]).toEqual({
            sessionId: 'session-new',
            projectId: 'session-new',
            prompt: 'write the notes for 2.4',
            model: 'claude-opus-5-5',
            billingSource: 'CREDITS',
            planFirst: false,
            effort: 'medium',
            skills: ['ship-notes'],
            disabledMcps: ['linear'],
        })
        // the chip and the switch are for that one prompt and session
        expect(screen.queryByLabelText('Remove /ship-notes')).toBeNull()
        expect(usePromptConfig.getState().mcpsOff).toEqual([])
    })

    test('in a session a skill chip goes out with the follow-up, and the switches stay as saved', async () => {
        answer()
        const sent = capturePrompts()
        // left from another box: a running session cannot change its MCP servers
        usePromptConfig.setState({ mcpsOff: ['sentry'] })
        wrap(<SessionSender sessionId="session-1" />, { connections: 'api' })

        type('/ship')
        expect(await list().findByText('/ship-notes')).not.toBeNull()
        press('Enter')
        type('now the notes')
        press('Enter')

        await waitFor(() => expect(sent).toHaveLength(1))
        expect(sent[0]).toEqual({
            sessionId: 'session-1',
            projectId: 'session-1',
            prompt: 'now the notes',
            model: 'claude-opus-5-5',
            billingSource: 'CREDITS',
            planFirst: false,
            effort: 'medium',
            skills: ['ship-notes'],
        })
    })

    test('on your own key the levels of the model show, and the level goes out with the prompt', async () => {
        const sent = capturePrompts()
        wrap(<SessionSender sessionId="session-1" />, { keys: true })

        // to the saved key, then Low in the model menu
        fireEvent.click(screen.getByRole('radio', { name: 'API keys' }))
        fireEvent.click(screen.getByRole('button', { name: 'Select model' }))
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Low' }))
        expect(useModelSelection.getState().level).toBe('low')

        type('make the tests pass')
        press('Enter')

        await waitFor(() => expect(sent).toHaveLength(1))
        expect(sent[0]).toEqual({
            sessionId: 'session-1',
            projectId: 'session-1',
            prompt: 'make the tests pass',
            model: 'claude-sonnet-5',
            provider: 'anthropic',
            billingSource: 'OWN_KEY',
            planFirst: false,
            effort: 'low',
        })
    })
})

// the skills come from the server (GET /connections/prompt-box), with the preview on or off
describe('slash menu with saved skills', () => {
    beforeEach(() => {
        promptBoxSeed = savedSkills
    })
    afterEach(() => {
        promptBoxSeed = noConnections
    })

    test('skills follow the commands in one list with no group labels', () => {
        wrap(<HomeBox />)
        type('/')
        expect(list().queryByText('Commands')).toBeNull()
        expect(list().queryByText('Skills')).toBeNull()
        expect(list().queryByText('release-kit')).toBeNull()
        expect(list().getByText('/write-tests')).not.toBeNull()
        expect(screen.queryByRole('tablist')).toBeNull()
    })

    test('Enter picks a skill as a chip, and Backspace removes it', () => {
        wrap(<HomeBox />)
        type('/wri')
        press('Enter')
        expect(screen.getByLabelText('Remove /write-tests')).not.toBeNull()
        expect(box().value).toBe('')

        press('Backspace')
        expect(screen.queryByLabelText('Remove /write-tests')).toBeNull()
    })

    test('/plan turns on Plan first and shows a chip', () => {
        wrap(<HomeBox />)
        type('/plan')
        press('Enter')
        expect(usePromptConfig.getState().values.planFirst).toBe(true)

        fireEvent.click(screen.getByLabelText('Remove /plan'))
        expect(usePromptConfig.getState().values.planFirst).toBe(false)
    })

    test('/<skill> <text> sends the text with the skill', () => {
        const onSubmit = mock((_prompt: string, _options?: any) => {})
        wrap(<HomeBox onSubmit={onSubmit} />)
        type('/write-tests for the cart')
        press('Enter')
        const [prompt, options] = onSubmit.mock.calls[0]!
        expect(prompt).toBe('for the cart')
        expect(options.runConfig.skills).toEqual(['write-tests'])
    })

    test('/effort high sets the level, and an unknown level opens the list', () => {
        wrap(<HomeBox />)
        type('/effort high')
        press('Enter')
        expect(useModelSelection.getState().level).toBe('high')
        expect(box().value).toBe('')

        type('/effort turbo')
        press('Enter')
        expect(list().getByText('Medium')).not.toBeNull()
    })

    test('a session command on Home is not sent as a prompt', () => {
        const onSubmit = mock(() => {})
        wrap(<HomeBox onSubmit={onSubmit} />)
        type('/clear ')
        press('Enter')
        expect(screen.getByText('Open a session to use /clear.')).not.toBeNull()
        expect(onSubmit).not.toHaveBeenCalled()
    })

    test('a slash in the middle of a sentence lists only skills', () => {
        wrap(<HomeBox />)
        type('fix the login bug and /wri')
        expect(list().getByText('/write-tests')).not.toBeNull()
        expect(list().queryByText('Commands')).toBeNull()
    })
})

describe('slash menu in a session', () => {
    test('lists the session commands', () => {
        wrap(<SessionBox />)
        type('/')
        expect(list().getByText('/rename')).not.toBeNull()
        expect(list().getByText('/diff')).not.toBeNull()
        expect(list().getByText('/tasks')).not.toBeNull()
        expect(list().queryByText('/exit')).toBeNull()
    })

    test('/plan <goal> sends only the goal, planned first, and the next message is normal', async () => {
        const sent = capturePrompts()
        wrap(<SessionSender sessionId="session-1" />)
        type('/plan add a cart')
        press('Enter')
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(sent[0].prompt).toBe('add a cart')
        expect(sent[0].planFirst).toBe(true)

        type('now the tests')
        press('Enter')
        await waitFor(() => expect(sent).toHaveLength(2))
        expect(sent[1].planFirst).toBe(false)
    })

    test('a command with a space after it runs and is not sent as a prompt', async () => {
        useAppStore.setState({ activeProjectId: 'session-1' })
        const clear = spyOn(sessionAPI, 'clearSession').mockResolvedValue({} as never)
        const onSubmit = mock(() => {})
        wrap(<SessionBox onSubmit={onSubmit} />)
        type('/clear ')
        press('Enter')
        await waitFor(() => expect(clear).toHaveBeenCalledWith('session-1'))
        expect(box().value).toBe('')
        expect(onSubmit).not.toHaveBeenCalled()
        useAppStore.setState({ activeProjectId: null })
    })

    test('/review in a session says where it works and sends nothing', () => {
        const onSubmit = mock(() => {})
        wrap(<SessionBox onSubmit={onSubmit} />)
        type('/review https://github.com/acme/shop/pull/42')
        press('Enter')
        expect(screen.getByText('/review works on Home only.')).not.toBeNull()
        expect(onSubmit).not.toHaveBeenCalled()
    })

    test('an answer that comes after Esc does not open the menu again', async () => {
        useAppStore.setState({ activeProjectId: 'session-1' })
        let answer: (value: { answer: string }) => void = () => {}
        spyOn(sessionAPI, 'askSideQuestion').mockReturnValue(
            new Promise((resolve) => {
                answer = resolve
            })
        )
        wrap(<SessionBox />)
        type('/btw why?')
        press('Enter')
        expect(screen.getByRole('listbox')).not.toBeNull()
        press('Escape')
        await act(async () => answer({ answer: 'Because.' }))
        expect(screen.queryByText('Because.')).toBeNull()
        useAppStore.setState({ activeProjectId: null })
    })

    test('/rename with a title renames the session and is not sent as a prompt', async () => {
        const rename = spyOn(sessionAPI, 'renameSession').mockResolvedValue({} as never)
        const onSubmit = mock(() => {})
        useAppStore.setState({ activeProjectId: 'session-1' })
        wrap(<SessionBox onSubmit={onSubmit} />)

        type('/rename Billing webhooks')
        press('Enter')

        expect(rename).toHaveBeenCalledWith('session-1', 'Billing webhooks')
        expect(onSubmit).not.toHaveBeenCalled()
        expect(await screen.findByText('Session renamed.')).not.toBeNull()
        useAppStore.setState({ activeProjectId: null })
    })

    test('/usage shows the totals of the session from the server', async () => {
        useAppStore.setState({ activeProjectId: 'session-1' })
        const usage = spyOn(sessionAPI, 'getSessionUsage').mockResolvedValue({
            inputTokens: 80_000,
            outputTokens: 4_000,
            totalTokens: 84_000,
            costInCents: 31,
            byModel: [],
        })
        wrap(<SessionBox />)
        type('/usage')
        press('Enter')
        expect(await screen.findByText('84k')).not.toBeNull()
        expect(screen.getByText('$0.31')).not.toBeNull()
        expect(usage).toHaveBeenCalledWith('session-1')
        usage.mockRestore()
        useAppStore.setState({ activeProjectId: null })
    })

    test('/btw shows the answer and sends nothing to the agent', async () => {
        useAppStore.setState({ activeProjectId: 'session-1' })
        const ask = spyOn(sessionAPI, 'askSideQuestion').mockResolvedValue({
            answer: 'It uses stripe.',
        })
        const onSubmit = mock(() => {})
        wrap(<SessionBox onSubmit={onSubmit} />)
        type('/btw which payment provider?')
        press('Enter')
        expect(await screen.findByText('It uses stripe.')).not.toBeNull()
        expect(ask).toHaveBeenCalledWith('session-1', 'which payment provider?')
        expect(onSubmit).not.toHaveBeenCalled()
        ask.mockRestore()
        useAppStore.setState({ activeProjectId: null })
    })

    test('/rewind lists the prompts, and a pick puts that prompt back in the box', async () => {
        useAppStore.setState({ activeProjectId: 'session-1' })
        const turns = spyOn(sessionAPI, 'getTurns').mockResolvedValue({
            turns: [
                { sequence: 3, prompt: 'add tests', createdAt: '2026-11-25T10:00:00Z' },
                { sequence: 1, prompt: 'build the cart', createdAt: '2026-11-25T09:00:00Z' },
            ],
        })
        const rewind = spyOn(sessionAPI, 'rewindSession').mockResolvedValue({
            prompt: 'add tests',
            filesRestored: true,
            filesNote: null,
        })
        wrap(<SessionBox />)
        type('/rewind')
        press('Enter')
        fireEvent.click(await screen.findByText('add tests'))
        await waitFor(() => expect(rewind).toHaveBeenCalledWith('session-1', 3))
        await waitFor(() => expect(box().value).toBe('add tests'))
        turns.mockRestore()
        rewind.mockRestore()
        useAppStore.setState({ activeProjectId: null })
    })
})

describe('model control', () => {
    const footer = (
        props: Partial<React.ComponentProps<typeof PromptFooter>> = {},
        options: { keys?: boolean } = {}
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
            options
        )

    test('with no saved key the source switch still shows, and there is no GitHub icon', () => {
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        footer({ onSelectModel })
        expect(screen.getByRole('button', { name: 'Select model' })).not.toBeNull()
        expect(screen.getByRole('radiogroup', { name: 'Model source' })).not.toBeNull()
        expect(screen.queryByText('Attach repo')).toBeNull()

        // the key side opens the keys page instead of switching
        fireEvent.click(screen.getByRole('radio', { name: 'API keys' }))
        expect(onSelectModel).not.toHaveBeenCalled()
    })

    test('on a phone the model is text beside the mic, and the switches are in Configuration', () =>
        onPhone(() => {
            const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
            footer({ onSelectModel }, { keys: true })
            // the footer has no switch: only the text
            expect(screen.queryByRole('radiogroup', { name: 'Model source' })).toBeNull()
            const text = screen.getByRole('button', { name: 'Select model' })
            expect(text.textContent).toBe('Opus 5.5')

            // on credits the text opens the Claude models, with the levels under them
            fireEvent.click(text)
            const models = within(screen.getByRole('dialog', { name: 'Models' }))
            expect(models.getByText('Claude Opus 5.5')).not.toBeNull()
            expect(models.getByText('Extra high')).not.toBeNull()
            fireEvent.click(models.getByRole('button', { name: 'Back' }))

            const sheet = within(screen.getByRole('dialog', { name: 'Configuration' }))
            expect(sheet.getByText('Run on')).not.toBeNull()
            expect(sheet.getByText('Model')).not.toBeNull()
            expect(sheet.getByText('Opus 5.5 · Medium')).not.toBeNull()
            // plan first is /plan, and there is no saved default
            expect(sheet.queryByText('Plan first')).toBeNull()
            expect(sheet.queryByText('Set as default')).toBeNull()

            fireEvent.click(sheet.getByRole('radio', { name: 'API keys' }))
            expect(onSelectModel).toHaveBeenCalledWith('claude-sonnet-5', 'anthropic', 'OWN_KEY')
            // the sheet stays open after the source changes
            expect(screen.getByRole('dialog', { name: 'Configuration' })).not.toBeNull()
        }))

    test('on a phone and a key the text is the model name and opens the model list', () =>
        onPhone(async () => {
            const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
            footer(
                {
                    onSelectModel,
                    selectedSource: 'OWN_KEY',
                    selectedModel: 'anthropic/claude-sonnet-5',
                    selectedProvider: 'anthropic',
                },
                { keys: true }
            )
            const text = screen.getByRole('button', { name: 'Select model' })
            expect(text.textContent).toBe('claude-sonnet-5')

            fireEvent.click(text)
            const models = within(screen.getByRole('dialog', { name: 'Models' }))
            fireEvent.click(models.getByText('OpenAI'))
            fireEvent.click(models.getByText('gpt-5.6-sol'))
            expect(onSelectModel).toHaveBeenCalledWith('gpt-5.6-sol', 'openai', 'OWN_KEY')
            expect(screen.queryByRole('dialog', { name: 'Models' })).toBeNull()

            // the Model row of Configuration opens the same list
            fireEvent.click(screen.getByRole('button', { name: 'Configuration' }))
            const sheet = within(screen.getByRole('dialog', { name: 'Configuration' }))
            fireEvent.click(sheet.getByText('Model'))
            expect(await screen.findByRole('dialog', { name: 'Models' })).not.toBeNull()
            expect(screen.queryByRole('dialog', { name: 'Configuration' })).toBeNull()
        }))

    test('on a phone the model list is under Configuration: Back goes up to Run on', () =>
        onPhone(() => {
            const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
            const onSelectCredits = mock(() => {})
            footer(
                {
                    onSelectModel,
                    onSelectCredits,
                    selectedSource: 'OWN_KEY',
                    selectedModel: 'claude-sonnet-5',
                    selectedProvider: 'anthropic',
                },
                { keys: true }
            )
            fireEvent.click(screen.getByRole('button', { name: 'Select model' }))
            const models = within(screen.getByRole('dialog', { name: 'Models' }))
            // two keys: a key first, then its models. Back goes up one step at a time
            fireEvent.click(models.getByText('OpenAI'))
            expect(models.getByText('gpt-5.6-sol')).not.toBeNull()
            fireEvent.click(models.getByRole('button', { name: 'Back' }))
            expect(models.getByText('Anthropic')).not.toBeNull()
            expect(models.queryByText('gpt-5.6-sol')).toBeNull()

            fireEvent.click(models.getByRole('button', { name: 'Back' }))
            const config = within(screen.getByRole('dialog', { name: 'Configuration' }))
            expect(config.getByText('Run on')).not.toBeNull()
            expect(config.queryByRole('button', { name: 'Back' })).toBeNull()
            fireEvent.click(config.getByRole('radio', { name: 'December credits' }))
            // credits go back to the last Claude model used on credits
            expect(onSelectCredits).toHaveBeenCalledTimes(1)
            expect(onSelectModel).not.toHaveBeenCalled()
        }))

    test('on a phone with no saved key, Your keys opens the Add key dialog (K1-A)', () =>
        onPhone(async () => {
            useAddKeyDialog.setState({ open: false })
            const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
            footer({ onSelectModel })
            const before = screen.getByTestId('location').textContent
            fireEvent.click(screen.getByRole('button', { name: 'Configuration' }))
            fireEvent.click(screen.getByRole('radio', { name: 'API keys' }))
            expect(onSelectModel).not.toHaveBeenCalled()
            // the sheet closes first, then the dialog opens; the page stays
            await waitFor(() => expect(useAddKeyDialog.getState().open).toBe(true))
            expect(useAddKeyDialog.getState().provider).toBeNull()
            expect(screen.getByTestId('location').textContent).toBe(before)
            useAddKeyDialog.setState({ open: false })
        }))

    test('the source switch moves between credits and a saved key', () => {
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        footer({ onSelectModel }, { keys: true })

        fireEvent.click(screen.getByRole('radio', { name: 'API keys' }))
        expect(onSelectModel).toHaveBeenCalledWith('claude-sonnet-5', 'anthropic', 'OWN_KEY')
    })

    test('on a key the levels of the model are in the model menu, after the keys', () => {
        const onSelectLevel = mock((_level: string) => {})
        footer(
            {
                onSelectLevel,
                selectedSource: 'OWN_KEY',
                selectedModel: 'claude-sonnet-5',
                selectedProvider: 'anthropic',
                selectedLevel: 'high',
            },
            { keys: true }
        )
        const button = screen.getByRole('button', { name: 'Select model' })
        expect(button.textContent).toBe('claude-sonnet-5 · High')
        fireEvent.click(button)
        const levels = within(screen.getByRole('group', { name: 'Reasoning' }))
        expect(
            levels.getByRole('menuitemradio', { name: 'High' }).getAttribute('aria-checked')
        ).toBe('true')
        fireEvent.click(levels.getByRole('menuitemradio', { name: 'Max' }))
        expect(onSelectLevel).toHaveBeenCalledWith('max')
    })

    test('on a key the model button lists the keys, and the models of a key open beside it', () => {
        const onSelectModel = mock((_m: string, _p?: string, _s?: string) => {})
        const onSelectCredits = mock(() => {})
        footer(
            {
                onSelectModel,
                onSelectCredits,
                selectedSource: 'OWN_KEY',
                selectedModel: 'claude-sonnet-5',
                selectedProvider: 'anthropic',
            },
            { keys: true }
        )
        // no star or key icon text on the button
        const button = screen.getByRole('button', { name: 'Select model' })
        expect(button.textContent).toBe('claude-sonnet-5 · Medium')

        fireEvent.click(button)
        expect(screen.getByText('2 models')).not.toBeNull()
        fireEvent.click(screen.getByText('OpenAI'))
        fireEvent.click(screen.getByText('gpt-5.6-sol'))
        expect(onSelectModel).toHaveBeenCalledWith('gpt-5.6-sol', 'openai', 'OWN_KEY')

        // credits go back to the last Claude model used on credits
        fireEvent.click(screen.getByRole('radio', { name: 'December credits' }))
        expect(onSelectCredits).toHaveBeenCalledTimes(1)
        expect(onSelectModel).toHaveBeenCalledTimes(1)
    })
})

describe('prompt footer menus', () => {
    const footer = (props: Partial<React.ComponentProps<typeof PromptFooter>> = {}) =>
        wrap(
            <PromptFooter
                onUpload={() => {}}
                onSubmit={() => {}}
                hasInput={false}
                isLoading={false}
                isAuthenticated
                {...props}
            />
        )

    test('the + menu has Skills, Plugins and MCPs, and no row is marked Soon', () => {
        footer()
        fireEvent.click(screen.getByLabelText('Add'))

        expect(screen.getByText('Skills')).not.toBeNull()
        expect(screen.getByText('Plugins')).not.toBeNull()
        expect(screen.getByText('MCPs')).not.toBeNull()
        expect(screen.queryByText('Soon')).toBeNull()
        expect(screen.queryByText('Manage connections')).toBeNull()

        // with no plugin installed, the list links to the plugins page
        fireEvent.click(screen.getByText('Plugins'))
        expect(screen.getByText('No plugins installed')).not.toBeNull()
        fireEvent.click(screen.getByText('Browse plugins'))
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/plugins')
    })

    test('a row with a pick handler opens its list beside the menu', () => {
        const onPickSecret = mock((_secret: { name: string }) => {})
        const client = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        })
        client.setQueryData(['byok'], { providers: [], credentials: [] })
        client.setQueryData(['secrets', 'mention'], {
            secrets: [{ id: 's1', name: 'STRIPE_KEY', note: null }],
        })
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <PromptFooter
                        onUpload={() => {}}
                        onSubmit={() => {}}
                        hasInput={false}
                        isLoading={false}
                        isAuthenticated
                        onPickSecret={onPickSecret}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )
        fireEvent.click(screen.getByLabelText('Add'))
        const row = screen.getByRole('menuitem', { name: 'Secrets' })
        expect(row.getAttribute('aria-haspopup')).toBe('menu')

        fireEvent.click(row)
        // the main menu stays in view beside the list
        expect(screen.getByText('Upload attachment')).not.toBeNull()
        fireEvent.click(screen.getByText('STRIPE_KEY'))
        expect(onPickSecret).toHaveBeenCalledTimes(1)
        expect(screen.queryByText('Upload attachment')).toBeNull()
    })

    test('a saved skill picked from the + menu becomes a chip', () => {
        promptBoxSeed = savedSkills
        wrap(<HomeBox />)
        fireEvent.click(screen.getByLabelText('Add'))
        fireEvent.click(screen.getByText('Skills'))
        fireEvent.click(screen.getByText('write-tests'))
        expect(screen.getByLabelText('Remove /write-tests')).not.toBeNull()
    })

    test('a session has every + row but Repositories, in the home order', () => {
        setConnectionsDemo(true)
        footer({ mode: 'chat', sessionId: 'session-1', onSlash: () => {} })
        fireEvent.click(screen.getByLabelText('Add'))
        const rows = screen.getAllByRole('menuitem').map((row) => row.textContent?.trim())
        expect(rows).toEqual([
            'Upload attachment',
            'Sessions',
            'Secrets',
            'Commands',
            'Skills',
            'Plugins',
            'MCPs',
        ])
    })

    test('the / button beside + opens the commands, on desktop and on a phone', async () => {
        const onSlash = mock(() => {})
        footer({ onSlash })
        fireEvent.click(screen.getByRole('button', { name: 'Commands' }))
        expect(onSlash).toHaveBeenCalledTimes(1)
        cleanup()

        await onPhone(() => {
            footer({ onSlash, mode: 'chat', sessionId: 'session-1' })
            fireEvent.click(screen.getByRole('button', { name: 'Commands' }))
            expect(onSlash).toHaveBeenCalledTimes(2)
        })
    })

    test('a footer with no commands has no / button', () => {
        footer()
        expect(screen.queryByRole('button', { name: 'Commands' })).toBeNull()
    })

    test('the desktop footer has no Configuration button: /plan sets plan first', () => {
        footer()
        expect(screen.queryByLabelText('Configuration')).toBeNull()
        expect(screen.queryByText('Set as default')).toBeNull()
    })
})

describe('send key preference', () => {
    test('with "Ctrl + Enter", a plain Enter does not send and Ctrl Enter sends', () => {
        usePreferences.setState({ sendKey: 'mod-enter' })
        const onSubmit = mock((_prompt: string) => {})
        wrap(<HomeBox onSubmit={onSubmit} />)

        type('fix the login redirect')
        press('Enter')
        expect(onSubmit).toHaveBeenCalledTimes(0)

        press('Enter', { ctrlKey: true })
        expect(onSubmit).toHaveBeenCalledTimes(1)
        expect(onSubmit.mock.calls[0][0]).toBe('fix the login redirect')
    })

    test('with "Enter", a plain Enter sends', () => {
        const onSubmit = mock((_prompt: string) => {})
        wrap(<HomeBox onSubmit={onSubmit} />)

        type('fix the login redirect')
        press('Enter')
        expect(onSubmit).toHaveBeenCalledTimes(1)
    })
})
