import {
    createOpenPlanStopCheck,
    createUncheckedWorkStopCheck,
    SILENT_END_START,
    type Agent,
} from '@december/agent'

/**
 * #706: a turn that used tools and ends with no words gets one more answer. One text for
 * every kind of turn: a task, a question, /plan and `--print`.
 */
export const SILENT_END_MESSAGE = `${SILENT_END_START} Write it now. If the user asked a question or asked for a plan, give the full answer. If not, write 1-3 short sentences: what you did, how you checked it, and what is left, if anything. Do not call tools.`

/**
 * #699: the checks a cloud run makes before it takes a text reply as its end, for the
 * terminal: the open plan, then changed code that nothing checked. Set them before the
 * Stop hooks of the user and the task notes, which wrap the hooks they find.
 *
 * `isWaiting`: a background task the model waits on still runs. It ends its turn to wait
 * for the note, so open plan items are right then.
 */
export function addStopChecks(agent: Agent, isWaiting: () => boolean): void {
    const getMessages = () => agent.messages
    const checks = [createOpenPlanStopCheck(getMessages), createUncheckedWorkStopCheck(getMessages)]
    const previous = agent.hooks?.beforeStop
    agent.hooks = {
        ...agent.hooks,
        silentEndMessage: agent.hooks?.silentEndMessage ?? SILENT_END_MESSAGE,
        beforeStop: async () => {
            const earlier = (await previous?.()) || undefined
            if (earlier?.continue) return earlier
            // /plan and ask mode end with a plan or an answer, not with work
            if (agent.isReadOnlyRun || isWaiting()) return earlier
            for (const check of checks) {
                const result = await check()
                if (result) return result
            }
            return earlier
        },
    }
}
