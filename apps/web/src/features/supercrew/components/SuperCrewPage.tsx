import React from 'react'

import { useSuperCrewWaitlist } from '../hooks/useSuperCrewWaitlist'
import {
    INTRO_STEPS,
    JOINED_TEXT,
    LAST_STEP,
    STEP_TEXT,
    WORK_TAGS,
    clampStep,
    firstStep,
    goalToSend,
} from '../lib/intro'

import { CheckInPicture } from './intro/CheckInPicture'
import { GoalPicture } from './intro/GoalPicture'
import { OfficeBackdrop, OfficePicture } from './intro/OfficePicture'
import { WorkPicture } from './intro/WorkPicture'

import { MobileBackButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// /super-crew: on the first visit a short intro (meet, goal, work, check in), then the join waitlist
// card. after that the page opens on that card, with Replay intro (P1-B). desktop shows one card in
// the app (L1-A); phones fill the screen under the top bar, with the picture taking the free space.

const SWIPE_PX = 50

/** the thin bars under the text: one per step; a click jumps there, the current one fills in */
const Segments: React.FC<{
    step: number
    allDone: boolean
    onJump?: (step: number) => void
}> = ({ step, allDone, onJump }) => (
    <div className="flex gap-1">
        {INTRO_STEPS.map((name, i) => (
            <button
                key={name}
                type="button"
                aria-label={`Screen ${i + 1} of ${INTRO_STEPS.length}`}
                aria-current={i === step ? 'step' : undefined}
                disabled={!onJump}
                onClick={() => onJump?.(i)}
                className="group py-2.5 outline-none cursor-pointer disabled:cursor-default"
            >
                <span className="relative block h-[3px] w-[22px] overflow-hidden rounded-full bg-[#2E2E2E] group-focus-visible:ring-1 group-focus-visible:ring-[#87b2f4]">
                    {(allDone || i <= step) && (
                        <span
                            // keyed so the current bar fills again each time it becomes current
                            key={i === step && !allDone ? `cur-${step}` : 'on'}
                            className={cn(
                                'absolute inset-0 origin-left rounded-full bg-[#D6D5D4]',
                                i === step &&
                                    !allDone &&
                                    'animate-[segFill_450ms_ease-out_100ms_both] motion-reduce:animate-none'
                            )}
                        />
                    )}
                </span>
            </button>
        ))}
    </div>
)

/** the joined title's check draws itself in (G8) */
const DrawnCheck: React.FC = () => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mr-1.5 inline-block h-4 w-4 -translate-y-px text-[#87B2F4]"
        aria-hidden="true"
    >
        <path
            d="m5 12 5 5 9-10"
            className="animate-[checkDraw_450ms_ease-out_150ms_both] motion-reduce:animate-none"
            style={{ strokeDasharray: 24 }}
        />
    </svg>
)

const KEYFRAMES = `
@keyframes segFill { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes checkDraw { from { stroke-dashoffset: 24 } to { stroke-dashoffset: 0 } }
`

export const SuperCrewPage: React.FC = () => {
    const isPhone = useIsPhone()
    const { state, isLoading, join, markIntroSeen } = useSuperCrewWaitlist(true)

    // null until the waitlist state is known, so a returning user never sees the intro flash
    const [step, setStep] = React.useState<number | null>(null)
    // the intro ran in this visit: the last card then has Back, not Replay intro
    const [playedIntro, setPlayedIntro] = React.useState(false)
    const [goalIndex, setGoalIndex] = React.useState(0)
    const [goalChosen, setGoalChosen] = React.useState(false)

    React.useEffect(() => {
        if (step !== null || isLoading) return
        const start = firstStep(Boolean(state?.introSeen))
        setStep(start)
        setPlayedIntro(start === 0)
    }, [step, isLoading, state?.introSeen])

    // reaching the last card counts as having seen the intro, once per account
    const { mutate: markIntroSeenMutate } = markIntroSeen
    const introSentRef = React.useRef(false)
    React.useEffect(() => {
        if (step !== LAST_STEP || !state || state.introSeen || introSentRef.current) return
        introSentRef.current = true
        markIntroSeenMutate()
    }, [step, state, markIntroSeenMutate])

    const current = step ?? 0
    const name = INTRO_STEPS[current]
    const joined = Boolean(state?.joined)
    const onLast = current === LAST_STEP

    const goTo = React.useCallback(
        (target: number) => {
            // Continue on the goal screen keeps the picked goal
            if (INTRO_STEPS[current] === 'goal' && target > current) setGoalChosen(true)
            // going back into the intro from the last card gives that card Back again
            if (target < LAST_STEP) setPlayedIntro(true)
            setStep(clampStep(target))
        },
        [current]
    )
    const next = React.useCallback(() => goTo(current + 1), [goTo, current])
    const back = React.useCallback(() => goTo(current - 1), [goTo, current])
    const skip = () => setStep(LAST_STEP)
    const replay = () => {
        setPlayedIntro(true)
        setStep(0)
    }
    const joinNow = () => join.mutate(goalToSend(goalChosen, goalIndex))
    const pickGoal = (index: number) => {
        setGoalIndex(index)
        setGoalChosen(true)
    }

    // G4: arrows move, Enter is Continue. not while typing, in a dialog or on a focused button
    React.useEffect(() => {
        if (isPhone) return
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return
            const target = e.target as HTMLElement | null
            if (
                target?.closest(
                    'input, textarea, select, [contenteditable="true"], [role="dialog"]'
                )
            )
                return
            if (e.key === 'ArrowRight' && !onLast) next()
            else if (e.key === 'ArrowLeft' && current > 0 && playedIntro) back()
            else if (e.key === 'Enter' && !onLast && !target?.closest('button, a')) next()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [isPhone, onLast, current, playedIntro, next, back])

    const swipeStart = React.useRef<number | null>(null)
    const onPointerDown = (e: React.PointerEvent) => {
        swipeStart.current = e.clientX
    }
    const onPointerUp = (e: React.PointerEvent) => {
        if (swipeStart.current === null) return
        const dx = e.clientX - swipeStart.current
        swipeStart.current = null
        if (dx < -SWIPE_PX && !onLast) next()
        if (dx > SWIPE_PX && current > 0 && playedIntro && !(onLast && joined)) back()
    }

    if (step === null) {
        return (
            <div className="relative flex h-full w-full flex-1 flex-col bg-background font-sans">
                <MobileTopBar title="Super Crew" />
            </div>
        )
    }

    const text = onLast && joined ? JOINED_TEXT : STEP_TEXT[name]
    const canBack = current > 0 && playedIntro && !(onLast && joined)
    const canSkip = !onLast

    const picture = (
        <>
            {(name === 'goal' || name === 'work' || name === 'checkin') && (
                <OfficeBackdrop isPhone={isPhone} />
            )}
            {/* keyed by step, so each picture fades in when its screen opens (G3) */}
            <div
                key={name}
                className="absolute inset-0 animate-[chatRowIn_350ms_ease-out_both] motion-reduce:animate-none"
            >
                {name === 'meet' && <OfficePicture isPhone={isPhone} tagText={WORK_TAGS} />}
                {name === 'goal' && (
                    <GoalPicture isPhone={isPhone} goalIndex={goalIndex} onPick={pickGoal} />
                )}
                {name === 'work' && <WorkPicture isPhone={isPhone} />}
                {name === 'checkin' && <CheckInPicture isPhone={isPhone} />}
                {name === 'join' && <OfficePicture isPhone={isPhone} faded />}
            </div>
            {/* the picture runs into the card instead of ending on a line (G2) */}
            <div
                className={cn(
                    'pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-14 bg-gradient-to-b from-transparent',
                    isPhone ? 'to-[#141414]' : 'to-[#1A1A1A]'
                )}
            />
        </>
    )

    const heading = (
        <div key={`${name}-${joined}`}>
            <h1 className="text-[20px] font-semibold leading-[1.25] tracking-[-0.02em] text-[#EDEDED] animate-[chatRise_300ms_ease-out_both] motion-reduce:animate-none">
                {onLast && joined && <DrawnCheck />}
                {text.title}
            </h1>
            <p className="mt-1 text-[13px] leading-[1.5] text-[#919191] animate-[chatRise_300ms_ease-out_50ms_both] motion-reduce:animate-none">
                {text.line}
            </p>
            {join.isError && onLast && !joined && (
                <p className="mt-1.5 text-[12.5px] text-[#F87171]">
                    Could not join the waitlist. Try again.
                </p>
            )}
        </div>
    )

    const ghost =
        'h-[30px] px-3.5 rounded-[8px] text-[12.5px] font-medium text-[#919191] hover:text-[#D6D5D4] hover:bg-[#232323] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] whitespace-nowrap'
    const primary =
        'h-[30px] px-3.5 rounded-[8px] bg-[#E8E8E8] hover:bg-white text-[#141414] text-[12.5px] font-medium transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] disabled:opacity-70 disabled:cursor-default whitespace-nowrap'

    let primaryButton: React.ReactNode = null
    if (!onLast) {
        primaryButton = (
            <button type="button" onClick={next} className={primary}>
                Continue
            </button>
        )
    } else if (!joined) {
        primaryButton = (
            <button type="button" onClick={joinNow} disabled={join.isPending} className={primary}>
                Join waitlist
            </button>
        )
    }
    const replayButton =
        onLast && (!playedIntro || joined) ? (
            <button type="button" onClick={replay} className={ghost}>
                Replay intro
            </button>
        ) : null

    const segments = (
        <Segments step={current} allDone={onLast && joined} onJump={joined ? undefined : goTo} />
    )

    if (isPhone) {
        return (
            <div className="relative flex h-full w-full flex-1 flex-col bg-background font-sans">
                <style>{KEYFRAMES}</style>
                <MobileTopBar
                    left={canBack ? <MobileBackButton label="Back" onClick={back} /> : undefined}
                    title="Super Crew"
                    right={
                        canSkip ? (
                            <button
                                type="button"
                                onClick={skip}
                                className="h-[34px] px-2 rounded-[10px] text-[13px] font-medium text-[#919191] active:bg-[#252525] cursor-pointer outline-none"
                            >
                                Skip
                            </button>
                        ) : undefined
                    }
                />
                <div
                    className="relative min-h-[240px] flex-1 overflow-hidden touch-pan-y"
                    onPointerDown={onPointerDown}
                    onPointerUp={onPointerUp}
                >
                    {picture}
                </div>
                <div className="px-5 pb-[18px] pt-1.5">{heading}</div>
                <div className="flex flex-col items-center gap-2 border-t border-[#1E1E1E] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-1">
                    {segments}
                    {primaryButton &&
                        React.cloneElement(
                            primaryButton as React.ReactElement<{ className: string }>,
                            {
                                className: cn(primary, 'h-10 w-full rounded-[10px] text-[14px]'),
                            }
                        )}
                    {replayButton &&
                        React.cloneElement(
                            replayButton as React.ReactElement<{ className: string }>,
                            {
                                className: cn(
                                    ghost,
                                    'h-10 w-full rounded-[10px] text-[14px]',
                                    joined && 'bg-[#232323] text-[#D6D5D4]'
                                ),
                            }
                        )}
                </div>
            </div>
        )
    }

    return (
        <div className="relative flex h-full w-full flex-1 overflow-y-auto bg-background font-sans no-scrollbar">
            <style>{KEYFRAMES}</style>
            <div className="m-auto w-full max-w-[600px] px-6 py-10">
                <div className="relative overflow-hidden rounded-[14px] border border-[#262626] bg-[#1A1A1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_24px_60px_rgba(0,0,0,0.5)]">
                    {canSkip && (
                        <button
                            type="button"
                            onClick={skip}
                            className="absolute right-2.5 top-2.5 z-10 h-[26px] rounded-[7px] bg-[#1A1A1A]/85 px-2.5 text-[12px] font-medium text-[#919191] hover:text-[#D6D5D4] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4]"
                        >
                            Skip
                        </button>
                    )}
                    <div className="relative h-[300px] overflow-hidden bg-[radial-gradient(120%_90%_at_50%_0%,#1E1E1E,#151515)]">
                        {picture}
                    </div>
                    <div className="px-5 pb-4 pt-[18px]">
                        {heading}
                        <div className="mt-[18px] flex items-center gap-1.5">
                            <div className="flex-1">{segments}</div>
                            {canBack && (
                                <button type="button" onClick={back} className={ghost}>
                                    Back
                                </button>
                            )}
                            {replayButton}
                            {primaryButton}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}
