import { prisma } from '@december/database'
import { calculateGenerationCost, readUsageTokens } from '@december/shared'

import type { LLMProvider } from '@december/providers'

/**
 * The free plan run of a person at $0 (review SgKC2kAqZKfZZg95nYvCFi). The server decides
 * a run is free (G2); here the worker gives it its fixed shape (G5) and keeps it under the
 * person's cap (G4). The money is never in the wallet (G1): it is the FreePlan row.
 */

/** the only tools of a free run: read the code and write the plan (G5) */
export const FREE_PLAN_TOOLS = new Set([
    'update_plan',
    'read_file',
    'read',
    'ls',
    'list_dir',
    'find_files',
    'grep_search',
])

/** a free run ends after this many model turns or this long (G5) */
export const FREE_PLAN_MAX_TURNS = 30
export const FREE_PLAN_MAX_MS = 5 * 60 * 1000
/** the longest answer one call of a free run may write (G4) */
export const FREE_PLAN_MAX_OUTPUT_TOKENS = 6000
/** a run that failed on our side under this spend gives the claim back once (G12) */
export const FREE_PLAN_REFUND_BELOW_CENTS = 10

/** the error card of a finished free plan (R2-B): the web shows "Out of credits" */
export const FREE_PLAN_USED_CODE = 'FREE_PLAN_USED'

export class FreePlanBudgetError extends Error {
    constructor() {
        super('The free plan reached its limit.')
        this.name = 'FreePlanBudgetError'
    }
}

export const withFreePlan = (prompt: string): string => `${prompt}

<free-plan>
This is the user's free plan. Do not change anything: you can only read the code.
1. Read the code you need to understand the task. Keep it short: read what matters, not everything.
2. Write the plan with the update_plan tool: 3 to 8 clear steps, each naming the files it changes.
3. Then answer in two or three sentences: what the plan does. Do not ask a question and do not write code.
</free-plan>`

/**
 * The free plan of this run, when the server really gave one: the session's row, taken
 * by this user's message (RUNNING). A job that says free with no such row runs as a normal
 * job, so its credit check stops it.
 */
export const findFreeRun = async (data: { sessionId?: string; userId?: string }) => {
    const { sessionId, userId } = data
    if (!sessionId || !userId) return null
    return prisma.freePlan.findFirst({
        where: { sessionId, userId, state: 'RUNNING' },
        select: { id: true, capInCents: true, spentInCents: true },
    })
}

/** rough tokens of a request: a short count per character, so the guess is on the high side */
const estimateTokens = (value: unknown): number => Math.ceil(JSON.stringify(value ?? '').length / 3)

/**
 * The model client of a free run (G4). Before each call: what the run spent, plus the most
 * this call can cost (all its input as a cache write, and the longest answer), must stay
 * under the cap. Otherwise the call does not go out.
 */
export const createBudgetedLlm = (data: {
    llm: LLMProvider
    model: string
    capInCents: number
    spentInCents: number
}) => {
    const { llm, model, capInCents } = data
    let spent = data.spentInCents
    let exceeded = false

    const worstCaseOf = (inputTokens: number) =>
        calculateGenerationCost({
            modelName: model,
            inputTokens: 0,
            outputTokens: FREE_PLAN_MAX_OUTPUT_TOKENS,
            cacheWriteTokens: inputTokens,
        })

    const wrapped: LLMProvider = {
        ...llm,
        id: llm.id,
        // no search in a free run (G5)
        webSearch: undefined,
        async *stream(messages, tools, systemPrompt, modelOptions, signal) {
            const inputTokens = estimateTokens({ messages, tools, systemPrompt })
            if (spent + worstCaseOf(inputTokens) > capInCents) {
                exceeded = true
                throw new FreePlanBudgetError()
            }
            const requested = Number(modelOptions?.max_tokens) || FREE_PLAN_MAX_OUTPUT_TOKENS
            const options = {
                ...(modelOptions ?? {}),
                max_tokens: Math.min(requested, FREE_PLAN_MAX_OUTPUT_TOKENS),
            }
            for await (const chunk of llm.stream(messages, tools, systemPrompt, options, signal)) {
                if (chunk.type === 'usage') {
                    const tokens = readUsageTokens(chunk)
                    spent += calculateGenerationCost({
                        modelName: chunk.model || model,
                        inputTokens: tokens.inputTokens,
                        outputTokens: tokens.outputTokens,
                        cacheWriteTokens: tokens.cacheWriteTokens,
                        cacheReadTokens: tokens.cacheReadTokens,
                    })
                }
                yield chunk
            }
        },
    }

    return {
        llm: wrapped,
        /** the cap stopped a call */
        exceeded: () => exceeded,
    }
}

/**
 * The end of a free run: DONE, or FAILED. A run that failed on our side before it wrote a
 * plan, and spent little, gives the claim back once (G12): the next message runs it again.
 */
export const finishFreeRun = async (data: {
    sessionId: string
    failed: boolean
    wrotePlan: boolean
}): Promise<'none' | 'refunded' | 'used'> => {
    const { sessionId, failed, wrotePlan } = data
    const plan = await prisma.freePlan.findFirst({
        where: { sessionId, state: 'RUNNING' },
        select: { id: true, spentInCents: true, retried: true },
    })
    if (!plan) return 'none'
    const refund =
        failed && !wrotePlan && !plan.retried && plan.spentInCents < FREE_PLAN_REFUND_BELOW_CENTS
    await prisma.freePlan.update({
        where: { id: plan.id },
        data: refund
            ? { state: 'CLAIMED', retried: true, startedAt: null }
            : { state: failed ? 'FAILED' : 'DONE', endedAt: new Date() },
    })
    return refund ? 'refunded' : 'used'
}

/** the card after a free run (R2-B) */
export const freePlanUsedEvent = () => ({
    type: 'AgentError',
    code: FREE_PLAN_USED_CODE,
    error: 'Your free credits are used.',
    message: 'Your free credits are used.',
})
