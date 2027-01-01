import type { AgentUsageEvent, UsageKind } from '@december/shared'

/** the fields of a provider `usage` chunk that are charged */
export interface UsageChunk {
    promptTokens?: number
    completionTokens?: number
    cacheCreationInputTokens?: number
    cacheCreation1hInputTokens?: number
    cacheReadInputTokens?: number
    promptTokensExcludeCache?: boolean
    /** 'search': web search tokens that came with an answer */
    kind?: 'search'
    /** the model of these tokens, when it is not the call's model */
    model?: string
    /** web searches the provider ran: charged per search */
    webSearches?: number
}

/** one model call's usage as an AgentUsage event, with its own id for a charge-once */
export const toUsageEvent = (data: {
    chunk: UsageChunk
    model?: string
    kind?: UsageKind
}): AgentUsageEvent => {
    const { chunk, model, kind } = data
    return {
        type: 'AgentUsage',
        promptTokens: chunk.promptTokens || 0,
        completionTokens: chunk.completionTokens || 0,
        cacheCreationInputTokens: chunk.cacheCreationInputTokens,
        ...(chunk.cacheCreation1hInputTokens
            ? { cacheCreation1hInputTokens: chunk.cacheCreation1hInputTokens }
            : {}),
        cacheReadInputTokens: chunk.cacheReadInputTokens,
        promptTokensExcludeCache: chunk.promptTokensExcludeCache,
        model: chunk.model || model,
        ...(chunk.webSearches ? { webSearches: chunk.webSearches } : {}),
        ...((kind ?? chunk.kind) ? { kind: kind ?? chunk.kind } : {}),
        usageId: crypto.randomUUID(),
    }
}

/**
 * Usage of model calls that are not the run's own answers: subagents, skills and
 * compaction. A run attaches itself, so this usage goes out with its events and the
 * worker charges it. Usage reported with no run attached (a background subagent that ends
 * after its run, a /compact between runs) waits and goes out with the next run.
 */
export class UsageSink {
    private listener?: (event: AgentUsageEvent) => void
    private pending: AgentUsageEvent[] = []

    report(event: AgentUsageEvent) {
        if (this.listener) {
            this.listener(event)
        } else {
            this.pending.push(event)
        }
    }

    /** the run's events take the usage from now on, the waiting usage first. returns detach */
    attach(listener: (event: AgentUsageEvent) => void): () => void {
        this.listener = listener
        for (const event of this.pending.splice(0)) listener(event)
        return () => {
            if (this.listener === listener) this.listener = undefined
        }
    }
}

/**
 * Q1-a: a stopped answer sends no usage (the chunk comes last), but the provider still
 * charges December. Its usage is guessed: the output from the text that came, about 4
 * characters a token, and the prompt priced like the call before it. That call's whole
 * prompt is in the cache now, so a provider that caches reads it at the cache price.
 */
export const estimateStoppedUsage = (data: {
    /** the usage of the call before this one in the run, if there was one */
    previous?: UsageChunk
    /** the context size now, in tokens */
    promptTokens: number
    /** characters of text, thinking and tool input that came before the stop */
    outputChars: number
    model?: string
}): AgentUsageEvent => {
    const { previous, promptTokens, outputChars, model } = data
    const completionTokens = Math.ceil(outputChars / 4)
    const cached = (previous?.cacheReadInputTokens || 0) + (previous?.cacheCreationInputTokens || 0)
    let chunk: UsageChunk = { promptTokens, completionTokens }
    if (previous && cached > 0) {
        if (previous.promptTokensExcludeCache) {
            const previousPrompt = (previous.promptTokens || 0) + cached
            chunk = {
                promptTokens: Math.max(0, promptTokens - previousPrompt),
                completionTokens,
                cacheReadInputTokens: previousPrompt,
                promptTokensExcludeCache: true,
            }
        } else {
            const previousPrompt = previous.promptTokens || 0
            chunk = {
                promptTokens: Math.max(promptTokens, previousPrompt),
                completionTokens,
                cacheReadInputTokens: previousPrompt,
            }
        }
    }
    return { ...toUsageEvent({ chunk, model }), estimated: true }
}

/**
 * A subagent's usage goes on to the agent that started it (R1, R2), so the run charges it.
 * Usage of a subagent's own subagents keeps its kind and id on the way up.
 */
export const forwardSubagentUsage = (data: {
    parent: { usage: UsageSink }
    event: AgentUsageEvent
    kind: 'subagent' | 'skill'
    subagentId: string
}) => {
    const { parent, event, kind, subagentId } = data
    const nested = event.kind === 'subagent' || event.kind === 'skill'
    parent.usage.report({
        ...event,
        kind: nested ? event.kind : kind,
        subagentId: (nested && event.subagentId) || subagentId,
    })
}
