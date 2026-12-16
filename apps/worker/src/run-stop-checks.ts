/**
 * The checks a cloud run makes before it takes a text reply as its end, in order:
 * the agent's own check, the open plan (ST2-B), work that was changed and never checked
 * (K5), then a background task that ended and that the model has not read (K1). The first
 * check that sends the agent back wins: one message at a time.
 */

import { createOpenPlanStopCheck, createUncheckedWorkStopCheck } from '@december/agent'

import type { AgentMessage } from '@december/shared'

export type StopCheckResult = { continue?: boolean; message?: string } | undefined | void

export type StopCheck = () => Promise<StopCheckResult> | StopCheckResult

/** runs the checks in order and gives the first one that keeps the run going */
export const chainStopChecks =
    (checks: Array<StopCheck | undefined>) => async (): Promise<StopCheckResult> => {
        for (const check of checks) {
            const result = (await check?.()) || undefined
            if (result?.continue) return result
        }
        return undefined
    }

/** the beforeStop hook of a cloud run */
export const createCloudBeforeStop = (data: {
    getMessages: () => AgentMessage[]
    own?: StopCheck
    /**
     * K1: the note about background tasks that ended during the last answer, or ''. The
     * model reads the result before the run ends. Each task has one note, so it cannot loop
     */
    takeTaskNote?: () => Promise<string>
}) => {
    const { getMessages, own, takeTaskNote } = data
    return chainStopChecks([
        own,
        createOpenPlanStopCheck(getMessages),
        createUncheckedWorkStopCheck(getMessages),
        // last: when a check above keeps the run going, the next turn takes the note itself
        takeTaskNote
            ? async () => {
                  const message = await takeTaskNote()
                  return message ? { continue: true, message } : undefined
              }
            : undefined,
    ])
}
