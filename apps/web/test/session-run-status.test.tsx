import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom after happy-dom: else the events of the rendered rows never fire
const { render, screen, cleanup, within } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { SearchModal } = await import('../src/features/navigation/components/SearchModal')
const { MobileMenuSheet } = await import('../src/features/navigation/components/MobileMenuSheet')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { RunStatus } = await import('../src/features/sessions/components/ListParts')
const { RUNNING_SESSIONS_FILTERS } = await import('../src/features/sessions/hooks/useSessions')
const { isSessionOn, isSessionWorking, sessionRunState } =
    await import('../src/features/sessions/lib/runState')
const {
    applySessionStatus,
    FALLBACK_REFRESH_MS,
    listRefreshMs,
    patchSessionList,
    readsRunState,
    setSessionStatusLive,
    toSessionStatusEvent,
    WORKING_REFRESH_MS,
} = await import('../src/features/sessions/lib/sessionStatus')
const { toPullRequestRows } = await import('../src/features/pullrequests/lib/pullRequests')

const row = (id: string, vmStatus: string, needsAnswer = false) => ({
    id,
    title: id,
    type: 'WEB' as const,
    vmStatus,
    needsAnswer,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastMessage: null,
    isArchived: false,
})

describe('one rule for "working" (R1)', () => {
    test('queued, starting and running are working; idle, failed and none are not', () => {
        expect(isSessionWorking({ vmStatus: 'PROVISIONING' })).toBe(true)
        expect(isSessionWorking({ vmStatus: 'RUNNING' })).toBe(true)
        expect(isSessionWorking({ vmStatus: 'STOPPED' })).toBe(false)
        expect(isSessionWorking({ vmStatus: 'FAILED' })).toBe(false)
        expect(isSessionWorking(null)).toBe(false)
    })

    test('needs answer wins over running and starting', () => {
        expect(sessionRunState({ vmStatus: 'RUNNING', needsAnswer: true })).toBe('needs-answer')
        expect(sessionRunState({ vmStatus: 'PROVISIONING', needsAnswer: true })).toBe(
            'needs-answer'
        )
        expect(sessionRunState({ vmStatus: 'RUNNING' })).toBe('running')
        expect(sessionRunState({ vmStatus: 'PROVISIONING' })).toBe('starting')
        expect(sessionRunState({ vmStatus: 'STOPPED' })).toBeNull()
    })

    test('only the computer is on: a state of its own, after every agent state', () => {
        const idle = { vmStatus: 'STOPPED', sandboxStatus: 'RUNNING' }
        expect(sessionRunState(idle)).toBe('computer')
        expect(sessionRunState({ ...idle, sandboxStatus: 'STARTING' })).toBe('computer')
        expect(sessionRunState({ ...idle, sandboxStatus: 'PAUSED' })).toBeNull()
        expect(sessionRunState({ ...idle, vmStatus: 'RUNNING' })).toBe('running')
        expect(sessionRunState({ ...idle, needsAnswer: true })).toBe('needs-answer')
        // the filter takes it, the dots do not
        expect(isSessionOn(idle)).toBe(true)
        expect(isSessionWorking(idle)).toBe(false)
    })
})

describe('RunStatus shows one mark (R1)', () => {
    afterEach(() => cleanup())

    test('a running session that waits for an answer shows only "Needs answer"', () => {
        render(<RunStatus vmStatus="RUNNING" needsAnswer />)
        expect(screen.getByText('Needs answer')).toBeDefined()
        expect(screen.queryByText('Running')).toBeNull()
    })

    test('running, starting and idle', () => {
        const { rerender, container } = render(<RunStatus vmStatus="RUNNING" />)
        expect(screen.getByText('Running')).toBeDefined()
        rerender(<RunStatus vmStatus="PROVISIONING" />)
        expect(screen.getByText('Starting')).toBeDefined()
        rerender(<RunStatus vmStatus="STOPPED" sandboxStatus="RUNNING" />)
        expect(screen.getByText('Computer on')).toBeDefined()
        rerender(<RunStatus vmStatus="STOPPED" sandboxStatus="PAUSED" />)
        expect(container.textContent).toBe('')
    })

    test('the yellow of "Needs answer" stays over a grey meta class', () => {
        render(<RunStatus vmStatus="RUNNING" needsAnswer className="text-[#8F8E8D]" />)
        const mark = screen.getByText('Needs answer')
        expect(mark.className).toContain('text-[#E5B567]')
        expect(mark.className).not.toContain('text-[#8F8E8D]')
    })
})

describe('the session_status event (R2)', () => {
    test('reads the socket payload, and nothing else', () => {
        expect(toSessionStatusEvent({ sessionId: 's1', vmStatus: 'RUNNING' })).toEqual({
            sessionId: 's1',
            vmStatus: 'RUNNING',
            needsAnswer: false,
        })
        expect(toSessionStatusEvent({ vmStatus: 'RUNNING' })).toBeNull()
        expect(toSessionStatusEvent('nope')).toBeNull()
    })

    test('patches the row in a list, an infinite list and the pull requests pages', () => {
        const event = { sessionId: 's1', vmStatus: 'RUNNING', needsAnswer: true }
        const list = { sessions: [row('s1', 'STOPPED'), row('s2', 'STOPPED')] }
        const patched = patchSessionList(list, event)
        expect(patched.sessions[0]).toMatchObject({ vmStatus: 'RUNNING', needsAnswer: true })
        // the other row is the same object
        expect(patched.sessions[1]).toBe(list.sessions[1])

        const infinite = {
            pages: [{ sessions: [row('s2', 'STOPPED')] }, { sessions: [row('s1', 'STOPPED')] }],
        }
        const nextInfinite = patchSessionList(infinite, event)
        expect(nextInfinite.pages[1].sessions[0].vmStatus).toBe('RUNNING')
        expect(nextInfinite.pages[0]).toBe(infinite.pages[0])

        const pullRequests = {
            pages: [{ pullRequests: [{ sessionId: 's1', vmStatus: 'STOPPED' }] }],
        }
        expect(patchSessionList(pullRequests, event).pages[0].pullRequests[0]).toMatchObject({
            vmStatus: 'RUNNING',
            needsAnswer: true,
        })
    })

    test('the computer state comes with the event; an older server leaves the row as it is', () => {
        const list = { sessions: [{ ...row('s1', 'STOPPED'), sandboxStatus: 'RUNNING' }] }
        const event = { sessionId: 's1', vmStatus: 'STOPPED', needsAnswer: false }
        expect(patchSessionList(list, event)).toBe(list)
        const paused = toSessionStatusEvent({ ...event, sandboxStatus: 'PAUSED' })!
        expect(patchSessionList(list, paused).sessions[0].sandboxStatus).toBe('PAUSED')
    })

    test('a list with no change keeps its object, so nothing draws again', () => {
        const list = { sessions: [row('s1', 'RUNNING')] }
        expect(
            patchSessionList(list, { sessionId: 's1', vmStatus: 'RUNNING', needsAnswer: false })
        ).toBe(list)
        expect(
            patchSessionList(list, { sessionId: 'other', vmStatus: 'STOPPED', needsAnswer: false })
        ).toBe(list)
    })

    test('the Running and Needs answer lists and the counts read again; the rest is patched', () => {
        expect(readsRunState(['sessions', RUNNING_SESSIONS_FILTERS])).toBe(true)
        expect(readsRunState(['sessions', { needsAnswer: true }])).toBe(true)
        expect(readsRunState(['sessions', 'infinite', { vmStatus: 'running' }])).toBe(true)
        expect(readsRunState(['sessions', 'counts'])).toBe(true)
        expect(readsRunState(['sessions', { type: 'WEB', isArchived: false }])).toBe(false)
        expect(readsRunState(['sessions', undefined])).toBe(false)
        expect(readsRunState(['session', 's1'])).toBe(false)
    })

    test('every cached list, the open session and the counts take the event at once', () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const recentKey = ['sessions', { type: 'WEB', isArchived: false, limit: 20 }]
        const pageKey = ['sessions', 'infinite', { sortBy: 'updatedAt' }]
        const prKey = ['sessions', 'pull-requests', { state: 'open' }]
        client.setQueryData(recentKey, { sessions: [row('s1', 'STOPPED')] })
        client.setQueryData(pageKey, {
            pages: [{ sessions: [row('s1', 'STOPPED')] }],
            pageParams: [1],
        })
        client.setQueryData(prKey, {
            pages: [{ pullRequests: [{ sessionId: 's1', vmStatus: 'STOPPED' }] }],
            pageParams: [null],
        })
        client.setQueryData(['session', 's1'], row('s1', 'STOPPED'))
        client.setQueryData(['sessions', 'counts'], { running: 0 })
        client.setQueryData(['sessions', RUNNING_SESSIONS_FILTERS], { sessions: [] })
        const invalidate = spyOn(client, 'invalidateQueries')

        applySessionStatus(client, {
            sessionId: 's1',
            vmStatus: 'PROVISIONING',
            needsAnswer: false,
        })

        expect((client.getQueryData(recentKey) as any).sessions[0].vmStatus).toBe('PROVISIONING')
        expect((client.getQueryData(pageKey) as any).pages[0].sessions[0].vmStatus).toBe(
            'PROVISIONING'
        )
        expect((client.getQueryData(prKey) as any).pages[0].pullRequests[0].vmStatus).toBe(
            'PROVISIONING'
        )
        expect((client.getQueryData(['session', 's1']) as any).vmStatus).toBe('PROVISIONING')
        expect(invalidate).toHaveBeenCalledTimes(1)
        const predicate = (invalidate.mock.calls[0]?.[0] as any).predicate
        expect(predicate({ queryKey: ['sessions', 'counts'] })).toBe(true)
        expect(predicate({ queryKey: ['sessions', RUNNING_SESSIONS_FILTERS] })).toBe(true)
        expect(predicate({ queryKey: recentKey })).toBe(false)
    })

    test('lists read again every 5 s while a row works, every 30 s while the socket is down', () => {
        setSessionStatusLive(false)
        expect(listRefreshMs(true)).toBe(WORKING_REFRESH_MS)
        expect(listRefreshMs(false)).toBe(FALLBACK_REFRESH_MS)
        setSessionStatusLive(true)
        expect(listRefreshMs(true)).toBe(WORKING_REFRESH_MS)
        expect(listRefreshMs(false)).toBe(false)
        setSessionStatusLive(false)
    })
})

describe('the same counting for dots and counts (R6)', () => {
    test('one list: web sessions that are on and not archived', () => {
        expect(RUNNING_SESSIONS_FILTERS).toMatchObject({
            type: 'WEB',
            isArchived: false,
            vmStatus: 'running',
        })
    })
})

describe('pull request rows (R1)', () => {
    test('carry Needs answer from the server', () => {
        const [prRow] = toPullRequestRows([
            {
                sessionId: 's1',
                title: 'a',
                tags: [],
                gitProvider: 'GITHUB',
                repo: null,
                prNumber: 4,
                prState: 'open',
                prTitle: null,
                prUrl: null,
                prBranch: null,
                additions: null,
                deletions: null,
                prOpenedAt: null,
                prMergedAt: null,
                prClosedAt: null,
                prUpdatedAt: null,
                vmStatus: 'RUNNING',
                needsAnswer: true,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            } as any,
        ])
        expect(prRow?.needsAnswer).toBe(true)
        expect(sessionRunState(prRow)).toBe('needs-answer')
    })
})

describe('search modal rows show the run state (R7)', () => {
    beforeEach(() => {
        cleanup()
        useAppStore.setState({
            isAuthenticated: true,
            activeProjectId: null,
            activeSessionId: null,
        })
        spyOn(profileAPI, 'getGithubRepos').mockResolvedValue([] as never)
        spyOn(sessionAPI, 'getSessions').mockResolvedValue({
            sessions: [
                row('Busy session', 'RUNNING'),
                row('Asking session', 'RUNNING', true),
                row('Waking session', 'PROVISIONING'),
                row('Quiet session', 'STOPPED'),
            ],
            total: 4,
        } as never)
    })

    afterEach(() => {
        cleanup()
        mock.restore()
        useAppStore.setState({ isAuthenticated: false })
    })

    const rowOf = (label: string) => {
        const text = screen.getByText(label)
        const button = text.closest('[role="option"], button, a, li, div[data-index]')
        return (button ?? text.parentElement) as HTMLElement
    }

    test('Running, Starting and Needs answer marks, the time for an idle session', async () => {
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <MemoryRouter>
                    <SearchModal isOpen={true} onClose={() => {}} isAuthenticated={true} />
                </MemoryRouter>
            </QueryClientProvider>
        )

        await screen.findByText('Busy session')
        expect(within(rowOf('Busy session')).getByText('Running')).toBeDefined()
        expect(within(rowOf('Waking session')).getByText('Starting')).toBeDefined()
        const asking = rowOf('Asking session')
        expect(within(asking).getByText('Needs answer')).toBeDefined()
        expect(within(asking).queryByText('Running')).toBeNull()
        const quiet = rowOf('Quiet session')
        expect(within(quiet).queryByText('Running')).toBeNull()
        expect(within(quiet).getByText('just now')).toBeDefined()
    })
})

describe('the phone menu sheet rows (R1)', () => {
    beforeEach(() => {
        cleanup()
        useAppStore.setState({
            isAuthenticated: true,
            isMobileSidebarOpen: true,
            mobileSheetStart: 'menu',
        })
        spyOn(sessionAPI, 'getSessions').mockResolvedValue({
            sessions: [row('Asking session', 'RUNNING', true), row('Busy session', 'RUNNING')],
            total: 2,
        } as never)
    })

    afterEach(() => {
        cleanup()
        mock.restore()
        useAppStore.setState({ isAuthenticated: false, isMobileSidebarOpen: false })
    })

    test('show "Needs answer" for a waiting session, and the running dot without it', async () => {
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <MemoryRouter>
                    <MobileMenuSheet
                        onNewThread={() => {}}
                        onSessions={() => {}}
                        onProfile={() => {}}
                        onOpenProject={() => {}}
                        isAuthenticated
                        onOpenAuth={() => {}}
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        const asking = (await screen.findByText('Asking session')).closest('button')!
        expect(within(asking).getByText('Needs answer')).toBeDefined()
        // needs answer wins: no running dot on that row
        expect(asking.querySelector('.bg-\\[\\#4ADE80\\]')).toBeNull()
        const busy = screen.getByText('Busy session').closest('button')!
        expect(within(busy).queryByText('Needs answer')).toBeNull()
        expect(busy.querySelector('.bg-\\[\\#4ADE80\\]')).not.toBeNull()
    })
})
