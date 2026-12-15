import React from 'react'

import { useComputerScreenState } from '@/features/preview/hooks/useComputerScreen'
import {
    AGENT_SCREEN_WINDOW_MS,
    applyActivityEvent,
    getComputerActivity,
    isAgentOnScreen,
    loadComputerSteps,
    loadStepPicture,
    stepOfToolCall,
    subscribeComputerActivity,
    type ComputerActivitySnapshot,
} from '@/features/preview/lib/computerActivity'
import { screenEvents } from '@/features/preview/lib/computerScreen'

const useActivitySnapshot = (sessionId: string | null | undefined, enabled = true) => {
    const [snapshot, setSnapshot] = React.useState<ComputerActivitySnapshot>(() =>
        getComputerActivity(sessionId ?? '')
    )
    React.useEffect(() => {
        if (!sessionId || !enabled) return
        setSnapshot(getComputerActivity(sessionId))
        return subscribeComputerActivity(sessionId, () =>
            setSnapshot(getComputerActivity(sessionId))
        )
    }, [sessionId, enabled])
    return snapshot
}

/** the agent's screen steps of the session, live from its agent events */
export const useComputerActivity = (sessionId: string | null | undefined) => {
    const snapshot = useActivitySnapshot(sessionId)
    React.useEffect(() => {
        if (!sessionId) return
        return screenEvents.listen(sessionId, (event) => {
            applyActivityEvent(sessionId, event)
        })
    }, [sessionId])
    return snapshot
}

/**
 * DT2-B: the agent uses the session's screen now (the green dot on the Computer tab, the small
 * window). `turnRunning`: the agent works on a turn of this session
 */
export const useAgentOnScreen = (sessionId: string | null | undefined, turnRunning: boolean) => {
    const activity = useComputerActivity(sessionId)
    const screen = useComputerScreenState(sessionId)
    const lastStepAt = activity.lastStepAt
    const [now, setNow] = React.useState(() => Date.now())
    // the 20 s after a step run out with no new event: look again then
    React.useEffect(() => {
        if (lastStepAt === null) return
        setNow(Date.now())
        const left = lastStepAt + AGENT_SCREEN_WINDOW_MS - Date.now()
        if (left <= 0) return
        const timer = setTimeout(() => setNow(Date.now()), left + 50)
        return () => clearTimeout(timer)
    }, [lastStepAt])
    const onScreen =
        Boolean(sessionId) &&
        isAgentOnScreen({
            lastStepAt,
            now,
            screenLive: screen.status === 'live',
            turnRunning,
        })
    // MW1-B: the small window stays from the agent's first screen step of this turn until the
    // turn ends, so it does not go and come back between steps. The newest step when the turn
    // began is the line: a step after it is this turn's
    const lastStepAtRef = React.useRef(lastStepAt)
    lastStepAtRef.current = lastStepAt
    const [turnBaseline, setTurnBaseline] = React.useState<number | null | undefined>(undefined)
    React.useEffect(() => {
        setTurnBaseline(turnRunning ? lastStepAtRef.current : undefined)
    }, [turnRunning, sessionId])
    const steppedThisTurn =
        turnRunning &&
        turnBaseline !== undefined &&
        lastStepAt !== null &&
        lastStepAt !== turnBaseline
    const showWindow = onScreen || steppedThisTurn
    const lastStep = activity.steps[activity.steps.length - 1] ?? null
    return { onScreen, showWindow, lastStep }
}

/**
 * DT4-A: the step a chat row's tool call made and its picture, read while `enabled` (the row
 * is hovered). `picture`: undefined while it loads, null when the step has none
 */
export const useComputerStepOf = (
    sessionId: string | null | undefined,
    toolCallId: string,
    enabled: boolean
) => {
    const snapshot = useActivitySnapshot(sessionId, enabled)
    const step = sessionId && enabled ? stepOfToolCall(snapshot, toolCallId) : null
    const stepId = step?.stepId ?? null
    const hasPicture = step?.hasPicture ?? false
    const [listRead, setListRead] = React.useState(false)
    const [picture, setPicture] = React.useState<{ stepId: string; src: string | null } | null>(
        null
    )

    // a step the events did not bring (an older turn, another tab): the saved list has it
    React.useEffect(() => {
        if (!sessionId || !enabled || stepId) return
        let current = true
        void loadComputerSteps(sessionId).then(() => {
            if (current) setListRead(true)
        })
        return () => {
            current = false
        }
    }, [sessionId, enabled, stepId])

    React.useEffect(() => {
        if (!sessionId || !enabled || !stepId || !hasPicture) return
        let current = true
        void loadStepPicture(sessionId, stepId).then((src) => {
            if (current) setPicture({ stepId, src })
        })
        return () => {
            current = false
        }
    }, [sessionId, enabled, stepId, hasPicture])

    return {
        step,
        /** the list was read and has no step for this call */
        isUnknown: !step && listRead,
        picture: !step
            ? null
            : !step.hasPicture
              ? null
              : picture?.stepId === stepId
                ? picture.src
                : undefined,
    }
}
