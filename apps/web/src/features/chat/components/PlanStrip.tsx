import React from 'react'

import { PlanChecklist } from './PlanChecklist'

import type { PlanProgress } from '@/features/chat/lib/agentPlan'

import { cn } from '@/shared/lib/utils'

/**
 * The agent's plan on top of the prompt box while it works: one segment per step (grey done,
 * white current, dark to do: the checklist's colours, PU3-B review CaB4w3o48ULcjs1vjC6vMb), "Plan 1 of 3" and the current step. It shares the box's
 * look of the strip under the Home box, and its bottom edge tucks behind the box. A click opens the steps
 * above the row, a second click closes them.
 */
export const PlanStrip: React.FC<{
    progress: PlanProgress
    /** R1-A: a plan no run works on yet (a free plan): "Plan 4 steps", no step marked */
    ready?: boolean
}> = ({ progress, ready = false }) => {
    const [open, setOpen] = React.useState(false)
    const shown = ready ? { ...progress, current: null } : progress
    const currentIndex = shown.current ? shown.items.indexOf(shown.current) : -1
    return (
        <div
            data-plan-strip
            className="-mb-[18px] rounded-t-[17px] border border-[#262626] bg-[#171717] font-sans"
        >
            {open && (
                <PlanChecklist
                    progress={shown}
                    live={!ready}
                    // review C8: the fade of an opened step row (0 to 1 in 200 ms). No fold
                    className="max-h-[40vh] overflow-y-auto chat-scrollbar px-5 pt-2.5 pb-1 animate-[chatRowIn_200ms_ease-out_both] motion-reduce:animate-none"
                />
            )}
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                className="flex w-full min-w-0 items-center gap-2 rounded-t-[17px] px-5 pt-[5px] pb-[23px] text-left text-[12px] leading-4 font-medium text-[#7B7A79] cursor-pointer hover:bg-[#1A1A1A] active:bg-[#1A1A1A] transition-colors"
            >
                <span aria-hidden="true" className="flex max-w-[40%] shrink-0 gap-[3px]">
                    {progress.items.map((item, index) => (
                        <i
                            key={index}
                            className={cn(
                                'h-[3px] w-4 min-w-[4px] shrink rounded-[2px]',
                                item.status === 'done'
                                    ? 'bg-[#8E8D8C]'
                                    : index === currentIndex
                                      ? 'bg-[#EDEDEF]'
                                      : 'bg-[#333333]'
                            )}
                        />
                    ))}
                </span>
                <span className="shrink-0 whitespace-nowrap">
                    {ready ? 'Plan' : `Plan ${progress.done} of ${progress.total}`}
                </span>
                {ready ? (
                    <span className="min-w-0 truncate font-medium text-[#D6D5D4]">
                        {progress.total} steps
                    </span>
                ) : (
                    progress.current && (
                        <span className="min-w-0 truncate font-medium text-[#D6D5D4]">
                            {progress.current.text}
                        </span>
                    )
                )}
            </button>
        </div>
    )
}
