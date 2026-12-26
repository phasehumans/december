import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup } = await import('@testing-library/react')

afterEach(() => {
    cleanup()
})

/** the message of a check that fails; '' when the check does not fail */
const failure = (check: () => void) => {
    try {
        check()
    } catch (error) {
        return (error as Error).message
    }
    return ''
}

// the printer is set in test/short-dom-print.ts (bunfig.toml `[test] preload`)
describe('a DOM node in a failed check', () => {
    test('prints as its opening tag, on one short line', () => {
        render(<input aria-label="Password" type="password" />)
        const message = failure(() => expect(screen.getByLabelText('Password')).toBeNull())
        expect(message).toContain('<input aria-label="Password" type="password">')
        expect(message.length).toBeLessThan(1000)
    })

    test('a toBe between two different nodes fails, with both tags in the message', () => {
        render(
            <div>
                <input aria-label="Email address" />
                <button type="submit">Sign in</button>
            </div>
        )
        const input = screen.getByLabelText('Email address')
        const button = screen.getByRole('button', { name: 'Sign in' })
        const message = failure(() => expect(button).toBe(input))
        expect(message).toContain('<button type="submit">')
        expect(message).toContain('<input aria-label="Email address">')
        expect(message.length).toBeLessThan(1000)
    })

    test('a long tag is cut', () => {
        render(<div data-testid="long" className={'px-2 '.repeat(200)} />)
        const message = failure(() => expect(screen.getByTestId('long')).toBeNull())
        expect(message).toContain('<div data-testid="long" class="px-2 ')
        expect(message.length).toBeLessThan(1000)
    })

    test('text and the document print by their kind', () => {
        render(<p data-testid="line">saved</p>)
        const text = screen.getByTestId('line').firstChild
        expect(failure(() => expect(text).toBeNull())).toContain('#text "saved"')
        const message = failure(() => expect(document).toBeNull())
        expect(message).toContain('#document')
        expect(message.length).toBeLessThan(1000)
    })
})
