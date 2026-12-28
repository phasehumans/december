import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, act } = await import('@testing-library/react')

import { readLandedLevels, useBackToClose } from '../src/shared/lib/useBackToClose'

const Popup: React.FC<{
    isOpen: boolean
    onClose: () => void
    onBack?: () => boolean
    depth?: number
    levels?: string[]
    onReady?: (closeThen: (fn: () => void) => void) => void
}> = ({ isOpen, onClose, onBack, depth, levels, onReady }) => {
    const { closeThen } = useBackToClose({ isOpen, onClose, onBack, depth, levels })
    onReady?.(closeThen)
    return null
}

// history.back fires popstate later; give it a moment
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const pressBack = async () => {
    window.history.back()
    await settle()
}

describe('useBackToClose', () => {
    beforeEach(() => {
        cleanup()
        ;(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
            'http://localhost/start'
        )
        window.history.replaceState({ page: 'start' }, '', '/start')
    })
    afterEach(() => cleanup())

    test('back closes an open popup and stays on the page', async () => {
        const onClose = mock(() => {})
        render(<Popup isOpen onClose={onClose} />)
        expect(window.location.pathname).toBe('/start')

        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.location.pathname).toBe('/start')
    })

    test('a popup the page keeps open after back does not answer the next back', async () => {
        // the page ignores onClose (the popup stays open): its entry is gone, so the next
        // back press belongs to the page under it
        window.history.pushState({ page: 'before' }, '', '/before')
        const onClose = mock(() => {})
        render(<Popup isOpen onClose={onClose} />)

        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.location.pathname).toBe('/start')
    })

    test('back goes up a level first when onBack handles it', async () => {
        const onClose = mock(() => {})
        let levels = 1
        const onBack = () => {
            if (levels === 0) return false
            levels -= 1
            return true
        }
        const { rerender } = render(<Popup isOpen onClose={onClose} onBack={onBack} />)
        rerender(<Popup isOpen onClose={onClose} onBack={onBack} depth={2} />)

        await pressBack()
        expect(onClose).not.toHaveBeenCalled()
        rerender(<Popup isOpen onClose={onClose} onBack={onBack} depth={1} />)
        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.location.pathname).toBe('/start')
    })

    test('back never adds an entry: the next back press would leave the app (B1)', async () => {
        const props = { isOpen: true, onClose: () => {}, onBack: () => true }
        const { rerender } = render(<Popup {...props} />)
        rerender(<Popup {...props} depth={2} />)
        const push = spyOn(History.prototype, 'pushState')
        await pressBack()
        rerender(<Popup {...props} depth={1} />)
        await settle()
        expect(push).not.toHaveBeenCalled()
        push.mockRestore()
    })

    test('the header arrow takes the entry of its level away', async () => {
        const onClose = mock(() => {})
        const { rerender } = render(<Popup isOpen onClose={onClose} depth={1} />)
        rerender(<Popup isOpen onClose={onClose} depth={3} />)
        rerender(<Popup isOpen onClose={onClose} depth={1} />)
        await settle()
        expect(onClose).not.toHaveBeenCalled()
        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.history.state).toEqual({ page: 'start' })
    })

    test('a page opened on top keeps the levels, and back opens the popup on them', async () => {
        const onClose = mock(() => {})
        const levels = ['menu', 'settings']
        const { rerender } = render(<Popup isOpen onClose={onClose} levels={['menu']} />)
        rerender(<Popup isOpen onClose={onClose} levels={levels} depth={2} />)
        window.history.pushState({ page: 'next' }, '', '/next')
        rerender(<Popup isOpen={false} onClose={onClose} levels={levels} depth={2} />)
        await settle()
        expect(window.location.pathname).toBe('/next')

        await pressBack()
        expect(readLandedLevels()).toEqual(levels)
        const length = window.history.length
        rerender(<Popup isOpen onClose={onClose} levels={levels} depth={2} />)
        await settle()
        expect(window.history.length).toBe(length)
        rerender(<Popup isOpen onClose={onClose} onBack={() => true} levels={levels} depth={2} />)
        await pressBack()
        expect(readLandedLevels()).toEqual(['menu'])
        rerender(<Popup isOpen onClose={onClose} levels={['menu']} depth={1} />)
        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(readLandedLevels()).toBeNull()
    })

    test('a popup that opens as another one closes takes over its entry', async () => {
        const onClose = mock(() => {})
        const both = (first: boolean) => (
            <>
                <Popup isOpen={first} onClose={() => {}} />
                <Popup isOpen={!first} onClose={onClose} />
            </>
        )
        const { rerender } = render(both(true))
        rerender(both(false))
        await settle()
        await pressBack()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.history.state).toEqual({ page: 'start' })
    })

    test('with two popups open, back closes only the top one', async () => {
        const closeLower = mock(() => {})
        const closeTop = mock(() => {})
        const { rerender } = render(
            <>
                <Popup isOpen onClose={closeLower} />
                <Popup isOpen={false} onClose={closeTop} />
            </>
        )
        rerender(
            <>
                <Popup isOpen onClose={closeLower} />
                <Popup isOpen onClose={closeTop} />
            </>
        )

        await pressBack()
        expect(closeTop).toHaveBeenCalledTimes(1)
        expect(closeLower).not.toHaveBeenCalled()
    })

    test('closing on its own removes its entry, without closing others', async () => {
        const closeLower = mock(() => {})
        const { rerender } = render(
            <>
                <Popup isOpen onClose={closeLower} />
                <Popup isOpen={false} onClose={() => {}} />
            </>
        )
        rerender(
            <>
                <Popup isOpen onClose={closeLower} />
                <Popup isOpen onClose={() => {}} />
            </>
        )
        // the top popup closes from its own button
        rerender(
            <>
                <Popup isOpen onClose={closeLower} />
                <Popup isOpen={false} onClose={() => {}} />
            </>
        )
        await settle()
        expect(closeLower).not.toHaveBeenCalled()

        // the next back press belongs to the lower popup
        await pressBack()
        expect(closeLower).toHaveBeenCalledTimes(1)
        expect(window.location.pathname).toBe('/start')
    })

    test('a page opened while closing is not undone', async () => {
        const { rerender } = render(<Popup isOpen onClose={() => {}} />)
        // a button closes the popup and opens another page in the same click
        window.history.pushState({ page: 'next' }, '', '/next')
        rerender(<Popup isOpen={false} onClose={() => {}} />)
        await settle()
        expect(window.location.pathname).toBe('/next')
    })

    test('closeThen runs after the entry is gone, so its navigation stays', async () => {
        const onClose = mock(() => {})
        let closeThen: (fn: () => void) => void = () => {}
        render(<Popup isOpen onClose={onClose} onReady={(fn) => (closeThen = fn)} />)

        closeThen(() => window.history.pushState({ page: 'next' }, '', '/next'))
        await settle()
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(window.location.pathname).toBe('/next')
    })
})
