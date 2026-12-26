import React from 'react'

import { cn } from '@/shared/lib/utils'

/**
 * A5: one grey mark that slides to the chosen tab or choice in 180 ms, the motion of the
 * workspace tabs (MO8).
 *
 * Put the ref on the row (the row must be `relative` and its buttons `relative` too, so
 * they stay above the mark), `data-mark-on` on the chosen button, and draw
 * `<SlidingMark>` as the first child of the row. Until the first measure `mark` is null:
 * the chosen button then keeps its own grey, so nothing flashes and a page that cannot
 * measure looks as before. The first place is not a slide.
 */

interface MarkBox {
    left: number
    top: number
    width: number
    height: number
}

const sameBox = (a: MarkBox, b: MarkBox) =>
    a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

export const useSlidingMark = (rowRef: React.RefObject<HTMLElement | null>) => {
    const [mark, setMark] = React.useState<MarkBox | null>(null)
    const [canSlide, setCanSlide] = React.useState(false)

    const placeMark = React.useCallback(() => {
        const chosen = rowRef.current?.querySelector<HTMLElement>('[data-mark-on]')
        if (!chosen || chosen.offsetWidth <= 0) {
            setMark(null)
            return
        }
        // offset values: in the row's own pixels, so a page zoom or a scrolled row is right
        const next = {
            left: chosen.offsetLeft,
            top: chosen.offsetTop,
            width: chosen.offsetWidth,
            height: chosen.offsetHeight,
        }
        setMark((prev) => (prev && sameBox(prev, next) ? prev : next))
    }, [rowRef])

    // after each render: the choice, a count or a label can have changed. the same box
    // again changes no state, so this does not loop
    React.useLayoutEffect(() => {
        placeMark()
    })

    // a font that loads or a row that gets another width moves the buttons
    React.useEffect(() => {
        const row = rowRef.current
        if (!row || typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(placeMark)
        observer.observe(row)
        for (const child of Array.from<Element>(row.children)) observer.observe(child)
        return () => observer.disconnect()
    }, [rowRef, placeMark])

    // the first place is not a slide
    const hasMark = mark !== null
    React.useEffect(() => {
        if (!hasMark) {
            setCanSlide(false)
            return undefined
        }
        const frame = window.requestAnimationFrame(() => setCanSlide(true))
        return () => window.cancelAnimationFrame(frame)
    }, [hasMark])

    return { mark, canSlide }
}

/** the mark itself. `className` gives its look: the grey and the corners of the chosen button */
export const SlidingMark: React.FC<{
    mark: MarkBox | null
    canSlide: boolean
    className?: string
}> = ({ mark, canSlide, className }) =>
    mark ? (
        <span
            aria-hidden
            data-testid="sliding-mark"
            className={cn(
                'pointer-events-none absolute',
                canSlide &&
                    'transition-[left,width] duration-[180ms] ease-out motion-reduce:transition-none',
                className
            )}
            style={mark}
        />
    ) : null
