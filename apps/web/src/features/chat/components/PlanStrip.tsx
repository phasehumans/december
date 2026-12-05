import React from 'react'

import type { PlanProgress } from '@/features/chat/lib/agentPlan'

import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { cn } from '@/shared/lib/utils'

/**
 * The agent's plan on top of the prompt box while it works: one segment per step (green
 * done, blue current, grey to do), "Plan 1 of 3" and the current step. It shares the box's
 * border: the strip has the round top, the box the round bottom. A click opens the Plan tab.
 */
export const PlanStrip: React.FC<{ progress: PlanProgress }> = ({ progress }) => {
    const currentIndex = progress.current ? progress.items.indexOf(progress.current) : -1
    return (
        <button
            type="button"
            data-plan-strip
            onClick={() => requestWorkspaceTab('plan')}
            className="flex w-full min-w-0 items-center gap-2 rounded-t-[12px] border border-b-0 border-[#313131] bg-[#1A1A1A] px-3 py-[7px] text-left text-[12px] text-[#8E8D8C] font-sans cursor-pointer hover:bg-[#1C1C1C] transition-colors"
        >
            <span aria-hidden="true" className="flex max-w-[40%] shrink-0 gap-[3px]">
                {progress.items.map((item, index) => (
                    <i
                        key={index}
                        className={cn(
                            'h-[3px] w-4 min-w-[4px] shrink rounded-[2px]',
                            item.status === 'done'
                                ? 'bg-[#7FCB9B]'
                                : index === currentIndex
                                  ? 'bg-[#87B2F4]'
                                  : 'bg-[#333333]'
                        )}
                    />
                ))}
            </span>
            <span className="shrink-0 whitespace-nowrap">
                Plan {progress.done} of {progress.total}
            </span>
            {progress.current && (
                <span className="min-w-0 truncate font-medium text-[#D6D5D4]">
                    {progress.current.text}
                </span>
            )}
        </button>
    )
}
