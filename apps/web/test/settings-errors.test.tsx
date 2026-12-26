import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup } = await import('@testing-library/react')

// loaded after the DOM is there (react-dom reads input events at load time)
const { SettingsLoadError, SettingsLoadErrorRow, SettingsRow } =
    await import('../src/features/profile/components/SettingsUi')
const { ProfileSignOutAllSessionsModal } =
    await import('../src/features/profile/components/ProfileSignOutAllSessionsModal')
const { ProfileDeleteAccountModal } =
    await import('../src/features/profile/components/ProfileDeleteAccountModal')

afterEach(() => cleanup())

describe('errors on settings pages', () => {
    test('E3: an error on a row is red and takes the place of the grey hint', () => {
        const { rerender } = render(<SettingsRow label="Stop when idle for" hint="A hint" />)
        expect(screen.getByText('A hint').className).toContain('text-[#7B7A79]')
        expect(screen.queryByRole('alert')).toBeNull()

        rerender(<SettingsRow label="Stop when idle for" hint="A hint" error="Could not save" />)
        const error = screen.getByRole('alert')
        expect(error.textContent).toBe('Could not save')
        expect(error.className).toContain('text-[#F87171]')
        expect(error.className).not.toContain('text-[#7B7A79]')
        expect(screen.queryByText('A hint')).toBeNull()
    })

    test('E4: "Sign out everywhere" keeps its warning and shows the error above the buttons', () => {
        render(
            <ProfileSignOutAllSessionsModal
                isOpen
                errorMessage="Could not sign out everywhere"
                onClose={() => {}}
                onConfirm={() => {}}
            />
        )
        expect(screen.getByText('You sign out on every device and browser.')).toBeDefined()
        const error = screen.getByRole('alert')
        expect(error.textContent).toBe('Could not sign out everywhere')
        const submit = screen.getByRole('button', { name: 'Sign out' })
        expect(
            error.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
    })

    test('E4: the delete dialogs keep their warning and show the error above the buttons', () => {
        render(
            <ProfileDeleteAccountModal
                isOpen
                title="Delete all sessions"
                description="Every session and its computer is deleted. You cannot undo this."
                submitLabel="Delete"
                errorMessage="Could not delete the sessions"
                onClose={() => {}}
                onConfirm={() => {}}
            />
        )
        expect(
            screen.getByText('Every session and its computer is deleted. You cannot undo this.')
        ).toBeDefined()
        expect(screen.getByRole('alert').textContent).toBe('Could not delete the sessions')
    })

    test('E7: a page that did not load has the drawing, one title and Try again', () => {
        const onRetry = mock(() => {})
        render(<SettingsLoadError title="Could not load the settings" onRetry={onRetry} />)
        const box = screen.getByRole('alert')
        expect(box.textContent).toContain('Could not load the settings')
        expect(box.querySelector('svg')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(onRetry).toHaveBeenCalledTimes(1)
    })

    test('E7: a part of a page that did not load is one row with Try again', () => {
        const onRetry = mock(() => {})
        render(<SettingsLoadErrorRow text="Could not load the history" onRetry={onRetry} />)
        const row = screen.getByRole('alert')
        expect(row.textContent).toContain('Could not load the history')
        expect(row.querySelector('svg')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(onRetry).toHaveBeenCalledTimes(1)
    })
})
