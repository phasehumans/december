import { workspaceAPI, type BrowserStep } from '@/features/preview/api/workspace'
import { readStepPicture } from '@/features/preview/hooks/useStepPictures'

/**
 * What the agent does on the session's screen (DT2-B, DT3-A, DT4-A): its computer and browser
 * steps, from the agent events (ComputerStep, BrowserViewportUpdate) and the saved list
 * (GET /session/:id/browser-steps). The chat maps its step rows to them by tool call id; the
 * Computer tab dot and the small window read when the last one came.
 */

/** a step seen in the last 20 s: the agent uses the screen */
export const AGENT_SCREEN_WINDOW_MS = 20_000

export interface ComputerStepRef {
    stepId: string
    toolCallId: string | null
    label: string
    /** when the step was taken (the worker's clock) */
    at: number
    /** false when the step is known to have no picture */
    hasPicture: boolean
}

export interface ComputerActivitySnapshot {
    /** the steps known here, oldest first */
    steps: ComputerStepRef[]
    /** when the last live step came, on this browser's clock; null: none since the page opened */
    lastStepAt: number | null
}

const EMPTY: ComputerActivitySnapshot = { steps: [], lastStepAt: null }
// the server keeps 300 steps of a session
const MAX_STEPS = 300

const activity = new Map<string, ComputerActivitySnapshot>()
const listeners = new Map<string, Set<() => void>>()

export const getComputerActivity = (sessionId: string): ComputerActivitySnapshot =>
    activity.get(sessionId) ?? EMPTY

const publish = (sessionId: string, next: ComputerActivitySnapshot) => {
    activity.set(sessionId, next)
    listeners.get(sessionId)?.forEach((listener) => listener())
}

export const subscribeComputerActivity = (sessionId: string, listener: () => void) => {
    let set = listeners.get(sessionId)
    if (!set) {
        set = new Set()
        listeners.set(sessionId, set)
    }
    set.add(listener)
    return () => {
        set.delete(listener)
    }
}

/** adds steps not known yet (by step id); returns the new snapshot or null when none was new */
const mergeSteps = (
    current: ComputerActivitySnapshot,
    incoming: ComputerStepRef[]
): ComputerStepRef[] | null => {
    const known = new Map(current.steps.map((step) => [step.stepId, step]))
    let changed = false
    for (const step of incoming) {
        const before = known.get(step.stepId)
        if (
            before &&
            before.toolCallId === step.toolCallId &&
            before.hasPicture === step.hasPicture &&
            before.label === step.label
        ) {
            continue
        }
        known.set(step.stepId, {
            ...step,
            // an event and the list may each know only part of it
            toolCallId: step.toolCallId ?? before?.toolCallId ?? null,
            label: step.label || before?.label || '',
        })
        changed = true
    }
    if (!changed) return null
    return [...known.values()].sort((a, b) => a.at - b.at).slice(-MAX_STEPS)
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/**
 * one agent event of the session as a step: ComputerStep and BrowserViewportUpdate, flat or
 * with their fields in `data`. Null for any other event, or another session's
 */
export const stepOfEvent = (sessionId: string, raw: unknown): ComputerStepRef | null => {
    let event = raw as Record<string, any> | null
    if (typeof raw === 'string') {
        try {
            event = JSON.parse(raw)
        } catch {
            // Intentionally swallowed: an event that is not json is not a step
            return null
        }
    }
    if (!event || typeof event !== 'object') return null
    if (event.type !== 'ComputerStep' && event.type !== 'BrowserViewportUpdate') return null
    const data = event.data && typeof event.data === 'object' ? { ...event, ...event.data } : event
    const eventSession = text(event.sessionId) || text(data.sessionId)
    if (eventSession && eventSession !== sessionId) return null
    const stepId = text(data.stepId)
    if (!stepId) return null
    const at = Number(data.at ?? data.timestamp)
    return {
        stepId,
        toolCallId: text(data.toolCallId) || null,
        label: text(data.label),
        at: Number.isFinite(at) && at > 0 ? at : Date.now(),
        hasPicture:
            typeof data.hasPicture === 'boolean'
                ? data.hasPicture
                : event.type === 'BrowserViewportUpdate'
                  ? Boolean(text(data.screenshot))
                  : true,
    }
}

/**
 * applies one agent event of the session. A new step marks the agent as on the screen now.
 * Returns true when the event was a step
 */
export const applyActivityEvent = (
    sessionId: string,
    raw: unknown,
    now: number = Date.now()
): boolean => {
    const step = stepOfEvent(sessionId, raw)
    if (!step) return false
    const current = getComputerActivity(sessionId)
    const isNew = !current.steps.some((known) => known.stepId === step.stepId)
    const steps = mergeSteps(current, [step])
    if (!steps && !isNew) return true
    publish(sessionId, {
        steps: steps ?? current.steps,
        // the same event heard twice (two listeners) is one step
        lastStepAt: isNew ? now : current.lastStepAt,
    })
    return true
}

const fromSaved = (step: BrowserStep): ComputerStepRef => ({
    stepId: step.id,
    toolCallId: step.toolCallId ?? null,
    label: step.label || step.action || '',
    at: Number(step.at) || 0,
    // a list from before pictures were flagged: ask for the picture
    hasPicture: step.hasPicture !== false,
})

/** the saved steps of the session, read again at most every few seconds */
const LIST_FRESH_MS = 3_000
const loads = new Map<string, { at: number; promise: Promise<void> }>()

export const loadComputerSteps = (sessionId: string): Promise<void> => {
    const last = loads.get(sessionId)
    if (last && Date.now() - last.at < LIST_FRESH_MS) return last.promise
    const promise = workspaceAPI
        .getBrowserSteps(sessionId, MAX_STEPS)
        .then((saved) => {
            const current = getComputerActivity(sessionId)
            const steps = mergeSteps(current, saved.map(fromSaved))
            if (steps) publish(sessionId, { ...current, steps })
        })
        .catch((error: unknown) => {
            console.warn('[computer] could not read the steps', error)
        })
    loads.set(sessionId, { at: Date.now(), promise })
    return promise
}

/** the step a tool call made (its last one), or null */
export const stepOfToolCall = (
    snapshot: ComputerActivitySnapshot,
    toolCallId: string
): ComputerStepRef | null => {
    for (let index = snapshot.steps.length - 1; index >= 0; index--) {
        const step = snapshot.steps[index]!
        if (step.toolCallId === toolCallId) return step
    }
    return null
}

/** the picture of one step (a data URL), read once; the Computer tab's strip shares it */
export const loadStepPicture = (sessionId: string, stepId: string): Promise<string | null> =>
    readStepPicture(sessionId, stepId)

/**
 * DT2-B: the agent uses the screen: a step in the last 20 s, or the screen is live while its
 * turn runs. Never while the user has control
 */
export const isAgentOnScreen = (state: {
    lastStepAt: number | null
    now: number
    screenLive: boolean
    turnRunning: boolean
    userHasControl: boolean
}): boolean => {
    const { lastStepAt, now, screenLive, turnRunning, userHasControl } = state
    if (userHasControl) return false
    if (lastStepAt !== null && now - lastStepAt < AGENT_SCREEN_WINDOW_MS) return true
    return screenLive && turnRunning
}

/** "10:51": the time of a step in the chat's hover picture */
export const stepClock = (at: number): string => {
    const date = new Date(at)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** for tests: forgets every session */
export const resetComputerActivity = () => {
    activity.clear()
    loads.clear()
}
