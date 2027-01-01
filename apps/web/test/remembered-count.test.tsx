import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

import { clearRememberedCounts, useRememberedCount } from '../src/shared/lib/rememberedCount'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { cleanup, render, screen } = await import('@testing-library/react')

const Rows: React.FC<{ count?: number }> = ({ count }) => (
    <p>expected {useRememberedCount('devices', count, 1)}</p>
)

afterEach(() => {
    cleanup()
    clearRememberedCounts()
})

describe('useRememberedCount', () => {
    test('gives the usual number first, then the count of the last load', () => {
        render(<Rows count={3} />)
        // the number does not change while the page is open, so the grey rows stay still
        expect(screen.getByText('expected 1')).toBeDefined()
        cleanup()
        render(<Rows />)
        expect(screen.getByText('expected 3')).toBeDefined()
    })

    test('a load that failed keeps the old count, and a broken value is ignored', () => {
        render(<Rows count={2} />)
        cleanup()
        render(<Rows />)
        cleanup()
        render(<Rows />)
        expect(screen.getByText('expected 2')).toBeDefined()
        cleanup()
        window.localStorage.setItem('december_row_counts', 'not json')
        render(<Rows />)
        expect(screen.getByText('expected 1')).toBeDefined()
    })

    test('sign out clears the counts', () => {
        render(<Rows count={4} />)
        cleanup()
        clearRememberedCounts()
        render(<Rows />)
        expect(screen.getByText('expected 1')).toBeDefined()
    })
})
