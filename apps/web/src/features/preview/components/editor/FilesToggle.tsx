import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

/** the sidebar icon that hides and shows the Editor's file list, on desktop and phones */
export const FilesToggle: React.FC<{
    shown: boolean
    onToggle: () => void
    isPhone?: boolean
}> = ({ shown, onToggle, isPhone = false }) => {
    const label = shown ? 'Hide files' : 'Show files'
    const button = (
        <button
            type="button"
            aria-label={label}
            aria-expanded={shown}
            onClick={onToggle}
            className={cn(
                'shrink-0 flex items-center justify-center rounded-md text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06] focus-visible:bg-white/[0.06] transition-colors outline-none cursor-pointer',
                isPhone ? 'w-8 h-8' : 'w-6 h-6'
            )}
        >
            <Icons.SidebarToggle className="w-4 h-4" />
        </button>
    )
    if (isPhone) return button
    return (
        <Tooltip content={label} position="bottom" align="start" usePortal>
            {button}
        </Tooltip>
    )
}
