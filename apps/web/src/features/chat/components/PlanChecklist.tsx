import React from 'react'

import type { PlanProgress } from '@/features/chat/lib/agentPlan'

import { cn } from '@/shared/lib/utils'

/**
 * the round mark of one step: filled with a check when done, a white ring when current. While
 * December works on it the current ring turns (PU2-C, review CaB4w3o48ULcjs1vjC6vMb); with
 * reduced motion it stays a still white ring
 */
const StepMark: React.FC<{ state: 'done' | 'current' | 'pending' | 'left'; live?: boolean }> = ({
    state,
    live = false,
}) => (
    <span
        aria-hidden="true"
        data-live={state === 'current' && live ? 'true' : undefined}
        className={cn(
            'w-[12px] h-[12px] rounded-full shrink-0 flex items-center justify-center border-[1.5px]',
            state === 'done' && 'bg-[#383736] border-[#383736]',
            state === 'current' &&
                (live
                    ? 'border-[#4A4948] border-t-[#EDEDEF] motion-safe:animate-spin motion-reduce:border-[#EDEDEF]'
                    : 'border-[#EDEDEF]'),
            state === 'pending' && 'border-[#4A4948]',
            state === 'left' && 'border-dashed border-[#4A4948]'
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
 * The agent's plan as a short checklist in the chat: under a "Planned" row and in the plan
 * strip on top of the prompt box. Done steps are grey, the current one white.
 */
export const PlanChecklist: React.FC<{
    progress: PlanProgress
    className?: string
    /** December is working on the current step now: its ring turns */
    live?: boolean
    /**
     * P1-C (chat sync review): the run ended with this plan. Steps not done were left: a
     * dashed ring and a line through, not a step that still waits
     */
    ended?: boolean
}> = ({ progress, className, live = false, ended = false }) => (
    <ol data-plan-checklist className={cn('flex flex-col gap-[3px] font-sans', className)}>
        {progress.items.map((item, index) => {
            const state =
                item.status === 'done'
                    ? 'done'
                    : ended
                      ? 'left'
                      : item === progress.current
                        ? 'current'
                        : 'pending'
            return (
                <li
                    key={`${index}-${item.text}`}
                    data-state={state}
                    className={cn(
                        'flex items-center gap-2 text-[13px] leading-[1.6]',
                        state === 'done' && 'text-[#8E8D8C]',
                        state === 'current' && 'text-[#EDEDEF]',
                        state === 'pending' && 'text-[#B7B6B5]',
                        state === 'left' && 'text-[#6B6A69] line-through decoration-[#4A4948]'
                    )}
                >
                    <StepMark state={state} live={live} />
                    <span className="min-w-0 break-words">{item.text}</span>
                </li>
            )
        })}
    </ol>
)
