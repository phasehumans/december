import React from 'react'

import type { TabMode } from '@/features/preview/lib/editorTabs'

import { cn } from '@/shared/lib/utils'

const buttonClass =
    'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium transition-colors outline-none cursor-pointer'

/**
 * the buttons at the tab strip's end: Preview for markdown (FL2-A), Text and Picture for
 * an svg (FL1-A)
 */
export const TabViewSwitch: React.FC<{
    kind: 'markdown' | 'svg'
    mode: TabMode
    onModeChange: (mode: TabMode) => void
}> = ({ kind, mode, onModeChange }) => {
    if (kind === 'markdown') {
        const isOn = mode === 'preview'
        return (
            <button
                type="button"
                aria-pressed={isOn}
                onClick={() => onModeChange(isOn ? 'text' : 'preview')}
                className={cn(
                    buttonClass,
                    isOn
                        ? 'bg-[#262626] text-white'
                        : 'text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04] active:bg-white/[0.04]'
                )}
            >
                Preview
            </button>
        )
    }
    return (
        <div role="group" aria-label="Show as" className="flex items-center gap-0.5">
            {(['text', 'picture'] as const).map((option) => (
                <button
                    key={option}
                    type="button"
                    aria-pressed={mode === option}
                    onClick={() => onModeChange(option)}
                    className={cn(
                        buttonClass,
                        mode === option
                            ? 'bg-[#262626] text-white'
                            : 'text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04] active:bg-white/[0.04]'
                    )}
                >
                    {option === 'text' ? 'Text' : 'Picture'}
                </button>
            ))}
        </div>
    )
}
