import { createOpenPlanStopCheck, createUncheckedWorkStopCheck, type Agent } from '@december/agent'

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
