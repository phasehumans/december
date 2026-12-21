import type { Message, MessageBlock } from '@/features/chat/types'

/** One step of the checklist the agent keeps with its update_plan tool */
export interface PlanItem {
    text: string
    status: 'pending' | 'in_progress' | 'done'
}

export interface PlanProgress {
    items: PlanItem[]
    done: number
    total: number
    /** the step in progress, else the first step not done */
    current: PlanItem | null
    allDone: boolean
}

const STATUSES = new Set<PlanItem['status']>(['pending', 'in_progress', 'done'])

/** the items of one update_plan call, or null when the input is not a plan */
export const planItemsFromInput = (input: unknown): PlanItem[] | null => {
    let value: unknown = input
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value)
        } catch {
            // a cut or broken input is not a plan
            return null
        }
    }
    const items = (value as { items?: unknown } | null)?.items
    if (!Array.isArray(items) || items.length === 0) return null
    const plan: PlanItem[] = []
    for (const item of items) {
        const text = typeof item?.text === 'string' ? item.text.trim() : ''
        if (!text) continue
        const status = STATUSES.has(item?.status) ? (item.status as PlanItem['status']) : 'pending'
        plan.push({ text, status })
    }
    return plan.length > 0 ? plan : null
}

type PlanBlock = Extract<MessageBlock, { type: 'command' }>

/** P2-A: the plan tool answers a plan it refused with "Error: ..." as plain text */
export const isRefusedPlanOutput = (output: unknown): boolean =>
    typeof output === 'string' && /^(error|tool execution failed)/i.test(output.trim())

const isPlanBlock = (block: MessageBlock): block is PlanBlock =>
    block.type === 'command' &&
    block.toolName === 'update_plan' &&
    block.status !== 'error' &&
    !isRefusedPlanOutput(block.output)

interface MessagePlans {
    /** the plan of the last update_plan call in the message */
    last: PlanItem[] | null
    /** the plan of the call before that one, in the same message */
    before: PlanItem[] | null
}

// per message, parsed once: the chat reads these for every message on every streamed frame,
// and a message that did not change keeps its object, so only the live one is parsed again
const messagePlans = new WeakMap<Message, MessagePlans>()

const plansOf = (message: Message): MessagePlans => {
    const cached = messagePlans.get(message)
    if (cached) return cached
    let last: PlanItem[] | null = null
    let before: PlanItem[] | null = null
    for (const block of message.blocks ?? []) {
        if (!isPlanBlock(block)) continue
        const items = planItemsFromInput(block.toolInput)
        if (!items) continue
        before = last
        last = items
    }
    const plans = { last, before }
    messagePlans.set(message, plans)
    return plans
}

/** the plan of the last update_plan call in one message, or null */
export const planInMessage = (message: Message): PlanItem[] | null => plansOf(message).last

/** the session's plan: the last update_plan call in the messages, or null when there is none */
export const latestPlan = (messages: Message[]): PlanItem[] | null => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const items = planInMessage(messages[i]!)
        if (items) return items
    }
    return null
}

export const planProgress = (items: PlanItem[] | null): PlanProgress | null => {
    if (!items || items.length === 0) return null
    const done = items.filter((item) => item.status === 'done').length
    const current =
        items.find((item) => item.status === 'in_progress') ??
        items.find((item) => item.status !== 'done') ??
        null
    return { items, done, total: items.length, current, allDone: done === items.length }
}

/**
 * True for the assistant message whose update_plan calls took the plan to all done: the
 * last plan in it is all done and the plan before it (in this message or earlier) was not.
 * This is the turn that offers "Create pull request" once (PR-C).
 */
export const finishesPlan = (messages: Message[], index: number): boolean => {
    const message = messages[index]
    if (!message || message.role === 'user') return false
    const { last } = plansOf(message)
    let { before } = plansOf(message)
    if (!last || !planProgress(last)?.allDone) return false
    for (let i = index - 1; i >= 0 && !before; i--) before = planInMessage(messages[i]!)
    return !before || !planProgress(before)?.allDone
}
