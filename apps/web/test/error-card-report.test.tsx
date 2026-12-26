import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, fireEvent, cleanup, waitFor, act } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { ErrorCard } = await import('../src/features/chat/components/ErrorCard')
const { ProfileFeedbackModal, ReportSessionDialog } =
    await import('../src/features/profile/components/ProfileFeedbackModal')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { useAddKeyDialog } = await import('../src/features/profile/lib/addKeyDialog')
const { useReportDialog } = await import('../src/features/profile/lib/reportDialog')
const { sessionAPI } = await import('../src/features/sessions/api/session')

const SESSION_ID = '3f2b9c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e'

const originalGetSession = sessionAPI.getSession
const originalSubmit = profileAPI.submitFeedback

beforeEach(() => {
    useAppStore.setState({ activeProjectId: SESSION_ID })
    useReportDialog.setState({ open: false, sessionId: null, error: null })
    useAddKeyDialog.setState({ open: false, provider: null, replacing: false })
    sessionAPI.getSession = mock(async () => ({
        id: SESSION_ID,
        title: 'fix login',
        type: 'WEB' as const,
        createdAt: '2026-12-14T09:00:00.000Z',
        updatedAt: '2026-12-14T09:00:00.000Z',
        lastMessage: null,
        githubRepoOwner: 'acme',
        githubRepoName: 'rocket',
        config: { model: 'claude-sonnet-5-5', provider: 'anthropic' },
    }))
})

afterEach(() => {
    cleanup()
    sessionAPI.getSession = originalGetSession
    profileAPI.submitFeedback = originalSubmit
    useAppStore.setState({ activeProjectId: null })
})

const buttonNames = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-error-card] button')).map((button) =>
        button.textContent?.trim()
    )

describe('Report on an error card (E-B)', () => {
    test('a Report button after the action buttons and before Details opens the report dialog', () => {
        const { container } = render(
            <ErrorCard
                error="429 rate_limit_error from acme/rocket"
                facts={{ code: 'RATE_LIMITED', provider: 'anthropic', providerName: 'Anthropic' }}
                onRetry={() => {}}
            />
        )
        expect(buttonNames(container)).toEqual(['Try again', 'Report', 'Details›'])

        fireEvent.click(screen.getByRole('button', { name: 'Report' }))
        expect(useReportDialog.getState()).toMatchObject({
            open: true,
            sessionId: SESSION_ID,
            error: {
                code: 'RATE_LIMITED',
                provider: 'anthropic',
                providerName: 'Anthropic',
                title: 'Rate limit reached',
                text: '429 rate_limit_error from acme/rocket',
            },
        })
    })

    test('no open session: no Report button', () => {
        useAppStore.setState({ activeProjectId: null })
        render(<ErrorCard error="boom" facts={{}} onRetry={() => {}} />)
        expect(screen.queryByRole('button', { name: 'Report' })).toBeNull()
    })
})

describe('Add key and Replace key on own-key cards (K3-B)', () => {
    test('a missing key opens the Add key dialog at its provider', () => {
        render(
            <ErrorCard
                error="no key"
                facts={{
                    code: 'BYOK_KEY_MISSING',
                    keyFailure: 'missing_key',
                    provider: 'anthropic',
                }}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
        expect(useAddKeyDialog.getState()).toMatchObject({
            open: true,
            provider: 'anthropic',
            replacing: false,
        })
    })

    test('a refused key opens it to replace the key', () => {
        render(
            <ErrorCard
                error="401 invalid x-api-key"
                facts={{ code: 'BYOK_KEY_FAILED', keyFailure: 'bad_key', provider: 'openai' }}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Replace key' }))
        expect(useAddKeyDialog.getState()).toMatchObject({
            open: true,
            provider: 'openai',
            replacing: true,
        })
    })

    test('a provider that is not one of ours starts at the provider list', () => {
        render(
            <ErrorCard
                error="403"
                facts={{
                    code: 'BYOK_KEY_FAILED',
                    keyFailure: 'forbidden',
                    provider: 'not-a-provider',
                }}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Replace key' }))
        expect(useAddKeyDialog.getState()).toMatchObject({
            open: true,
            provider: null,
            replacing: false,
        })
    })
})

const withClient = (node: React.ReactNode) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

describe('Report session dialog (RP-B, RP2-B, X2-A)', () => {
    test('opened from an error: Error picked, the error attached, Send with no note', async () => {
        const sent: unknown[] = []
        profileAPI.submitFeedback = mock(async (data: unknown) => {
            sent.push(data)
            return { message: 'ok' }
        }) as typeof profileAPI.submitFeedback
        const open = spyOn(window, 'open').mockImplementation(() => null)

        withClient(<ReportSessionDialog />)
        act(() =>
            useReportDialog.getState().show({
                sessionId: SESSION_ID,
                error: {
                    code: 'RATE_LIMITED',
                    provider: 'anthropic',
                    providerName: 'Anthropic',
                    title: 'Rate limit reached',
                    text: 'push to acme/rocket failed for chetan@example.com',
                },
            })
        )

        expect(screen.getByText('Report session')).not.toBeNull()
        expect(screen.getByText('Tell us what went wrong.')).not.toBeNull()
        expect(screen.getByRole('button', { name: 'Error' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.getByText('This session')).not.toBeNull()
        expect(screen.getByText('Error: Rate limit reached')).not.toBeNull()
        // the model and repository come from the session
        await waitFor(() => expect(sessionAPI.getSession).toHaveBeenCalled())

        // A10: the box of the Changes tab: a check icon (no "✓" letter) that fades in 100 ms
        const issueBox = screen.getByRole('checkbox', { name: 'Also open a GitHub issue' })
        const mark = issueBox.querySelector('span')!
        expect(mark.hasAttribute('data-checked')).toBe(false)
        expect(mark.className).toContain('border-[#4A4948]')
        expect(mark.className).toContain('duration-100')
        fireEvent.click(issueBox)
        expect(mark.hasAttribute('data-checked')).toBe(true)
        expect(mark.querySelector('svg')!.getAttribute('class')).toContain('opacity-100')
        expect(issueBox.textContent).toBe('Also open a GitHub issue')
        const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
        expect(send.disabled).toBe(false)
        await act(async () => {
            fireEvent.click(send)
        })

        expect(open).toHaveBeenCalledTimes(1)
        const [url, target, features] = open.mock.calls[0] as [string, string, string]
        expect(target).toBe('_blank')
        expect(features).toBe('noopener')
        const params = new URL(url).searchParams
        expect(params.get('title')).toBe('Error: Rate limit reached (RATE_LIMITED)')
        const body = params.get('body') ?? ''
        expect(body).toContain('| Model | claude-sonnet-5-5 |')
        expect(body).not.toContain('acme')
        expect(body).not.toContain('chetan@example.com')
        expect(body).not.toContain(SESSION_ID)

        expect(sent).toEqual([
            {
                rating: null,
                feedback: '',
                kind: 'report',
                sessionId: SESSION_ID,
                reason: 'error',
                error: {
                    title: 'Rate limit reached',
                    code: 'RATE_LIMITED',
                    provider: 'anthropic',
                    providerName: 'Anthropic',
                    text: 'push to [redacted] failed for [redacted]',
                },
            },
        ])
        expect(await screen.findByText('Report sent')).not.toBeNull()
        expect(
            screen.getByText('We will look at this session. The GitHub issue opened in a new tab.')
        ).not.toBeNull()
        open.mockRestore()
    })

    test('from the ⋯ menu: Send needs a reason or a note; no issue unless the box is on', async () => {
        const sent: Array<Record<string, unknown>> = []
        profileAPI.submitFeedback = mock(async (data: Record<string, unknown>) => {
            sent.push(data)
            return { message: 'ok' }
        }) as typeof profileAPI.submitFeedback
        const open = spyOn(window, 'open').mockImplementation(() => null)

        withClient(
            <ProfileFeedbackModal isOpen onClose={() => {}} kind="report" sessionId={SESSION_ID} />
        )
        expect(screen.queryByText(/^Error: /)).toBeNull()
        expect(screen.queryByText('Open a GitHub issue')).toBeNull()
        const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
        expect(send.disabled).toBe(true)

        fireEvent.click(screen.getByRole('button', { name: 'Stuck or slow' }))
        expect(send.disabled).toBe(false)
        // a second tap drops it
        fireEvent.click(screen.getByRole('button', { name: 'Stuck or slow' }))
        expect(send.disabled).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Broke my code' }))

        await act(async () => {
            fireEvent.click(send)
        })
        expect(open).not.toHaveBeenCalled()
        expect(sent[0]).toMatchObject({ kind: 'report', reason: 'broke_code', feedback: '' })
        expect(sent[0].error).toBeUndefined()
        expect(await screen.findByText('We will look at this session.')).not.toBeNull()
        open.mockRestore()
    })

    test('the error chip can be dropped', () => {
        withClient(
            <ProfileFeedbackModal
                isOpen
                onClose={() => {}}
                kind="report"
                sessionId={SESSION_ID}
                error={{ title: 'Something went wrong', text: 'boom' }}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Remove the error' }))
        expect(screen.queryByText('Error: Something went wrong')).toBeNull()
        expect(screen.getByText('This session')).not.toBeNull()
    })

    test('Send feedback keeps its look and its GitHub link', () => {
        withClient(<ProfileFeedbackModal isOpen onClose={() => {}} />)
        expect(screen.getByText('Send feedback')).not.toBeNull()
        expect(screen.getByText('Open a GitHub issue')).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Wrong result' })).toBeNull()
        expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
            true
        )
    })

    test('E1: a send that fails says so above the buttons, and a second send can work', async () => {
        const original = profileAPI.submitFeedback
        let fail = true
        profileAPI.submitFeedback = mock(async () => {
            if (fail) throw new Error('Internal server error')
            return { message: 'ok' }
        }) as typeof profileAPI.submitFeedback
        try {
            withClient(<ProfileFeedbackModal isOpen onClose={() => {}} />)
            expect(screen.queryByRole('alert')).toBeNull()
            fireEvent.change(screen.getByPlaceholderText('Your feedback…'), {
                target: { value: 'The diff view is good' },
            })
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: 'Send' }))
            })
            expect(screen.getByRole('alert').textContent).toBe('Could not send. Try again.')
            // the words stay in the box
            expect(
                (screen.getByPlaceholderText('Your feedback…') as HTMLTextAreaElement).value
            ).toBe('The diff view is good')

            fail = false
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: 'Send' }))
            })
            expect(screen.queryByRole('alert')).toBeNull()
            expect(await screen.findByText('Thanks for the feedback')).not.toBeNull()
        } finally {
            profileAPI.submitFeedback = original
        }
    })
})
