import React from 'react'
import { useNavigate } from 'react-router-dom'

import { useSuperCrewIntro, type SuperCrewIntro } from '../hooks/useSuperCrewIntro'
import { INTRO_STEPS } from '../lib/intro'

import { CheckInPicture } from './intro/CheckInPicture'
import { CrewCard, CrewHeads, LiveNote } from './intro/CrewRow'
import { GoalPicture } from './intro/GoalPicture'
import { OfficeBackdrop, OfficePicture } from './intro/OfficePicture'
import { WorkPicture } from './intro/WorkPicture'

import { useAppStore } from '@/app/store'
import { MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { pageTitleClass } from '@/features/profile/components/settingsStyles'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// /super-crew: on the first visit a short intro (meet, goal, work, check in), then the join waitlist
// card. after that the page opens on that card, with Replay intro (P1-B). desktop shows one card in
// the app (L1-A). phones have no page: the intro is a level of the menu sheet (E1-A, review
// VaZGFEsXGr9VccafmxegdM), so /super-crew on a phone opens Home with that sheet (R1-A).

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

const ghost =
    'h-[30px] px-3.5 rounded-[8px] text-[12.5px] font-medium text-[#8F8E8D] hover:text-[#D6D5D4] hover:bg-[#232323] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] whitespace-nowrap'
const primary =
    'h-[30px] px-3.5 rounded-[8px] bg-[#EDEDED] hover:bg-white text-[#141414] text-[12.5px] font-medium transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] disabled:opacity-70 disabled:cursor-default whitespace-nowrap'
/** the phone buttons: full width, 40 tall */
const phoneButton = 'h-10 w-full rounded-[10px] text-[14px]'

/** the first and the last screen show the live office, with the crew in it */
const hasOffice = ({ name }: SuperCrewIntro) => name === 'meet' || name === 'join'

/** the picture of the current screen; each one fades in when its screen opens (G3) */
const Picture: React.FC<{ intro: SuperCrewIntro; isPhone: boolean }> = ({ intro, isPhone }) => {
    const { name, goalIndex, pickGoal, follow, toggleFollow } = intro
    const office = hasOffice(intro)
    return (
        <>
            {!office && <OfficeBackdrop />}
            <div
                // meet and join are the same live office, so it goes on when the step changes
                key={office ? 'office' : name}
                className="absolute inset-0 animate-chat-row-in motion-reduce:animate-none"
            >
                {office && (
                    <OfficePicture isPhone={isPhone} follow={follow} onPick={toggleFollow} />
                )}
                {name === 'goal' && (
                    <GoalPicture isPhone={isPhone} goalIndex={goalIndex} onPick={pickGoal} />
                )}
                {name === 'work' && <WorkPicture isPhone={isPhone} />}
                {name === 'checkin' && <CheckInPicture isPhone={isPhone} />}
            </div>
            {name === 'meet' && <LiveNote isPhone={isPhone} />}
            {office && follow && <CrewCard key={follow} role={follow} />}
        </>
    )
}

const Heading: React.FC<{ intro: SuperCrewIntro }> = ({ intro }) => {
    const { name, joined, onLast, text, joinFailed } = intro
    return (
        <div key={`${name}-${joined}`}>
            <div className="flex min-h-8 flex-wrap items-center gap-x-2">
                <h1
                    className={cn(
                        pageTitleClass,
                        'mb-0 leading-[1.25] animate-chat-rise motion-reduce:animate-none'
                    )}
                >
                    {onLast && joined && <DrawnCheck />}
                    {text.title}
                </h1>
                {name === 'meet' && <CrewHeads follow={intro.follow} onPick={intro.toggleFollow} />}
            </div>
            <p className="text-[13px] leading-[1.5] text-[#8F8E8D] animate-chat-rise [animation-delay:50ms] motion-reduce:animate-none">
                {text.line}
            </p>
            {joinFailed && onLast && !joined && (
                <p className="mt-1.5 text-[12.5px] text-[#F87171]">
                    Could not join the waitlist. Try again.
                </p>
            )}
        </div>
    )
}

const segmentsOf = (intro: SuperCrewIntro) => (
    <Segments
        step={intro.current}
        allDone={intro.onLast && intro.joined}
        onJump={intro.joined ? undefined : intro.goTo}
    />
)

/**
 * the intro on a phone, below the sheet header: the picture takes the free space, then the text,
 * the step bars and the buttons. swiping the picture sideways changes screens (S1-A). after joining
 * there is only Replay intro; the sheet closes the usual way
 */
export const SuperCrewPhoneBody: React.FC<{ intro: SuperCrewIntro }> = ({ intro }) => {
    const { onLast, joined, canBack, next, back } = intro
    const swipeStart = React.useRef<number | null>(null)
    const onPointerDown = (e: React.PointerEvent) => {
        swipeStart.current = e.clientX
    }
    const onPointerUp = (e: React.PointerEvent) => {
        if (swipeStart.current === null) return
        const dx = e.clientX - swipeStart.current
        swipeStart.current = null
        if (dx < -SWIPE_PX && !onLast) next()
        if (dx > SWIPE_PX && canBack) back()
    }

    let buttons: React.ReactNode
    if (!onLast) {
        buttons = (
            <button type="button" onClick={next} className={cn(primary, phoneButton)}>
                Continue
            </button>
        )
    } else if (!joined) {
        buttons = (
            <button
                type="button"
                onClick={intro.joinNow}
                disabled={intro.isJoining}
                className={cn(primary, phoneButton)}
            >
                Join waitlist
            </button>
        )
    } else {
        buttons = (
            <button
                type="button"
                onClick={intro.replay}
                className={cn(ghost, phoneButton, 'bg-[#262626] text-[#D6D5D4]')}
            >
                Replay intro
            </button>
        )
    }
    // the intro played in this visit ends on Join with no Replay; a returning visit gets it
    const replay =
        onLast && !joined && !intro.playedIntro ? (
            <button type="button" onClick={intro.replay} className={cn(ghost, phoneButton)}>
                Replay intro
            </button>
        ) : null

    return (
        <div className="flex h-full flex-col font-sans">
            <style>{KEYFRAMES}</style>
            <div
                className="relative min-h-[200px] flex-1 overflow-hidden touch-pan-y"
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
            >
                <Picture intro={intro} isPhone />
            </div>
            <div className="px-5 pb-[14px] pt-1.5">
                <Heading intro={intro} />
            </div>
            <div className="flex flex-col items-center gap-2 px-4 pb-1 pt-1">
                {segmentsOf(intro)}
                {buttons}
                {replay}
            </div>
        </div>
    )
}

/** phones: /super-crew opens Home with the Super Crew sheet, as /settings opens the settings sheet */
const PhoneRedirect: React.FC = () => {
    const navigate = useNavigate()
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    React.useEffect(() => {
        if (!isAuthenticated) return
        navigate('/', { replace: true })
        openMobileSheet('supercrew')
    }, [isAuthenticated, navigate, openMobileSheet])
    return (
        <div className="relative flex h-full w-full flex-1 flex-col bg-background font-sans">
            <MobileTopBar title="Super Crew" />
        </div>
    )
}

const DesktopSuperCrew: React.FC = () => {
    const intro = useSuperCrewIntro(true)
    const { onLast, current, playedIntro, joined, canBack, next, back } = intro

    // G4: arrows move, Enter is Continue. not while typing, in a dialog or on a focused button
    React.useEffect(() => {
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
    }, [onLast, current, playedIntro, next, back])

    if (!intro.isReady) return <div className="relative flex h-full w-full flex-1 bg-background" />

    let primaryButton: React.ReactNode = null
    if (!onLast) {
        primaryButton = (
            <button type="button" onClick={next} className={primary}>
                Continue
            </button>
        )
    } else if (!joined) {
        primaryButton = (
            <button
                type="button"
                onClick={intro.joinNow}
                disabled={intro.isJoining}
                className={primary}
            >
                Join waitlist
            </button>
        )
    }
    const replayButton =
        onLast && (!playedIntro || joined) ? (
            <button type="button" onClick={intro.replay} className={ghost}>
                Replay intro
            </button>
        ) : null

    return (
        // the card is 720 wide (S2), so one office pixel is two screen pixels. it shrinks with
        // the window's width and height, so Continue is always in view (Q5-a). every screen has the
        // same height
        <div className="relative h-full w-full flex-1 bg-background font-sans [container-type:size]">
            <style>{KEYFRAMES}</style>
            <div className="flex h-full overflow-y-auto no-scrollbar">
                <div
                    className="m-auto shrink-0 overflow-hidden rounded-[14px] border border-[#262626] bg-[#1A1A1A]"
                    style={{
                        width: 'max(460px, min(720px, 100cqw - 48px, (100cqh - 140px) * 360 / 190))',
                    }}
                >
                    <div className="relative">
                        {/* gives the picture its height: the office's shape */}
                        <div className="aspect-[360/190]" />
                        <div className="absolute inset-0 flex flex-col">
                            <div className="relative min-h-0 flex-1 overflow-hidden">
                                <Picture intro={intro} isPhone={false} />
                            </div>
                        </div>
                    </div>
                    <div className="flex items-center gap-1.5 px-5 pb-4 pt-2.5">
                        <div className="min-w-0 flex-1">
                            <Heading intro={intro} />
                        </div>
                        <div className="mr-2">{segmentsOf(intro)}</div>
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
    )
}

export const SuperCrewPage: React.FC = () => {
    const isPhone = useIsPhone()
    return isPhone ? <PhoneRedirect /> : <DesktopSuperCrew />
}
