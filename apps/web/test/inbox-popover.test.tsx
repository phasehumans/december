import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, act } = await import('@testing-library/react')

// loaded after the DOM is there (see reference: react-dom reads input events at load time)
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { NotificationsPopover } =
    await import('../src/features/navigation/components/NotificationsPopover')
const { notificationAPI } = await import('../src/features/notification/api/notification')

const item = (patch: Record<string, unknown>) => ({
    id: 'n1',
    userId: 'u1',
    title: 'Fix login',
    message: 'Finished',
    isRead: false,
    type: 'SUCCESS',
    category: 'GENERAL',
    link: '/sessions/s1',
    createdAt: new Date().toISOString(),
    ...patch,
})

let path = ''
const Where = () => {
    path = useLocation().pathname
    return null
}

const Harness: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const anchorRef = React.useRef<HTMLButtonElement | null>(null)
    const [ready, setReady] = React.useState(false)
    React.useEffect(() => setReady(true), [])
    return (
        <>
            <button ref={anchorRef} type="button">
                bell
            </button>
            {ready && <NotificationsPopover isOpen anchorRef={anchorRef} onClose={onClose} />}
            <Where />
        </>
    )
}

const spies: { mockRestore: () => void }[] = []

const show = async (notifications: unknown[]) => {
    spies.push(
        spyOn(notificationAPI, 'getNotifications').mockResolvedValue({
            notifications,
            pagination: { total: notifications.length, page: 1, limit: 20, totalPages: 1 },
        } as never),
        spyOn(notificationAPI, 'getUnreadCount').mockResolvedValue({
            count: 2,
            mentions: 1,
            questions: 1,
        } as never)
    )
    let closed = 0
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/']}>
                <Harness onClose={() => (closed += 1)} />
            </MemoryRouter>
        </QueryClientProvider>
    )
    return { closed: () => closed }
}

describe('inbox popover', () => {
    beforeEach(() => {
        cleanup()
        path = ''
    })
    afterEach(() => {
        cleanup()
        spies.splice(0).forEach((s) => s.mockRestore())
    })

    test('D3-B: a row with a link opens it and marks it read', async () => {
        const read = spyOn(notificationAPI, 'markAsRead').mockResolvedValue({} as never)
        spies.push(read)
        const state = await show([item({})])
        const title = await screen.findByText('Fix login')
        await act(async () => {
            fireEvent.click(title)
        })
        expect(read.mock.calls[0][0]).toBe('n1')
        expect(path).toBe('/sessions/s1')
        expect(state.closed()).toBe(1)
    })

    test('S8-B: a row with no link opens the detail view with back and delete only', async () => {
        spies.push(spyOn(notificationAPI, 'markAsRead').mockResolvedValue({} as never))
        const remove = spyOn(notificationAPI, 'deleteNotification').mockResolvedValue({} as never)
        spies.push(remove)
        await show([item({ title: 'New sign-in: Chrome on Mac', link: null, type: 'WARNING' })])
        const title = await screen.findByText('New sign-in: Chrome on Mac')
        await act(async () => {
            fireEvent.click(title)
        })
        expect(screen.getByRole('button', { name: 'Back' })).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Mark unread' })).toBeNull()
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Delete notification' }))
        })
        expect(remove.mock.calls[0][0]).toBe('n1')
        expect(path).toBe('/')
    })

    test('S1-S7: no icons, buttons, day labels or mentions count; the × deletes', async () => {
        const remove = spyOn(notificationAPI, 'deleteNotification').mockResolvedValue({} as never)
        spies.push(remove)
        await show([
            item({
                id: 'q1',
                title: 'Fix login',
                message: 'Asks: Keep the old cookie name?',
                type: 'WARNING',
            }),
            item({ id: 'r1', title: '#479 merged', isRead: true, link: '/pull-requests' }),
        ])
        expect(await screen.findByText('Asks: Keep the old cookie name?')).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
        expect(screen.queryByText('Today')).toBeNull()
        expect(screen.getByRole('button', { name: 'Mentions' })).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull()
        expect(document.querySelectorAll('[data-testid="inbox-row"] svg')).toHaveLength(2)
        await act(async () => {
            fireEvent.click(screen.getAllByRole('button', { name: 'Delete notification' })[1])
        })
        expect(remove.mock.calls[0][0]).toBe('r1')
        // the × did not open its link
        expect(path).toBe('/')
    })

    test('S6-B: mark all read sits in the ⋯ menu', async () => {
        const all = spyOn(notificationAPI, 'markAllAsRead').mockResolvedValue({} as never)
        spies.push(all)
        await show([item({})])
        await screen.findByText('Fix login')
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'More options' }))
        })
        expect(screen.getByRole('menuitem', { name: 'Delete all read' })).toBeDefined()
        expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeDefined()
        await act(async () => {
            fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }))
        })
        expect(all).toHaveBeenCalled()
        expect(screen.queryByRole('menu')).toBeNull()
    })
})
