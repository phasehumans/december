import React from 'react'

import { Collapse, ROW, TrailingChevron } from './StepRows'

import { formatStepMs, setupFoldLabel, type SetupStep } from '@/features/chat/lib/setupSteps'
import { cn } from '@/shared/lib/utils'

/** a check when done, a small spinner while it runs, a red dot when it failed */
const SetupMark: React.FC<{ state: SetupStep['state'] }> = ({ state }) => {
    if (state === 'running') {
        return (
            <span
                aria-hidden="true"
                className="inline-block h-[10px] w-[10px] shrink-0 animate-spin rounded-full border-[1.5px] border-[#5E5D5C] border-t-[#D6D5D4] motion-reduce:animate-none"
            />
        )
    }
    if (state === 'failed') {
        return (
            <span
                aria-hidden="true"
                className="mx-[2px] h-[6px] w-[6px] shrink-0 rounded-full bg-[#F87171]"
            />
        )
    }
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 10 10"
            className="h-[10px] w-[10px] shrink-0"
            fill="none"
        >
            <path
                d="M1.5 5.2l2.2 2.1L8.5 2.6"
                stroke="#8E8D8C"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    )
}

const SetupRow: React.FC<{ step: SetupStep }> = ({ step }) => (
    <div data-setup-step={step.step} data-state={step.state} className={ROW}>
        <SetupMark state={step.state} />
        <span className={cn('min-w-0 truncate', step.state === 'running' && 'text-[#D6D5D4]')}>
            {step.label}
        </span>
        {step.ms !== undefined && step.state !== 'running' && (
            <span className="ml-auto shrink-0 text-[12.5px] text-[#5E5D5C]">
                {formatStepMs(step.ms)}
            </span>
        )}
    </div>
)

/**
 * The start of a cloud run (S3): "Started computer", "Cloned acme/web on main", "On branch
 * december/k3f9". Once December writes they fold into one row, "Set up acme/web on
 * december/k3f9", that opens them again.
 */
export const SetupStepRows: React.FC<{ steps: SetupStep[]; folded: boolean }> = ({
    steps,
    folded,
}) => {
    const [open, setOpen] = React.useState(false)
    if (steps.length === 0) return null
    if (!folded) {
        return (
            <div className="flex min-w-0 flex-col">
                {steps.map((step) => (
                    <SetupRow key={step.step} step={step} />
                ))}
            </div>
        )
    }
    return (
        <div className="min-w-0">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                className={cn(ROW, 'cursor-pointer hover:text-[#C4C3C2]')}
            >
                <SetupMark
                    state={steps.some((step) => step.state === 'failed') ? 'failed' : 'done'}
                />
                <span className="truncate">{setupFoldLabel(steps)}</span>
                <TrailingChevron open={open} />
            </button>
            <Collapse open={open}>
                <div className="ml-[2px] flex flex-col pl-[13px]">
                    {steps.map((step) => (
                        <SetupRow key={step.step} step={step} />
                    ))}
                </div>
            </Collapse>
        </div>
    )
}
