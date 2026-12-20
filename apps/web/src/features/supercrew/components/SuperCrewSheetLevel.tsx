import React from 'react'

import { SuperCrewPhoneBody, segmentsOf } from './SuperCrewPage'

import type { SuperCrewIntro } from '../hooks/useSuperCrewIntro'

import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

// the Super Crew level of the phone menu sheet (review VaZGFEsXGr9VccafmxegdM, round 2
// JR64XAasfwarp8fVHfzCoZ, all picks): E1-A a level of the menu sheet, like Settings. K1-A ‹ goes one
// screen back; on the first screen (or once joined) it goes back to the menu, and opened from
// elsewhere it is hidden there. A1-A the header is one slim row with ‹ and the step bars, no title
// (the heading under the picture says it). P1-A the sheet fits its content: the same height on every
// intro screen, shorter on the joined screen (L1-A), and the height eases between them (Q2-a).

/** the most the sheet may take while it shows Super Crew: taller than the menu's 85% */
export const SUPER_CREW_SHEET_CLASS = 'max-h-[92dvh]'

/** what the sheet's back (‹, back gesture, Esc) does here. true when it was used */
export const superCrewBack = (intro: SuperCrewIntro, toMenu?: () => void): boolean => {
    if (intro.canBack) {
        intro.back()
        return true
    }
    if (toMenu) {
        toMenu()
        return true
    }
    return false
}

export const SuperCrewSheetHeader: React.FC<{
    intro: SuperCrewIntro
    /** back to the menu level. left out when the sheet opened on Super Crew */
    onMenu?: () => void
}> = ({ intro, onMenu }) => {
    const joinedScreen = intro.onLast && intro.joined
    const showBack = intro.canBack || Boolean(onMenu)
    return (
        <div className="relative flex h-[30px] items-center px-3.5">
            {showBack && (
                <button
                    type="button"
                    onClick={() => superCrewBack(intro, onMenu)}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label="Back"
                    className={cn(
                        iconButtonClass,
                        'relative z-[1] -ml-1.5 h-7 w-7 text-[#8F8E8D] outline-none hover:text-[#D6D5D4]'
                    )}
                >
                    <svg
                        viewBox="0 0 24 24"
                        className="h-[18px] w-[18px]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="m15 6-6 6 6 6" />
                    </svg>
                </button>
            )}
            {intro.isReady && !joinedScreen && (
                <div className="absolute inset-0 flex items-center justify-center">
                    {segmentsOf(intro)}
                </div>
            )}
        </div>
    )
}

/**
 * the sheet's body follows its content's height, and eases when that changes (Q2-a: Join waitlist
 * to the short joined screen, Replay intro back). the first height is set without easing
 */
const EaseHeight: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const innerRef = React.useRef<HTMLDivElement | null>(null)
    const [height, setHeight] = React.useState<number | null>(null)
    React.useLayoutEffect(() => {
        const inner = innerRef.current
        if (!inner) return
        const measure = () => setHeight(inner.offsetHeight)
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(inner)
        return () => observer.disconnect()
    }, [])
    return (
        <div
            className={cn(
                'overflow-hidden motion-reduce:transition-none',
                height !== null && 'transition-[height] duration-[250ms] ease-out'
            )}
            style={{ height: height ?? undefined }}
        >
            <div ref={innerRef}>{children}</div>
        </div>
    )
}

/** the screens. the sheet body has side padding of 10px; the picture reaches the sheet's edges */
export const SuperCrewSheetBody: React.FC<{ intro: SuperCrewIntro }> = ({ intro }) => (
    <div className="-mx-2.5">
        {intro.isReady && (
            <EaseHeight>
                <SuperCrewPhoneBody intro={intro} />
            </EaseHeight>
        )}
    </div>
)
