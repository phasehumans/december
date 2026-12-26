import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, act } = await import('@testing-library/react')
const { playExit } = await import('../src/shared/lib/exitGhost')
const { Modal } = await import('../src/shared/components/ui/Modal')
const { BottomSheet } = await import('../src/shared/components/ui/BottomSheet')
const { SlidingMark, useSlidingMark } = await import('../src/shared/components/ui/SlidingMark')
const { ListSwitch } = await import('../src/features/sessions/components/ListParts')

// A2, A4, A5 of the UI polish review: the exit of dialogs, sheets and toasts, and the
// sliding mark of tabs and small switches

/** an animation that ends when the test says so, like a CSS animation of a real browser */
const fakeAnimation = () => {
    let finish: () => void = () => undefined
    const finished = new Promise<void>((resolve) => {
        finish = resolve
    })
    return { animation: { finished } as unknown as Animation, finish }
}

/** makes every element with one of `classNames` report a running animation */
const animateClasses = (classNames: string[]) => {
    const running: { finish: () => void }[] = []
    const proto = HTMLElement.prototype as unknown as {
        getAnimations?: (this: HTMLElement) => Animation[]
    }
    const before = proto.getAnimations
    proto.getAnimations = function () {
        if (!classNames.some((name) => this.classList.contains(name))) return []
        const fake = fakeAnimation()
        running.push(fake)
        return [fake.animation]
    }
    return {
        finishAll: async () => {
            running.forEach((fake) => fake.finish())
            await new Promise((resolve) => setTimeout(resolve, 0))
        },
        restore: () => {
            proto.getAnimations = before
        },
    }
}

const ghosts = () => Array.from(document.querySelectorAll<HTMLElement>('[data-exit-ghost]'))

afterEach(() => {
    cleanup()
    ghosts().forEach((ghost) => ghost.remove())
})

describe('playExit', () => {
    const toast = () => {
        const node = document.createElement('div')
        node.setAttribute('role', 'status')
        node.setAttribute('data-exit', 'animate-toast-out')
        node.className = 'fixed animate-toast-in'
        node.innerHTML = '<input value="old" /><span role="alert">Saved</span>'
        return node
    }

    test('with no animation to play there is no copy (reduced motion, or no support)', () => {
        const fake = animateClasses([])
        expect(playExit(toast())).toBeNull()
        expect(ghosts()).toHaveLength(0)
        fake.restore()
    })

    test('the copy plays the exit class, takes no input and is not read out', async () => {
        const fake = animateClasses(['animate-toast-out'])
        const node = toast()
        node.querySelector('input')!.value = 'typed'
        const ghost = playExit(node)!
        expect(ghost).not.toBeNull()
        expect(ghost.isConnected).toBe(true)
        expect(ghost.classList.contains('animate-toast-out')).toBe(true)
        // the entry animation is gone: two animations on one element fight
        expect(ghost.classList.contains('animate-toast-in')).toBe(false)
        expect(ghost.classList.contains('fixed')).toBe(true)
        expect(ghost.hasAttribute('inert')).toBe(true)
        expect(ghost.getAttribute('aria-hidden')).toBe('true')
        expect(ghost.style.pointerEvents).toBe('none')
        expect(ghost.hasAttribute('role')).toBe(false)
        expect(ghost.querySelector('[role]')).toBeNull()
        // what the person typed stays in the copy
        expect(ghost.querySelector('input')!.value).toBe('typed')

        await fake.finishAll()
        expect(ghost.isConnected).toBe(false)
        fake.restore()
    })

    test('the copy goes where the element was, so a hidden part of the page stays hidden', () => {
        const fake = animateClasses(['animate-toast-out'])
        const hiddenPart = document.createElement('div')
        document.body.appendChild(hiddenPart)
        const ghost = playExit(toast(), hiddenPart)!
        expect(ghost.parentElement).toBe(hiddenPart)
        hiddenPart.remove()
        fake.restore()
    })
})

describe('Modal exit (A2)', () => {
    const Dialog: React.FC<{ isOpen: boolean; onClose?: () => void }> = ({
        isOpen,
        onClose = () => undefined,
    }) => (
        <Modal isOpen={isOpen} onClose={onClose} title="Delete this session?">
            <button type="button">Delete</button>
        </Modal>
    )

    test('the ground is 50% and fades in, the dialog names its exit', () => {
        render(<Dialog isOpen />)
        const dialog = screen.getByRole('dialog')
        expect(dialog.getAttribute('data-exit')).toBe('animate-popover-out')
        const ground = dialog.previousElementSibling as HTMLElement
        expect(ground.className).toContain('bg-black/50')
        expect(ground.className).toContain('animate-ground-in')
        expect(ground.getAttribute('data-exit')).toBe('animate-ground-out')
    })

    test('close removes the dialog at once; only a copy that takes no input fades out', async () => {
        const fake = animateClasses(['animate-popover-out', 'animate-ground-out'])
        const view = render(<Dialog isOpen />)
        expect(screen.getByRole('dialog')).toBeTruthy()

        await act(async () => {
            view.rerender(<Dialog isOpen={false} />)
        })
        // the real dialog is gone in the same step as before the exit was added
        expect(screen.queryByRole('dialog')).toBeNull()
        const [ghost] = ghosts()
        expect(ghost).toBeTruthy()
        expect(ghost!.hasAttribute('inert')).toBe(true)
        expect(ghost!.textContent).toContain('Delete this session?')
        expect(ghost!.querySelector('.animate-popover-out')).toBeTruthy()
        expect(ghost!.querySelector('.animate-ground-out')).toBeTruthy()
        expect(ghost!.querySelector('.animate-popover-in')).toBeNull()

        await fake.finishAll()
        expect(ghosts()).toHaveLength(0)
        fake.restore()
    })

    test('a dialog that its parent unmounts also gets the exit', async () => {
        const fake = animateClasses(['animate-popover-out', 'animate-ground-out'])
        const view = render(<Dialog isOpen />)
        await act(async () => {
            view.unmount()
        })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(ghosts()).toHaveLength(1)
        await fake.finishAll()
        expect(ghosts()).toHaveLength(0)
        fake.restore()
    })

    test('Escape still closes with the exit in place', () => {
        let closed = 0
        render(<Dialog isOpen onClose={() => (closed += 1)} />)
        fireEvent.keyDown(window, { key: 'Escape' })
        expect(closed).toBe(1)
    })

    test('with no animation (reduced motion) nothing stays after close', async () => {
        const view = render(<Dialog isOpen />)
        await act(async () => {
            view.rerender(<Dialog isOpen={false} />)
        })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(ghosts()).toHaveLength(0)
        expect(document.body.textContent).not.toContain('Delete this session?')
    })
})

describe('BottomSheet exit (A2)', () => {
    const Sheet: React.FC<{ isOpen: boolean; onClose?: () => void }> = ({
        isOpen,
        onClose = () => undefined,
    }) => (
        <BottomSheet isOpen={isOpen} onClose={onClose} ariaLabel="Session" header={<b>Session</b>}>
            <button type="button">Archive</button>
        </BottomSheet>
    )

    test('the sheet slides down and its ground fades out, as two copies', async () => {
        const fake = animateClasses(['animate-sheet-out', 'animate-sheet-ground-out'])
        const view = render(<Sheet isOpen />)
        const sheet = screen.getByRole('dialog')
        expect(sheet.getAttribute('data-exit')).toBe('animate-sheet-out')
        const ground = sheet.previousElementSibling as HTMLElement
        expect(ground.className).toContain('bg-black/55')
        expect(ground.className).toContain('animate-ground-in')

        await act(async () => {
            view.rerender(<Sheet isOpen={false} />)
        })
        expect(screen.queryByRole('dialog')).toBeNull()
        const classes = ghosts().map((ghost) => ghost.className)
        expect(classes).toHaveLength(2)
        expect(classes.some((name) => name.includes('animate-sheet-out'))).toBe(true)
        expect(classes.some((name) => name.includes('animate-sheet-ground-out'))).toBe(true)
        expect(classes.some((name) => name.includes('animate-sheet-in'))).toBe(false)

        await fake.finishAll()
        expect(ghosts()).toHaveLength(0)
        fake.restore()
    })

    test('a sheet let go past the line closes from the place of the finger', async () => {
        const fake = animateClasses(['animate-sheet-out', 'animate-sheet-ground-out'])
        const Host: React.FC = () => {
            const [isOpen, setIsOpen] = React.useState(true)
            return <Sheet isOpen={isOpen} onClose={() => setIsOpen(false)} />
        }
        render(<Host />)
        const sheet = screen.getByRole('dialog')
        const handle = sheet.firstElementChild as HTMLElement
        handle.setPointerCapture = () => undefined
        fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
        fireEvent.pointerMove(handle, { clientY: 260, pointerId: 1 })
        expect(sheet.style.transform).toBe('translateY(160px)')
        await act(async () => {
            fireEvent.pointerUp(handle, { clientY: 260, pointerId: 1 })
        })
        expect(screen.queryByRole('dialog')).toBeNull()
        const slid = ghosts().find((ghost) => ghost.className.includes('animate-sheet-out'))
        // not back at the top first: the copy starts where the sheet was let go
        expect(slid!.style.transform).toBe('translateY(160px)')
        await fake.finishAll()
        fake.restore()
    })

    test('a short drag puts the sheet back and keeps it open', () => {
        let closed = 0
        render(<Sheet isOpen onClose={() => (closed += 1)} />)
        const sheet = screen.getByRole('dialog')
        const handle = sheet.firstElementChild as HTMLElement
        handle.setPointerCapture = () => undefined
        fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
        fireEvent.pointerMove(handle, { clientY: 140, pointerId: 1 })
        fireEvent.pointerUp(handle, { clientY: 140, pointerId: 1 })
        expect(closed).toBe(0)
        expect(screen.getByRole('dialog').style.transform).toBe('')
    })
})

describe('sliding mark (A5)', () => {
    /** happy-dom has no layout: give the buttons a size and a place */
    const layOut = (row: HTMLElement) => {
        Array.from(row.querySelectorAll('button')).forEach((button, index) => {
            Object.defineProperty(button, 'offsetWidth', { configurable: true, value: 60 })
            Object.defineProperty(button, 'offsetHeight', { configurable: true, value: 26 })
            Object.defineProperty(button, 'offsetLeft', {
                configurable: true,
                value: 2 + index * 64,
            })
            Object.defineProperty(button, 'offsetTop', { configurable: true, value: 2 })
        })
    }

    const Tabs: React.FC<{ chosen: string }> = ({ chosen }) => {
        const rowRef = React.useRef<HTMLDivElement | null>(null)
        const mark = useSlidingMark(rowRef)
        return (
            <div
                ref={(row) => {
                    rowRef.current = row
                    if (row) layOut(row)
                }}
                className="relative"
            >
                <SlidingMark {...mark} className="bg-[#262626]" />
                {['a', 'b', 'c'].map((id) => (
                    <button key={id} type="button" data-mark-on={chosen === id ? '' : undefined}>
                        {id}
                    </button>
                ))}
            </div>
        )
    }

    test('the mark sits on the chosen button and moves with the choice', async () => {
        const view = render(<Tabs chosen="a" />)
        const mark = () => screen.getByTestId('sliding-mark')
        expect(mark().style.left).toBe('2px')
        expect(mark().style.width).toBe('60px')
        expect(mark().style.top).toBe('2px')
        expect(mark().style.height).toBe('26px')
        // the first place is not a slide
        expect(mark().className).not.toContain('transition-[left,width]')

        await act(async () => {
            await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
        })
        view.rerender(<Tabs chosen="c" />)
        expect(mark().style.left).toBe('130px')
        expect(mark().className).toContain('transition-[left,width]')
        expect(mark().className).toContain('duration-[180ms]')
        expect(mark().className).toContain('motion-reduce:transition-none')
    })

    test('with no measure the chosen side of a switch keeps its own grey', () => {
        render(<ListSwitch onLabel="Running" isOn={false} onChange={() => undefined} />)
        expect(screen.queryByTestId('sliding-mark')).toBeNull()
        const all = screen.getByRole('button', { name: 'All' })
        expect(all.className).toContain('bg-[#282828]')
        expect(all.hasAttribute('data-mark-on')).toBe(true)
        expect(screen.getByRole('button', { name: /Running/ }).hasAttribute('data-mark-on')).toBe(
            false
        )
    })
})
