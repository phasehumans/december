import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, it } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, waitFor } = await import('@testing-library/react')
const { CliCardTerminal } = await import('../src/features/navigation/components/CliCardTerminal')
const { version } = await import('../../../package.json')

const realMatchMedia = window.matchMedia
const setReducedMotion = (matches: boolean) => {
    window.matchMedia = (() => ({
        matches,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
}
const picture = () => screen.getByRole('img').textContent ?? ''

afterEach(() => {
    cleanup()
    window.matchMedia = realMatchMedia
})

describe('the terminal of the CLI card', () => {
    it('starts on the empty prompt with the version of this release, then types the task', async () => {
        setReducedMotion(false)
        render(<CliCardTerminal />)
        expect(picture()).toContain(`December v${version}`)
        expect(picture()).not.toContain('Worked for')
        await waitFor(() => expect(picture()).toContain('❭ add rate'), { timeout: 3000 })
    })

    it('shows only the finished turn with reduced motion', async () => {
        setReducedMotion(true)
        render(<CliCardTerminal />)
        const first = picture()
        expect(first).toContain('All 42 auth')
        expect(first).toContain('Worked for')
        await new Promise((resolve) => setTimeout(resolve, 900))
        expect(picture()).toBe(first)
    })
})
