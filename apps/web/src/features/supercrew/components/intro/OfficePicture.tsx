import React from 'react'

import { OfficeCanvas } from '../OfficeCanvas'

import type { Role } from '../../office/officeEngine'

import { cn } from '@/shared/lib/utils'

// the office keeps its 162:90 shape, so the name tags stay on their people.
// desktop: full width, centred, top and bottom cut by the frame. phones: 1.4 times the screen width,
// slid so the crew (the left half of the room) is in view with room for the tags, sitting just
// above the text and faded at the top and bottom.
const PHONE_MASK = 'linear-gradient(transparent, #000 12%, #000 88%, transparent)'
const FADE_MASK = 'radial-gradient(125% 105% at 50% 38%, #000 58%, transparent 99%)'

export const OfficePicture: React.FC<{
    isPhone: boolean
    tagText?: Partial<Record<Role, string>>
    faded?: boolean
}> = ({ isPhone, tagText, faded = false }) => (
    // OfficeCanvas makes its own box position: relative, so the wrapper does the placing
    <div
        className={cn(
            'absolute aspect-[162/90]',
            isPhone ? 'bottom-[3%] left-[-2%] w-[140%]' : 'left-0 right-0 top-1/2 -translate-y-1/2'
        )}
        style={
            isPhone
                ? { WebkitMaskImage: PHONE_MASK, maskImage: PHONE_MASK }
                : faded
                  ? { WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK }
                  : undefined
        }
    >
        <OfficeCanvas tagText={tagText} className="h-full w-full" />
    </div>
)

/** the dim office behind the pictures made of windows, so every screen is in the same room */
export const OfficeBackdrop: React.FC<{ isPhone: boolean }> = ({ isPhone }) => (
    <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.13]">
        <div
            className={cn(
                'absolute aspect-[162/90]',
                isPhone
                    ? 'left-1/2 top-0 h-full -translate-x-1/2'
                    : 'left-0 right-0 top-1/2 -translate-y-1/2'
            )}
        >
            <OfficeCanvas still className="h-full w-full" />
        </div>
    </div>
)
