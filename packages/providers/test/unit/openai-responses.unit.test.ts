import { describe, expect, it } from 'bun:test'

import { isContextOverflowError } from '../../src/context-window'
import { classifyProviderError } from '../../src/errors'
import {
    isChatCompletionsOnlyModel,
    isOpenAIApi,
    openaiProvider,
    OpenAIProvider,
    resolveOpenAIResponsesModel,
} from '../../src/providers/openai'
import { OPENAI_BLOCKS_PROVIDER, openAIWebSearch } from '../../src/providers/openai-responses'
import { openaiSearchUsage, parseOpenAISearchResponse } from '../../src/web-search/openai'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../../src/types'

type Answer = any[] | Error | ((payload: any) => any[] | Error)

const eventStream = (events: any[]) =>
    (async function* () {
        for (const event of events) yield event
    })()

/** a mock sdk client: each `responses.create` call takes the next answer (the last one repeats) */
const mockClient = (answers: Answer[], baseURL?: string) => {
    const requests: any[] = []
    const options: any[] = []
    const chat: any[] = []
    const client: any = {
        ...(baseURL ? { baseURL } : {}),
        chat: {
            completions: {
                create: async (payload: any) => {
                    chat.push(payload)
                    return eventStream([{ choices: [{ delta: { content: 'chat answer' } }] }])
                },
            },
        },
        responses: {
            create: async (payload: any, requestOptions: any) => {
                requests.push(structuredClone(payload))
                options.push(requestOptions)
                const next = answers[Math.min(requests.length - 1, answers.length - 1)]
                const answer = typeof next === 'function' ? next(payload) : next
                if (answer instanceof Error) throw answer
                return eventStream(answer ?? [])
            },
        },
    }
    return { client, requests, options, chat }
}

const collect = async (stream: AsyncGenerator<ProviderStreamChunk, void, unknown>) => {
    const chunks: ProviderStreamChunk[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
}

/** the chunks without the keep-alive ones */
const shown = (chunks: ProviderStreamChunk[]) => chunks.filter((c) => c.type !== 'heartbeat')

/** the assistant message the agent loop keeps from the chunks of one answer */
const assistantFrom = (chunks: ProviderStreamChunk[]): Message => {
    const message: Message = { role: 'assistant', content: '' }
    const toolCalls: NonNullable<Message['toolCalls']> = []
    for (const chunk of chunks) {
        if (chunk.type === 'text') message.content += chunk.text
        else if (chunk.type === 'thinking_delta')
            message.thinking = `${message.thinking || ''}${chunk.text}`
        else if (chunk.type === 'tool_call') toolCalls.push(chunk.toolCall)
        else if (chunk.type === 'provider_blocks')
            message.providerBlocks = { provider: chunk.provider, blocks: chunk.blocks }
    }
    if (toolCalls.length > 0) message.toolCalls = toolCalls
    return message
}

const apiError = (status: number, message: string, code?: string, param?: string) =>
    Object.assign(new Error(`${status} ${message}`), { status, code, param })

const usage = {
    input_tokens: 900,
    input_tokens_details: { cached_tokens: 700, cache_write_tokens: 0 },
    output_tokens: 120,
    output_tokens_details: { reasoning_tokens: 80 },
    total_tokens: 1020,
}

const reasoningItem = {
    id: 'rs_1',
    type: 'reasoning',
    summary: [{ type: 'summary_text', text: 'Plan: read the file.' }],
    encrypted_content: 'ENCRYPTED-1',
}
const callItem = {
    id: 'fc_1',
    type: 'function_call',
    call_id: 'call_1',
    name: 'read_file',
    arguments: '{"path":"a.ts"}',
    status: 'completed',
}

/** the stream of an answer of a reasoning model: reasoning, then one function call */
const toolTurnEvents = [
    { type: 'response.created', response: {} },
    {
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: 'rs_1', type: 'reasoning', summary: [] },
    },
    {
        type: 'response.reasoning_summary_part.added',
        output_index: 0,
        summary_index: 0,
        item_id: 'rs_1',
        part: { type: 'summary_text', text: '' },
    },
    {
        type: 'response.reasoning_summary_text.delta',
        output_index: 0,
        summary_index: 0,
        item_id: 'rs_1',
        delta: 'Plan: read the file.',
    },
    { type: 'response.output_item.done', output_index: 0, item: reasoningItem },
    {
        type: 'response.output_item.added',
        output_index: 1,
        item: { ...callItem, arguments: '', status: 'in_progress' },
    },
    {
        type: 'response.function_call_arguments.delta',
        output_index: 1,
        item_id: 'fc_1',
        delta: '{"path":',
    },
    {
        type: 'response.function_call_arguments.delta',
        output_index: 1,
        item_id: 'fc_1',
        delta: '"a.ts"}',
    },
    {
        type: 'response.function_call_arguments.done',
        output_index: 1,
        item_id: 'fc_1',
        name: 'read_file',
        arguments: '{"path":"a.ts"}',
    },
    { type: 'response.output_item.done', output_index: 1, item: callItem },
    { type: 'response.completed', response: { output: [reasoningItem, callItem], usage } },
]

const textEvents = (text: string) => [
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text },
    { type: 'response.completed', response: { usage } },
]

const tools: ProviderTool[] = [
    {
        name: 'read_file',
        description: 'Read a file',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
    },
]

const userTurn: Message = { role: 'user', content: 'Read a.ts' }
const toolResult: Message = {
    role: 'tool',
    toolCallId: 'call_1',
    toolName: 'read_file',
    content: 'export const a = 1',
}

/** the first answer of the tool turn, as the loop would keep it, and its provider */
const firstStep = async (answers: Answer[] = []) => {
    const mock = mockClient([toolTurnEvents, ...answers])
    const provider = openaiProvider(undefined, 'test-key', undefined, mock.client)
    const chunks = await collect(
        provider.stream([userTurn], tools, 'Be exact', { model: 'gpt-5.5', thinkingLevel: 'high' })
    )
    return { ...mock, provider, chunks, assistant: assistantFrom(chunks) }
}

const nextStep = (provider: LLMProvider, history: Message[], model = 'gpt-5.5') =>
    collect(provider.stream(history, tools, 'Be exact', { model, thinkingLevel: 'high' }))

describe('which endpoint uses the Responses API', () => {
    it("reads openai's own hosts, and no other host, as openai's api", () => {
        expect(isOpenAIApi(undefined)).toBe(true)
        expect(isOpenAIApi('https://api.openai.com/v1')).toBe(true)
        expect(isOpenAIApi('https://eu.api.openai.com/v1')).toBe(true)
        expect(isOpenAIApi('https://openrouter.ai/api/v1')).toBe(false)
        expect(isOpenAIApi('https://my-resource.openai.azure.com/openai/v1')).toBe(false)
        expect(isOpenAIApi('https://api.openai.com.example.test/v1')).toBe(false)
        expect(isOpenAIApi('http://localhost:11434/v1')).toBe(false)
        expect(isOpenAIApi('not a url')).toBe(false)
    })

    it('keeps the picked model id and removes the openai/ prefix', () => {
        expect(resolveOpenAIResponsesModel('gpt-5.5')).toBe('gpt-5.5')
        expect(resolveOpenAIResponsesModel('openai/gpt-5.6-sol')).toBe('gpt-5.6-sol')
        expect(resolveOpenAIResponsesModel(undefined)).toBe('gpt-4o')
    })

    it('knows the models that only Chat Completions serves', () => {
        expect(isChatCompletionsOnlyModel('gpt-4o-audio-preview')).toBe(true)
        expect(isChatCompletionsOnlyModel('gpt-4o-mini-search-preview')).toBe(true)
        expect(isChatCompletionsOnlyModel('gpt-5.5')).toBe(false)
        expect(isChatCompletionsOnlyModel('o3-pro')).toBe(false)
        expect(isChatCompletionsOnlyModel('gpt-4.1')).toBe(false)
    })

    it("calls responses.create on openai's own endpoint, with or without a base url", async () => {
        for (const baseURL of [undefined, 'https://api.openai.com/v1']) {
            const { client, requests, chat } = mockClient([textEvents('hi')])
            const provider = openaiProvider(baseURL, 'test-key', undefined, client)
            const chunks = await collect(provider.stream([userTurn]))
            expect(requests).toHaveLength(1)
            expect(chat).toHaveLength(0)
            expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'hi' })
        }
    })

    it('still calls chat.completions on every other base url', async () => {
        for (const baseURL of [
            'https://openrouter.ai/api/v1',
            'https://api.individual.githubcopilot.com',
            'http://localhost:11434/v1',
            'https://my-resource.openai.azure.com/openai/v1',
            'https://api.groq.com/openai/v1',
            'https://llm.example.test/v1',
        ]) {
            const { client, requests, chat } = mockClient([textEvents('hi')])
            const provider = openaiProvider(baseURL, 'test-key', undefined, client)
            const chunks = await collect(provider.stream([userTurn], tools, 'Be exact'))
            expect(requests).toHaveLength(0)
            expect(chat).toHaveLength(1)
            expect(chat[0].messages[0]).toEqual({ role: 'system', content: 'Be exact' })
            expect(chunks).toEqual([{ type: 'text', text: 'chat answer' }])
        }
    })

    it('calls chat.completions when the client itself points at another host (OPENAI_BASE_URL)', async () => {
        const { client, requests, chat } = mockClient(
            [textEvents('hi')],
            'https://gateway.example.test/v1'
        )
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(provider.stream([userTurn]))
        expect(requests).toHaveLength(0)
        expect(chat).toHaveLength(1)
        expect(provider.webSearch).toBeUndefined()
    })

    it('keeps a model the Responses API does not serve on chat.completions', async () => {
        const { client, requests, chat } = mockClient([textEvents('hi')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream([userTurn], undefined, undefined, { model: 'gpt-4o-search-preview' })
        )
        expect(requests).toHaveLength(0)
        expect(chat[0].model).toBe('gpt-4o-search-preview')
    })
})

describe('OpenAI Responses request', () => {
    it('builds a plain turn: instructions, input, no storage, reasoning kept', async () => {
        const { client, requests, options } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const signal = new AbortController().signal
        await collect(
            provider.stream(
                [
                    { role: 'system', content: 'Be exact' },
                    { role: 'user', content: 'What is 2+2?' },
                    { role: 'assistant', content: '4' },
                    { role: 'user', content: 'And 3+3?' },
                ],
                undefined,
                'Be exact',
                { model: 'openai/gpt-5.5', thinkingLevel: 'medium', max_tokens: 4000 },
                signal
            )
        )

        expect(requests).toHaveLength(1)
        expect(requests[0]).toEqual({
            model: 'gpt-5.5',
            stream: true,
            store: false,
            include: ['reasoning.encrypted_content'],
            instructions: 'Be exact',
            reasoning: { effort: 'medium', summary: 'auto' },
            max_output_tokens: 4000,
            input: [
                {
                    type: 'message',
                    role: 'user',
                    content: [{ type: 'input_text', text: 'What is 2+2?' }],
                },
                {
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: '4' }],
                },
                {
                    type: 'message',
                    role: 'user',
                    content: [{ type: 'input_text', text: 'And 3+3?' }],
                },
            ],
        })
        expect(options[0].signal).toBe(signal)
    })

    it('takes the system prompt from the first message when none is passed', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream([
                { role: 'system', content: 'Root prompt' },
                { role: 'user', content: 'hello' },
            ])
        )
        expect(requests[0].instructions).toBe('Root prompt')
        expect(requests[0].input).toHaveLength(1)
    })

    it('sends a model with no reasoning without reasoning fields, tools or a cache key', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream([userTurn], [], undefined, { model: 'gpt-4.1', thinkingLevel: 'high' })
        )
        expect(requests[0].model).toBe('gpt-4.1')
        expect('reasoning' in requests[0]).toBe(false)
        expect('include' in requests[0]).toBe(false)
        expect('tools' in requests[0]).toBe(false)
        expect('instructions' in requests[0]).toBe(false)
        expect('prompt_cache_key' in requests[0]).toBe(false)
        expect('max_output_tokens' in requests[0]).toBe(false)
        expect('temperature' in requests[0]).toBe(false)
    })

    it('sets prompt_cache_key from the session id of the model options, when there is one', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream([userTurn], undefined, undefined, {
                model: 'gpt-5.5',
                sessionId: 'session-42',
            })
        )
        await collect(
            provider.stream([userTurn], undefined, undefined, {
                model: 'gpt-5.5',
                sessionId: 'x'.repeat(100),
            })
        )
        expect(requests[0].prompt_cache_key).toBe('session-42')
        expect(requests[1].prompt_cache_key).toBe('x'.repeat(64))
    })

    it('raises a tiny max_tokens to the smallest value the api takes', async () => {
        const { client, requests } = mockClient([textEvents('OK')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream([userTurn], undefined, undefined, { model: 'gpt-4.1', max_tokens: 1 })
        )
        expect(requests[0].max_output_tokens).toBe(16)
    })

    it('builds tool calls and tool results with their call ids, and tools in the Responses shape', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream(
                [
                    userTurn,
                    {
                        role: 'assistant',
                        content: 'Reading the file.',
                        toolCalls: [
                            { id: 'call_1', name: 'read_file', input: '{"path":"a.ts"}' },
                            { id: 'call_2', name: 'read_file', input: '' },
                        ],
                    },
                    toolResult,
                    { role: 'tool', toolCallId: 'call_2', content: 'Error: no path' },
                ],
                tools,
                'Be exact',
                { model: 'gpt-4.1' }
            )
        )

        expect(requests[0].tools).toEqual([
            {
                type: 'function',
                name: 'read_file',
                description: 'Read a file',
                parameters: { type: 'object', properties: { path: { type: 'string' } } },
                strict: false,
            },
        ])
        expect(requests[0].input).toEqual([
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Read a.ts' }] },
            {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Reading the file.' }],
            },
            {
                type: 'function_call',
                call_id: 'call_1',
                name: 'read_file',
                arguments: '{"path":"a.ts"}',
            },
            { type: 'function_call', call_id: 'call_2', name: 'read_file', arguments: '{}' },
            { type: 'function_call_output', call_id: 'call_1', output: 'export const a = 1' },
            { type: 'function_call_output', call_id: 'call_2', output: 'Error: no path' },
        ])
    })

    it('sends the images of a tool result as one user message after the outputs', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream(
                [
                    { role: 'user', content: 'Take a screenshot' },
                    {
                        role: 'assistant',
                        content: '',
                        toolCalls: [{ id: 'call_shot', name: 'screenshot', input: '{}' }],
                    },
                    {
                        role: 'tool',
                        toolCallId: 'call_shot',
                        toolName: 'screenshot',
                        content: 'Screenshot taken',
                        images: [{ mediaType: 'image/png', data: 'AAAA' }],
                    },
                ],
                undefined,
                undefined,
                { model: 'gpt-5.5' }
            )
        )

        expect(requests[0].input.slice(1)).toEqual([
            { type: 'function_call', call_id: 'call_shot', name: 'screenshot', arguments: '{}' },
            { type: 'function_call_output', call_id: 'call_shot', output: 'Screenshot taken' },
            {
                type: 'message',
                role: 'user',
                content: [
                    {
                        type: 'input_text',
                        text: 'Images from the screenshot result (call_shot):',
                    },
                    { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
                ],
            },
        ])
    })

    it('keeps a compaction summary as a user message and other system messages as system', async () => {
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await collect(
            provider.stream(
                [
                    { role: 'system', content: '[COMPACTED HISTORY SUMMARY]\nEarlier work.' },
                    { role: 'system', content: 'The user changed the branch.' },
                    userTurn,
                ],
                undefined,
                'Be exact',
                { model: 'gpt-5.5' }
            )
        )
        expect(requests[0].input.map((item: any) => item.role)).toEqual(['user', 'system', 'user'])
    })
})

describe('OpenAI Responses stream', () => {
    it('streams thinking, tool call deltas, the tool call, usage and the saved output', async () => {
        const { chunks } = await firstStep()

        expect(shown(chunks)).toEqual([
            { type: 'thinking_delta', text: 'Plan: read the file.' },
            { type: 'tool_call_delta', id: 'call_1', name: 'read_file', inputDelta: '{"path":' },
            { type: 'tool_call_delta', id: 'call_1', name: 'read_file', inputDelta: '"a.ts"}' },
            {
                type: 'tool_call',
                toolCall: { id: 'call_1', name: 'read_file', input: '{"path":"a.ts"}' },
            },
            // reasoning tokens are part of the output tokens, cached tokens part of the input
            { type: 'usage', promptTokens: 900, completionTokens: 120, cacheReadInputTokens: 700 },
            {
                type: 'provider_blocks',
                provider: OPENAI_BLOCKS_PROVIDER,
                blocks: [
                    { type: 'response_output', model: 'gpt-5.5', items: [reasoningItem, callItem] },
                ],
            },
        ])
        // an event with nothing to show keeps the stream timer alive
        expect(chunks[0]).toEqual({ type: 'heartbeat' })
    })

    it('streams text deltas, and a refusal as text', async () => {
        const { client } = mockClient([
            [
                { type: 'response.output_text.delta', output_index: 0, delta: 'Hello ' },
                { type: 'response.output_text.delta', output_index: 0, delta: 'world' },
                { type: 'response.refusal.delta', output_index: 0, delta: 'I cannot do that.' },
                {
                    type: 'response.completed',
                    response: { usage: { input_tokens: 10, output_tokens: 4 } },
                },
            ],
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(provider.stream([userTurn]))
        expect(chunks).toEqual([
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world' },
            { type: 'text', text: 'I cannot do that.' },
            { type: 'usage', promptTokens: 10, completionTokens: 4 },
        ])
    })

    it('puts a paragraph break between the parts of a reasoning summary', async () => {
        const { client } = mockClient([
            [
                {
                    type: 'response.reasoning_summary_part.added',
                    output_index: 0,
                    summary_index: 0,
                },
                {
                    type: 'response.reasoning_summary_text.delta',
                    output_index: 0,
                    summary_index: 0,
                    delta: 'First.',
                },
                {
                    type: 'response.reasoning_summary_part.added',
                    output_index: 0,
                    summary_index: 1,
                },
                {
                    type: 'response.reasoning_summary_text.delta',
                    output_index: 0,
                    summary_index: 1,
                    delta: 'Second.',
                },
                { type: 'response.completed', response: {} },
            ],
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(provider.stream([userTurn]))
        expect(assistantFrom(chunks).thinking).toBe('First.\n\nSecond.')
    })

    it('reports the usage of an answer cut at the token limit, and saves no output for it', async () => {
        const { client } = mockClient([
            [
                { type: 'response.output_item.done', output_index: 0, item: reasoningItem },
                {
                    type: 'response.incomplete',
                    response: {
                        incomplete_details: { reason: 'max_output_tokens' },
                        usage: { input_tokens: 50, output_tokens: 16 },
                    },
                },
            ],
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(
            provider.stream([userTurn], undefined, undefined, { model: 'gpt-5.5' })
        )
        expect(shown(chunks)).toEqual([{ type: 'usage', promptTokens: 50, completionTokens: 16 }])
    })

    it('saves no output for a model that returned no reasoning', async () => {
        const messageItem = {
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'Hello', annotations: [] }],
        }
        const { client } = mockClient([
            [
                { type: 'response.output_text.delta', output_index: 0, delta: 'Hello' },
                { type: 'response.output_item.done', output_index: 0, item: messageItem },
                { type: 'response.completed', response: { output: [messageItem], usage } },
            ],
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(
            provider.stream([userTurn], undefined, undefined, { model: 'gpt-4.1' })
        )
        expect(chunks.some((c) => c.type === 'provider_blocks')).toBe(false)
    })
})

describe('OpenAI reasoning items across tool calls', () => {
    it('sends the saved reasoning item back in its place, before the function call of its step', async () => {
        const { provider, requests, assistant } = await firstStep([textEvents('a is 1')])

        await nextStep(provider, [userTurn, assistant, toolResult])

        expect(requests[1].input).toEqual([
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Read a.ts' }] },
            // no ids: with store off the api keeps no items, the encrypted content is enough
            {
                type: 'reasoning',
                summary: [{ type: 'summary_text', text: 'Plan: read the file.' }],
                encrypted_content: 'ENCRYPTED-1',
            },
            {
                type: 'function_call',
                call_id: 'call_1',
                name: 'read_file',
                arguments: '{"path":"a.ts"}',
            },
            { type: 'function_call_output', call_id: 'call_1', output: 'export const a = 1' },
        ])
    })

    it('keeps the order and the phase of an answer with reasoning, text and a call', async () => {
        const commentary = {
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            status: 'completed',
            phase: 'commentary',
            content: [{ type: 'output_text', text: 'I will read the file.', annotations: [] }],
        }
        const secondReasoning = { ...reasoningItem, id: 'rs_2', encrypted_content: 'ENCRYPTED-2' }
        const assistant: Message = {
            role: 'assistant',
            content: 'I will read the file.',
            toolCalls: [{ id: 'call_1', name: 'read_file', input: '{"path":"a.ts"}' }],
            providerBlocks: {
                provider: OPENAI_BLOCKS_PROVIDER,
                blocks: [
                    {
                        type: 'response_output',
                        model: 'gpt-5.5',
                        items: [reasoningItem, commentary, secondReasoning, callItem],
                    },
                ],
            },
        }
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await nextStep(provider, [userTurn, assistant, toolResult])

        expect(requests[0].input.slice(1, 5)).toEqual([
            {
                type: 'reasoning',
                summary: reasoningItem.summary,
                encrypted_content: 'ENCRYPTED-1',
            },
            {
                type: 'message',
                role: 'assistant',
                phase: 'commentary',
                content: [{ type: 'output_text', text: 'I will read the file.' }],
            },
            {
                type: 'reasoning',
                summary: reasoningItem.summary,
                encrypted_content: 'ENCRYPTED-2',
            },
            {
                type: 'function_call',
                call_id: 'call_1',
                name: 'read_file',
                arguments: '{"path":"a.ts"}',
            },
        ])
    })

    it('leaves out a reasoning item with nothing after it', async () => {
        const assistant: Message = {
            role: 'assistant',
            content: '',
            thinking: 'Only thinking.',
            providerBlocks: {
                provider: OPENAI_BLOCKS_PROVIDER,
                blocks: [{ type: 'response_output', model: 'gpt-5.5', items: [reasoningItem] }],
            },
        }
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await nextStep(provider, [userTurn, assistant, { role: 'user', content: 'Go on' }])
        expect(requests[0].input.map((item: any) => item.type)).toEqual(['message', 'message'])
    })

    const plainStep = [
        {
            type: 'function_call',
            call_id: 'call_1',
            name: 'read_file',
            arguments: '{"path":"a.ts"}',
        },
        { type: 'function_call_output', call_id: 'call_1', output: 'export const a = 1' },
    ]

    it('drops the saved items of an answer another model wrote', async () => {
        const { provider, requests, assistant } = await firstStep([textEvents('a is 1')])
        await nextStep(provider, [userTurn, assistant, toolResult], 'o4-mini')
        expect(requests[1].model).toBe('o4-mini')
        expect(requests[1].input.slice(1)).toEqual(plainStep)
        expect(JSON.stringify(requests[1])).not.toContain('ENCRYPTED-1')
    })

    it('drops every reasoning item for a model with no reasoning', async () => {
        const { provider, requests, assistant } = await firstStep([textEvents('a is 1')])
        const saved = assistant.providerBlocks!.blocks[0] as { model: string }
        saved.model = 'gpt-4.1'
        await nextStep(provider, [userTurn, assistant, toolResult], 'gpt-4.1')
        expect(requests[1].input.slice(1)).toEqual(plainStep)
        expect('include' in requests[1]).toBe(false)
    })

    it('drops the blocks of another provider and still sends the turn', async () => {
        const anthropicAnswer: Message = {
            role: 'assistant',
            content: 'Reading the file.',
            thinking: 'I need the file.',
            thoughtSignature: 'sig_claude_123',
            toolCalls: [{ id: 'toolu_01ABC', name: 'read_file', input: '{"path":"a.ts"}' }],
            providerBlocks: {
                provider: 'anthropic',
                blocks: [
                    { type: 'thinking', thinking: 'I need the file.', signature: 'sig_claude_123' },
                    { type: 'text', text: 'Reading the file.' },
                    { type: 'tool_use', id: 'toolu_01ABC', name: 'read_file', input: {} },
                ],
            },
        }
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await nextStep(provider, [
            userTurn,
            anthropicAnswer,
            { role: 'tool', toolCallId: 'toolu_01ABC', content: 'export const a = 1' },
        ])

        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'Done' })
        expect(requests[0].input.slice(1)).toEqual([
            {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Reading the file.' }],
            },
            {
                type: 'function_call',
                call_id: 'toolu_01ABC',
                name: 'read_file',
                arguments: '{"path":"a.ts"}',
            },
            { type: 'function_call_output', call_id: 'toolu_01ABC', output: 'export const a = 1' },
        ])
        expect(JSON.stringify(requests[0])).not.toContain('sig_claude_123')
    })

    it('cuts a call id of another provider to one the api takes, the same on the call and its output', async () => {
        const wrappedId = JSON.stringify({ id: 'tool_bash_1', thoughtSignature: 'S'.repeat(160) })
        const { client, requests } = mockClient([textEvents('Done')])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await nextStep(provider, [
            userTurn,
            {
                role: 'assistant',
                content: '',
                toolCalls: [{ id: wrappedId, name: 'read_file', input: '{"path":"a.ts"}' }],
            },
            { role: 'tool', toolCallId: wrappedId, content: 'ok' },
        ])
        expect(requests[0].input[1].call_id).toBe('tool_bash_1')
        expect(requests[0].input[2].call_id).toBe('tool_bash_1')
    })

    it('sends plain items when the tool calls of the message are not the saved ones', async () => {
        const { provider, requests, assistant } = await firstStep([textEvents('a is 1')])
        assistant.toolCalls = [{ id: 'call_other', name: 'read_file', input: '{"path":"b.ts"}' }]
        await nextStep(provider, [
            userTurn,
            assistant,
            { role: 'tool', toolCallId: 'call_other', content: 'export const b = 2' },
        ])
        expect(requests[1].input.map((item: any) => item.type)).toEqual([
            'message',
            'function_call',
            'function_call_output',
        ])
        expect(requests[1].input[1].call_id).toBe('call_other')
    })

    it('sends plain items when a saved reasoning item has no encrypted content', async () => {
        const { provider, requests, assistant } = await firstStep([textEvents('a is 1')])
        const saved = assistant.providerBlocks!.blocks[0] as { items: any[] }
        saved.items = [{ id: 'rs_1', type: 'reasoning', summary: [] }, callItem]
        await nextStep(provider, [userTurn, assistant, toolResult])
        expect(requests[1].input.slice(1)).toEqual(plainStep)
    })

    it('sends the turn again without the saved items when the api answers 400, and does not try them again', async () => {
        const rejection = apiError(
            400,
            'The encrypted content ENCRYP...D-1 could not be verified.',
            'invalid_encrypted_content'
        )
        const { provider, requests, assistant } = await firstStep([
            rejection,
            textEvents('a is 1'),
            textEvents('Still fine'),
        ])
        const history = [userTurn, assistant, toolResult]

        const chunks = await nextStep(provider, history)
        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'a is 1' })
        // request 2 held the reasoning item and failed, request 3 went without it
        expect(requests).toHaveLength(3)
        expect(requests[1].input[1].type).toBe('reasoning')
        expect(requests[2].input.slice(1)).toEqual(plainStep)

        // the next call of the session does not send the refused item a second time
        await nextStep(provider, history)
        expect(requests).toHaveLength(4)
        expect(requests[3].input.slice(1)).toEqual(plainStep)
    })

    it('asks once more without the saved items when the response fails before it gave anything', async () => {
        const failed = [
            { type: 'response.created', response: {} },
            {
                type: 'response.failed',
                response: { error: { code: 'invalid_prompt', message: 'Invalid reasoning item.' } },
            },
        ]
        const { provider, requests, assistant } = await firstStep([failed, textEvents('a is 1')])
        const chunks = await nextStep(provider, [userTurn, assistant, toolResult])
        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'a is 1' })
        expect(requests).toHaveLength(3)
        expect(requests[2].input.slice(1)).toEqual(plainStep)
    })

    it('does not send again for a failure that says nothing about the saved items', async () => {
        const overflow = apiError(
            400,
            'Your input exceeds the context window of this model. Please adjust your input and try again.',
            'context_length_exceeded'
        )
        const first = await firstStep([overflow])
        const history = [userTurn, first.assistant, toolResult]
        await expect(nextStep(first.provider, history)).rejects.toBe(overflow)
        expect(first.requests).toHaveLength(2)

        const rateLimited = [
            {
                type: 'response.failed',
                response: {
                    error: { code: 'rate_limit_exceeded', message: 'Rate limit reached.' },
                },
            },
        ]
        const second = await firstStep([rateLimited])
        await expect(
            nextStep(second.provider, [userTurn, second.assistant, toolResult])
        ).rejects.toThrow(/Rate limit reached/)
        expect(second.requests).toHaveLength(2)
    })

    it('fails the turn with the error of the api when the request without saved items fails too', async () => {
        const rejection = apiError(400, 'Invalid value for input[1].', 'invalid_value')
        const { provider, requests, assistant } = await firstStep([rejection])
        await expect(nextStep(provider, [userTurn, assistant, toolResult])).rejects.toBe(rejection)
        // one request with the saved items, one without: no endless loop
        expect(requests).toHaveLength(3)
    })
})

describe('OpenAI Responses rejected request fields', () => {
    it('goes on without reasoning summaries when the account cannot get them, and remembers it', async () => {
        const rejection = apiError(
            400,
            'Your organization must be verified to generate reasoning summaries.',
            'unsupported_value',
            'reasoning.summary'
        )
        const { client, requests } = mockClient([
            (payload) => (payload.reasoning?.summary ? rejection : textEvents('Done')),
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const options = { model: 'gpt-5.5', thinkingLevel: 'low' }

        const chunks = await collect(provider.stream([userTurn], undefined, undefined, options))
        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'Done' })
        expect(requests).toHaveLength(2)
        expect(requests[0].reasoning).toEqual({ effort: 'low', summary: 'auto' })
        expect(requests[1].reasoning).toEqual({ effort: 'low' })

        await collect(provider.stream([userTurn], undefined, undefined, options))
        expect(requests).toHaveLength(3)
        expect(requests[2].reasoning).toEqual({ effort: 'low' })
    })

    it('goes on without the effort when the model does not take it', async () => {
        const rejection = apiError(
            400,
            "Unsupported value: 'low' is not supported with this model.",
            'unsupported_value',
            'reasoning.effort'
        )
        const { client, requests } = mockClient([
            (payload) => (payload.reasoning?.effort ? rejection : textEvents('Done')),
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(
            provider.stream([userTurn], undefined, undefined, {
                model: 'gpt-5.5-pro',
                thinkingLevel: 'low',
            })
        )
        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'Done' })
        expect(requests[1].reasoning).toEqual({ summary: 'auto' })
    })

    it('goes on without encrypted reasoning when the model does not take it', async () => {
        const rejection = apiError(400, 'Encrypted content is not supported with this model.')
        const { client, requests } = mockClient([
            (payload) => (payload.include ? rejection : textEvents('Done')),
        ])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const chunks = await collect(
            provider.stream([userTurn], undefined, undefined, { model: 'o1-pro' })
        )
        expect(shown(chunks)[0]).toEqual({ type: 'text', text: 'Done' })
        expect(requests).toHaveLength(2)
        expect('include' in requests[1]).toBe(false)
    })
})

describe('OpenAI Responses errors', () => {
    const failWith = async (answer: Answer) => {
        const { client, requests } = mockClient([answer])
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        let caught: any
        try {
            await collect(provider.stream([userTurn], undefined, undefined, { model: 'gpt-5.5' }))
        } catch (error) {
            caught = error
        }
        return { caught, requests }
    }

    it('throws the error of an error event, with its code', async () => {
        const { caught } = await failWith([
            { type: 'response.created', response: {} },
            {
                type: 'error',
                code: 'rate_limit_exceeded',
                message: 'Rate limit reached for gpt-5.5 on tokens per min.',
                param: null,
                sequence_number: 2,
            },
        ])
        expect(caught).toBeInstanceOf(Error)
        expect(caught.code).toBe('rate_limit_exceeded')
        expect(caught.message).toContain('Rate limit reached')
        expect(classifyProviderError(caught, 'gpt-5.5').kind).toBe('rate_limit')
    })

    it('throws the error of a failed response, and keeps a long context readable as one', async () => {
        const { caught } = await failWith([
            {
                type: 'response.failed',
                response: {
                    error: { code: 'context_length_exceeded', message: 'The input is too large.' },
                },
            },
        ])
        expect(caught.code).toBe('context_length_exceeded')
        expect(isContextOverflowError(caught.message)).toBe(true)
    })

    it('throws a failed response with no error text as an error', async () => {
        const { caught } = await failWith([{ type: 'response.failed', response: {} }])
        expect(caught).toBeInstanceOf(Error)
        expect(caught.message).toBe('The OpenAI response failed')
    })

    it('passes the http errors of the sdk on as they are: bad key, rate limit, long context', async () => {
        const badKey = apiError(401, 'Incorrect API key provided.', 'invalid_api_key')
        const rateLimit = apiError(429, 'Rate limit reached.', 'rate_limit_exceeded')
        const tooLong = apiError(
            400,
            'Your input exceeds the context window of this model. Please adjust your input and try again.',
            'context_length_exceeded'
        )

        const first = await failWith(badKey)
        expect(first.caught).toBe(badKey)
        expect(first.requests).toHaveLength(1)
        expect(classifyProviderError(first.caught, 'gpt-5.5').kind).toBe('bad_key')

        const second = await failWith(rateLimit)
        expect(second.caught).toBe(rateLimit)
        expect(classifyProviderError(second.caught, 'gpt-5.5').kind).toBe('rate_limit')

        const third = await failWith(tooLong)
        expect(third.caught).toBe(tooLong)
        expect(third.requests).toHaveLength(1)
        expect(isContextOverflowError(third.caught.message)).toBe(true)
    })
})

describe('OpenAI web search', () => {
    const searchUsage = {
        input_tokens: 8000,
        input_tokens_details: { cached_tokens: 1000 },
        output_tokens: 300,
        output_tokens_details: { reasoning_tokens: 100 },
        total_tokens: 8300,
    }
    const searchResponse = {
        usage: searchUsage,
        output: [
            {
                id: 'ws_1',
                type: 'web_search_call',
                status: 'completed',
                action: { type: 'search' },
            },
            {
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                status: 'completed',
                content: [
                    {
                        type: 'output_text',
                        text: 'Bun 1.3 was released in October 2025.',
                        annotations: [
                            {
                                type: 'url_citation',
                                start_index: 0,
                                end_index: 36,
                                title: 'Bun 1.3',
                                url: 'https://bun.sh/blog/bun-v1.3',
                            },
                            {
                                type: 'url_citation',
                                start_index: 0,
                                end_index: 36,
                                title: 'Bun 1.3',
                                url: 'https://bun.sh/blog/bun-v1.3',
                            },
                            {
                                type: 'url_citation',
                                start_index: 0,
                                end_index: 36,
                                title: '',
                                url: 'https://example.test/notes',
                            },
                            {
                                type: 'file_citation',
                                file_id: 'file_1',
                                filename: 'a.txt',
                                index: 0,
                            },
                        ],
                    },
                ],
            },
        ],
    }

    /** a client that answers a search (not a stream) and a model call (a stream) */
    const searchClient = (answer: any) => {
        const requests: any[] = []
        const options: any[] = []
        const client: any = {
            responses: {
                create: async (payload: any, requestOptions: any) => {
                    requests.push(payload)
                    options.push(requestOptions)
                    if (payload.stream) return eventStream(textEvents('Done'))
                    if (answer instanceof Error) throw answer
                    return answer
                },
            },
        }
        return { client, requests, options }
    }

    it('reads the answer text and the cited pages, each page once', () => {
        expect(parseOpenAISearchResponse(searchResponse)).toEqual({
            text: 'Bun 1.3 was released in October 2025.',
            sources: [
                { title: 'Bun 1.3', url: 'https://bun.sh/blog/bun-v1.3' },
                { url: 'https://example.test/notes' },
            ],
            searched: true,
        })
    })

    it('reads an answer with no search, an empty answer and a failed response', () => {
        const fromMemory = {
            output: [
                {
                    type: 'message',
                    content: [{ type: 'output_text', text: 'From memory.', annotations: [] }],
                },
            ],
        }
        expect(parseOpenAISearchResponse(fromMemory)).toEqual({
            text: 'From memory.',
            sources: [],
            searched: false,
        })
        expect(parseOpenAISearchResponse(undefined)).toEqual({
            text: '',
            sources: [],
            searched: false,
        })
        expect(
            parseOpenAISearchResponse({
                error: { code: 'server_error', message: 'Search failed.' },
            }).error
        ).toBe('Search failed.')
    })

    it('reads the tokens of a search: cached tokens inside the input, reasoning inside the output', () => {
        expect(openaiSearchUsage(searchUsage)).toEqual({
            promptTokens: 8000,
            completionTokens: 300,
            cacheReadInputTokens: 1000,
        })
        expect(openaiSearchUsage(undefined)).toEqual({
            promptTokens: 0,
            completionTokens: 0,
            cacheReadInputTokens: undefined,
        })
    })

    it('sends one request with the web search tool, on the model of the session', async () => {
        const { client, requests, options } = searchClient(searchResponse)
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        const signal = new AbortController().signal

        const result = await provider.webSearch!('  bun 1.3 release date ', {
            model: 'openai/gpt-5.5',
            signal,
        })

        expect(result).toEqual({
            text: 'Bun 1.3 was released in October 2025.',
            sources: [
                { title: 'Bun 1.3', url: 'https://bun.sh/blog/bun-v1.3' },
                { url: 'https://example.test/notes' },
            ],
        })
        expect(requests).toHaveLength(1)
        expect(requests[0].model).toBe('gpt-5.5')
        expect(requests[0].input).toBe('bun 1.3 release date')
        expect(requests[0].tools).toEqual([{ type: 'web_search' }])
        expect(requests[0].store).toBe(false)
        expect(requests[0].stream).toBeUndefined()
        expect(options[0].signal).toBe(signal)
    })

    it("reports the tokens of a search with the next answer, before the answer's own usage", async () => {
        const { client } = searchClient(searchResponse)
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await provider.webSearch!('bun 1.3 release date', { model: 'gpt-5.5' })

        const first = await collect(provider.stream([userTurn]))
        expect(first.filter((c) => c.type === 'usage')).toEqual([
            {
                type: 'usage',
                promptTokens: 8000,
                completionTokens: 300,
                cacheReadInputTokens: 1000,
                // the search is its own usage row, on the model that searched
                kind: 'search',
                model: 'gpt-5.5',
            },
            { type: 'usage', promptTokens: 900, completionTokens: 120, cacheReadInputTokens: 700 },
        ])

        // reported once
        const second = await collect(provider.stream([userTurn]))
        expect(second.filter((c) => c.type === 'usage')).toHaveLength(1)
    })

    it('keeps the openAIWebSearch export of the Responses module', async () => {
        const { client, requests } = searchClient(searchResponse)
        const found = await openAIWebSearch({ client, query: 'bun 1.3', model: 'gpt-5.5' })
        expect(found.text).toBe('Bun 1.3 was released in October 2025.')
        expect(found.sources).toHaveLength(2)
        expect(requests[0].tools).toEqual([{ type: 'web_search' }])
    })

    it('has no webSearch on an endpoint that is not openai', () => {
        const { client } = searchClient(searchResponse)
        for (const baseURL of [
            'https://openrouter.ai/api/v1',
            'http://localhost:11434/v1',
            'https://my-resource.openai.azure.com/openai/v1',
        ]) {
            const provider = openaiProvider(baseURL, 'test-key', undefined, client)
            expect(provider.webSearch).toBeUndefined()
            expect('webSearch' in provider).toBe(false)
        }
        const wrapped = new OpenAIProvider('http://localhost:8000', 'test-key')
        expect(wrapped.webSearch).toBeUndefined()
        expect('webSearch' in wrapped).toBe(false)
    })

    it('has no webSearch without a real key', () => {
        const { client } = searchClient(searchResponse)
        expect(openaiProvider(undefined, 'dummy-key', undefined, client).webSearch).toBeUndefined()
        expect(openaiProvider(undefined, undefined, undefined, client).webSearch).toBeUndefined()
    })

    it("has webSearch on openai's own endpoint with a key", () => {
        const { client } = searchClient(searchResponse)
        expect(typeof openaiProvider(undefined, 'k', undefined, client).webSearch).toBe('function')
        expect(
            typeof openaiProvider('https://api.openai.com/v1', 'k', undefined, client).webSearch
        ).toBe('function')
    })

    it('rejects an empty query without a request', async () => {
        const { client, requests } = searchClient(searchResponse)
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await expect(provider.webSearch!('   ')).rejects.toThrow(/query is empty/)
        expect(requests).toHaveLength(0)
    })

    it('rejects when the api fails, when no search ran, and when the answer is empty', async () => {
        const search = (answer: any) =>
            openaiProvider(undefined, 'k', undefined, searchClient(answer).client).webSearch!(
                'query'
            )

        const denied = apiError(401, 'Incorrect API key provided.', 'invalid_api_key')
        await expect(search(denied)).rejects.toBe(denied)

        // an answer from memory is not a search: the web_search tool then uses its fallback
        await expect(
            search({
                output: [
                    {
                        type: 'message',
                        content: [{ type: 'output_text', text: 'From memory.', annotations: [] }],
                    },
                ],
            })
        ).rejects.toThrow(/without a web search/)

        await expect(
            search({ output: [{ type: 'web_search_call', status: 'failed' }] })
        ).rejects.toThrow(/returned nothing/)

        await expect(
            search({ error: { code: 'server_error', message: 'Search failed.' }, output: [] })
        ).rejects.toThrow(/Search failed/)
    })

    it('still counts the tokens of a search that failed after its answer came', async () => {
        const { client } = searchClient({
            usage: searchUsage,
            output: [{ type: 'web_search_call', status: 'failed' }],
        })
        const provider = openaiProvider(undefined, 'test-key', undefined, client)
        await expect(provider.webSearch!('query')).rejects.toThrow(/returned nothing/)
        const chunks = await collect(provider.stream([userTurn]))
        expect(chunks.filter((c) => c.type === 'usage')).toHaveLength(2)
    })
})
