import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, afterEach, beforeEach, mock, spyOn } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, act, waitFor } = await import('@testing-library/react')

// loaded after the DOM is there. react-dom decides at load time how it reads text input
// events: loaded with no DOM, text input changes fail in every test file that runs after
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { MobileMenuSheet, openLabelForLink } =
    await import('../src/features/navigation/components/MobileMenuSheet')
const { MobileBackButton, MobileInboxButton, MobileTopBar } =
    await import('../src/features/navigation/components/MobileTopBar')
const { notificationAPI } = await import('../src/features/notification/api/notification')
const { waitlistAPI } = await import('../src/features/supercrew/api/waitlist')

const wrap = (ui: React.ReactNode, path = '/') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </QueryClientProvider>
    )
}

describe('mobile top bar', () => {
    beforeEach(() => {
        cleanup()
        useAppStore.setState({
            isAuthenticated: false,
            isMobileSidebarOpen: false,
            mobileSheetStart: 'menu',
        })
    })
    afterEach(() => cleanup())

    test('menu button opens the menu sheet', () => {
        wrap(<MobileTopBar title="Sessions" />)
        expect(screen.getByText('Sessions')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
        expect(useAppStore.getState().isMobileSidebarOpen).toBe(true)
        expect(useAppStore.getState().mobileSheetStart).toBe('menu')
    })

    test('inbox button opens the sheet straight on the inbox', () => {
        wrap(<MobileTopBar hasInboxButton right={<MobileInboxButton />} />)
        fireEvent.click(screen.getByRole('button', { name: 'Inbox' }))
        expect(useAppStore.getState().isMobileSidebarOpen).toBe(true)
        expect(useAppStore.getState().mobileSheetStart).toBe('inbox')
    })

    test('back button replaces the menu button on settings pages', () => {
        const onBack = mock(() => {})
        wrap(<MobileTopBar left={<MobileBackButton label="Settings" onClick={onBack} />} />)
        expect(screen.queryByRole('button', { name: 'Open menu' })).toBeNull()
        fireEvent.click(screen.getByText('Settings'))
        expect(onBack).toHaveBeenCalledTimes(1)
    })
})

describe('mobile menu sheet', () => {
    const props = {
        onNewThread: () => {},
        onSessions: () => {},
        onProfile: () => {},
        onOpenProject: () => {},
        isAuthenticated: false,
        onOpenAuth: () => {},
    }

    beforeEach(() => cleanup())
    afterEach(() => {
        cleanup()
        useAppStore.setState({ isMobileSidebarOpen: false, mobileSheetStart: 'menu' })
    })

    test('menu level lists the nav rows and marks the current screen', () => {
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'menu' })
        wrap(<MobileMenuSheet {...props} />, '/settings/account')
        for (const label of ['New', 'Search', 'Super Crew', 'Sessions', 'Settings']) {
            expect(screen.getAllByText(label).length).toBeGreaterThan(0)
        }
        const settingsRow = screen.getAllByRole('button').find((b) => b.textContent === 'Settings')
        expect(settingsRow?.className).toContain('bg-[#262626]')
    })

    test('Settings row opens the Settings level, with no sign out or CLI row', () => {
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'menu' })
        wrap(<MobileMenuSheet {...props} />)
        const row = screen.getAllByRole('button').find((b) => b.textContent === 'Settings')
        fireEvent.click(row!)

        for (const label of [
            'Account',
            'Repositories',
            'Pull requests',
            'Computer',
            'Connections',
            'Secrets',
            'API keys',
            'Billing',
            'Usage',
            'Send feedback',
        ]) {
            const settingsRow = screen.getByText(label).closest('button')!
            // one icon at the start of the row, and no arrow at its end (M1-B)
            expect(settingsRow.querySelectorAll('svg')).toHaveLength(1)
            expect(settingsRow.firstElementChild?.querySelector('svg')).not.toBeNull()
        }
        // the Defaults page is removed
        expect(screen.queryByText('Defaults')).toBeNull()
        // team accounts are off, so the list has no Members row
        expect(screen.queryByText('Members')).toBeNull()
        expect(screen.queryByText('Sign out')).toBeNull()
        expect(screen.queryByText('Try December CLI')).toBeNull()
        expect(screen.queryByText('Super Crew')).toBeNull()

        fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(screen.getByText('Super Crew')).toBeDefined()
    })

    test('the Settings level has Privacy and Terms like the desktop sidebar, and no Changelog', () => {
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'settings' })
        const opened: string[] = []
        const savedOpen = window.open
        window.open = ((url: string) => {
            opened.push(url)
            return null
        }) as any
        try {
            wrap(<MobileMenuSheet {...props} />)
            expect(screen.getAllByRole('button').some((b) => b.textContent === 'Changelog')).toBe(
                false
            )
            for (const label of ['Privacy policy', 'Terms of service']) {
                const row = screen.getAllByRole('button').find((b) => b.textContent === label)
                expect(row).toBeDefined()
                fireEvent.click(row!)
            }
            expect(opened.map((url) => new URL(url).pathname)).toEqual(['/privacy', '/terms'])
        } finally {
            window.open = savedOpen
        }
    })

    test('a settings page reopens the sheet on the Settings level', () => {
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'settings' })
        wrap(<MobileMenuSheet {...props} />, '/settings/billing')
        expect(screen.getByText('API keys')).toBeDefined()
        const billing = screen.getAllByRole('button').find((b) => b.textContent === 'Billing')
        expect(billing?.className).toContain('bg-[#262626]')
    })

    test('opened from the bell it starts on the inbox with no back arrow', () => {
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        expect(screen.getByText('Inbox')).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
        expect(screen.queryByText('Super Crew')).toBeNull()
    })

    test('Super Crew row opens the Super Crew level of the sheet, and ‹ goes back to the menu', async () => {
        const getState = spyOn(waitlistAPI, 'getState').mockResolvedValue({
            feature: 'super-crew',
            joined: false,
            joinedAt: null,
            popupSeen: true,
            canShowPopup: false,
            introSeen: false,
            goal: null,
        } as never)
        useAppStore.setState({
            isMobileSidebarOpen: true,
            mobileSheetStart: 'menu',
            isSuperCrewOpen: true,
        })
        let path = ''
        const Where = () => {
            path = useLocation().pathname
            return null
        }
        wrap(
            <>
                <MobileMenuSheet {...props} isAuthenticated />
                <Where />
            </>
        )
        const row = screen
            .getAllByRole('button')
            .find((b) => b.textContent?.startsWith('Super Crew'))
        await act(async () => {
            fireEvent.click(row!)
            await new Promise((resolve) => setTimeout(resolve, 50))
        })
        // E1-A: the sheet stays open on its Super Crew level; no page, and the corner card closes
        expect(useAppStore.getState().isMobileSidebarOpen).toBe(true)
        expect(useAppStore.getState().isSuperCrewOpen).toBe(false)
        expect(path).toBe('/')
        const sheet = screen.getByRole('dialog', { name: 'Super Crew' })
        // the first screen shows once the waitlist state is in
        await waitFor(() => expect(sheet.querySelector('h1')?.textContent).toBe('Super Crew'))
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()

        // K1-A: Continue, then ‹ one screen back, then ‹ to the menu
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
        })
        expect(sheet.querySelector('h1')?.textContent).toBe('Give them a goal')
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        })
        expect(sheet.querySelector('h1')?.textContent).toBe('Super Crew')
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        })
        expect(screen.getByRole('dialog', { name: 'Menu' })).toBeDefined()
        getState.mockRestore()
    })
})

describe('mobile inbox message', () => {
    const props = {
        onNewThread: () => {},
        onSessions: () => {},
        onProfile: () => {},
        onOpenProject: () => {},
        isAuthenticated: true,
        onOpenAuth: () => {},
    }
    const note = (patch: Record<string, unknown>) => ({
        id: 'n1',
        userId: 'u1',
        title: 'Session finished',
        message: 'Your session finished and opened a pull request.',
        isRead: false,
        type: 'INFO',
        link: '/pull-requests',
        createdAt: new Date().toISOString(),
        ...patch,
    })
    const spies: { mockRestore: () => void }[] = []

    beforeEach(() => cleanup())
    afterEach(() => {
        cleanup()
        spies.splice(0).forEach((s) => s.mockRestore())
        useAppStore.setState({ isMobileSidebarOpen: false, mobileSheetStart: 'menu' })
    })

    const openNote = async (n: ReturnType<typeof note>) => {
        spies.push(
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [n],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 1 } as never),
            spyOn(notificationAPI, 'markAsRead').mockResolvedValue({} as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        fireEvent.click(await screen.findByText(n.title as string))
    }

    test('a row with no link opens the message view; delete is an icon in the header', async () => {
        const remove = spyOn(notificationAPI, 'deleteNotification').mockResolvedValue(
            undefined as never
        )
        spies.push(remove)
        await openNote(note({ title: 'New sign-in: Chrome on Mac', link: null }))

        expect(screen.getByText(/^Today, /)).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Delete notification' }))
        })
        expect(remove).toHaveBeenCalledTimes(1)
        expect(remove.mock.calls[0][0]).toBe('n1')
    })

    test('M2-B: a row with a link opens it, marks it read and closes the sheet', async () => {
        let path = ''
        const Where = () => {
            path = useLocation().pathname
            return null
        }
        const read = spyOn(notificationAPI, 'markAsRead').mockResolvedValue({} as never)
        spies.push(
            read,
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [note({})],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 1 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(
            <>
                <MobileMenuSheet {...props} />
                <Where />
            </>
        )
        const title = await screen.findByText('Session finished')
        await act(async () => {
            fireEvent.click(title)
            await new Promise((resolve) => setTimeout(resolve, 50))
        })
        expect(read.mock.calls[0][0]).toBe('n1')
        expect(path).toBe('/pull-requests')
        expect(useAppStore.getState().isMobileSidebarOpen).toBe(false)
    })

    test('S1-S6 on phones: no Answer button, day label or mentions count, one line', async () => {
        spies.push(
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [
                    note({
                        title: 'Fix login',
                        message: 'Asks: Keep the old cookie name?',
                        type: 'WARNING',
                        link: '/sessions/s1',
                    }),
                ],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({
                count: 1,
                mentions: 2,
            } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        expect(await screen.findByText('Asks: Keep the old cookie name?')).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
        expect(screen.queryByText('Today')).toBeNull()
        expect(screen.getByRole('button', { name: 'Mentions' })).toBeDefined()
        expect(screen.getByTestId('inbox-row').querySelector('svg')).toBeNull()
    })

    test('M4-B: the ⋯ menu marks all read and clears read', async () => {
        const all = spyOn(notificationAPI, 'markAllAsRead').mockResolvedValue({
            updated: 1,
        } as never)
        const clear = spyOn(notificationAPI, 'deleteAllRead').mockResolvedValue(undefined as never)
        spies.push(
            all,
            clear,
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [note({})],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 1 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        await screen.findByText('Session finished')
        fireEvent.click(screen.getByRole('button', { name: 'Inbox options' }))
        await act(async () => {
            fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }))
        })
        expect(all).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByRole('button', { name: 'Inbox options' }))
        await act(async () => {
            fireEvent.click(screen.getByRole('menuitem', { name: 'Delete all read' }))
        })
        expect(clear).toHaveBeenCalledTimes(1)
    })

    test('an empty inbox has a gear that opens Settings in place of the menu', async () => {
        spies.push(
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [],
                pagination: { total: 0, page: 1, limit: 20, totalPages: 0 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 0 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        await screen.findByText('No notifications')
        expect(screen.queryByRole('button', { name: 'Inbox options' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeDefined()
    })

    test('no mentions keeps the menu while All has messages', async () => {
        spies.push(
            spyOn(notificationAPI, 'getNotifications').mockImplementation((async (query: {
                category?: string
            }) => ({
                notifications: query.category ? [] : [note({})],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            })) as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 0 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        await screen.findByText('Session finished')
        fireEvent.click(screen.getByRole('button', { name: 'Mentions' }))
        await screen.findByText('No mentions')
        expect(screen.getByRole('button', { name: 'Inbox options' })).toBeDefined()
    })

    test('N1 on phones: a failed load says so and has Try again', async () => {
        const list = spyOn(notificationAPI, 'getNotifications').mockRejectedValue(
            new Error('server error')
        )
        spies.push(
            list,
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 0 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        // N5: the grey rows of the desktop inbox while it loads
        expect(screen.getByTestId('inbox-skeleton')).toBeDefined()
        expect(await screen.findByText('Could not load the inbox')).toBeDefined()
        expect(screen.queryByText('No notifications')).toBeNull()
        list.mockResolvedValue({
            notifications: [note({})],
            pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
        } as never)
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        })
        expect(await screen.findByText('Session finished')).toBeDefined()
    })

    test('N4 on phones: delete all read that fails says why', async () => {
        spies.push(
            spyOn(notificationAPI, 'deleteAllRead').mockRejectedValue(new Error('no')),
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [note({})],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 1 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        await screen.findByText('Session finished')
        fireEvent.click(screen.getByRole('button', { name: 'Inbox options' }))
        await act(async () => {
            fireEvent.click(screen.getByRole('menuitem', { name: 'Delete all read' }))
        })
        expect(await screen.findByText('Could not delete the read notifications')).toBeDefined()
    })

    test('M3-B: swipe left deletes, swipe right marks read, a short swipe does nothing', async () => {
        const remove = spyOn(notificationAPI, 'deleteNotification').mockResolvedValue(
            undefined as never
        )
        const read = spyOn(notificationAPI, 'markAsRead').mockResolvedValue({} as never)
        spies.push(
            remove,
            read,
            spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
                notifications: [note({})],
                pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
            } as never),
            spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({ count: 1 } as never)
        )
        useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'inbox' })
        wrap(<MobileMenuSheet {...props} />)
        await screen.findByText('Session finished')
        const swipe = async (dx: number) => {
            const row = screen.getByTestId('inbox-row')
            await act(async () => {
                fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 200, clientY: 10 })
                fireEvent.pointerMove(row, { pointerType: 'touch', clientX: 200 + dx, clientY: 12 })
                fireEvent.pointerUp(row, { pointerType: 'touch', clientX: 200 + dx, clientY: 12 })
                fireEvent.click(row)
            })
        }
        await swipe(30)
        expect(read).toHaveBeenCalledTimes(0)
        expect(remove).toHaveBeenCalledTimes(0)
        await swipe(120)
        expect(read).toHaveBeenCalledTimes(1)
        await swipe(-120)
        expect(remove).toHaveBeenCalledTimes(1)
    })

    test('a message with no link has no Open button', async () => {
        await openNote(note({ title: 'New sign in', link: null }))
        expect(screen.getByText('New sign in')).toBeDefined()
        expect(screen.queryByRole('button', { name: /open|view/i })).toBeNull()
    })

    test('Open labels follow the link', () => {
        expect(openLabelForLink('/pull-requests')).toBe('View pull requests')
        expect(openLabelForLink('/settings/billing')).toBe('Open billing')
        expect(openLabelForLink('/sessions/abc')).toBe('Open session')
        expect(openLabelForLink('https://trydecember.com/docs/changelog')).toBe('Open')
        expect(openLabelForLink('/somewhere')).toBe('Open')
    })
})
