import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, cleanup } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { WorkspaceHeader } = await import('../src/features/preview/components/WorkspaceHeader')
const { WorkspaceHeaderViewTabs } =
    await import('../src/features/preview/components/WorkspaceHeaderViewTabs')
const { sessionAPI } = await import('../src/features/sessions/api/session')

type TabId = 'changes' | 'editor' | 'desktop' | 'shell' | 'artifacts' | 'pull_requests'
const TABS: TabId[] = ['changes', 'artifacts', 'desktop', 'editor', 'shell']

afterEach(() => {
    cleanup()
})

// a session screen at 820 or 1024 wide: the chat column and the workspace panel are narrow
describe('the session screen in a narrow window', () => {
    test('a long title can shrink, so the tag and the repo chip after it keep their place', () => {
        const title = 'Move the billing webhooks to a queue so a slow provider cannot block them'
        sessionAPI.getSession = mock(async () => ({ id: 's1', title }) as any)
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <WorkspaceHeader projectId="s1" projectName={title} sessionTag="main" />
                </MemoryRouter>
            </QueryClientProvider>
        )
        const text = screen.getByText(title)
        // the title ends with "…", and the box around it (the tooltip) may get narrower
        expect(text.className).toContain('truncate')
        expect(text.parentElement?.className).toContain('min-w-0')
        // the tag does not shrink
        expect(screen.getByText('main').className).toContain('shrink-0')
    })

    test('the tab list scrolls sideways and its tabs keep their width', () => {
        render(
            <WorkspaceHeaderViewTabs openTabs={TABS} activeTab="changes" setActiveTab={() => {}} />
        )
        const row = screen.getByRole('tab', { name: /Changes/ }).parentElement?.parentElement
        expect(row?.className).toContain('shrink-0')
        const scroller = row?.parentElement
        expect(scroller?.className).toContain('min-w-0')
        expect(scroller?.className).toContain('overflow-x-auto')
        expect(scroller?.className).toContain('no-scrollbar')
    })

    test('the tab that opens comes into view', () => {
        const seen: string[] = []
        const original = HTMLElement.prototype.scrollIntoView
        HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
            seen.push(this.textContent ?? '')
        }
        try {
            const { rerender } = render(
                <WorkspaceHeaderViewTabs
                    openTabs={TABS}
                    activeTab="changes"
                    setActiveTab={() => {}}
                />
            )
            seen.length = 0
            rerender(
                <WorkspaceHeaderViewTabs
                    openTabs={TABS}
                    activeTab="shell"
                    setActiveTab={() => {}}
                />
            )
            expect(seen).toEqual(['Terminal'])
        } finally {
            HTMLElement.prototype.scrollIntoView = original
        }
    })
})
