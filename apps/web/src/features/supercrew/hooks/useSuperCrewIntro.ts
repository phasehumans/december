import React from 'react'

import {
    INTRO_STEPS,
    JOINED_TEXT,
    LAST_STEP,
    STEP_TEXT,
    clampStep,
    firstStep,
    goalToSend,
} from '../lib/intro'

import { useSuperCrewWaitlist } from './useSuperCrewWaitlist'

import type { CrewRole } from '../office/crewArt'

// the steps of the Super Crew intro: meet, goal, work, check in, then the join card. the desktop
// page and the phone sheet run the same steps. on the first visit the intro plays from the start;
// after that it opens on the join card, with Replay intro (P1-B). enabled is false while the sheet
// is closed: the steps then start again on the next open.

export const useSuperCrewIntro = (enabled: boolean) => {
    const { state, isLoading, join, markIntroSeen } = useSuperCrewWaitlist(enabled)

    // null until the waitlist state is known, so a returning user never sees the intro flash
    const [step, setStep] = React.useState<number | null>(null)
    // the intro ran in this visit: the last card then has Back, not Replay intro
    const [playedIntro, setPlayedIntro] = React.useState(false)
    const [goalIndex, setGoalIndex] = React.useState(0)
    const [goalChosen, setGoalChosen] = React.useState(false)
    // the person picked in the crew row: the office goes to them
    const [follow, setFollow] = React.useState<CrewRole | null>(null)

    React.useEffect(() => {
        if (enabled) return
        setStep(null)
        setGoalIndex(0)
        setGoalChosen(false)
        setFollow(null)
    }, [enabled])

    React.useEffect(() => {
        if (!enabled || step !== null || isLoading) return
        const start = firstStep(Boolean(state?.introSeen))
        setStep(start)
        setPlayedIntro(start === 0)
    }, [enabled, step, isLoading, state?.introSeen])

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
            setFollow(null)
            setStep(clampStep(target))
        },
        [current]
    )
    const next = React.useCallback(() => goTo(current + 1), [goTo, current])
    const back = React.useCallback(() => goTo(current - 1), [goTo, current])
    const replay = React.useCallback(() => {
        setPlayedIntro(true)
        setFollow(null)
        setStep(0)
    }, [])
    const joinNow = () => join.mutate(goalToSend(goalChosen, goalIndex))
    const toggleFollow = React.useCallback(
        (role: CrewRole) => setFollow((now) => (now === role ? null : role)),
        []
    )
    const pickGoal = (index: number) => {
        setGoalIndex(index)
        setGoalChosen(true)
    }

    return {
        isReady: step !== null,
        current,
        name,
        joined,
        onLast,
        playedIntro,
        goalIndex,
        follow,
        toggleFollow,
        text: onLast && joined ? JOINED_TEXT : STEP_TEXT[name],
        /** one screen back is open: not on the first screen, and not once joined */
        canBack: current > 0 && playedIntro && !(onLast && joined),
        isJoining: join.isPending,
        joinFailed: join.isError,
        goTo,
        next,
        back,
        replay,
        joinNow,
        pickGoal,
    }
}

export type SuperCrewIntro = ReturnType<typeof useSuperCrewIntro>
