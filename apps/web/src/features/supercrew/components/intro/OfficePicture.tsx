import React from 'react'

import { OFFICE_H, OFFICE_W, type Role } from '../../office/officeEngine'
import { OfficeCanvas } from '../OfficeCanvas'

// the office keeps its 162:90 shape, so the name tags stay on their people.
// desktop: full width, centred, top and bottom cut by the frame. phones: the room is zoomed to fill
// the picture's height, and slid so the desks (where the crew works) sit in the middle. it never gets
// bigger than a 60 px wide slice of the room across the screen, so the desks and their tags stay in
// view; the planner walks out at the left now and then, and the coffee corner on the right is cut.
// faded at the top and bottom. the dim backdrop
// behind the window pictures sits in the same place, so every screen is the same room at the same size.
const PHONE_MASK = 'linear-gradient(transparent, #000 12%, #000 88%, transparent)'
const FADE_MASK = 'radial-gradient(125% 105% at 50% 38%, #000 58%, transparent 99%)'
/** the slice of the room a phone shows at the most: its middle and its width, in room pixels */
const PHONE_FOCUS_X = 54
const PHONE_MIN_SPAN = 60

/** where the office goes in a phone picture of this size */
export const phoneOfficePlace = (width: number, height: number): React.CSSProperties => {
    const scale = Math.min(height / OFFICE_H, width / PHONE_MIN_SPAN)
    const w = OFFICE_W * scale
    const h = OFFICE_H * scale
    const left = Math.min(0, Math.max(width - w, width / 2 - PHONE_FOCUS_X * scale))
    return { width: w, height: h, left, top: (height - h) / 2 }
}

/** the size of the picture the office is in, kept up to date */
const useBoxSize = (ref: React.RefObject<HTMLDivElement | null>, active: boolean) => {
    const [size, setSize] = React.useState<{ width: number; height: number } | null>(null)
    React.useLayoutEffect(() => {
        const el = ref.current
        if (!active || !el) return
        const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [ref, active])
    return size
}

export const OfficePicture: React.FC<{
    isPhone: boolean
    tagText?: Partial<Record<Role, string>>
    faded?: boolean
}> = ({ isPhone, tagText, faded = false }) => {
    const boxRef = React.useRef<HTMLDivElement | null>(null)
    const size = useBoxSize(boxRef, isPhone)
    if (isPhone) {
        return (
            <div ref={boxRef} className="absolute inset-0 overflow-hidden">
                {size && (
                    // OfficeCanvas makes its own box position: relative, so the wrapper does the placing
                    <div
                        className="absolute"
                        style={{
                            ...phoneOfficePlace(size.width, size.height),
                            WebkitMaskImage: PHONE_MASK,
                            maskImage: PHONE_MASK,
                        }}
                    >
                        <OfficeCanvas tagText={tagText} className="h-full w-full" />
                    </div>
                )}
            </div>
        )
    }
    return (
        <div
            className="absolute left-0 right-0 top-1/2 aspect-[162/90] -translate-y-1/2"
            style={faded ? { WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK } : undefined}
        >
            <OfficeCanvas tagText={tagText} className="h-full w-full" />
        </div>
    )
}

/** the dim office behind the pictures made of windows, so every screen is in the same room */
export const OfficeBackdrop: React.FC<{ isPhone: boolean }> = ({ isPhone }) => {
    const boxRef = React.useRef<HTMLDivElement | null>(null)
    const size = useBoxSize(boxRef, isPhone)
    return (
        <div
            ref={boxRef}
            className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.13]"
        >
            {isPhone ? (
                size && (
                    <div className="absolute" style={phoneOfficePlace(size.width, size.height)}>
                        <OfficeCanvas still className="h-full w-full" />
                    </div>
                )
            ) : (
                <div className="absolute left-0 right-0 top-1/2 aspect-[162/90] -translate-y-1/2">
                    <OfficeCanvas still className="h-full w-full" />
                </div>
            )}
        </div>
    )
}
