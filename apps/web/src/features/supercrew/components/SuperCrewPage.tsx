import React from 'react'
import { useNavigate } from 'react-router-dom'

import { INTRO_STEPS } from '../lib/intro'
import { openSuperCrew } from '../lib/open'

import { CheckInPicture } from './intro/CheckInPicture'
import { CrewCard, CrewHeads, LiveNote } from './intro/CrewRow'
import { CrewBench } from './intro/CrewTable'
import { GoalPicture } from './intro/GoalPicture'
import { OfficeBackdrop, OfficePicture } from './intro/OfficePicture'
import { WorkPicture } from './intro/WorkPicture'

import type { SuperCrewIntro } from '../hooks/useSuperCrewIntro'

import { useAppStore } from '@/app/store'
import { MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { pageTitleClass } from '@/features/profile/components/settingsStyles'
import { CloseButton } from '@/shared/components/ui/CloseButton'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// Super Crew: on the first visit a short intro (meet, goal, work, check in), then the join waitlist
// card. after that it opens on that card, with Replay intro (P1-B). it opens over the page you are
// on: a modal on desktop (SuperCrewModal), a level of the menu sheet on phones (E1-A, review
// VaZGFEsXGr9VccafmxegdM). /super-crew is only a link: it opens Home with Super Crew on top.

const SWIPE_PX = 50

/** the thin bars under the text: one per step; a click jumps there, the current one fills in */
export const Segments: React.FC<{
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
                // in the sheet the bars sit on the drag handle's row: a tap is not a drag
                onPointerDown={(e) => e.stopPropagation()}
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
    'h-[30px] px-3.5 rounded-[8px] text-[12.5px] font-medium text-[#8F8E8D] hover:text-[#D6D5D4] hover:bg-[#232323] active:bg-[#232323] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] whitespace-nowrap'
const primary =
    'btn-press h-[30px] px-3.5 rounded-[8px] bg-[#EDEDED] hover:bg-white text-[#141414] text-[12.5px] font-medium transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4] disabled:opacity-50 disabled:cursor-default whitespace-nowrap'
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

export const segmentsOf = (intro: SuperCrewIntro) => (
    <Segments
        step={intro.current}
        allDone={intro.onLast && intro.joined}
        onJump={intro.joined ? undefined : intro.goTo}
    />
)

/**
 * the phone picture's height (P1-A, review JR64XAasfwarp8fVHfzCoZ): 380 px on every intro screen, so
 * nothing jumps on Continue; less on short phones, so the sheet stays under 92% of the screen
 */
const PHONE_PICTURE = 'h-[min(380px,calc(92dvh-190px))]'

/** once joined: the crew at their table waves, then the title and Replay intro (L1-A). no office */
const PhoneJoined: React.FC<{ intro: SuperCrewIntro }> = ({ intro }) => (
    <div className="flex flex-col pt-1.5 font-sans">
        <CrewBench small greet className="mx-auto w-[340px] max-w-full" />
        <div className="px-5 pt-4">
            <Heading intro={intro} />
        </div>
        <div className="px-4 pb-1 pt-4">
            <button
                type="button"
                onClick={intro.replay}
                className={cn(ghost, phoneButton, 'bg-[#262626] text-[#D6D5D4]')}
            >
                Replay intro
            </button>
        </div>
    </div>
)

/**
 * the intro on a phone, below the sheet header (‹ and the step bars, A1-A): the picture, then the
 * text and the buttons, with even gaps (G1-A). swiping the picture sideways changes screens (S1-A).
 * after joining it is the short joined screen; the sheet closes the usual way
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

    if (onLast && joined) return <PhoneJoined intro={intro} />

    const button = onLast ? (
        <button
            type="button"
            onClick={intro.joinNow}
            disabled={intro.isJoining}
            className={cn(primary, phoneButton)}
        >
            Join waitlist
        </button>
    ) : (
        <button type="button" onClick={next} className={cn(primary, phoneButton)}>
            Continue
        </button>
    )
    // the intro played in this visit ends on Join with no Replay; a returning visit gets it
    const replay =
        onLast && !intro.playedIntro ? (
            <button type="button" onClick={intro.replay} className={cn(ghost, phoneButton)}>
                Replay intro
            </button>
        ) : null

    return (
        <div className="flex flex-col font-sans">
            <style>{KEYFRAMES}</style>
            <div
                className={cn('relative flex-none overflow-hidden touch-pan-y', PHONE_PICTURE)}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
            >
                <Picture intro={intro} isPhone />
            </div>
            <div className="px-5 pt-3">
                <Heading intro={intro} />
            </div>
            <div className="flex flex-col gap-2 px-4 pb-1 pt-4">
                {button}
                {replay}
            </div>
        </div>
    )
}

/** /super-crew opens Home with Super Crew on top: the modal on desktop, the sheet on phones */
export const SuperCrewPage: React.FC = () => {
    const navigate = useNavigate()
    const isPhone = useIsPhone()
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    React.useEffect(() => {
        if (!isAuthenticated) return
        navigate('/', { replace: true })
        openSuperCrew()
    }, [isAuthenticated, navigate])
    return (
        <div className="relative flex h-full w-full flex-1 flex-col bg-background font-sans">
            {isPhone && <MobileTopBar title="Super Crew" />}
        </div>
    )
}

/**
 * the desktop card: 720 wide (S2), so one office pixel is two screen pixels. it shrinks with the
 * window's width and height, so Continue is always in view (Q5-a). every screen has the same height.
 * the X closes it, as do Esc, the back button and a click outside (SuperCrewModal)
 */
export const SuperCrewDesktopCard: React.FC<{ intro: SuperCrewIntro; onClose: () => void }> = ({
    intro,
    onClose,
}) => {
    const { onLast, current, playedIntro, joined, canBack, next, back } = intro

    // G4: arrows move, Enter is Continue. not while typing or on a focused button
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
            const target = e.target as HTMLElement | null
            if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
            if (e.key === 'ArrowRight' && !onLast) next()
            else if (e.key === 'ArrowLeft' && current > 0 && playedIntro) back()
            else if (e.key === 'Enter' && !onLast && !target?.closest('button, a')) next()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [onLast, current, playedIntro, next, back])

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
        <div
            className="overflow-hidden rounded-[14px] border border-[#262626] bg-[#1A1A1A] font-sans shadow-2xl"
            style={{
                width: 'max(460px, min(720px, 100vw - 48px, (100dvh - 140px) * 360 / 190))',
            }}
        >
            <style>{KEYFRAMES}</style>
            <div className="relative">
                {/* gives the picture its height: the office's shape */}
                <div className="aspect-[360/190]" />
                <div className="absolute inset-0 overflow-hidden">
                    {intro.isReady && <Picture intro={intro} isPhone={false} />}
                </div>
                <CloseButton
                    onClick={onClose}
                    className="absolute right-2.5 top-2.5 z-[3] rounded-full bg-black/60 text-[#E1E1E1] outline-none hover:bg-black/80 active:bg-black/80 hover:text-white focus-visible:ring-1 focus-visible:ring-[#87b2f4]"
                />
            </div>
            <div className="flex min-h-[70px] items-center gap-1.5 px-5 pb-4 pt-2.5">
                {intro.isReady && (
                    <>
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
                    </>
                )}
            </div>
        </div>
    )
}
