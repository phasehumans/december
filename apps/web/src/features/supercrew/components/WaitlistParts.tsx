import React from 'react'

import { useSuperCrewWaitlist } from '../hooks/useSuperCrewWaitlist'

import { useAppStore } from '@/app/store'
import { cn } from '@/shared/lib/utils'

/**
 * W-C: the grey "Join waitlist" tag after Super Crew in a row (sidebar, phone menu, Home
 * tab). It is only a label: the row opens Super Crew, where the join step is. J-1: once
 * joined it shows nothing (and nothing while the state is on the way, so it does not flash).
 * The sidebar row is narrow: there the tag says "Waitlist", so the name "Super Crew" shows in full.
 */
export const WaitlistTag: React.FC<{ className?: string; label?: string }> = ({
    className,
    label = 'Join waitlist',
}) => {
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const { state, isLoading } = useSuperCrewWaitlist(isAuthenticated)
    if (isAuthenticated && (isLoading || state?.joined)) return null
    return (
        <span
            data-testid="supercrew-waitlist-tag"
            className={cn(
                'text-[10px] font-medium text-[#8F8E8D] border border-[#383735] rounded-full px-1.5 leading-4 shrink-0 whitespace-nowrap',
                className
            )}
        >
            {label}
        </span>
    )
}

/**
 * W-C: the small button on a Super Crew card that joins in one tap (no goal), then shows
 * grey "On the list" at the same height. Signed-in only: the caller hides it otherwise.
 */
export const JoinWaitlistButton: React.FC<{ testId?: string; className?: string }> = ({
    testId = 'home-supercrew',
    className,
}) => {
    const { state, isLoading, join } = useSuperCrewWaitlist(true)
    if (isLoading) return null
    if (state?.joined)
        return (
            <span
                data-testid={`${testId}-joined`}
                className={cn(
                    'relative z-10 ml-auto shrink-0 border border-transparent py-0.5 text-[11.5px] text-[#8F8E8D]',
                    className
                )}
            >
                On the list
            </span>
        )
    return (
        <button
            type="button"
            data-testid={`${testId}-join`}
            onClick={() => join.mutate(undefined)}
            disabled={join.isPending}
            className={cn(
                'btn-press relative z-10 ml-auto shrink-0 rounded-[7px] border border-[#383735] px-2 py-0.5 text-[11.5px] font-medium text-[#D6D5C9] hover:bg-[#262626] transition-colors outline-none cursor-pointer disabled:opacity-50 focus-visible:bg-[#262626]',
                className
            )}
        >
            {join.isError ? 'Try again' : 'Join waitlist'}
        </button>
    )
}
