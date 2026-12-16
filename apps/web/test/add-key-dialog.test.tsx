import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom is registered, else onChange never fires in later files
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter, Route, Routes } = await import('react-router-dom')

const { render, fireEvent, screen, cleanup, waitFor, act } = await import('@testing-library/react')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')
const { AddKeyDialog } = await import('../src/features/profile/components/AddKeyModal')
const { useAddKeyDialog } = await import('../src/features/profile/lib/addKeyDialog')
const { byokAPI } = await import('../src/features/profile/api/byok')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { useModelSelection } = await import('../src/features/home/model-selection')

import type { ByokCredential } from '../src/features/profile/api/byok'

const PROVIDERS = [
    { id: 'anthropic', name: 'Anthropic', keyUrl: 'https://console.anthropic.com/keys' },
    { id: 'groq', name: 'Groq', keyUrl: 'https://console.groq.com/keys' },
    { id: 'huggingface', name: 'Hugging Face', keyUrl: 'https://huggingface.co/settings' },
]

const GROQ: ByokCredential = {
    provider: 'groq',
    keyHint: 'abcd',
    models: ['qwen-qwq-32b', 'llama-3.3-70b-versatile'],
    defaultModel: 'llama-3.3-70b-versatile',
    verifiedAt: '2026-12-14T00:00:00.000Z',
    lastUsedAt: null,
}

// under happy-dom, input events inside a react portal (the Modal) never reach react,
// while clicks do. call the onChange handler react attached to the element instead.
const typeInto = (input: HTMLInputElement, value: string) => {
    const propsKey = Object.keys(input).find((key) => key.startsWith('__reactProps'))
    if (!propsKey) throw new Error('not a react-managed input')
    input.value = value
    ;(input as any)[propsKey].onChange({ target: input, currentTarget: input })
}

const spies: Array<{ mockRestore: () => void }> = []
let saved: ByokCredential[]

const mockByok = () => {
    spies.push(
        spyOn(byokAPI, 'list').mockImplementation(async () => ({
            providers: PROVIDERS,
            credentials: [...saved],
        }))
    )
    const save = spyOn(byokAPI, 'save').mockImplementation(async (provider: string) => {
        const credential = { ...GROQ, provider }
        saved = [...saved.filter((c) => c.provider !== provider), credential]
        return { credential }
    })
    spies.push(save)
    return save
}

const renderApp = (ui: React.ReactElement) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <MemoryRouter initialEntries={['/']}>
            <QueryClientProvider client={queryClient}>
                <Routes>
                    <Route
                        path="/"
                        element={
                            <>
                                {ui}
                                <AddKeyDialog />
                            </>
                        }
                    />
                    <Route path="/settings/models" element={<div>Settings keys page</div>} />
                </Routes>
            </QueryClientProvider>
        </MemoryRouter>
    )
}

// the prompt box follows the shared model selection, as usePromptInputController does
const BoundFooter: React.FC = () => {
    const { model, provider, source } = useModelSelection()
    return (
        <PromptFooter
            onUpload={() => {}}
            onSubmit={() => {}}
            hasInput
            isLoading={false}
            isAuthenticated
            selectedModel={model}
            selectedProvider={provider}
            selectedSource={source}
        />
    )
}
const footer = <BoundFooter />

const saveKey = async (value: string) => {
    const input = (await screen.findByLabelText('API key')) as HTMLInputElement
    typeInto(input, value)
    await waitFor(() => expect(input.value).toBe(value))
    const form = input.closest('form') as HTMLFormElement
    const submit = form.querySelector('button[type="submit"]') as HTMLButtonElement
    await waitFor(() => expect(submit.disabled).toBe(false))
    await act(async () => {
        fireEvent.submit(form)
    })
}

beforeEach(() => {
    saved = []
    useModelSelection.getState().reset()
    useAddKeyDialog.setState({ open: false, provider: null, replacing: false, switchOnSave: true })
    spies.push(
        spyOn(profileAPI, 'getProfile').mockImplementation(
            async () => ({ id: 'u1', creditBalance: 500 }) as any
        )
    )
})

afterEach(() => {
    cleanup()
    useModelSelection.getState().reset()
    useAddKeyDialog.setState({ open: false })
    while (spies.length) spies.pop()!.mockRestore()
})

describe('Credits | Key switch with no key saved (K1-A)', () => {
    it('opens the Add key dialog in place, not the settings page', async () => {
        mockByok()
        renderApp(footer)
        const keys = await screen.findByRole('radio', { name: 'API keys' })
        // the list has loaded and has no key
        await waitFor(() => expect(byokAPI.list).toHaveBeenCalled())
        fireEvent.click(keys)

        expect(useAddKeyDialog.getState().open).toBe(true)
        expect(await screen.findByLabelText('Providers')).toBeDefined()
        expect(screen.getByText('Add key')).toBeDefined()
        expect(screen.queryByText('Settings keys page')).toBeNull()
    })

    it('shows every provider with its real logo in black and white', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({}))

        for (const provider of PROVIDERS) {
            const row = await screen.findByRole('button', { name: provider.name })
            const svg = row.querySelector('svg')
            expect(svg).not.toBeNull()
            // one colour (the text's), or a grey mask for a logo of more than one colour
            for (const node of Array.from(row.querySelectorAll('[fill]'))) {
                const fill = node.getAttribute('fill') ?? ''
                const grey = /^rgb\((\d+), \1, \1\)$/.test(fill)
                expect(fill === 'currentColor' || fill === 'none' || grey).toBe(true)
            }
        }
    })
})

describe('after the key saves (K2-A)', () => {
    it('moves the prompt box to the new key and its default model, then closes', async () => {
        const save = mockByok()
        renderApp(footer)
        act(() => useAddKeyDialog.getState().show({}))

        fireEvent.click(await screen.findByRole('button', { name: 'Groq' }))
        expect(await screen.findByText('Add Groq key')).toBeDefined()
        await saveKey('gsk_test_key')

        expect(save).toHaveBeenCalledWith('groq', 'gsk_test_key')
        await waitFor(() => expect(useAddKeyDialog.getState().open).toBe(false))
        const selection = useModelSelection.getState()
        expect(selection.source).toBe('OWN_KEY')
        expect(selection.provider).toBe('groq')
        expect(selection.model).toBe(GROQ.defaultModel)
        // the switch reads the key list again and is on the key now
        await waitFor(() =>
            expect(
                screen.getByRole('radio', { name: 'API keys' }).getAttribute('aria-checked')
            ).toBe('true')
        )
    })

    it('stays on credits when it was opened without switchOnSave', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'groq', switchOnSave: false }))

        await saveKey('gsk_test_key')
        await waitFor(() => expect(useAddKeyDialog.getState().open).toBe(false))
        expect(useModelSelection.getState().source).toBe('CREDITS')
    })
})

describe('opened at a provider (K3-B)', () => {
    it('starts at the key step of that provider', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'anthropic' }))
        expect(await screen.findByText('Add Anthropic key')).toBeDefined()
        expect(screen.getByRole('link', { name: /Get a Anthropic key/ })).toBeDefined()
    })

    it('reads Replace for a saved key the provider refused', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'anthropic', replacing: true }))
        expect(await screen.findByText('Replace Anthropic key')).toBeDefined()
        expect(screen.getByRole('button', { name: 'Replace key' })).toBeDefined()

        // another provider is a plain Add
        fireEvent.click(screen.getByRole('button', { name: 'Change provider' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Groq' }))
        expect(await screen.findByText('Add Groq key')).toBeDefined()
    })

    it('starts at the provider list for a provider it does not know', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'not-a-provider' }))
        expect(await screen.findByLabelText('Providers')).toBeDefined()
        expect(await screen.findByRole('button', { name: 'Groq' })).toBeDefined()
    })

    it('starts clean each time it opens', async () => {
        mockByok()
        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'groq' }))
        const input = (await screen.findByLabelText('API key')) as HTMLInputElement
        typeInto(input, 'half a key')
        act(() => useAddKeyDialog.getState().close())
        act(() => useAddKeyDialog.getState().show({}))
        expect(await screen.findByLabelText('Providers')).toBeDefined()
        act(() => useAddKeyDialog.getState().show({ provider: 'groq' }))
        const again = (await screen.findByLabelText('API key')) as HTMLInputElement
        expect(again.value).toBe('')
    })
})

describe('custom provider fields (W12)', () => {
    it('shows Base URL and API format fields for custom provider and sends them on save', async () => {
        spies.push(
            spyOn(byokAPI, 'list').mockImplementation(async () => ({
                providers: [...PROVIDERS, { id: 'custom', name: 'Custom', keyUrl: '' }],
                credentials: [...saved],
            }))
        )
        const save = spyOn(byokAPI, 'save').mockImplementation(async (provider: string) => {
            const credential = { ...GROQ, provider }
            saved = [...saved.filter((c) => c.provider !== provider), credential]
            return { credential }
        })
        spies.push(save)

        renderApp(<div />)
        act(() => useAddKeyDialog.getState().show({ provider: 'custom' }))
        const urlInput = (await screen.findByLabelText('Base URL')) as HTMLInputElement
        typeInto(urlInput, 'https://llm.example.com/v1')
        fireEvent.click(screen.getByRole('button', { name: 'Anthropic' }))
        await saveKey('sk-custom-secret-key')

        expect(save).toHaveBeenCalledWith('custom', 'sk-custom-secret-key', {
            baseUrl: 'https://llm.example.com/v1',
            protocol: 'anthropic',
        })
    })
})
