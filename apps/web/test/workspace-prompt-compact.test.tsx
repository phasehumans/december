import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, fireEvent, cleanup, within } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { PromptFooter } = await import('../src/shared/components/ui/PromptFooter')

/** a browser with speech to text, so the mic can show */
class FakeRecognition {
    start() {}
    stop() {}
    abort() {}
}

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

const footer = (props: Partial<React.ComponentProps<typeof PromptFooter>> = {}) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['byok'], { providers: [], credentials: [] })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <PromptFooter
                    onUpload={() => {}}
                    onSubmit={() => {}}
                    hasInput={false}
                    isLoading={false}
                    isAuthenticated
                    mode="chat"
                    sendWhileLoading
                    onSlash={() => {}}
                    compact
                    {...props}
                />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

beforeEach(() => {
    cleanup()
    useModelSelection.getState().reset()
    ;(window as any).webkitSpeechRecognition = FakeRecognition
})

afterEach(() => {
    cleanup()
    delete (window as any).webkitSpeechRecognition
})

describe('workspace prompt box (compact)', () => {
    test('the row is +, /, short model text and one button; no source switch', () => {
        footer()
        expect(screen.getByRole('button', { name: 'Add' })).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Commands' })).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Select Model' }).textContent).toBe(
            'Opus · Medium'
        )
        expect(screen.queryByRole('radiogroup', { name: 'Model source' })).toBeNull()
    })

    test('Credits | Your keys is at the top of the model menu', () => {
        footer()
        fireEvent.click(screen.getByRole('button', { name: 'Select Model' }))
        const menu = within(screen.getByRole('menu', { name: 'Models' }))
        expect(menu.getByRole('radiogroup', { name: 'Model source' })).not.toBeNull()
        expect(menu.getByRole('radio', { name: 'December credits' })).not.toBeNull()
        expect(menu.getByText('Claude Opus 5.5')).not.toBeNull()
    })

    test('one place for mic, send and stop', () => {
        const onStop = mock(() => {})
        const { rerender } = footer()
        // empty box: the mic, no send
        expect(screen.getByRole('button', { name: 'Record voice prompt' })).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()

        const again = (props: Partial<React.ComponentProps<typeof PromptFooter>>) =>
            rerender(
                <QueryClientProvider client={new QueryClient()}>
                    <MemoryRouter>
                        <PromptFooter
                            onUpload={() => {}}
                            onSubmit={() => {}}
                            hasInput={false}
                            isLoading={false}
                            isAuthenticated
                            mode="chat"
                            sendWhileLoading
                            compact
                            {...props}
                        />
                    </MemoryRouter>
                </QueryClientProvider>
            )

        // text: send, no mic
        again({ hasInput: true })
        expect(screen.getByRole('button', { name: 'Send' })).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Record voice prompt' })).toBeNull()

        // December works, empty box: stop
        again({ isLoading: true, onStop })
        fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
        expect(onStop).toHaveBeenCalled()
        expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()

        // December works, text typed: send (the message is queued)
        again({ isLoading: true, onStop, hasInput: true })
        expect(screen.getByRole('button', { name: 'Send' })).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    })

    test('with no speech to text an empty box shows the send button, off', () => {
        delete (window as any).webkitSpeechRecognition
        footer()
        expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
            true
        )
    })

    test('the home box keeps today: switch, mic and send all show', () => {
        footer({ compact: false, mode: 'agent' })
        expect(screen.getByRole('radiogroup', { name: 'Model source' })).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Record voice prompt' })).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Send' })).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Select Model' }).textContent).toBe(
            'Opus 5.5 · Medium'
        )
    })

    test('on a phone: no settings icon and no /; the model text opens Configuration', () =>
        onPhone(() => {
            footer()
            expect(screen.queryByRole('button', { name: 'Configuration' })).toBeNull()
            expect(screen.queryByRole('button', { name: 'Commands' })).toBeNull()
            fireEvent.click(screen.getByRole('button', { name: 'Select Model' }))
            const sheet = within(screen.getByRole('dialog', { name: 'Configuration' }))
            expect(sheet.getByText('Run on')).not.toBeNull()
            expect(sheet.getByText('Model')).not.toBeNull()
        }))
})
