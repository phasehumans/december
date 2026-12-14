import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach } from 'bun:test'
import React from 'react'

import { SessionListSkeleton } from '../src/features/sessions/components/SessionListSkeleton'
import { SessionListView } from '../src/features/sessions/components/SessionListView'
import { DEFAULT_SESSIONS_VIEW } from '../src/features/sessions/lib/sessionsView'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup } = await import('@testing-library/react')

afterEach(() => {
    cleanup()
})

describe('SessionListSkeleton UI', () => {
    test('renders shimmering two-line rows, the same shape as the session rows', () => {
        const { container } = render(<SessionListSkeleton />)

        // one layout for desktop and phones, like the real rows
        const rows = container.querySelectorAll('[data-skeleton-row]')
        expect(rows.length).toBe(7)

        // blocks stay still (no shimmer), on the faint surface
        const skeletons = container.querySelectorAll('.relative.overflow-hidden')
        expect(skeletons.length).toBeGreaterThan(20)
        expect(skeletons[0].className).not.toContain('animate-[shimmer')
        expect(skeletons[0].className).toContain('bg-white/[0.04]')
    })

    test('SessionListView renders SessionListSkeleton when isInitialLoading is true', () => {
        const { container } = render(
            <SessionListView
                projects={[]}
                onOpenProject={() => {}}
                isInitialLoading={true}
                errorMessage={null}
                actionError={null}
                menuOpenId={null}
                onToggleMenu={() => {}}
                onCloseMenu={() => {}}
                onToggleArchiveFromMenu={() => {}}
                onOpenRename={() => {}}
                onOpenDelete={() => {}}
                onOpenTags={() => {}}
                searchQuery=""
                onSearchChange={() => {}}
                view={DEFAULT_SESSIONS_VIEW}
                onViewChange={() => {}}
                hasUnfilteredProjects={false}
            />
        )

        expect(container.querySelectorAll('[data-skeleton-row]').length).toBe(7)
    })
})
