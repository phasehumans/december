import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom
const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')
const { SessionPrTooltip } = await import('../src/features/sessions/components/SessionPrTooltip')

import type { BackendSession } from '../src/features/sessions/api/session'

const now = new Date().toISOString()
const session = (over: Partial<BackendSession>): BackendSession =>
    ({
        id: 's1',
        title: 'Add dark mode toggle',
        isArchived: false,
        createdAt: now,
        updatedAt: now,
        prNumber: 42,
        prState: 'open',
        prTitle: 'Add dark mode toggle',
        prBranch: 'december/dark-mode',
        ...over,
    }) as BackendSession

/** a rect that answers getBoundingClientRect */
const rect = (left: number, width: number) =>
    ({ left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0 }) as DOMRect

describe('review M3: the pull request chip of a session row', () => {
    afterEach(() => cleanup())

    test('a GitLab session names GitLab on the chip and on the card button', () => {
        render(
            <SessionPrTooltip
                session={session({
                    gitProvider: 'GITLAB',
                    prUrl: 'https://gitlab.com/acme/web/-/merge_requests/42',
                })}
            />
        )
        const chip = screen.getByRole('button', { name: 'Open pull request 42 on GitLab' })
        fireEvent.mouseEnter(chip.parentElement!)
        const open = screen.getByRole('button', { name: 'Open on GitLab' })
        expect(open.getAttribute('title')).toBe('Open on GitLab')
        expect(open.querySelector('svg.lucide-gitlab')).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Open on GitHub' })).toBeNull()
    })

    test('a GitHub session keeps the GitHub words', () => {
        render(
            <SessionPrTooltip session={session({ prUrl: 'https://github.com/acme/web/pull/42' })} />
        )
        const chip = screen.getByRole('button', { name: 'Open pull request 42 on GitHub' })
        fireEvent.mouseEnter(chip.parentElement!)
        expect(screen.getByRole('button', { name: 'Open on GitHub' })).not.toBeNull()
    })

    test('a card that would run out of the screen on the right opens to the left', () => {
        const real = Element.prototype.getBoundingClientRect
        // the page is 1240 wide; the card would start at 1100 and is 290 wide
        Element.prototype.getBoundingClientRect = function (this: Element) {
            if (this === document.body) return rect(0, 1240)
            if (this.getAttribute('data-testid') === 'session-pr-card') return rect(1100, 290)
            return rect(0, 0)
        }
        try {
            render(
                <SessionPrTooltip
                    session={session({ prUrl: 'https://github.com/acme/web/pull/42' })}
                />
            )
            const chip = screen.getByRole('button', { name: 'Open pull request 42 on GitHub' })
            fireEvent.mouseEnter(chip.parentElement!)
            const card = screen.getByTestId('session-pr-card')
            expect(card.className).toContain('right-0')
            expect(card.className).not.toContain('left-0')
        } finally {
            Element.prototype.getBoundingClientRect = real
        }
    })

    test('a card with room on the right opens to the right', () => {
        const real = Element.prototype.getBoundingClientRect
        Element.prototype.getBoundingClientRect = function (this: Element) {
            if (this === document.body) return rect(0, 1920)
            if (this.getAttribute('data-testid') === 'session-pr-card') return rect(1100, 290)
            return rect(0, 0)
        }
        try {
            render(
                <SessionPrTooltip
                    session={session({ prUrl: 'https://github.com/acme/web/pull/42' })}
                />
            )
            const chip = screen.getByRole('button', { name: 'Open pull request 42 on GitHub' })
            fireEvent.mouseEnter(chip.parentElement!)
            expect(screen.getByTestId('session-pr-card').className).toContain('left-0')
        } finally {
            Element.prototype.getBoundingClientRect = real
        }
    })
})
