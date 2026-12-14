import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent, waitFor, within, act } =
    await import('@testing-library/react')

const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')
const { sandboxAPI } = await import('../src/features/profile/api/sandbox')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { ProfileSandboxSettings, STOPPED_HIDE_MS, formatRunTime, formatStopTime } =
    await import('../src/features/profile/components/ProfileSandboxSettings')
const { resetPreviewValues } = await import('../src/features/profile/components/SettingsUi')
const { setSkeletonPreview } = await import('../src/shared/lib/skeletonPreview')
const { ApiError } = await import('../src/shared/api/client')

import type {
    RunningSandbox,
    SandboxSettings,
    StoppedSession,
} from '../src/features/profile/api/sandbox'

const wrap = (ui: React.ReactNode) =>
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            {ui}
        </QueryClientProvider>
    )

const MINUTE = 60 * 1000
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString()

const sampleRunning = (): RunningSandbox[] => [
    {
        sessionId: 'session-1',
        title: 'fix-login-redirect',
        repoFullName: 'acme/web',
        startedAt: minutesAgo(38),
        costInCents: 21,
        sandboxStatus: 'RUNNING',
    },
    {
        sessionId: 'session-2',
        title: 'add-csv-export',
        repoFullName: 'acme/api',
        startedAt: minutesAgo(1),
        costInCents: 3,
        sandboxStatus: 'STARTING',
    },
]

/** a promise and the functions that settle it, for a request the test answers by hand */
const deferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

/** the window loses and gets focus, so React Query reads stale lists again */
const refocus = () =>
    act(() => {
        focusManager.setFocused(false)
        focusManager.setFocused(true)
    })

/** the element of one running sandbox: its phone row and its desktop row */
const runRow = (sessionId: string) => {
    const element = document.querySelector(`[data-running-row="${sessionId}"]`)
    if (!element) throw new Error(`no running row ${sessionId}`)
    return element as HTMLElement
}

/** the phone row (lg:hidden) or the desktop row (hidden lg:grid) of a running sandbox */
const rowPart = (sessionId: string, part: 'phone' | 'desktop') => {
    const element = Array.from(runRow(sessionId).children).find((child) =>
        child.classList.contains(part === 'phone' ? 'lg:hidden' : 'lg:grid')
    )
    if (!element) throw new Error(`no ${part} row for ${sessionId}`)
    return element as HTMLElement
}

/** the two Stop buttons of a row (phone, then desktop): they share one state */
const stopButtons = (title: string) =>
    screen.getAllByRole('button', { name: `Stop ${title}` }) as HTMLButtonElement[]

/** the Stop button of the desktop row, once the row shows */
const findStop = async (title: string) => {
    const buttons = (await screen.findAllByRole('button', {
        name: `Stop ${title}`,
    })) as HTMLButtonElement[]
    expect(buttons).toHaveLength(2)
    return buttons[1]!
}

/** each text of a row is there two times (phone and desktop), or not at all */
const countOf = (text: string) => screen.queryAllByText(text).length

describe('sandbox settings page (#637)', () => {
    let settings: SandboxSettings
    let running: RunningSandbox[]
    let patches: unknown[]
    let stops: string[]
    let stopAnswer: (sessionId: string) => Promise<StoppedSession>
    let denyRules: string[]
    let savedRules: string[][]
    let stopAllCalls: number

    beforeEach(() => {
        cleanup()
        resetPreviewValues()
        setConnectionsDemo(false)
        settings = { idleStopMinutes: 10, archiveAfterDays: null }
        running = sampleRunning()
        patches = []
        stops = []
        stopAnswer = async (sessionId) => ({
            sessionId,
            vmStatus: 'STOPPED',
            sandboxStatus: 'PAUSED',
        })

        spyOn(sandboxAPI, 'getSettings').mockImplementation(async () => ({ ...settings }))
        spyOn(sandboxAPI, 'getRunning').mockImplementation(async () => ({ items: [...running] }))
        spyOn(sandboxAPI, 'updateSettings').mockImplementation(async (patch) => {
            patches.push(patch)
            settings = { ...settings, ...patch }
            return { ...settings }
        })
        spyOn(sandboxAPI, 'stop').mockImplementation(async (sessionId) => {
            stops.push(sessionId)
            return stopAnswer(sessionId)
        })
        stopAllCalls = 0
        spyOn(sandboxAPI, 'stopAll').mockImplementation(async () => {
            stopAllCalls += 1
            const stopped = running.length
            running = []
            return { stopped, failed: 0 }
        })
        denyRules = []
        savedRules = []
        spyOn(profileAPI, 'getToolDenyRules').mockImplementation(async () => ({
            rules: [...denyRules],
        }))
        spyOn(profileAPI, 'updateToolDenyRules').mockImplementation(async (rules: string[]) => {
            savedRules.push(rules)
            denyRules = [...rules]
            return { rules: [...rules] }
        })
    })

    afterEach(() => {
        cleanup()
        setConnectionsDemo(null)
        setSkeletonPreview(null)
        focusManager.setFocused(undefined)
        mock.restore()
    })

    describe('running now', () => {
        test('lists the running sandboxes with repository, time and cost', async () => {
            wrap(<ProfileSandboxSettings />)

            expect((await screen.findAllByText('fix-login-redirect')).length).toBe(2)
            expect(screen.getByRole('button', { name: 'Stop all' })).toBeDefined()

            // repository, time and cost are their own cells, on phones and on desktop
            const first = runRow('session-1')
            for (const text of ['fix-login-redirect', 'acme/web', '38 min', '$0.21']) {
                expect(within(first).getAllByText(text)).toHaveLength(2)
            }
            const second = runRow('session-2')
            for (const text of ['add-csv-export', 'acme/api', 'Starting', '$0.03']) {
                expect(within(second).getAllByText(text)).toHaveLength(2)
            }
            // the old one-line detail is gone
            expect(screen.queryByText('acme/web · 38 min · $0.21')).toBeNull()
            expect(screen.queryByText(/ · \$/)).toBeNull()
        })

        test('desktop: one row of the Usage grid per sandbox, in the column order of the header', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')

            const desktop = rowPart('session-1', 'desktop')
            expect(desktop.className.split(/\s+/)).toContain('hidden')
            expect(Array.from(desktop.children).map((cell) => cell.textContent)).toEqual([
                'fix-login-redirect',
                'acme/web',
                '38 min',
                '$0.21',
                'Stop',
            ])
            expect(
                Array.from(rowPart('session-2', 'desktop').children).map((c) => c.textContent)
            ).toEqual(['add-csv-export', 'acme/api', 'Starting', '$0.03', 'Stop'])

            // the header band: columns on desktop, two labels on phones
            const columns = screen.getByText('Stops').parentElement as HTMLElement
            expect(columns.className.split(/\s+/)).toContain('hidden')
            expect(Array.from(columns.children).map((cell) => cell.textContent)).toEqual([
                'Session',
                'Repository',
                'Stops',
                'Cost',
                '',
            ])
            const labels = screen.getByText('Session / Repository').parentElement as HTMLElement
            expect(labels.className.split(/\s+/)).toContain('lg:hidden')
            expect(Array.from(labels.children).map((cell) => cell.textContent)).toEqual([
                'Session / Repository',
                'Stops / Cost',
            ])
        })

        test('phones: title and cost on the first line, repository and time on the second', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')

            const phone = rowPart('session-1', 'phone')
            const [firstLine, secondLine] = Array.from(
                (within(phone).getByText('fix-login-redirect').parentElement as HTMLElement)
                    .parentElement!.children
            )
            expect(Array.from(firstLine!.children).map((c) => c.textContent)).toEqual([
                'fix-login-redirect',
                '$0.21',
            ])
            expect(Array.from(secondLine!.children).map((c) => c.textContent)).toEqual([
                'acme/web',
                '38 min',
            ])
            expect(
                within(phone).getByRole('button', { name: 'Stop fix-login-redirect' })
            ).toBeDefined()
        })

        test('a session with no title or repository still reads well', async () => {
            running = [
                {
                    sessionId: 'session-3',
                    title: null,
                    repoFullName: null,
                    startedAt: minutesAgo(125),
                    costInCents: 1234,
                    sandboxStatus: 'RUNNING',
                },
            ]
            wrap(<ProfileSandboxSettings />)

            expect((await screen.findAllByText('Untitled session')).length).toBe(2)
            const row = runRow('session-3')
            expect(within(row).getAllByText('-')).toHaveLength(2)
            expect(within(row).getAllByText('2 h 5 min')).toHaveLength(2)
            expect(within(row).getAllByText('$12.34')).toHaveLength(2)
            expect(stopButtons('Untitled session')).toHaveLength(2)
            expect(screen.getByText('1 running')).toBeDefined()
        })

        test('shows one grey line when nothing runs, and no count', async () => {
            running = []
            wrap(<ProfileSandboxSettings />)

            const empty = await screen.findByRole('heading', { name: 'No computer runs now' })
            expect(empty.parentElement!.querySelector('svg')).not.toBeNull()
            expect(screen.queryByText(/running$/)).toBeNull()
            expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull()
            // no header band over an empty list
            expect(screen.queryByText('Stops')).toBeNull()
            expect(screen.queryByText('Session / Repository')).toBeNull()
        })

        test('shows skeleton rows while the list loads', async () => {
            const pending = deferred<{ items: RunningSandbox[] }>()
            ;(sandboxAPI.getRunning as any).mockImplementation(() => pending.promise)
            wrap(<ProfileSandboxSettings />)

            expect(screen.getByTestId('running-skeleton')).toBeDefined()
            expect(screen.queryByText('No computer runs now')).toBeNull()

            await act(async () => pending.resolve({ items: sampleRunning() }))
            expect((await screen.findAllByText('fix-login-redirect')).length).toBe(2)
            expect(screen.queryByTestId('running-skeleton')).toBeNull()
        })

        test('a list that did not load says so, and Try again reads it again', async () => {
            let fail = true
            ;(sandboxAPI.getRunning as any).mockImplementation(async () => {
                if (fail) throw new Error('boom')
                return { items: sampleRunning() }
            })
            wrap(<ProfileSandboxSettings />)

            expect(await screen.findByText('Could not load the running computers.')).toBeDefined()
            // the limits still load on their own
            expect(await screen.findByRole('radio', { name: '10 min' })).toBeDefined()

            fail = false
            fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
            expect((await screen.findAllByText('fix-login-redirect')).length).toBe(2)
            expect(screen.queryByText('Could not load the running computers.')).toBeNull()
        })

        test('reads the list again when the window gets focus', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')
            expect(sandboxAPI.getRunning).toHaveBeenCalledTimes(1)

            running = [
                ...running,
                {
                    sessionId: 'session-4',
                    title: 'new-run',
                    repoFullName: 'acme/docs',
                    startedAt: minutesAgo(0),
                    costInCents: 0,
                    sandboxStatus: 'STARTING',
                },
            ]
            await refocus()

            expect((await screen.findAllByText('new-run')).length).toBe(2)
            expect(screen.getByRole('button', { name: 'Stop all' })).toBeDefined()
        })

        test('a failed refresh keeps the rows that are there', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')
            ;(sandboxAPI.getRunning as any).mockImplementation(async () => {
                throw new Error('offline')
            })
            await refocus()
            await waitFor(() => expect(sandboxAPI.getRunning).toHaveBeenCalledTimes(2))

            expect(countOf('fix-login-redirect')).toBe(2)
            expect(screen.queryByText('Could not load the running computers.')).toBeNull()
        })
    })

    describe('Stop', () => {
        test('sends the stop, and the row leaves the list when the answer says paused', async () => {
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await findStop('fix-login-redirect'))

            await waitFor(() => expect(stops).toEqual(['session-1']))
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))
            expect(countOf('add-csv-export')).toBe(2)
            expect(screen.getByText('1 running')).toBeDefined()
        })

        test('a read before the worker paused the sandbox does not bring the row back', async () => {
            wrap(<ProfileSandboxSettings />)
            fireEvent.click(await findStop('fix-login-redirect'))
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))

            // the server still lists it as running for a moment (with a new cost, so the
            // page renders the new list)
            running = running.map((item) => ({ ...item, costInCents: item.costInCents + 1 }))
            await refocus()
            await waitFor(() => expect(sandboxAPI.getRunning).toHaveBeenCalledTimes(2))

            await waitFor(() =>
                expect(within(runRow('session-2')).getAllByText('$0.04')).toHaveLength(2)
            )
            expect(countOf('fix-login-redirect')).toBe(0)
            expect(screen.getByText('1 running')).toBeDefined()
        })

        test('a sandbox that still runs long after the stop shows again', async () => {
            const realNow = Date.now
            wrap(<ProfileSandboxSettings />)
            fireEvent.click(await findStop('fix-login-redirect'))
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))

            // a new prompt held the sandbox, so the worker did not pause it
            const later = realNow() + STOPPED_HIDE_MS + 1000
            spyOn(Date, 'now').mockImplementation(() => later)
            // the next read (here: on focus; the page also reads every 15 s and renders
            // every 30 s) has its new cost
            running = running.map((item) =>
                item.sessionId === 'session-1' ? { ...item, costInCents: 40 } : item
            )
            await refocus()

            expect((await screen.findAllByText('fix-login-redirect')).length).toBe(2)
            expect(screen.getByRole('button', { name: 'Stop all' })).toBeDefined()
        })

        test('the row is gone once the server stops listing it', async () => {
            wrap(<ProfileSandboxSettings />)
            fireEvent.click(await findStop('fix-login-redirect'))
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))

            running = running.filter((item) => item.sessionId !== 'session-1')
            await refocus()
            await waitFor(() => expect(sandboxAPI.getRunning).toHaveBeenCalledTimes(2))

            expect(countOf('fix-login-redirect')).toBe(0)
            expect(screen.getByText('1 running')).toBeDefined()
        })

        test('a sandbox that still starts stays in the list after Stop', async () => {
            stopAnswer = async (sessionId) => ({
                sessionId,
                vmStatus: 'STOPPED',
                sandboxStatus: 'STARTING',
            })
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await findStop('add-csv-export'))

            await waitFor(() => expect(stops).toEqual(['session-2']))
            expect(countOf('add-csv-export')).toBe(2)
            expect(within(runRow('session-2')).getAllByText('Starting')).toHaveLength(2)
            expect(within(runRow('session-2')).getAllByText('$0.03')).toHaveLength(2)
            expect(screen.getByRole('button', { name: 'Stop all' })).toBeDefined()
            await waitFor(() =>
                expect(stopButtons('add-csv-export').map((button) => button.disabled)).toEqual([
                    false,
                    false,
                ])
            )
        })

        test('a row that is stopping shows Stopping and cannot be sent twice', async () => {
            const answer = deferred<StoppedSession>()
            stopAnswer = () => answer.promise
            wrap(<ProfileSandboxSettings />)

            const button = await findStop('fix-login-redirect')
            fireEvent.click(button)

            await waitFor(() => expect(button.disabled).toBe(true))
            // the phone and the desktop button share the state
            expect(
                stopButtons('fix-login-redirect').map((b) => [b.disabled, b.textContent])
            ).toEqual([
                [true, 'Stopping'],
                [true, 'Stopping'],
            ])
            for (const b of stopButtons('fix-login-redirect')) fireEvent.click(b)
            expect(stops).toEqual(['session-1'])
            // the other row is not blocked
            expect(stopButtons('add-csv-export').map((b) => b.disabled)).toEqual([false, false])

            await act(async () =>
                answer.resolve({
                    sessionId: 'session-1',
                    vmStatus: 'STOPPED',
                    sandboxStatus: 'PAUSED',
                })
            )
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))
        })

        test('two stops at once each finish on their own row', async () => {
            const first = deferred<StoppedSession>()
            const second = deferred<StoppedSession>()
            stopAnswer = (sessionId) => (sessionId === 'session-1' ? first.promise : second.promise)
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await findStop('fix-login-redirect'))
            fireEvent.click(stopButtons('add-csv-export')[1]!)
            await waitFor(() => expect(stops).toEqual(['session-1', 'session-2']))

            // the second answer fails, the first works
            await act(async () => second.reject(new Error('could not stop the session')))
            await act(async () =>
                first.resolve({
                    sessionId: 'session-1',
                    vmStatus: 'STOPPED',
                    sandboxStatus: 'PAUSED',
                })
            )

            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))
            // the error shows on the row of the second stop (phone and desktop)
            const alerts = await screen.findAllByRole('alert')
            expect(alerts.map((alert) => alert.textContent)).toEqual([
                'could not stop the session',
                'could not stop the session',
            ])
            for (const alert of alerts) expect(runRow('session-2').contains(alert)).toBe(true)
        })

        test('a failed stop shows the error on its row, and a second try clears it', async () => {
            let fail = true
            stopAnswer = async (sessionId) => {
                if (fail) throw new ApiError('could not stop the session. try again', 503)
                return { sessionId, vmStatus: 'STOPPED', sandboxStatus: 'PAUSED' }
            }
            wrap(<ProfileSandboxSettings />)

            const button = await findStop('fix-login-redirect')
            fireEvent.click(button)

            const alerts = await screen.findAllByRole('alert')
            expect(alerts).toHaveLength(2)
            for (const alert of alerts) {
                expect(alert.textContent).toBe('could not stop the session. try again')
                expect(runRow('session-1').contains(alert)).toBe(true)
            }
            // on phones the error replaces the repository and time line of that row only
            expect(within(rowPart('session-1', 'phone')).queryByText('acme/web')).toBeNull()
            expect(within(rowPart('session-1', 'phone')).queryByText('38 min')).toBeNull()
            expect(within(rowPart('session-2', 'phone')).getByText('acme/api')).toBeDefined()
            // on desktop it shows under the title, and the cells stay
            expect(within(rowPart('session-1', 'desktop')).getByText('acme/web')).toBeDefined()
            expect(countOf('fix-login-redirect')).toBe(2)
            await waitFor(() => expect(button.disabled).toBe(false))
            expect(button.textContent).toBe('Stop')
            // the list is read again, in case the session is gone
            await waitFor(() => expect(sandboxAPI.getRunning).toHaveBeenCalledTimes(2))

            fail = false
            fireEvent.click(button)
            await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))
        })

        test('a stop error with no message has a plain fallback', async () => {
            stopAnswer = async () => {
                throw new Error('')
            }
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await findStop('fix-login-redirect'))

            const alerts = await screen.findAllByRole('alert')
            expect(alerts.map((alert) => alert.textContent)).toEqual([
                'Could not stop. Try again.',
                'Could not stop. Try again.',
            ])
        })

        test('a stop for a session that is gone takes the row away on the next read', async () => {
            stopAnswer = async () => {
                throw new ApiError('Session not found', 404)
            }
            wrap(<ProfileSandboxSettings />)
            fireEvent.click(await findStop('fix-login-redirect'))
            running = running.filter((item) => item.sessionId !== 'session-1')

            await waitFor(() => expect(countOf('fix-login-redirect')).toBe(0))
            expect(screen.queryByRole('alert')).toBeNull()
            expect(screen.getByText('1 running')).toBeDefined()
        })
    })

    describe('stops and stop all (AD3, AD4)', () => {
        test('the Stops cell says Working, or the minutes left before the idle stop', async () => {
            running = [
                { ...sampleRunning()[0]!, working: true, stopsAt: null },
                {
                    ...sampleRunning()[0]!,
                    sessionId: 'session-3',
                    title: 'waiting-run',
                    working: false,
                    stopsAt: new Date(Date.now() + 6 * MINUTE - 1000).toISOString(),
                },
            ]
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('waiting-run')
            expect(within(runRow('session-1')).getAllByText('Working')).toHaveLength(2)
            expect(within(runRow('session-3')).getAllByText('In 6 min')).toHaveLength(2)
        })

        test('Stop all asks first, then stops every sandbox with one request', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')
            fireEvent.click(screen.getByRole('button', { name: 'Stop all' }))
            expect(await screen.findByText('Stop all 2 computers?')).toBeDefined()
            expect(stopAllCalls).toBe(0)

            const confirm = screen
                .getAllByRole('button', { name: 'Stop all' })
                .find((button) => button.closest('[role="dialog"]'))
            fireEvent.click(confirm!)
            await waitFor(() => expect(stopAllCalls).toBe(1))
            expect(stops).toEqual([])
            await waitFor(() =>
                expect(screen.queryByRole('button', { name: 'Stop all' })).toBeNull()
            )
        })

        test('one sandbox shows the count, not Stop all', async () => {
            running = [sampleRunning()[0]!]
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')
            expect(screen.getByText('1 running')).toBeDefined()
            expect(screen.queryByRole('button', { name: 'Stop all' })).toBeNull()
        })
    })

    describe('blocked commands (AD5)', () => {
        test('an empty list says so, and Add rule saves the whole list', async () => {
            wrap(<ProfileSandboxSettings />)
            expect(await screen.findByRole('heading', { name: 'Nothing is blocked' })).toBeDefined()
            fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
            const input = await screen.findByLabelText('Rule')
            fireEvent.change(input, { target: { value: '  git push --force*  ' } })
            fireEvent.submit(input.closest('form')!)
            await waitFor(() => expect(savedRules).toEqual([['git push --force*']]))
            expect(await screen.findByText('git push --force*')).toBeDefined()
        })

        test('a rule that is on the list cannot be added again', async () => {
            denyRules = ['rm -rf*']
            wrap(<ProfileSandboxSettings />)
            await screen.findByText('rm -rf*')
            fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
            fireEvent.change(await screen.findByLabelText('Rule'), {
                target: { value: 'rm -rf*' },
            })
            expect(screen.getByText('This rule is already on the list.')).toBeDefined()
            const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement
            expect(add.disabled).toBe(true)
        })

        test('Remove in the ⋯ menu saves the list without the rule', async () => {
            denyRules = ['rm -rf*', 'git push --force*']
            wrap(<ProfileSandboxSettings />)
            await screen.findByText('rm -rf*')
            fireEvent.click(screen.getByRole('button', { name: 'Actions for rm -rf*' }))
            fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
            await waitFor(() => expect(savedRules).toEqual([['git push --force*']]))
            await waitFor(() => expect(screen.queryByText('rm -rf*')).toBeNull())
        })
    })

    describe('limits', () => {
        test('shows the saved idle time and archive time, and a change saves only that field', async () => {
            settings = { idleStopMinutes: 30, archiveAfterDays: 7 }
            wrap(<ProfileSandboxSettings />)

            await waitFor(() =>
                expect(
                    screen.getByRole('radio', { name: '30 min' }).getAttribute('aria-checked')
                ).toBe('true')
            )
            expect(screen.getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe(
                'true'
            )

            fireEvent.click(screen.getByRole('radio', { name: '1 hour' }))
            await waitFor(() => expect(patches).toEqual([{ idleStopMinutes: 60 }]))
            expect(screen.getByRole('radio', { name: '1 hour' }).getAttribute('aria-checked')).toBe(
                'true'
            )

            fireEvent.click(screen.getByRole('radio', { name: 'Never' }))
            await waitFor(() => expect(patches[1]).toEqual({ archiveAfterDays: null }))

            fireEvent.click(screen.getByRole('radio', { name: '30 days' }))
            await waitFor(() => expect(patches[2]).toEqual({ archiveAfterDays: 30 }))
            expect(
                screen.getByRole('radio', { name: '30 days' }).getAttribute('aria-checked')
            ).toBe('true')
        })

        test('picking the value that is already saved sends nothing', async () => {
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await screen.findByRole('radio', { name: '10 min' }))
            fireEvent.click(screen.getByRole('radio', { name: 'Never' }))

            await new Promise((resolve) => setTimeout(resolve, 20))
            expect(patches).toEqual([])
        })

        test('a failed save goes back to the saved value and says why under the row', async () => {
            ;(sandboxAPI.updateSettings as any).mockImplementation(async () => {
                throw new ApiError('idleStopMinutes must be 10, 30 or 60', 400)
            })
            wrap(<ProfileSandboxSettings />)

            fireEvent.click(await screen.findByRole('radio', { name: '30 min' }))

            expect(await screen.findByText('idleStopMinutes must be 10, 30 or 60')).toBeDefined()
            await waitFor(() =>
                expect(
                    screen.getByRole('radio', { name: '10 min' }).getAttribute('aria-checked')
                ).toBe('true')
            )
            // the saved values are read again
            await waitFor(() => expect(sandboxAPI.getSettings).toHaveBeenCalledTimes(2))
            // the other row has no error
            const archiveRow = screen.getByText('Archive after').parentElement!
            expect(within(archiveRow).queryByText(/must be/)).toBeNull()
        })

        test('shows a skeleton while the settings load', async () => {
            const pending = deferred<SandboxSettings>()
            ;(sandboxAPI.getSettings as any).mockImplementation(() => pending.promise)
            wrap(<ProfileSandboxSettings />)

            expect(screen.getByTestId('limits-skeleton')).toBeDefined()
            expect(screen.queryByRole('radio', { name: '10 min' })).toBeNull()
            // the page heading and the running list do not wait for the settings
            expect(screen.getByText('Computer')).toBeDefined()
            expect((await screen.findAllByText('fix-login-redirect')).length).toBe(2)

            await act(async () => pending.resolve({ idleStopMinutes: 60, archiveAfterDays: 30 }))
            await waitFor(() =>
                expect(
                    screen.getByRole('radio', { name: '1 hour' }).getAttribute('aria-checked')
                ).toBe('true')
            )
        })

        test('settings that did not load say so, and Try again reads them again', async () => {
            let fail = true
            ;(sandboxAPI.getSettings as any).mockImplementation(async () => {
                if (fail) throw new Error('boom')
                return { ...settings }
            })
            wrap(<ProfileSandboxSettings />)

            expect(await screen.findByText('Could not load the settings.')).toBeDefined()
            expect(screen.queryByRole('radio', { name: '10 min' })).toBeNull()
            // the running list still shows
            expect(countOf('fix-login-redirect')).toBe(2)

            fail = false
            fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
            expect(await screen.findByRole('radio', { name: '10 min' })).toBeDefined()
            expect(screen.queryByText('Could not load the settings.')).toBeNull()
        })

        test('the skeleton preview flag shows both skeletons', async () => {
            setSkeletonPreview(true)
            wrap(<ProfileSandboxSettings />)

            await waitFor(() => expect(sandboxAPI.getRunning).toHaveBeenCalled())
            expect(screen.getByTestId('running-skeleton')).toBeDefined()
            expect(screen.getByTestId('limits-skeleton')).toBeDefined()
        })
    })

    describe('section order', () => {
        test('Limits comes before Running now', async () => {
            wrap(<ProfileSandboxSettings />)
            await screen.findAllByText('fix-login-redirect')
            const headings = screen.getAllByRole('heading').map((h) => h.textContent)
            const limits = headings.indexOf('Limits')
            const runningNow = headings.indexOf('Running now')
            expect(limits).toBeGreaterThanOrEqual(0)
            expect(runningNow).toBeGreaterThan(limits)
        })
    })

    describe('machine size and removed parts', () => {
        test('the machine size section is hidden without the preview', async () => {
            wrap(<ProfileSandboxSettings />)

            await screen.findByRole('radio', { name: '10 min' })
            expect(screen.queryByText('Computer size')).toBeNull()
            expect(screen.queryByRole('radio', { name: 'Large' })).toBeNull()
            expect(screen.queryByText('Demo')).toBeNull()
        })

        test('with the preview the machine size section shows with a Demo pill and saves nothing', async () => {
            setConnectionsDemo(true)
            wrap(<ProfileSandboxSettings />)

            expect(await screen.findByRole('radio', { name: 'Large' })).toBeDefined()
            expect(screen.getByRole('heading', { name: 'Computer size' })).toBeDefined()
            expect(screen.getAllByText('Demo').length).toBe(1)

            fireEvent.click(screen.getByRole('radio', { name: 'Large' }))
            expect(screen.getByRole('radio', { name: 'Large' }).getAttribute('aria-checked')).toBe(
                'true'
            )
            expect(patches).toEqual([])
        })

        test('has no setup commands any more', async () => {
            wrap(<ProfileSandboxSettings />)

            await screen.findByRole('radio', { name: '10 min' })
            expect(screen.queryByText(/setup commands/i)).toBeNull()
            expect(screen.queryByRole('button', { name: 'Add repository' })).toBeNull()
            expect('setSetupCommands' in sandboxAPI).toBe(false)
        })
    })

    describe('phone layout', () => {
        test('long names truncate and the Stop button keeps its width', async () => {
            running = [
                {
                    ...sampleRunning()[0],
                    title: 'a very long session title that does not fit on a phone screen at all',
                    repoFullName: 'a-long-organisation-name/a-long-repository-name',
                },
            ]
            wrap(<ProfileSandboxSettings />)

            await screen.findAllByText(/a very long session title/)
            const phone = within(rowPart('session-1', 'phone'))
            const title = phone.getByText(/a very long session title/)
            expect(title.className).toContain('truncate')
            const note = phone.getByText(/a-long-organisation-name/)
            expect(note.className).toContain('truncate')
            // the text column can shrink, so the row never scrolls sideways
            const column = title.parentElement?.parentElement as HTMLElement
            expect(column.className).toContain('min-w-0')
            expect(column.contains(note)).toBe(true)
            const button = phone.getByRole('button', { name: /^Stop a very long/ })
            expect(button.className).toContain('shrink-0')
            // on desktop the title and the repository truncate in their cells
            const desktop = within(rowPart('session-1', 'desktop'))
            expect(desktop.getByText(/a very long session title/).className).toContain('truncate')
            expect(desktop.getByText(/a-long-organisation-name/).className).toContain('truncate')
        })

        test('the limit rows can put the choices under the label', async () => {
            wrap(<ProfileSandboxSettings />)

            const group = await screen.findByRole('radiogroup', { name: 'Archive after' })
            // SettingsRow wraps, and the choice group scrolls inside itself when it must
            const row = group.parentElement?.parentElement as HTMLElement
            expect(row.className).toContain('flex-wrap')
            expect(group.className).toContain('max-w-full')
        })
    })
})

describe('formatRunTime', () => {
    const start = '2026-11-28T10:00:00.000Z'
    const at = (minutes: number) => new Date(start).getTime() + minutes * MINUTE

    test('minutes under an hour, then hours and minutes', () => {
        expect(formatRunTime(start, at(0))).toBe('0 min')
        expect(formatRunTime(start, at(59))).toBe('59 min')
        expect(formatRunTime(start, at(60))).toBe('1 h 0 min')
        expect(formatRunTime(start, at(26 * 60 + 5))).toBe('26 h 5 min')
    })

    test('a start in the future (a clock that is off) reads 0 min', () => {
        expect(formatRunTime(start, at(-5))).toBe('0 min')
    })
})

describe('formatStopTime', () => {
    const now = new Date('2026-11-28T10:00:00.000Z').getTime()
    const base = {
        sessionId: 's',
        title: 't',
        repoFullName: null,
        startedAt: new Date(now - 10 * MINUTE).toISOString(),
        costInCents: 0,
        sandboxStatus: 'RUNNING' as const,
    }
    const inMinutes = (minutes: number) => new Date(now + minutes * MINUTE).toISOString()

    test('starting, working, then the minutes left', () => {
        expect(formatStopTime({ ...base, sandboxStatus: 'STARTING' }, now)).toBe('Starting')
        expect(formatStopTime({ ...base, working: true, stopsAt: null }, now)).toBe('Working')
        expect(formatStopTime({ ...base, stopsAt: inMinutes(0.5) }, now)).toBe('In 1 min')
        expect(formatStopTime({ ...base, stopsAt: inMinutes(75) }, now)).toBe('In 1 h 15 min')
    })

    test('a time that is up reads Soon, and an old server gets the run time', () => {
        expect(formatStopTime({ ...base, stopsAt: inMinutes(-2) }, now)).toBe('Soon')
        expect(formatStopTime(base, now)).toBe('10 min')
    })
})

describe('sandbox api', () => {
    const originalFetch = globalThis.fetch
    let calls: Array<{ path: string; method: string; body: unknown }>

    beforeEach(() => {
        calls = []
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(
                String(input instanceof Request ? input.url : input),
                'http://localhost'
            )
            calls.push({
                path: url.pathname.replace(/^.*\/api\/v1/, ''),
                method: init?.method ?? 'GET',
                body: init?.body ? JSON.parse(String(init.body)) : undefined,
            })
            return new Response(JSON.stringify({ success: true, message: 'ok', data: {} }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        }) as typeof fetch
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    test('reads and saves the settings on /setting/sandbox', async () => {
        await sandboxAPI.getSettings()
        await sandboxAPI.updateSettings({ archiveAfterDays: null })

        expect(calls).toEqual([
            { path: '/setting/sandbox', method: 'GET', body: undefined },
            { path: '/setting/sandbox', method: 'PATCH', body: { archiveAfterDays: null } },
        ])
    })

    test('lists on /session/sandboxes and stops with a POST to the session', async () => {
        await sandboxAPI.getRunning()
        await sandboxAPI.stop('../setting/sandbox')

        expect(calls[0]).toEqual({ path: '/session/sandboxes', method: 'GET', body: undefined })
        // the id is encoded, so it cannot reach another route
        expect(calls[1].method).toBe('POST')
        expect(calls[1].path).toBe('/session/..%2Fsetting%2Fsandbox/stop')
    })

    test('stopAll posts to the one route that stops every sandbox', async () => {
        await sandboxAPI.stopAll()
        expect(calls).toEqual([
            { path: '/session/sandboxes/stop', method: 'POST', body: undefined },
        ])
    })
})
