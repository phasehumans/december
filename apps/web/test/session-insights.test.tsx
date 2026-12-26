import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom is registered, else onChange never fires in later files
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')

const { render, fireEvent, screen, cleanup, waitFor, within, act } =
    await import('@testing-library/react')
const { SessionInsightsModal } =
    await import('../src/features/preview/components/SessionInsightsModal')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { useAppStore } = await import('../src/app/store')
const { formatWorked, shortTokens, timeWorked, usageByModel } =
    await import('../src/features/preview/lib/sessionInsights')

import type { Message } from '../src/features/chat/types'
import type {
    BackendMessage,
    BackendSession,
    SessionUsageTotals,
} from '../src/features/sessions/api/session'

const HOUR = 60 * 60 * 1000
const MIN = 60 * 1000

const SESSION = {
    id: 'sess-1',
    title: 'Fix empty secret values',
    githubRepoOwner: 'acme',
    githubRepoName: 'web',
    branch: 'fix/empty-secrets',
    prNumber: 128,
    prState: 'open',
    sandboxStatus: 'PAUSED',
    createdAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    updatedAt: new Date(Date.now() - 5 * MIN).toISOString(),
    config: { model: 'claude-sonnet-5-5' },
} as unknown as BackendSession

const at = (ms: number) => new Date(Date.parse('2026-12-14T10:00:00.000Z') + ms).toISOString()

const DIFF = ['--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,2 +1,3 @@', '-old', '+new', '+more'].join(
    '\n'
)

// two turns: 10m 30s and 8m 10s
const BACKEND_MESSAGES: BackendMessage[] = [
    { id: 'u1', role: 'USER', content: 'fix it', sequence: 1, createdAt: at(0), updatedAt: at(0) },
    {
        id: 'a1',
        role: 'ASSISTANT',
        content: 'done',
        sequence: 2,
        createdAt: at(1000),
        updatedAt: at(10 * MIN + 30_000),
        blocks: [
            { type: 'file_change', filePath: 'src/a.ts', action: 'modified', diff: DIFF },
            { type: 'text', content: 'done' },
        ],
    },
    {
        id: 'u2',
        role: 'USER',
        content: 'and a test',
        sequence: 3,
        createdAt: at(20 * MIN),
        updatedAt: at(20 * MIN),
    },
    {
        id: 'a2',
        role: 'ASSISTANT',
        content: 'added',
        sequence: 4,
        createdAt: at(20 * MIN + 1000),
        updatedAt: at(28 * MIN + 10_000),
        blocks: [
            {
                type: 'file_change',
                filePath: 'src/a.test.ts',
                action: 'created',
                diff: '--- /dev/null\n+++ b/src/a.test.ts\n@@ -0,0 +1,2 @@\n+one\n+two',
            },
        ],
    },
]

const USAGE: SessionUsageTotals = {
    inputTokens: 1_204_330,
    outputTokens: 38_912,
    totalTokens: 1_243_242,
    costInCents: 184,
    byModel: [
        {
            model: 'claude-sonnet-5-5',
            billingSource: 'CREDITS',
            requests: 41,
            totalTokens: 1_243_242,
            costInCents: 184,
        },
    ],
}

const spies: Array<{ mockRestore: () => void }> = []

const mockApi = (usage: SessionUsageTotals = USAGE) => {
    spies.push(spyOn(sessionAPI, 'getSessionUsage').mockImplementation(async () => usage))
    spies.push(
        spyOn(sessionAPI, 'getContext').mockImplementation(async () => ({
            usedTokens: 86_200,
            limitTokens: 500_000,
            percent: 17.24,
            messages: 14,
            model: 'claude-sonnet-5-5',
            modelLabel: 'Claude Sonnet 5.5',
        }))
    )
    // the session itself adds nothing by default: tests that need its fields return them
    spies.push(
        spyOn(sessionAPI, 'getSession').mockImplementation(
            async () => ({}) as unknown as BackendSession
        )
    )
    const messages = spyOn(sessionAPI, 'getSessionMessages').mockImplementation(
        async () => BACKEND_MESSAGES
    )
    spies.push(messages)
    return messages
}

const renderModal = (session: BackendSession = SESSION) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={queryClient}>
            <SessionInsightsModal isOpen onClose={() => {}} session={session} />
        </QueryClientProvider>
    )
}

const rowsOf = (label: string) =>
    within(screen.getByRole('list', { name: label }))
        .getAllByRole('listitem')
        .map((row) => row.textContent ?? '')

beforeEach(() => {
    useAppStore.setState({ activeProjectId: 'another-session', messages: [] })
})

afterEach(() => {
    cleanup()
    useAppStore.setState({ activeProjectId: null, messages: [] })
    while (spies.length) spies.pop()!.mockRestore()
})

describe('Session insights (IN-B, IN2-B)', () => {
    it('shows the Session and Usage rows on the dialog, with no boxes', async () => {
        const messages = mockApi()
        renderModal()

        await waitFor(() =>
            expect(rowsOf('Session').some((r) => r.includes('Time worked'))).toBe(true)
        )
        expect(messages).toHaveBeenCalledWith('sess-1', { beforeSequence: undefined, limit: 100 })
        expect(screen.getByText('Session')).toBeDefined()
        expect(screen.getByText('Usage')).toBeDefined()

        expect(rowsOf('Session')).toEqual([
            'StatusIdle',
            'Repositoryacme/web',
            'Branchfix/empty-secrets',
            'Pull request#128 · Open',
            'ComputerPaused',
            'Started2h ago',
            'Last active5m ago',
            'Time worked18m 40s · 2 turns',
            'Changes2 files +4 -1',
        ])
        expect(rowsOf('Usage')).toEqual([
            'ModelClaude Sonnet 5.5',
            'Context86.2k of 500k · 17%',
            'Tokens1.2M in · 38.9k out',
            'Requests41',
            'Credits used$1.84',
            'Session IDsess-1',
        ])
        const meter = screen.getByRole('meter', { name: 'Context in use' })
        expect(meter.getAttribute('aria-valuenow')).toBe('17')
        // the rows sit on the dialog: no list box around them
        const list = screen.getByRole('list', { name: 'Session' })
        expect(list.parentElement!.className).not.toContain('rounded-xl')
        expect(list.className).not.toContain('border')
        // the old rows are gone
        expect(screen.queryByText('Messages')).toBeNull()
    })

    it('reads the chat of the open session from the store', async () => {
        const messages = mockApi()
        const { mapBackendMessageToUIMessage } = await import('../src/features/chat/utils')
        useAppStore.setState({
            activeProjectId: 'sess-1',
            messages: BACKEND_MESSAGES.slice(0, 2).map(mapBackendMessageToUIMessage),
        })
        renderModal()
        await waitFor(() => expect(rowsOf('Session')).toContain('Time worked10m 30s · 1 turn'))
        expect(messages).not.toHaveBeenCalled()
    })

    it('lists each model with its cost when the session used more than one', async () => {
        mockApi({
            ...USAGE,
            byModel: [
                { ...USAGE.byModel[0]!, modelLabel: 'Claude Sonnet 5.5', costInCents: 120 },
                {
                    model: 'gpt-5',
                    billingSource: 'OWN_KEY',
                    requests: 3,
                    totalTokens: 1000,
                    costInCents: 0,
                },
            ],
        })
        renderModal()
        await waitFor(() =>
            expect(rowsOf('Usage')[0]).toBe('ModelsClaude Sonnet 5.5$1.20gpt-5your key')
        )
        expect(rowsOf('Usage').filter((r) => r.startsWith('Model')).length).toBe(1)
        expect(rowsOf('Usage')).toContain('Requests44')
    })

    it('leaves out rows with no real value', async () => {
        mockApi()
        spies.push(spyOn(sessionAPI, 'getSessionMessages').mockImplementation(async () => []))
        renderModal({
            ...SESSION,
            githubRepoOwner: null,
            githubRepoName: null,
            prNumber: null,
            sandboxStatus: null,
        } as unknown as BackendSession)
        await waitFor(() => expect(rowsOf('Usage').length).toBe(6))
        expect(rowsOf('Session')).toEqual([
            'StatusIdle',
            'Branchfix/empty-secrets',
            'Started2h ago',
            'Last active5m ago',
        ])
    })

    it('says Running, Needs answer or Failed by the same rule as the lists', async () => {
        mockApi()
        const { unmount } = renderModal({ ...SESSION, vmStatus: 'RUNNING' } as BackendSession)
        await waitFor(() => expect(rowsOf('Session')[0]).toBe('StatusRunning'))
        unmount()
        const second = renderModal({
            ...SESSION,
            vmStatus: 'RUNNING',
            needsAnswer: true,
        } as BackendSession)
        await waitFor(() => expect(rowsOf('Session')[0]).toBe('StatusNeeds answer'))
        second.unmount()
        renderModal({ ...SESSION, vmStatus: 'FAILED' } as BackendSession)
        await waitFor(() => expect(rowsOf('Session')[0]).toBe('StatusFailed'))
    })

    it('reads the computer state from the session itself', async () => {
        mockApi()
        spies.push(
            spyOn(sessionAPI, 'getSession').mockImplementation(
                async () => ({ sandboxStatus: 'RUNNING' }) as unknown as BackendSession
            )
        )
        renderModal({ ...SESSION, sandboxStatus: null } as unknown as BackendSession)
        await waitFor(() => expect(rowsOf('Session')).toContain('ComputerRunning'))
    })

    it('links the repository and the pull request', async () => {
        mockApi()
        renderModal({ ...SESSION, prUrl: 'https://github.com/acme/web/pull/128' } as BackendSession)
        const repo = await screen.findByRole('link', { name: 'acme/web' })
        expect(repo.getAttribute('href')).toBe('https://github.com/acme/web')
        expect(screen.getByRole('link', { name: '#128' }).getAttribute('href')).toBe(
            'https://github.com/acme/web/pull/128'
        )
    })

    it('hides the context row when the limit is not known', async () => {
        mockApi()
        spies.push(
            spyOn(sessionAPI, 'getContext').mockImplementation(async () => ({
                usedTokens: 8_000,
                limitTokens: null,
                percent: null,
                messages: 4,
                model: 'my-model',
                modelLabel: null,
            }))
        )
        renderModal()
        await waitFor(() => expect(rowsOf('Usage')[0]).toBe('Modelmy-model'))
        expect(rowsOf('Usage').some((r) => r.startsWith('Context'))).toBe(false)
    })

    it('says "under $0.01" for a model that cost less than a cent', async () => {
        mockApi({
            ...USAGE,
            byModel: [
                { ...USAGE.byModel[0]! },
                {
                    model: 'claude-haiku-5-5',
                    billingSource: 'CREDITS',
                    requests: 1,
                    totalTokens: 2000,
                    costInCents: 0.3,
                },
            ],
        })
        renderModal()
        await waitFor(() => expect(rowsOf('Usage')[0]).toContain('under $0.01'))
    })
})

describe('Copy session ID (IN3-B)', () => {
    it('copies the id and reads "Copied"', async () => {
        mockApi()
        const writes: string[] = []
        const original = navigator.clipboard
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async (text: string) => void writes.push(text) },
        })
        try {
            renderModal()
            const button = await screen.findByRole('button', { name: 'Copy session ID' })
            await act(async () => {
                fireEvent.click(button)
            })
            expect(writes).toEqual(['sess-1'])
            expect(await screen.findByRole('button', { name: 'Copied' })).toBeDefined()
        } finally {
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: original })
        }
    })

    it('keeps the words when the clipboard refuses', async () => {
        mockApi()
        const original = navigator.clipboard
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        spies.push(warn)
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async () => Promise.reject(new Error('denied')) },
        })
        try {
            renderModal()
            const button = await screen.findByRole('button', { name: 'Copy session ID' })
            await act(async () => {
                fireEvent.click(button)
            })
            expect(screen.getByRole('button', { name: 'Copy session ID' })).toBeDefined()
            expect(warn).toHaveBeenCalled()
        } finally {
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: original })
        }
    })
})

describe('session insights helpers', () => {
    it('writes token counts short', () => {
        expect(shortTokens(512)).toBe('512')
        expect(shortTokens(86_200)).toBe('86.2k')
        expect(shortTokens(500_000)).toBe('500k')
        expect(shortTokens(38_912)).toBe('38.9k')
        expect(shortTokens(1_204_330)).toBe('1.2M')
    })

    it('writes the time worked like the Worked row, in hours from an hour up', () => {
        expect(formatWorked(40_000)).toBe('40s')
        expect(formatWorked(18 * MIN + 40_000)).toBe('18m 40s')
        expect(formatWorked(75 * MIN)).toBe('1h 15m')
        // T18: two digits for the minutes, as "3m 05s" has for the seconds
        expect(formatWorked(65 * MIN)).toBe('1h 05m')
    })

    it('adds up the turns that have a time; a turn with no prompt has none', () => {
        const assistant = (id: string, createdAt: string, updatedAt: string): Message => ({
            id,
            role: 'assistant',
            content: '',
            type: 'text',
            createdAt,
            updatedAt,
        })
        expect(timeWorked([assistant('a0', at(0), at(MIN))])).toBeNull()
        expect(
            timeWorked([
                { id: 'u', role: 'user', content: 'go', type: 'text', createdAt: at(0) },
                assistant('a', at(1000), at(2 * MIN)),
            ])
        ).toEqual({ ms: 2 * MIN, turns: 1 })
    })

    it('adds the cost of one model over both sources', () => {
        const rows = usageByModel({
            ...USAGE,
            byModel: [
                { ...USAGE.byModel[0]!, costInCents: 100 },
                { ...USAGE.byModel[0]!, billingSource: 'OWN_KEY', costInCents: 0 },
            ],
        })
        expect(rows).toEqual([
            {
                model: 'claude-sonnet-5-5',
                name: 'claude-sonnet-5-5',
                costInCents: 100,
                ownKeyOnly: false,
            },
        ])
    })
})
