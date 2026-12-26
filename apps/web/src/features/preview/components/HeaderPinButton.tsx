import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

// the pin after the session title in the workspace header (P5-A of review
// ASad69PiiDBpXN4highqE2): it shows only when the session is pinned, and a click unpins.
// Pin itself stays in the ⋯ menu.

interface HeaderPinButtonProps {
    onUnpin: () => void
    /** phones: no tooltip, a bigger tap area */
    isPhone?: boolean
}

export const HeaderPinButton: React.FC<HeaderPinButtonProps> = ({ onUnpin, isPhone = false }) => {
    const button = (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation()
                onUnpin()
            }}
            aria-label="Pinned, click to unpin"
            className={cn(
                'flex shrink-0 items-center justify-center rounded-md text-[#8F8E8D] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#4A4A4A]',
                isPhone
                    ? 'h-7 w-7 active:bg-[#252525]'
                    : 'h-6 w-6 hover:bg-[#242323] active:bg-[#242323] hover:text-white'
            )}
        >
            <Icons.Pin className="h-3 w-3" />
        </button>
    )
    if (isPhone) return button
    return (
        <Tooltip content="Pinned · click to unpin" position="bottom">
            {button}
        </Tooltip>
    )
}
