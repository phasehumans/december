import React from 'react'

import { SuperCrewPhoneBody } from './SuperCrewPage'

import type { SuperCrewIntro } from '../hooks/useSuperCrewIntro'

import { SheetHeader } from '@/shared/components/ui/BottomSheet'

// the Super Crew level of the phone menu sheet (review VaZGFEsXGr9VccafmxegdM, all picks):
// E1-A a level of the menu sheet, like Settings. H1-A the sheet is tall and the same height on every
// screen (SUPER_CREW_SHEET_CLASS), so nothing jumps on Continue. K1-A ‹ goes one screen back; on the
// first screen (or once joined) it goes back to the menu, and opened from elsewhere it is hidden
// there. Skip on the right while there is a screen to skip. once joined, only Replay intro.

/** the sheet's height while it shows Super Crew: taller than the menu's 85% */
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
}> = ({ intro, onMenu }) => (
    <SheetHeader
        title="Super Crew"
        onBack={intro.canBack || onMenu ? () => superCrewBack(intro, onMenu) : undefined}
        action={
            intro.isReady && intro.canSkip ? (
                <button
                    type="button"
                    onClick={intro.skip}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="-mr-1 h-7 rounded-lg px-1.5 text-[13px] font-medium text-[#8F8E8D] active:text-[#D6D5D4] active:bg-[#262626] outline-none cursor-pointer"
                >
                    Skip
                </button>
            ) : null
        }
    />
)

/**
 * the screens, at one fixed height: the sheet's 92% less its handle, header and bottom gap. the
 * sheet body has side padding of 10px; the picture reaches the sheet's edges
 */
export const SuperCrewSheetBody: React.FC<{ intro: SuperCrewIntro }> = ({ intro }) => (
    <div
        className="-mx-2.5"
        style={{ height: 'calc(92dvh - 58px - max(10px, env(safe-area-inset-bottom)))' }}
    >
        {intro.isReady && <SuperCrewPhoneBody intro={intro} />}
    </div>
)
