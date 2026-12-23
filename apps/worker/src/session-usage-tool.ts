/**
 * The session_usage tool of a cloud run (#687): the real cost and tokens of the session, so
 * the agent answers "why did this cost x" from the records and does not guess. It only reads,
 * and only the session of the run: the ids come from the run, never from the model. The sums
 * follow the Usage page (billing.repository.ts findUsageGroups), so both show the same numbers.
 */
import { prisma } from '@december/database'
import { findMetadataModelName } from '@december/providers'
import { isGithubRun } from '@december/shared'

import type { Tool } from '@december/shared'

export const SESSION_USAGE_TOOL_NAME = 'session_usage'

export const SESSION_USAGE_ERROR =
    'Error: December could not read the usage of this session. Tell the user the numbers are not available now, and do not guess them.'

type SessionUsageDb = Pick<typeof prisma, 'session' | 'usageEvent'>

const USAGE_SELECT = {
    model: true,
    inputTokens: true,
    outputTokens: true,
    costInCents: true,
    billingSource: true,
    metadata: true,
} as const

interface UsageRow {
    model: string
    /** every input token: not cached, cache writes and cache reads */
    inputTokens: number
    outputTokens: number
    /** cents with a fraction */
    costInCents: number
    billingSource: 'CREDITS' | 'OWN_KEY'
    metadata: unknown
}

type PaidBy = 'credits' | 'own key' | 'free plan'

interface UsageSum {
    calls: number
    costInCents: number
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
}

const emptySum = (): UsageSum => ({
    calls: 0,
    costInCents: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
})

const readMetadata = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}

const toCount = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

const paidByOf = (row: UsageRow, metadata: Record<string, unknown>): PaidBy => {
    if (metadata.freePlan === true) return 'free plan'
    return row.billingSource === 'OWN_KEY' ? 'own key' : 'credits'
}

const addRow = (sum: UsageSum, row: UsageRow, metadata: Record<string, unknown>) => {
    sum.calls += 1
    sum.inputTokens += row.inputTokens
    sum.outputTokens += row.outputTokens
    sum.cacheReadTokens += toCount(metadata.cacheReadTokens)
    sum.cacheWriteTokens += toCount(metadata.cacheWriteTokens)
    // the saved cost of an own-key call is not a charge: it never goes into a total
    if (paidByOf(row, metadata) === 'credits') sum.costInCents += row.costInCents
}

/** cents as dollars, like the Usage page; a cost under one cent does not read as zero */
const formatCost = (cents: number): string =>
    cents > 0 && cents < 1 ? 'less than $0.01' : `$${(cents / 100).toFixed(2)}`

const formatCount = (count: number): string => Math.round(count).toLocaleString('en-US')

const plural = (count: number, word: string): string =>
    `${formatCount(count)} ${count === 1 ? word : `${word}s`}`

const formatInput = (sum: UsageSum): string => {
    const notCached = Math.max(0, sum.inputTokens - sum.cacheReadTokens - sum.cacheWriteTokens)
    return `${formatCount(sum.inputTokens)} (cache read ${formatCount(sum.cacheReadTokens)}, cache write ${formatCount(sum.cacheWriteTokens)}, not cached ${formatCount(notCached)})`
}

const PAID_BY_TEXT: Record<Exclude<PaidBy, 'credits'>, string> = {
    'own key': "user's own key, no December credits",
    'free plan': 'free plan, $0.00',
}

export const formatSessionUsage = (rows: UsageRow[]): string => {
    if (rows.length === 0) {
        return 'No model calls are recorded for this session yet. The current call is counted after it ends.'
    }

    const total = emptySum()
    const paid = new Map<PaidBy, number>()
    const kinds = new Map<string, number>()
    const groups = new Map<string, { model: string; paidBy: PaidBy; sum: UsageSum }>()
    let webSearches = 0
    let estimatedCalls = 0

    for (const row of rows) {
        const metadata = readMetadata(row.metadata)
        const paidBy = paidByOf(row, metadata)
        const model = findMetadataModelName(row.model) || row.model
        const kind = typeof metadata.kind === 'string' ? metadata.kind : 'agent'
        const key = `${paidBy}:${model}`
        const group = groups.get(key) ?? { model, paidBy, sum: emptySum() }
        groups.set(key, group)
        addRow(group.sum, row, metadata)
        addRow(total, row, metadata)
        paid.set(paidBy, (paid.get(paidBy) ?? 0) + 1)
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
        webSearches += toCount(metadata.webSearches)
        if (metadata.estimated === true) estimatedCalls += 1
    }

    const sorted = [...groups.values()].sort(
        (a, b) =>
            b.sum.costInCents - a.sum.costInCents ||
            b.sum.inputTokens + b.sum.outputTokens - (a.sum.inputTokens + a.sum.outputTokens)
    )
    const kindText = [...kinds].map(([kind, count]) => `${kind} ${formatCount(count)}`).join(', ')
    const lines = [
        'Recorded usage of this session:',
        `December credits charged: ${formatCost(total.costInCents)}`,
        `Model calls: ${formatCount(total.calls)}${kinds.size > 1 ? ` (${kindText})` : ''}`,
        `Input tokens: ${formatInput(total)}`,
        `Output tokens: ${formatCount(total.outputTokens)}`,
        `Average input of one call: ${formatCount(total.inputTokens / total.calls)} tokens`,
    ]
    if (webSearches > 0) lines.push(`Web searches with a fee: ${formatCount(webSearches)}`)

    if (sorted.length === 1) {
        lines.push(`Model: ${sorted[0]!.model}`)
    } else {
        lines.push('Split by model:')
        for (const { model, paidBy, sum } of sorted) {
            const cost =
                paidBy === 'credits'
                    ? `${formatCost(sum.costInCents)} of December credits`
                    : PAID_BY_TEXT[paidBy]
            lines.push(
                `- ${model}: ${cost}, ${plural(sum.calls, 'call')}, input ${formatInput(sum)}, output ${formatCount(sum.outputTokens)}`
            )
        }
    }

    const ownKeyCalls = paid.get('own key') ?? 0
    if (ownKeyCalls > 0) {
        lines.push(
            `${plural(ownKeyCalls, 'call')} ran on the user's own key. December did not charge credits for them. The provider of the key bills them, and December does not know that amount.`
        )
    }
    const freeCalls = paid.get('free plan') ?? 0
    if (freeCalls > 0) lines.push(`${plural(freeCalls, 'call')} ran on the free plan, at no cost.`)
    if (estimatedCalls > 0) {
        lines.push(
            `The token counts of ${plural(estimatedCalls, 'stopped call')} are estimates, because the provider sent no count.`
        )
    }
    lines.push('The current model call may not be counted yet, and the calls after it are not.')
    return lines.join('\n')
}

/** The tool for a run, or null for a run with no session or no user to read the usage of. */
export const sessionUsageToolFor = (data: {
    sessionId: string | undefined
    userId: string | undefined
    db?: SessionUsageDb
}): Tool<unknown> | null => {
    const { sessionId, userId, db = prisma } = data
    if (!sessionId || !userId) return null
    return {
        name: SESSION_USAGE_TOOL_NAME,
        description:
            'Read the recorded cost and token usage of this session. Call it only when the user asks about cost, credits or usage. ' +
            'Answer with the real numbers and the main reasons they support (long context sent again on each call, cache writes, screenshots you took). Do not guess.',
        inputSchema: { type: 'object', properties: {} },
        // the input is not read: no argument of the model can name another session
        execute: async () => {
            try {
                const session = await db.session.findFirst({
                    where: { id: sessionId, userId },
                    select: { githubRun: true },
                })
                if (!session) return SESSION_USAGE_ERROR
                // the answer of a GitHub run is a comment other people read
                if (isGithubRun(session.githubRun)) {
                    return 'The cost of this session is private, and this answer can be read by others on GitHub. Tell the user to open Usage in the December settings.'
                }
                const rows = await db.usageEvent.findMany({
                    where: { sessionId, userId },
                    select: USAGE_SELECT,
                })
                return formatSessionUsage(rows)
            } catch (error) {
                console.warn(
                    `[SESSION USAGE] could not read the usage of '${sessionId}':`,
                    (error as Error)?.message
                )
                return SESSION_USAGE_ERROR
            }
        },
    }
}
