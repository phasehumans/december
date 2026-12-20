import Anthropic from '@anthropic-ai/sdk'
import { reasoningLevelsFor } from '@december/shared'

import { MODEL_CATALOG } from '../models.ts'

import { addSource, type ProviderSearchOutcome, type SearchUsage } from './usage.ts'

/** the search tool with dynamic filtering: Claude 4.6 and later */
export const ANTHROPIC_SEARCH_TOOL = 'web_search_20260318'
/** the basic search tool: the Claude models before 4.6 */
export const ANTHROPIC_BASIC_SEARCH_TOOL = 'web_search_20250305'

export type AnthropicSearchTool = typeof ANTHROPIC_SEARCH_TOOL | typeof ANTHROPIC_BASIC_SEARCH_TOOL

/** searches one call may run: each one is billed, and a second query often helps */
const MAX_SEARCHES = 3
/** a paused server turn is continued this many times, then the search ends with what it has */
const MAX_RESUMES = 3
const SEARCH_TIMEOUT_MS = 90_000

// another model reads the answer as a tool result, so it is asked to be short and exact
const SEARCH_SYSTEM =
    'You are the web search step of a coding agent. Another model reads your answer as a tool result. ' +
    'Always search the web before you answer. Then give what the pages say about the query: ' +
    'names, versions, dates, commands and short quotes, each with the URL of its page. ' +
    'Be brief, add no advice and ask no questions. If the search finds nothing useful, say so.'

/** claude-haiku-4.5 in the catalog is claude-haiku-4-5 for the api */
const toApiId = (id: string) => id.replace(/^(claude-[a-z]+-\d+)\.(\d)/, '$1-$2')

/** the version of a Claude api id (claude-opus-4-6 is 4.6); 0 for the claude-3 style ids */
const versionOf = (id: string): number => {
    const match = id.match(/^claude-[a-z]+-(\d+)(?:-(\d))?(?:$|[-@])/)
    return match ? Number(match[1]) + (match[2] ? Number(match[2]) / 10 : 0) : 0
}

/** the search tool a model takes, or null for a model with none (Claude 3 and older) */
export const anthropicSearchToolFor = (model: string): AnthropicSearchTool | null => {
    const id = toApiId(model.toLowerCase().replace(/^anthropic\//, ''))
    if (!id.startsWith('claude-')) return null
    // 4.6 and newer: the models that take `effort`, the same test the provider uses
    if (reasoningLevelsFor({ provider: 'anthropic', model: id }).includes('max')) {
        return ANTHROPIC_SEARCH_TOOL
    }
    if (versionOf(id) >= 4) return ANTHROPIC_BASIC_SEARCH_TOOL
    if (/^claude-3-(?:7-sonnet|5-haiku|5-sonnet-20241022)/.test(id)) {
        return ANTHROPIC_BASIC_SEARCH_TOOL
    }
    return null
}

/** the provider's small model, read from the model catalog: the newest Haiku */
export const smallAnthropicModel = (): string | undefined =>
    (MODEL_CATALOG.providers.anthropic?.models ?? [])
        .map((model) => toApiId(model.id))
        .filter((id) => /^claude-haiku-\d/.test(id))
        .sort((a, b) => versionOf(b) - versionOf(a))[0]

/**
 * The model of a search and its tool: the session's model when it can search, so the
 * tokens are charged at the rate of the session, else the provider's small model.
 */
export const pickAnthropicSearchModel = (
    sessionModel?: string
): { model: string; tool: AnthropicSearchTool } | null => {
    for (const candidate of [sessionModel, smallAnthropicModel()]) {
        if (!candidate) continue
        const model = toApiId(candidate.replace(/^anthropic\//, ''))
        const tool = anthropicSearchToolFor(model)
        if (tool) return { model, tool }
    }
    return null
}

export interface AnthropicSearchParse {
    text: string
    sources: Array<{ title?: string; url: string }>
    /** the answer holds a search result, a search error or a citation of a page */
    searched: boolean
    /** the error of the search, when no search of the answer worked */
    errorCode?: string
}

const isToolBlock = (type: unknown) =>
    type === 'server_tool_use' || (typeof type === 'string' && type.endsWith('_tool_result'))

/**
 * Reads the content blocks of a search answer. The text is what the model wrote after
 * its last search (the lines before a search only say what it will look for). The
 * sources are the pages the text cites, then the other pages the searches returned.
 */
export const parseAnthropicSearchBlocks = (blocks: readonly unknown[]): AnthropicSearchParse => {
    const cited: AnthropicSearchParse['sources'] = []
    const found: AnthropicSearchParse['sources'] = []
    const before: string[] = []
    let answer = ''
    let searched = false
    let worked = false
    let errorCode: string | undefined

    for (const raw of blocks) {
        const block = raw as Record<string, any> | null
        if (!block || typeof block !== 'object') continue

        if (block.type === 'text') {
            // one sentence comes as several text blocks, cut where a citation starts
            if (typeof block.text === 'string') answer += block.text
            for (const citation of Array.isArray(block.citations) ? block.citations : []) {
                if (citation?.type !== 'web_search_result_location') continue
                searched = true
                addSource(cited, citation)
            }
            continue
        }

        if (!isToolBlock(block.type)) continue
        if (answer.trim()) before.push(answer.trim())
        answer = ''

        if (block.type !== 'web_search_tool_result') continue
        searched = true
        if (Array.isArray(block.content)) {
            worked = true
            for (const result of block.content) {
                if (result?.type === 'web_search_result') addSource(found, result)
            }
        } else if (typeof block.content?.error_code === 'string') {
            // a failed search is an object here, not a list, and the request is still a 200
            errorCode = block.content.error_code
        }
    }

    const sources = [...cited]
    for (const source of found) addSource(sources, source)
    return {
        text: answer.trim() || before.join('\n\n'),
        sources,
        searched,
        ...(!worked && errorCode ? { errorCode } : {}),
    }
}

/** the tokens of one answer, in the fields of a `usage` stream chunk */
export const anthropicSearchUsage = (usage: unknown): SearchUsage => {
    const raw = (usage ?? {}) as Record<string, unknown>
    const count = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)
    return {
        promptTokens: count(raw.input_tokens),
        completionTokens: count(raw.output_tokens),
        cacheCreationInputTokens: count(raw.cache_creation_input_tokens) || undefined,
        cacheReadInputTokens: count(raw.cache_read_input_tokens) || undefined,
    }
}

export interface AnthropicWebSearchInput {
    client: Anthropic
    query: string
    /** the session's model */
    model?: string
    signal?: AbortSignal
    /** called with the tokens of every answer, also of a search that fails after it */
    onUsage?: (usage: SearchUsage) => void
}

const runSearch = async (
    data: AnthropicWebSearchInput & { model: string; tool: AnthropicSearchTool }
): Promise<ProviderSearchOutcome> => {
    const { client, query, model, tool, signal, onUsage } = data
    const takesEffort = reasoningLevelsFor({ provider: 'anthropic', model }).includes('max')
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: query }]
    const blocks: unknown[] = []
    let searches = 0
    let container: string | undefined

    for (let call = 0; call <= MAX_RESUMES; call++) {
        const message = await client.messages.create(
            {
                model,
                // the output cap of the oldest search models is 8192
                max_tokens: takesEffort ? 16000 : 8192,
                system: SEARCH_SYSTEM,
                messages,
                tools: [{ type: tool, name: 'web_search', max_uses: MAX_SEARCHES }],
                ...(takesEffort ? { output_config: { effort: 'low' as const } } : {}),
                ...(container ? { container } : {}),
            },
            { signal, timeout: SEARCH_TIMEOUT_MS, maxRetries: 1 }
        )
        blocks.push(...(Array.isArray(message.content) ? message.content : []))
        const searchedNow = message.usage?.server_tool_use?.web_search_requests ?? 0
        onUsage?.({
            ...anthropicSearchUsage(message.usage),
            model,
            ...(searchedNow > 0 ? { webSearches: searchedNow } : {}),
        })
        searches += searchedNow

        if (message.stop_reason === 'refusal') throw new Error('Claude declined this search.')
        if (message.stop_reason !== 'pause_turn') break
        // a paused server turn goes on when the answer is sent back as it is; the
        // container holds the state of the search tool's code step
        container = message.container?.id ?? container
        messages.push({ role: 'assistant', content: message.content })
    }

    const parsed = parseAnthropicSearchBlocks(blocks)
    if (!parsed.searched && searches === 0) {
        // an answer from memory is not a search: the caller uses its next source
        throw new Error('Claude answered without a web search.')
    }
    if (parsed.errorCode && parsed.sources.length === 0) {
        throw new Error(`Claude web search failed: ${parsed.errorCode}.`)
    }
    if (!parsed.text && parsed.sources.length === 0) {
        throw new Error('Claude web search returned nothing.')
    }
    return { text: parsed.text, sources: parsed.sources, model }
}

/**
 * One web search with Claude's server search tool: the model searches on Anthropic's
 * side and answers with the pages it used. Throws when no search ran or it failed.
 */
export const anthropicWebSearch = async (
    data: AnthropicWebSearchInput
): Promise<ProviderSearchOutcome> => {
    const picked = pickAnthropicSearchModel(data.model)
    if (!picked) throw new Error('No Claude model with web search is known.')
    try {
        return await runSearch({ ...data, ...picked })
    } catch (error) {
        // a model the newer tool does not take yet: every search model takes the basic one
        const refusedTool =
            picked.tool === ANTHROPIC_SEARCH_TOOL && error instanceof Anthropic.BadRequestError
        if (!refusedTool || data.signal?.aborted) throw error
        return runSearch({ ...data, model: picked.model, tool: ANTHROPIC_BASIC_SEARCH_TOOL })
    }
}
