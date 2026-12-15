import type { Message } from '@/features/chat/types'
import type { SessionUsageTotals } from '@/features/sessions/api/session'

import { formatElapsed } from '@/features/chat/lib/activity'
import { summarizeFileChanges, type FilesSummary } from '@/features/chat/lib/toolSteps'
import { groupChatRows, turnDurationMs } from '@/features/chat/lib/turnItems'

/** a count of tokens, short: "512", "86.2k", "500k", "1.2M" */
export const shortTokens = (tokens: number): string => {
    const short = (value: number, unit: string) =>
        `${value >= 100 ? Math.round(value) : Number(value.toFixed(1))}${unit}`
    if (tokens >= 1_000_000) return short(tokens / 1_000_000, 'M')
    if (tokens >= 1_000) return short(tokens / 1_000, 'k')
    return String(tokens)
}

/** the time worked, as the Worked row says it: "40s", "18m 40s"; "1h 15m" from an hour up */
export const formatWorked = (ms: number): string => {
    const minutes = Math.floor(ms / 60_000)
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : formatElapsed(ms)
}

/**
 * The time December worked in a chat: each turn's time (the same time its Worked row
 * shows), added up, and the number of turns that have one. null with no such turn.
 */
export const timeWorked = (messages: Message[]): { ms: number; turns: number } | null => {
    let prompt: Message | undefined
    let ms = 0
    let turns = 0
    for (const row of groupChatRows(messages)) {
        if (row.type === 'user') {
            prompt = row.message
            continue
        }
        if (row.type !== 'turn') continue
        const duration = turnDurationMs(prompt?.createdAt, row.messages)
        if (duration === null) continue
        ms += duration
        turns += 1
    }
    return turns > 0 ? { ms, turns } : null
}

/** the files the whole chat changed */
export const chatChanges = (messages: Message[]): FilesSummary =>
    summarizeFileChanges(messages.flatMap((message) => message.blocks ?? []))

/** the name of a model: its name from the model list ("Claude Sonnet 5.5"), else its id
 * without a provider in front ("my-model" for "openrouter/my-model") */
export const modelName = (model: string, label?: string | null): string =>
    label || model.split('/').pop() || model

/** one row per model the session used, its tokens and cost added up over both sources */
export const usageByModel = (usage: SessionUsageTotals) => {
    const models = new Map<
        string,
        { model: string; name: string; costInCents: number; ownKeyOnly: boolean }
    >()
    for (const row of usage.byModel) {
        const seen = models.get(row.model)
        models.set(row.model, {
            model: row.model,
            name: seen?.name ?? modelName(row.model, row.modelLabel),
            costInCents: (seen?.costInCents ?? 0) + row.costInCents,
            ownKeyOnly: (seen?.ownKeyOnly ?? true) && row.billingSource === 'OWN_KEY',
        })
    }
    return [...models.values()]
}

/** what one model cost: "your key", "under $0.01" for a cost below a cent, else dollars */
export const modelCostWords = (
    row: { costInCents: number; ownKeyOnly: boolean },
    formatUsd: (cents: number) => string
): string => {
    if (row.ownKeyOnly) return 'your key'
    if (row.costInCents > 0 && row.costInCents < 1) return 'under $0.01'
    return formatUsd(row.costInCents)
}

/** a session id short enough for one row: the first and last 8 characters */
export const shortSessionId = (id: string): string =>
    id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-8)}` : id

/** "Open", not "open" or "OPEN" */
export const prStateWord = (state: string): string =>
    state ? `${state.charAt(0).toUpperCase()}${state.slice(1).toLowerCase()}` : state
