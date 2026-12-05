import React from 'react'

import type { PlanItem } from '@/features/chat/lib/agentPlan'

import { useAppStore } from '@/app/store'
import { latestPlan, planProgress } from '@/features/chat/lib/agentPlan'
import { cn } from '@/shared/lib/utils'

/** the round mark of one step: filled with a check when done, a white ring when current */
const StepMark: React.FC<{ state: 'done' | 'current' | 'pending' }> = ({ state }) => (
    <span
        aria-hidden="true"
        className={cn(
            'w-[13px] h-[13px] rounded-full shrink-0 flex items-center justify-center border-[1.5px]',
            state === 'done' && 'bg-[#3A3A3D] border-[#3A3A3D]',
            state === 'current' && 'border-[#EDEDEF]',
            state === 'pending' && 'border-[#4A4A4D]'
        )}
    >
        {state === 'done' && (
            <svg viewBox="0 0 8 8" className="w-[7px] h-[7px]" fill="none">
                <path
                    d="M1.2 4.2l1.8 1.7L6.8 2"
                    stroke="#D6D5D4"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        )}
    </span>
)

/**
 * The Plan tab: the checklist the agent keeps with its update_plan tool (the last call in
 * the session's messages). "No plan yet" when it never made one.
 */
export const PlanChecklistPanel: React.FC = () => {
    const messages = useAppStore((state) => state.messages)
    const progress = React.useMemo(() => planProgress(latestPlan(messages)), [messages])

    if (!progress) {
        return (
            <div className="flex flex-1 w-full h-full items-center justify-center bg-[#141414] p-6">
                <p className="text-[13px] text-[#8E8D8C]">No plan yet</p>
            </div>
        )
    }

    const stateOf = (item: PlanItem): 'done' | 'current' | 'pending' => {
        if (item.status === 'done') return 'done'
        return item === progress.current ? 'current' : 'pending'
    }

    return (
        <div className="flex-1 w-full h-full overflow-y-auto chat-scrollbar bg-[#141414] font-sans">
            <div className="w-full max-w-[560px] mx-auto px-6 py-7 flex flex-col gap-2">
                <div className="flex items-center text-[14px] mb-1">
                    <h2 className="font-semibold text-[#EDEDEF]">Plan</h2>
                    <span className="flex-1" />
                    <span className="text-[#8E8D8C]">
                        {progress.done} of {progress.total}
                    </span>
                </div>
                <ol className="flex flex-col gap-2">
                    {progress.items.map((item, index) => {
                        const state = stateOf(item)
                        return (
                            <li
                                key={`${index}-${item.text}`}
                                data-state={state}
                                className={cn(
                                    'flex items-center gap-2 text-[13.5px] leading-snug',
                                    state === 'done' && 'text-[#8E8D8C]',
                                    state === 'current' && 'text-[#EDEDEF] font-medium',
                                    state === 'pending' && 'text-[#D6D5D4]'
                                )}
                            >
                                <StepMark state={state} />
                                <span
                                    className={cn(
                                        'min-w-0 break-words',
                                        state === 'current' &&
                                            'relative overflow-hidden after:absolute after:inset-0 after:-translate-x-full after:bg-gradient-to-r after:from-transparent after:via-white/[0.12] after:to-transparent motion-safe:after:animate-[shimmer_2s_infinite] motion-reduce:after:hidden'
                                    )}
                                >
                                    {item.text}
                                </span>
                            </li>
                        )
                    })}
                </ol>
            </div>
        </div>
    )
}
