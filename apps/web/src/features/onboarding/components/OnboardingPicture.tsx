import React from 'react'

import ditherCli from '../../../../assets/onboarding-dither-cli.png'
import ditherWeb from '../../../../assets/onboarding-dither-web.png'

import { cn } from '@/shared/lib/utils'

// The blue dither of the landing page cards (apps/docs DitherPanel.astro, clear={false}, with the
// seeds of the Terminal and Web cards: 4241, 9377). One image pixel is one 2px dot.
// The pattern starts at the top left corner, so a smaller panel only shows less of it.
const DITHERS = { cli: ditherCli, web: ditherWeb }

/** a landing page picture: a window on the blue dither. The window scales to the panel width */
export const OnboardingPicture: React.FC<{
    dither: keyof typeof DITHERS
    className?: string
    children: React.ReactNode
}> = ({ dither, className, children }) => (
    <div className={cn('@container relative overflow-hidden', className)}>
        <img
            src={DITHERS[dither]}
            alt=""
            draggable={false}
            className="absolute left-0 top-0 w-[800px] h-[500px] max-w-none select-none [image-rendering:pixelated]"
        />
        {children}
    </div>
)
