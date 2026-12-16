/**
 * GPT models on OpenAI's own endpoint, over the Responses API. A reasoning model returns its
 * reasoning as encrypted items. They are saved with the answer and go back on the next call,
 * so the model keeps its reasoning from one tool call to the next (Chat Completions drops it).
 */
import { isContextOverflowError } from '../context-window.ts'
import { supportsModelThinking } from '../models.ts'
import { sanitizeOpenAIToolCallId } from '../normalizer/openai.ts'

import {
    buildResponsesInput,
    responsesEventChunks,
    responsesFunctionTools,
    responsesUsageChunk,
} from './responses-shared.ts'

import type { ResponsesToolCalls } from './responses-shared.ts'
import type { Message, ProviderStreamChunk, ProviderTool } from '../types.ts'
import type OpenAI from 'openai'

// the web search of this api lives beside the searches of the other providers; the name
// it had in this file stays for the code that imports it from here
export { openaiWebSearch as openAIWebSearch } from '../web-search/openai.ts'

/** the provider id on the saved output of an answer (Message.providerBlocks) */
export const OPENAI_BLOCKS_PROVIDER = 'openai'

/** the one block of Message.providerBlocks: the output items of an answer and its model */
export interface SavedResponseOutput {
    type: 'response_output'
    model: string
    items: Record<string, any>[]
}

/** the smallest `max_output_tokens` the api takes */
const MIN_OUTPUT_TOKENS = 16
/** the longest `prompt_cache_key` the api takes */
const MAX_CACHE_KEY_LENGTH = 64
/** a rejected request is repaired and sent again at most this many times (one for each repair) */
const MAX_REPAIRS = 4
/** a failed response with one of these codes says nothing about the saved items */
const UNRELATED_FAILURES = new Set(['rate_limit_exceeded', 'server_error'])

const REPLAY_ITEM_TYPES = new Set(['reasoning', 'message', 'function_call'])

/** what one provider instance learned from rejected requests */
export interface OpenAIResponsesState {
    /** reasoning items the api refused: their answers go back as plain items from then on */
    rejectedReasoning: Set<string>
    /** the account gets no reasoning summaries (an organization that is not verified) */
    noSummary: boolean
    /** models that refused `include: reasoning.encrypted_content` */
    noEncryptedReasoning: Set<string>
}

export function createOpenAIResponsesState(): OpenAIResponsesState {
    return { rejectedReasoning: new Set(), noSummary: false, noEncryptedReasoning: new Set() }
}

/** the efforts a request can carry: the two above high go to the models that list them */
export type ResponsesReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface OpenAIResponsesRequest {
    client: OpenAI
    state: OpenAIResponsesState
    /** the model id as the api takes it */
    model: string
    messages: Message[]
    tools?: ProviderTool[]
    systemPrompt?: string
    /** the effort to ask for; none when the level is off or the model has no reasoning */
    reasoningEffort?: ResponsesReasoningEffort
    modelOptions?: Record<string, any>
    signal?: AbortSignal
}

/** the history with call ids the api takes (the history of another provider can hold other ids) */
function withOpenAICallIds(messages: Message[]): Message[] {
    const idMap = new Map<string, string>()
    return messages.map((msg) => {
        if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
            return {
                ...msg,
                toolCalls: msg.toolCalls.map((tc) => ({
                    ...tc,
                    id: sanitizeOpenAIToolCallId(tc.id, idMap),
                })),
            }
        }
        if (msg.role === 'tool') {
            return { ...msg, toolCallId: sanitizeOpenAIToolCallId(msg.toolCallId, idMap) }
        }
        return msg
    })
}

function toArguments(input: unknown): string {
    if (typeof input === 'string') return input.trim() ? input : '{}'
    return JSON.stringify(input || {})
}

/** an assistant message with no saved output: its text, then its function calls */
function plainAssistantItems(msg: Message): any[] {
    const items: any[] = []
    if (msg.content) {
        items.push({
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: msg.content }],
        })
    }
    for (const tc of msg.toolCalls || []) {
        items.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.name,
            arguments: toArguments(tc.input),
        })
    }
    return items
}

/** the name a reasoning item is remembered by when the api refuses it */
function reasoningKey(item: Record<string, any>): string {
    return typeof item.id === 'string' && item.id ? item.id : String(item.encrypted_content)
}

/**
 * A saved output item as an input item. The ids stay out: with `store: false` the api keeps
 * no items, so the encrypted content and the order are all it needs.
 */
function toInputItem(item: Record<string, any>): any | null {
    if (item.type === 'reasoning') {
        return {
            type: 'reasoning',
            summary: Array.isArray(item.summary) ? item.summary : [],
            encrypted_content: item.encrypted_content,
        }
    }
    if (item.type === 'function_call') {
        return {
            type: 'function_call',
            call_id: item.call_id,
            name: item.name,
            arguments: toArguments(item.arguments),
        }
    }
    const content: any[] = []
    for (const part of Array.isArray(item.content) ? item.content : []) {
        if (part?.type === 'output_text' && part.text) {
            content.push({ type: 'output_text', text: part.text })
        } else if (part?.type === 'refusal' && part.refusal) {
            content.push({ type: 'refusal', refusal: part.refusal })
        }
    }
    if (content.length === 0) return null
    return {
        type: 'message',
        role: 'assistant',
        content,
        // the newer models read the phase of their earlier messages
        ...(item.phase ? { phase: item.phase } : {}),
    }
}

/**
 * The saved output of an assistant message, ready to send again, or null when it must go as
 * plain items: an answer of another provider or model, a reasoning item with no encrypted
 * content or one the api refused before, or tool calls that are not the ones of the message.
 */
function replaySavedOutput(data: {
    msg: Message
    model: string
    state: OpenAIResponsesState
}): { items: any[]; reasoning: string[] } | null {
    const { msg, model, state } = data
    const saved = msg.providerBlocks
    if (!saved || saved.provider !== OPENAI_BLOCKS_PROVIDER || saved.blocks.length !== 1) {
        return null
    }
    const block = saved.blocks[0] as SavedResponseOutput | undefined
    if (!block || block.type !== 'response_output' || block.model !== model) return null
    if (!Array.isArray(block.items)) return null

    const items = block.items.filter(
        (item) => item && typeof item === 'object' && REPLAY_ITEM_TYPES.has(item.type)
    )
    const reasoning: string[] = []
    for (const item of items) {
        if (item.type !== 'reasoning') continue
        if (typeof item.encrypted_content !== 'string' || !item.encrypted_content) return null
        const key = reasoningKey(item)
        if (state.rejectedReasoning.has(key)) return null
        reasoning.push(key)
    }
    // a reasoning item goes with the item after it: one at the end has nothing to go with
    while (items.length > 0 && items[items.length - 1]!.type === 'reasoning') {
        items.pop()
        reasoning.pop()
    }
    if (reasoning.length === 0 && !items.some((item) => item.type === 'message' && item.phase)) {
        return null
    }

    const savedCalls = items
        .filter((item) => item.type === 'function_call')
        .map((item) => String(item.call_id))
        .sort()
    const calls = (msg.toolCalls || []).map((tc) => tc.id).sort()
    if (savedCalls.length !== calls.length || savedCalls.some((id, i) => id !== calls[i])) {
        return null
    }

    const input = items.map(toInputItem).filter(Boolean)
    return input.length > 0 ? { items: input, reasoning } : null
}

/** the request of one model call, and the reasoning items it sends back */
function buildRequest(
    data: OpenAIResponsesRequest,
    sendEffort: boolean
): { params: OpenAI.Responses.ResponseCreateParamsStreaming; replayed: string[] } {
    const { state, model, messages, tools, systemPrompt, reasoningEffort, modelOptions } = data
    const keepsReasoning = supportsModelThinking(model) && !state.noEncryptedReasoning.has(model)
    const replayed: string[] = []

    const input = buildResponsesInput(withOpenAICallIds(messages), {
        systemPrompt,
        keepSystemMessages: true,
        assistantItems: (msg) => {
            const saved = keepsReasoning ? replaySavedOutput({ msg, model, state }) : null
            if (!saved) return plainAssistantItems(msg)
            replayed.push(...saved.reasoning)
            return saved.items
        },
    })

    const params: OpenAI.Responses.ResponseCreateParamsStreaming = {
        model,
        input: input as OpenAI.Responses.ResponseInput,
        stream: true,
        // nothing is kept at openai: the history goes with each request
        store: false,
    }
    if (systemPrompt) params.instructions = systemPrompt
    if (keepsReasoning) params.include = ['reasoning.encrypted_content']

    const functionTools = responsesFunctionTools(tools)
    if (functionTools) {
        // strict is the default here, and it refuses a schema with optional fields
        params.tools = functionTools.map((tool) => ({ ...tool, strict: false }))
    }

    if (reasoningEffort) {
        const reasoning: NonNullable<OpenAI.Responses.ResponseCreateParamsStreaming['reasoning']> =
            {}
        // the sdk's type lags the api: xhigh and max are sent as the model's list names them
        if (sendEffort) reasoning.effort = reasoningEffort as typeof reasoning.effort
        if (!state.noSummary) reasoning.summary = 'auto'
        if (Object.keys(reasoning).length > 0) params.reasoning = reasoning
    }

    if (typeof modelOptions?.temperature === 'number') params.temperature = modelOptions.temperature
    const maxTokens = Number(modelOptions?.max_tokens)
    if (Number.isFinite(maxTokens) && maxTokens > 0) {
        params.max_output_tokens = Math.max(MIN_OUTPUT_TOKENS, Math.floor(maxTokens))
    }
    // one key for the whole session keeps its requests on the same prompt cache
    const sessionId = modelOptions?.sessionId
    if (typeof sessionId === 'string' && sessionId.trim()) {
        params.prompt_cache_key = sessionId.trim().slice(0, MAX_CACHE_KEY_LENGTH)
    }

    return { params, replayed }
}

/** an error the api reported inside a response, not as the http answer */
type ResponseFailure = Error & { responseFailure?: boolean; code?: string; param?: string }

/** an error of the stream (an `error` event or a failed response) as an Error with its code */
function streamError(
    error:
        | { message?: string | null; code?: string | null; param?: string | null }
        | null
        | undefined
): Error {
    const code = typeof error?.code === 'string' && error.code ? error.code : undefined
    const base = error?.message || 'The OpenAI response failed'
    // the code stays in the text: the agent loop sorts rate limits and long contexts by it
    const err = new Error(
        code && !base.includes(code) ? `${base} (${code})` : base
    ) as ResponseFailure
    err.responseFailure = true
    if (code) err.code = code
    if (typeof error?.param === 'string') err.param = error.param
    return err
}

/** the saved output of a finished answer: kept when it has something a plain history loses */
function savedOutput(model: string, output: unknown): SavedResponseOutput | null {
    if (!Array.isArray(output)) return null
    const items = output.filter(
        (item) => item && typeof item === 'object' && REPLAY_ITEM_TYPES.has(item.type)
    )
    const worthKeeping = items.some(
        (item) =>
            (item.type === 'reasoning' && typeof item.encrypted_content === 'string') ||
            (item.type === 'message' && item.phase)
    )
    return worthKeeping ? { type: 'response_output', model, items } : null
}

/** sends the request; a request the api rejects for a known reason is repaired and sent again */
async function openResponseStream(
    data: OpenAIResponsesRequest
): Promise<{ stream: AsyncIterable<any>; replayed: string[] }> {
    const { client, state, model, signal } = data
    let sendEffort = true
    for (let attempt = 0; ; attempt++) {
        const request = buildRequest(data, sendEffort)
        try {
            const stream = await client.responses.create(request.params, { signal })
            return { stream, replayed: request.replayed }
        } catch (err: any) {
            if (attempt >= MAX_REPAIRS) throw err
            const text = String(err?.message || err || '').toLowerCase()
            const param = typeof err?.param === 'string' ? err.param : ''
            if (
                request.params.reasoning?.summary &&
                (param === 'reasoning.summary' || /reasoning\.summary|reasoning summar/.test(text))
            ) {
                state.noSummary = true
            } else if (
                request.params.reasoning?.effort &&
                (param === 'reasoning.effort' ||
                    /reasoning\.effort|reasoning_effort|reasoning effort/.test(text))
            ) {
                sendEffort = false
            } else if (
                request.replayed.length > 0 &&
                err?.status === 400 &&
                !isContextOverflowError(text)
            ) {
                // a saved reasoning item the api does not take (another account, a changed
                // history): the turn goes on without the saved items
                for (const key of request.replayed) state.rejectedReasoning.add(key)
            } else if (request.params.include && /encrypted[ _]content/.test(text)) {
                state.noEncryptedReasoning.add(model)
            } else {
                throw err
            }
        }
    }
}

/** the chunks of one response stream; the saved output of the answer comes last */
async function* readResponseStream(
    stream: AsyncIterable<any>,
    model: string
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
    const toolCalls: ResponsesToolCalls = new Map()
    // the finished items of the answer, by output index
    const output: Record<string, any>[] = []

    for await (const event of stream) {
        if (!event || typeof event.type !== 'string') continue
        if (event.type === 'error') throw streamError(event)
        if (event.type === 'response.failed') throw streamError(event.response?.error)

        if (event.type === 'response.completed' || event.type === 'response.incomplete') {
            const usage = event.response?.usage
            if (usage) yield responsesUsageChunk(usage)
            // an answer cut short is not saved: its last item can be half written
            if (event.type === 'response.completed') {
                const finished = output.filter(Boolean)
                const saved = savedOutput(
                    model,
                    finished.length > 0 ? finished : event.response?.output
                )
                if (saved) {
                    yield {
                        type: 'provider_blocks',
                        provider: OPENAI_BLOCKS_PROVIDER,
                        blocks: [saved],
                    }
                }
            }
            continue
        }

        if (event.type === 'response.output_item.done' && event.item) {
            output[typeof event.output_index === 'number' ? event.output_index : output.length] =
                event.item
        }

        let shown = false
        if (event.type === 'response.refusal.delta' && event.delta) {
            shown = true
            yield { type: 'text', text: event.delta }
        } else if (event.type === 'response.reasoning_summary_part.added' && event.summary_index) {
            // the parts of a summary are paragraphs
            shown = true
            yield { type: 'thinking_delta', text: '\n\n' }
        }
        for (const chunk of responsesEventChunks(event, toolCalls)) {
            shown = true
            yield chunk
        }
        // an event with nothing to show (an item opens, reasoning goes on): the request is alive
        if (!shown) yield { type: 'heartbeat' }
    }
}

export async function* streamOpenAIResponses(
    data: OpenAIResponsesRequest
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
    const { state, model } = data
    for (let restarted = false; ; restarted = true) {
        const { stream, replayed } = await openResponseStream(data)
        let answered = false
        try {
            for await (const chunk of readResponseStream(stream, model)) {
                if (chunk.type !== 'heartbeat') answered = true
                yield chunk
            }
            return
        } catch (err: any) {
            // the api can also refuse a saved item inside the response. when the response
            // failed before it gave anything, it is asked once more without the saved items
            const failure = err as ResponseFailure
            if (
                restarted ||
                answered ||
                replayed.length === 0 ||
                !failure?.responseFailure ||
                UNRELATED_FAILURES.has(failure.code || '') ||
                isContextOverflowError(String(failure.message || ''))
            ) {
                throw err
            }
            for (const key of replayed) state.rejectedReasoning.add(key)
        }
    }
}
