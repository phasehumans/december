import { safeParseJson } from '@december/shared'

import { isSilentEndMessage } from './verify-stop-check'

import type { AgentMessage } from '@december/shared'

/**
 * ST2-B: a cloud run ends when the model answers with text and no tool call. When it does
 * that while its plan (update_plan) still has open items, the stop check sends it back to
 * work, at most OPEN_PLAN_NUDGES_PER_TURN times for one message of the user, so it can
 * never loop.
 */

export const OPEN_PLAN_NUDGES_PER_TURN = 2

const NUDGE_START = 'Continue: these plan items are still open:'

interface PlanItem {
    text: string
    status: string
}

const readPlanItems = (input: unknown): PlanItem[] | null => {
    const parsed = typeof input === 'string' ? safeParseJson(input) : input
    const items = (parsed as { items?: unknown } | null)?.items
    if (!Array.isArray(items)) return null
    return items.filter(
        (item): item is PlanItem =>
            Boolean(item) &&
            typeof (item as PlanItem).text === 'string' &&
            typeof (item as PlanItem).status === 'string'
    )
}

/** a tool result the plan tool refused (validatePlan) or that failed */
const isFailedResult = (content: string) => /^(error|tool execution failed)/i.test(content.trim())

/** the items of the last update_plan call that worked, or [] when the run has no plan */
export const lastPlanItems = (messages: AgentMessage[]): PlanItem[] => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (message?.role !== 'assistant' || !message.toolCalls) continue
        const calls = message.toolCalls.filter((call) => call.name === 'update_plan')
        for (let c = calls.length - 1; c >= 0; c--) {
            const call = calls[c]!
            const result = messages.find(
                (other) => other.role === 'tool' && other.toolCallId === call.id
            )
            if (!result || result.isError || isFailedResult(result.content)) continue
            const items = readPlanItems(call.input)
            if (items) return items
        }
    }
    return []
}

/** the plan items that are not done */
export const openPlanItems = (messages: AgentMessage[]): string[] =>
    lastPlanItems(messages)
        .filter((item) => item.status !== 'done')
        .map((item) => item.text.trim())
        .filter(Boolean)

export const openPlanMessage = (items: string[]): string =>
    [
        NUDGE_START,
        ...items.map((item) => `- ${item}`),
        'Work on them until the task is done. If an item is no longer needed, update the plan and say why. Send update_plan with the finished steps marked done before your last message.',
    ].join('\n')

const isNudge = (message: AgentMessage) =>
    message.role === 'user' && message.content.startsWith(NUDGE_START)

/** the newest message of the user that is not a nudge: the start of the user's turn */
const userTurnOf = (messages: AgentMessage[]): AgentMessage | undefined => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (message?.role !== 'user' || message.isUI) continue
        if (!isNudge(message) && !isSilentEndMessage(message.content)) return message
    }
    return undefined
}

/**
 * The beforeStop hook of a cloud run: `{ continue, message }` while the plan has open items
 * and this turn of the user got fewer than OPEN_PLAN_NUDGES_PER_TURN nudges.
 */
export const createOpenPlanStopCheck = (getMessages: () => AgentMessage[]) => {
    let turnKey: unknown
    let nudges = 0
    return async (): Promise<{ continue: true; message: string } | undefined> => {
        const messages = getMessages()
        const turn = userTurnOf(messages)
        const key = turn?.id ?? turn
        if (key !== turnKey) {
            turnKey = key
            nudges = 0
        }
        if (nudges >= OPEN_PLAN_NUDGES_PER_TURN) return undefined
        const open = openPlanItems(messages)
        if (open.length === 0) return undefined
        nudges += 1
        return { continue: true, message: openPlanMessage(open) }
    }
}
