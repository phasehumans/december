import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

import { MobileSessionActionsSheet } from '../src/features/preview/components/MobileSessionActionsSheet'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')

const sheet = (props: Partial<React.ComponentProps<typeof MobileSessionActionsSheet>> = {}) =>
    render(
        <MobileSessionActionsSheet
            isOpen
            onClose={() => {}}
            title="Refactor the cart"
            tag={null}
            prLabel={null}
            onOpenPullRequest={() => {}}
            onRename={() => {}}
            onSaveTags={() => {}}
            isSavingTags={false}
            isArchived={false}
            onToggleArchive={() => {}}
            {...props}
        />
    )

// the session sheet on phones: "Create pull request" for a branch a run pushed
describe('session sheet: Create pull request', () => {
    afterEach(() => {
        cleanup()
    })

    test('no row when no branch was pushed', () => {
        sheet()
        expect(screen.queryByText('Create pull request')).toBeNull()
        expect(screen.queryByText('Open pull request')).toBeNull()
    })

    test('a pushed branch shows the row, and a tap asks for the pull request', () => {
        const create = mock(() => {})
        sheet({ onCreatePullRequest: create })
        fireEvent.click(screen.getByText('Create pull request'))
        expect(create).toHaveBeenCalledTimes(1)
    })

    test('while it opens the row waits, and a failure shows the error', () => {
        const create = mock(() => {})
        sheet({
            onCreatePullRequest: create,
            isCreatingPullRequest: true,
            createPullRequestError: 'Connect GitHub to open the pull request.',
        })
        fireEvent.click(screen.getByText('Creating pull request…'))
        expect(create).toHaveBeenCalledTimes(0)
        expect(screen.getByRole('alert').textContent).toBe(
            'Connect GitHub to open the pull request.'
        )
    })

    test('a session with a pull request shows Open pull request instead', () => {
        sheet({ prLabel: '#31', onCreatePullRequest: () => {} })
        expect(screen.getByText('Open pull request')).not.toBeNull()
        expect(screen.queryByText('Create pull request')).toBeNull()
    })
})

// the phone sheet has the rows of the desktop ⋯ menu, in its order
describe('session sheet: the same rows as the desktop menu', () => {
    afterEach(() => {
        cleanup()
    })

    test('new in repo, copy link, pin, rename, tags, insights, feedback, report, stop, archive, delete', () => {
        sheet({
            onTogglePin: () => {},
            onCopyLink: () => {},
            onNewInRepo: () => {},
            onInsights: () => {},
            onFeedback: () => {},
            onReport: () => {},
            onStop: async () => true,
            onDelete: () => {},
        })
        const labels = Array.from(document.querySelectorAll('button'))
            .map((button) => button.textContent?.trim())
            .filter(Boolean)
        const order = [
            'New session in this repository',
            'Copy link',
            'Pin',
            'Rename',
            'Edit tags',
            'Session insights',
            'Give feedback',
            'Report session',
            'Stop session',
            'Archive',
            'Delete',
        ]
        const shown = order.map((label) => labels.indexOf(label))
        expect(shown.every((index) => index >= 0)).toBe(true)
        expect([...shown].sort((a, b) => a - b)).toEqual(shown)
    })

    test('a row closes the sheet and runs its action; no Stop while nothing runs', () => {
        const onClose = mock(() => {})
        const onReport = mock(() => {})
        sheet({ onClose, onReport })
        expect(screen.queryByText('Stop session')).toBeNull()
        fireEvent.click(screen.getByText('Report session'))
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(onReport).toHaveBeenCalledTimes(1)
    })
})
