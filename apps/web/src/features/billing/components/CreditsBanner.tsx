import React from 'react'

import creditsAddedWebp from '../../../../assets/credits-added.webp'
import creditsOutWebp from '../../../../assets/credits-out.webp'

const PICTURES = { out: creditsOutWebp, added: creditsAddedWebp }

// Preload both pictures in the browser so they are warm in cache and render instantly
if (typeof window !== 'undefined') {
    for (const src of Object.values(PICTURES)) {
        const preloader = new Image()
        preloader.src = src
    }
}

/** the coin over a credits dialog: it falls apart at $0 and is whole after a payment (IM1-D) */
export const CreditsBanner: React.FC<{
    picture: keyof typeof PICTURES
    alt: string
    /** another picture in place of the coin */
    src?: string
}> = ({ picture, alt, src }) => (
    <div className="w-full h-[180px] relative overflow-hidden bg-white">
        <img
            src={src || PICTURES[picture]}
            alt={alt}
            loading="eager"
            {...({ fetchpriority: 'high' } as any)}
            decoding="sync"
            className={`w-full h-full object-cover object-center absolute inset-0 ${src ? '' : '[image-rendering:pixelated]'}`}
        />
    </div>
)
