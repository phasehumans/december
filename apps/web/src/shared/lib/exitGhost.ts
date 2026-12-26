import React from 'react'

/**
 * A2, A4: the exit of a dialog, a phone sheet or a toast.
 *
 * React removes the real element at once, so close, Escape, the back button and the focus
 * work as before. A copy of the element that takes no input and that a screen reader does
 * not see stays for the time of its exit animation, then it goes too.
 *
 * The copy plays the animation classes named in `data-exit`, on the element itself or on
 * elements inside it. With no animation to play (the reduced motion rules of index.css set
 * `animation: none`, or the page cannot animate) there is no copy at all.
 */

const EXIT_ATTR = 'data-exit'
/** a copy never stays longer than this, also when an animation does not report its end */
const MAX_EXIT_MS = 400

const FIELDS = 'input, textarea, select'

/** what a person typed is not in the HTML, so the copy takes it from the fields */
const copyFieldValues = (from: HTMLElement, to: HTMLElement) => {
    const before = from.querySelectorAll<HTMLInputElement>(FIELDS)
    const after = to.querySelectorAll<HTMLInputElement>(FIELDS)
    before.forEach((field, index) => {
        const copy = after[index]
        if (!copy) return
        if (field.type === 'checkbox' || field.type === 'radio') copy.checked = field.checked
        else if (field.type !== 'file') copy.value = field.value
    })
}

/**
 * shows a copy of `node` that plays its exit and then removes itself. returns the copy, or
 * null when there is no exit to play. the copy goes where the element was (`parent`), so
 * an element inside a hidden part of the page stays hidden; with no such place, the body
 */
export const playExit = (node: HTMLElement, parent?: Element | null): HTMLElement | null => {
    if (typeof document === 'undefined') return null
    const ghost = node.cloneNode(true) as HTMLElement
    copyFieldValues(node, ghost)

    // not a dialog, an alert or a status for a screen reader, and no target for a pointer
    const named = [ghost, ...Array.from(ghost.querySelectorAll<HTMLElement>('[role], [aria-live]'))]
    for (const element of named) {
        element.removeAttribute('role')
        element.removeAttribute('aria-live')
        element.removeAttribute('aria-modal')
    }
    ghost.setAttribute('aria-hidden', 'true')
    ghost.setAttribute('inert', '')
    ghost.setAttribute('data-exit-ghost', '')
    ghost.style.pointerEvents = 'none'
    // a copy must not load a page or play a video again
    ghost.querySelectorAll('iframe').forEach((frame) => {
        frame.removeAttribute('src')
        frame.removeAttribute('srcdoc')
    })
    ghost.querySelectorAll('[autoplay], [autofocus]').forEach((element) => {
        element.removeAttribute('autoplay')
        element.removeAttribute('autofocus')
    })

    const parts = [
        ...(ghost.hasAttribute(EXIT_ATTR) ? [ghost] : []),
        ...Array.from(ghost.querySelectorAll<HTMLElement>(`[${EXIT_ATTR}]`)),
    ]
    for (const part of parts) {
        // the entry animation goes: two animation classes on one element fight
        for (const name of Array.from(part.classList)) {
            if (name.includes('animate-')) part.classList.remove(name)
        }
        const exit = (part.getAttribute(EXIT_ATTR) ?? '').split(/\s+/).filter(Boolean)
        part.classList.add(...exit)
    }

    const home = parent?.isConnected ? parent : document.body
    home.appendChild(ghost)
    const animations = parts.flatMap((part) =>
        typeof part.getAnimations === 'function' ? part.getAnimations() : []
    )
    if (animations.length === 0) {
        ghost.remove()
        return null
    }
    const remove = () => ghost.remove()
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(remove)
    window.setTimeout(remove, MAX_EXIT_MS)
    return ghost
}

/**
 * put the returned ref on an element that is in the page only while `isShown` is true. when
 * the element leaves the page, its copy plays the exit named in `data-exit`
 */
export const useExitGhost = <T extends HTMLElement = HTMLDivElement>(isShown: boolean) => {
    const ref = React.useRef<T | null>(null)
    React.useLayoutEffect(() => {
        if (!isShown) return undefined
        const node = ref.current
        if (!node) return undefined
        const parent = node.parentElement
        return () => {
            // after React is done: an element that is still in the page did not close (a
            // second run of the effect in development), so it gets no copy
            queueMicrotask(() => {
                if (!node.isConnected) playExit(node, parent)
            })
        }
    }, [isShown])
    return ref
}
