import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, cleanup } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { WorkspaceCoverState, WorkspaceEmptyState } =
    await import('../src/features/preview/components/WorkspaceEmptyState')
const { ListEmptyState, listActionButtonClass } =
    await import('../src/features/sessions/components/ListParts')
const { WaitlistTag } = await import('../src/features/supercrew/components/WaitlistParts')

afterEach(() => {
    cleanup()
})

/** the box under the title that holds the button of an empty state */
const buttonPlace = (title: string) => screen.getByText(title).nextElementSibling

describe('empty states are at one height with or without a button', () => {
    test('an empty list keeps the place of the button when it has none', () => {
        render(<ListEmptyState art="noResults" title="No sessions match" />)
        const place = buttonPlace('No sessions match')
        expect(place?.className).toContain('min-h-7')
        expect(place?.textContent).toBe('')
    })

    test('an empty list with a button puts it in the same place', () => {
        render(
            <ListEmptyState art="noResults" title="No sessions match">
                <button type="button" className={listActionButtonClass}>
                    Clear filters
                </button>
            </ListEmptyState>
        )
        const place = buttonPlace('No sessions match')
        expect(place?.className).toContain('min-h-7')
        expect(place?.textContent).toBe('Clear filters')
        // 28px high: an 18px line, 4px above and under it, and the border
        expect(listActionButtonClass).toContain('leading-[18px]')
        expect(listActionButtonClass).toContain('py-1')
    })

    test('an empty workspace tab keeps the place of the button when it has none', () => {
        render(<WorkspaceEmptyState art="changes" title="No changes yet" />)
        expect(buttonPlace('No changes yet')?.className).toContain('min-h-7')
    })

    test('a cover with a drawing keeps the place; a cover with only a spinner does not', () => {
        render(<WorkspaceCoverState art="paused" title="The computer is paused" />)
        const paused = screen.getByText('The computer is paused').parentElement
        expect(paused?.nextElementSibling?.className).toContain('min-h-7')
        cleanup()
        render(<WorkspaceCoverState title="Starting the computer…" isBusy />)
        const starting = screen.getByText('Starting the computer…').parentElement
        expect(starting?.nextElementSibling).toBeNull()
    })
})

describe('the waitlist tag after Super Crew', () => {
    test('says "Join waitlist", and "Waitlist" where the row is narrow (the sidebar)', () => {
        useAppStore.setState({ isAuthenticated: false })
        render(
            <QueryClientProvider client={new QueryClient()}>
                <WaitlistTag />
                <WaitlistTag label="Waitlist" />
            </QueryClientProvider>
        )
        const tags = screen.getAllByTestId('supercrew-waitlist-tag')
        expect(tags.map((tag) => tag.textContent)).toEqual(['Join waitlist', 'Waitlist'])
    })
})
