import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, act, renderHook } =
    await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { Modal } = await import('../src/shared/components/ui/Modal')
const { tabStops } = await import('../src/shared/lib/useDialogFocus')
const { useSheetDrag, SHEET_CLOSE_DRAG_PX } = await import('../src/shared/lib/useSheetDrag')
const { ConfirmModal } = await import('../src/features/connections/components/ConnectionsUi')
const { SearchModal } = await import('../src/features/navigation/components/SearchModal')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { sessionAPI } = await import('../src/features/sessions/api/session')

// round 2 of the UI polish review: X1 (the focus of a dialog), K1 (Tab in the search) and
// K2 (the search sheet closes with a drag)

const originalInnerWidth = window.innerWidth

const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    ;(document.activeElement ?? document.body).dispatchEvent(event)
    return event
}

afterEach(() => {
    cleanup()
    mock.restore()
    document.body.innerHTML = ''
    Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
    })
})

describe('X1: a dialog takes the focus, keeps Tab inside and gives the focus back', () => {
    /** a page with a button that opens a confirm dialog, and a button behind the dialog */
    const Page: React.FC<{ onConfirm?: () => void }> = ({ onConfirm = () => undefined }) => {
        const [isOpen, setIsOpen] = React.useState(false)
        return (
            <>
                <button type="button" onClick={() => setIsOpen(true)}>
                    Sign out everywhere
                </button>
                <button type="button">Behind</button>
                <ConfirmModal
                    isOpen={isOpen}
                    title="Sign out everywhere"
                    confirmLabel="Sign out"
                    onConfirm={() => {
                        onConfirm()
                        setIsOpen(false)
                    }}
                    onClose={() => setIsOpen(false)}
                />
            </>
        )
    }

    const open = async () => {
        const opener = screen.getByRole('button', { name: 'Sign out everywhere' })
        opener.focus()
        await act(async () => {
            fireEvent.click(opener)
        })
        return opener
    }

    test('the focus starts on the main button, so Enter does what the dialog asks', async () => {
        render(<Page />)
        await open()
        const dialog = screen.getByRole('dialog')
        const main = screen.getByRole('button', { name: 'Sign out' })
        expect(document.activeElement).toBe(main)
        expect(main.getAttribute('type')).toBe('submit')
        expect(dialog.contains(document.activeElement)).toBe(true)
    })

    test('Tab and Shift Tab stay inside the dialog', async () => {
        render(<Page />)
        await open()
        const dialog = screen.getByRole('dialog')
        const stops = tabStops(dialog)
        const first = stops[0]!
        const last = stops[stops.length - 1]!
        expect(last).toBe(screen.getByRole('button', { name: 'Sign out' }))

        // from the last stop Tab goes to the first, not to the page behind
        last.focus()
        expect(press('Tab').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(first)

        // and Shift Tab from the first goes to the last
        expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(last)

        // in the middle the browser moves the focus itself
        const cancel = screen.getByRole('button', { name: 'Cancel' })
        cancel.focus()
        expect(press('Tab').defaultPrevented).toBe(false)

        // a focus that got out (a click on the page) comes back in with Tab
        ;(document.activeElement as HTMLElement).blur()
        expect(press('Tab').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(first)
    })

    test('Escape closes and the focus goes back to the button that opened the dialog', async () => {
        render(<Page />)
        const opener = await open()
        expect(document.activeElement).not.toBe(opener)
        await act(async () => {
            press('Escape')
        })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.activeElement).toBe(opener)
    })

    test('a confirm gives the focus back too', async () => {
        const onConfirm = mock(() => undefined)
        render(<Page onConfirm={onConfirm} />)
        const opener = await open()
        await act(async () => {
            fireEvent.submit(screen.getByRole('button', { name: 'Sign out' }).closest('form')!)
        })
        expect(onConfirm).toHaveBeenCalledTimes(1)
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.activeElement).toBe(opener)
    })

    test('a field with autoFocus keeps the focus', async () => {
        const WithField: React.FC = () => (
            <Modal isOpen onClose={() => undefined} title="Delete all sessions">
                <form>
                    <input aria-label="Type DELETE" autoFocus />
                    <button type="submit">Delete</button>
                </form>
            </Modal>
        )
        render(<WithField />)
        expect(document.activeElement).toBe(screen.getByLabelText('Type DELETE'))
    })

    test('a main button that is off does not take the focus: the first control does', async () => {
        render(
            <Modal isOpen onClose={() => undefined} title="Add secret">
                <form>
                    <input aria-label="Name" />
                    <button type="submit" disabled>
                        Add secret
                    </button>
                </form>
            </Modal>
        )
        expect(document.activeElement).toBe(screen.getByLabelText('Name'))
    })

    test('a dialog with nothing to focus takes the focus itself, not the Close button', async () => {
        render(
            <Modal isOpen onClose={() => undefined} title="Session insights">
                <p>Nothing to press</p>
            </Modal>
        )
        expect(document.activeElement).toBe(screen.getByRole('dialog'))
    })

    test('a second dialog over the first: only the top one holds Tab, and the focus returns in steps', async () => {
        const Two: React.FC = () => {
            const [isSecond, setIsSecond] = React.useState(false)
            return (
                <>
                    <Modal isOpen onClose={() => undefined} title="Edit skill">
                        <button type="button" onClick={() => setIsSecond(true)}>
                            Close the form
                        </button>
                    </Modal>
                    <ConfirmModal
                        isOpen={isSecond}
                        title="Discard changes"
                        confirmLabel="Discard"
                        onConfirm={() => setIsSecond(false)}
                        onClose={() => setIsSecond(false)}
                    />
                </>
            )
        }
        render(<Two />)
        const opener = screen.getByRole('button', { name: 'Close the form' })
        expect(document.activeElement).toBe(opener)
        await act(async () => {
            fireEvent.click(opener)
        })
        const discard = screen.getByRole('button', { name: 'Discard' })
        expect(document.activeElement).toBe(discard)
        // Tab from the last stop of the top dialog stays in the top dialog
        press('Tab')
        const top = screen.getByRole('dialog', { name: 'Discard changes' })
        expect(top.contains(document.activeElement)).toBe(true)

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        })
        expect(screen.queryByRole('dialog', { name: 'Discard changes' })).toBeNull()
        expect(document.activeElement).toBe(opener)
    })
})

describe('the search (K1, K2)', () => {
    beforeEach(() => {
        spyOn(sessionAPI, 'getSessions').mockResolvedValue({ sessions: [], total: 0 } as never)
        spyOn(profileAPI, 'getGithubRepos').mockResolvedValue([] as never)
        spyOn(sessionAPI, 'getSession').mockRejectedValue(new Error('not found'))
        spyOn(sessionAPI, 'getSessionCounts').mockResolvedValue({ merged: 0 } as never)
    })

    const renderSearch = (onClose: () => void = () => undefined) =>
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <MemoryRouter>
                    <SearchModal isOpen onClose={onClose} isAuthenticated />
                </MemoryRouter>
            </QueryClientProvider>
        )

    test('K1: Tab stays in the box and the rows are not Tab stops', async () => {
        renderSearch()
        const input = screen.getByPlaceholderText('Search') as HTMLInputElement
        input.focus()
        const rows = screen.getAllByRole('option')
        expect(rows.length).toBeGreaterThan(0)
        for (const row of rows) expect(row.getAttribute('tabindex')).toBe('-1')

        let event!: KeyboardEvent
        await act(async () => {
            event = press('Tab')
        })
        expect(event.defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(input)

        // a focus that left the box (a click on the list) comes back with Tab
        input.blur()
        await act(async () => {
            press('Tab', { shiftKey: true })
        })
        expect(document.activeElement).toBe(input)
    })

    test('K1: a press on a row does not take the focus out of the box', async () => {
        renderSearch()
        const row = screen.getAllByRole('option')[0]!
        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        row.dispatchEvent(down)
        expect(down.defaultPrevented).toBe(true)
    })

    test('K1: the arrows still move the rows', async () => {
        renderSearch()
        const selected = () =>
            screen
                .getAllByRole('option')
                .findIndex((r) => r.getAttribute('aria-selected') === 'true')
        expect(selected()).toBe(0)
        await act(async () => {
            press('ArrowDown')
        })
        expect(selected()).toBe(1)
    })

    const phone = () =>
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            writable: true,
            value: 390,
        })

    const drag = async (handle: HTMLElement, by: number) => {
        await act(async () => {
            fireEvent.pointerDown(handle, { clientY: 200, pointerId: 1 })
        })
        await act(async () => {
            fireEvent.pointerMove(handle, { clientY: 200 + by, pointerId: 1 })
        })
    }

    test('K2: the phone sheet follows a drag on its handle and closes past the line', async () => {
        phone()
        const onClose = mock(() => undefined)
        renderSearch(onClose)
        const sheet = screen.getByTestId('search-sheet')
        const handle = screen.getByTestId('search-sheet-handle')
        expect(sheet.style.transform).toBe('')

        await drag(handle, 140)
        expect(sheet.style.transform).toBe('translateY(140px)')
        // under the finger the sheet has no transition
        expect(sheet.className).not.toContain('transition-transform')
        await act(async () => {
            fireEvent.pointerUp(handle, { clientY: 340, pointerId: 1 })
        })
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    test('K2: a short drag lets the sheet go back up and does not close it', async () => {
        phone()
        const onClose = mock(() => undefined)
        renderSearch(onClose)
        const sheet = screen.getByTestId('search-sheet')
        const handle = screen.getByTestId('search-sheet-handle')

        await drag(handle, 40)
        expect(sheet.style.transform).toBe('translateY(40px)')
        await act(async () => {
            fireEvent.pointerUp(handle, { clientY: 240, pointerId: 1 })
        })
        expect(onClose).not.toHaveBeenCalled()
        expect(sheet.style.transform).toBe('')
        expect(sheet.className).toContain('transition-transform')

        // a drag up does not move the sheet
        await drag(handle, -60)
        expect(sheet.style.transform).toBe('')
    })

    test('K2: the sheet names its exit, so it slides down as the other sheets do', async () => {
        phone()
        renderSearch()
        const sheet = screen.getByTestId('search-sheet')
        expect(sheet.getAttribute('data-exit')).toBe('animate-sheet-out')
        expect(sheet.previousElementSibling?.getAttribute('data-exit')).toBe(
            'animate-sheet-ground-out'
        )
    })
})

describe('useSheetDrag', () => {
    const pointer = (clientY: number) =>
        ({
            clientY,
            pointerId: 1,
            currentTarget: { setPointerCapture: () => undefined },
        }) as unknown as React.PointerEvent<HTMLElement>

    test('the line is the one of the shared sheet', () => {
        expect(SHEET_CLOSE_DRAG_PX).toBe(90)
    })

    test('a sheet that closed opens at its own place the next time', () => {
        const onClose = mock(() => undefined)
        const hook = renderHook(
            ({ isOpen }: { isOpen: boolean }) => useSheetDrag({ isOpen, onClose }),
            { initialProps: { isOpen: true } }
        )
        act(() => hook.result.current.handleProps.onPointerDown(pointer(100)))
        act(() => hook.result.current.handleProps.onPointerMove(pointer(220)))
        expect(hook.result.current.dragY).toBe(120)
        act(() => hook.result.current.handleProps.onPointerUp())
        expect(onClose).toHaveBeenCalledTimes(1)
        // it stays where the finger left it while it slides out
        expect(hook.result.current.dragY).toBe(120)
        hook.rerender({ isOpen: false })
        expect(hook.result.current.dragY).toBe(0)
        expect(hook.result.current.isDragging).toBe(false)
    })
})
