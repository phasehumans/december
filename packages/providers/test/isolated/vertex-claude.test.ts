// runs in its own bun process (see package.json): the integration tests replace the
// anthropic sdk with mock.module, which would hide the real requests these tests inspect.
import { generateKeyPairSync } from 'node:crypto'

import { describeFailure } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { readFailure } from '../../src/errors.ts'
import { parseVertexCredential, vertexProvider } from '../../src/providers/vertex.ts'

import type { ProviderStreamChunk, ProviderTool } from '../../src/types.ts'

const PROJECT = 'my-project-123'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

// a key made for the tests: it signs the token request, and no service knows it
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

let accounts = 0
/** a service account key. Each one has its own email, so no test reads the token of another */
const keyFor = (location?: string) =>
    JSON.stringify({
        client_email: `bot-${++accounts}@${PROJECT}.iam.gserviceaccount.com`,
        private_key: PRIVATE_KEY,
        project_id: PROJECT,
        ...(location ? { location } : {}),
    })

const TOOL: ProviderTool = {
    name: 'read_file',
    description: 'Read a file',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

/** a Claude answer as Vertex streams it: a thought, a text, a tool call and the usage */
const claudeAnswer = () =>
    new Response(
        [
            sse('message_start', {
                type: 'message_start',
                message: {
                    id: 'msg_1',
                    type: 'message',
                    role: 'assistant',
                    content: [],
                    usage: {
                        input_tokens: 12,
                        output_tokens: 1,
                        cache_creation_input_tokens: 30,
                        cache_read_input_tokens: 40,
                    },
                },
            }),
            sse('content_block_start', {
                type: 'content_block_start',
                index: 0,
                content_block: { type: 'thinking', thinking: '', signature: '' },
            }),
            sse('content_block_delta', {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'thinking_delta', thinking: 'plan' },
            }),
            sse('content_block_delta', {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'signature_delta', signature: 'sig-1' },
            }),
            sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
            sse('content_block_start', {
                type: 'content_block_start',
                index: 1,
                content_block: { type: 'text', text: '' },
            }),
            sse('content_block_delta', {
                type: 'content_block_delta',
                index: 1,
                delta: { type: 'text_delta', text: 'Hello' },
            }),
            sse('content_block_stop', { type: 'content_block_stop', index: 1 }),
            sse('content_block_start', {
                type: 'content_block_start',
                index: 2,
                content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} },
            }),
            sse('content_block_delta', {
                type: 'content_block_delta',
                index: 2,
                delta: { type: 'input_json_delta', partial_json: '{"path":' },
            }),
            sse('content_block_delta', {
                type: 'content_block_delta',
                index: 2,
                delta: { type: 'input_json_delta', partial_json: '"a.ts"}' },
            }),
            sse('content_block_stop', { type: 'content_block_stop', index: 2 }),
            sse('message_delta', {
                type: 'message_delta',
                delta: { stop_reason: 'tool_use' },
                usage: { output_tokens: 25 },
            }),
            sse('message_stop', { type: 'message_stop' }),
        ].join(''),
        { headers: { 'content-type': 'text/event-stream' } }
    )

/** an error as a Google api gives it */
const googleError = (status: number, message: string, code: string) => () =>
    new Response(JSON.stringify({ error: { code: status, message, status: code } }), {
        status,
        headers: { 'content-type': 'application/json' },
    })

type Sent = { url: string; method?: string; headers: Record<string, string>; body: any }

let savedFetch: typeof fetch
let sent: Sent[] = []
let tokenRequests = 0
let answer: () => Response = claudeAnswer
let tokenAnswer: () => Response

beforeEach(() => {
    savedFetch = globalThis.fetch
    sent = []
    tokenRequests = 0
    answer = claudeAnswer
    tokenAnswer = () => Response.json({ access_token: 'google-token', expires_in: 3600 })
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input?.url || String(input)
        if (url === TOKEN_URL) {
            tokenRequests++
            return tokenAnswer()
        }
        const headers: Record<string, string> = {}
        new Headers(init?.headers).forEach((value, key) => {
            headers[key.toLowerCase()] = value
        })
        sent.push({
            url,
            method: init?.method,
            headers,
            body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        })
        return answer()
    }) as typeof fetch
})

afterEach(() => {
    globalThis.fetch = savedFetch
})

const ask = async (key: string, model: string, tools?: ProviderTool[]) => {
    const chunks: ProviderStreamChunk[] = []
    const stream = vertexProvider(key).stream(
        [{ role: 'user', content: 'hi' }],
        tools,
        'You are a test.',
        { model, thinkingLevel: 'high' }
    )
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
}

describe('Claude on Google Vertex AI: the request', () => {
    it('goes to the Claude models of the project, in the region of the key', async () => {
        await ask(keyFor('us-east5'), 'claude-haiku-4-5@20251001', [TOOL])

        expect(sent).toHaveLength(1)
        const request = sent[0]!
        expect(request.url).toBe(
            `https://us-east5-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-east5/publishers/anthropic/models/claude-haiku-4-5@20251001:streamRawPredict`
        )
        expect(request.method).toBe('POST')
        // the model is in the address, and the api version is in the body
        expect(request.body.model).toBeUndefined()
        expect(request.body.anthropic_version).toBe('vertex-2023-10-16')
        expect(request.body.stream).toBe(true)
        expect(request.body.messages[0].role).toBe('user')
        expect(request.body.system[0].text).toBe('You are a test.')
        expect(request.body.tools[0].name).toBe('read_file')
        expect(request.body.thinking).toEqual({ type: 'enabled', budget_tokens: 8192 })
        // the sign-in is the Google token of the service account, and nothing of Anthropic
        expect(request.headers.authorization).toBe('Bearer google-token')
        expect(request.headers['content-type']).toBe('application/json')
        expect(request.headers['x-api-key']).toBeUndefined()
        expect(request.headers['anthropic-version']).toBeUndefined()
        expect(tokenRequests).toBe(1)
    })

    it('uses the host with no region for the location "global"', async () => {
        await ask(keyFor('global'), 'claude-opus-5-6@default', [TOOL])

        const request = sent[0]!
        // models.dev lists the id with "@default", and the address takes the plain id
        expect(request.url).toBe(
            `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/anthropic/models/claude-opus-5-6:streamRawPredict`
        )
        expect(request.body.model).toBeUndefined()
        expect(request.body.output_config).toEqual({ effort: 'high' })
        expect(request.body.max_tokens).toBe(64000)
    })

    it('sends Claude to "global" when the key names no location', async () => {
        const key = keyFor()
        // Gemini keeps the default region
        expect(parseVertexCredential(key).location).toBe('us-central1')

        await ask(key, 'claude-sonnet-5-6@default')

        expect(sent[0]!.url).toBe(
            `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/anthropic/models/claude-sonnet-5-6:streamRawPredict`
        )
    })

    it('uses the multi-region host for the locations "us" and "eu"', async () => {
        for (const location of ['us', 'eu']) {
            sent = []
            await ask(keyFor(location), 'claude-opus-5-6@default', [TOOL])

            expect(sent).toHaveLength(1)
            expect(sent[0]!.url).toBe(
                `https://aiplatform.${location}.rep.googleapis.com/v1/projects/${PROJECT}/locations/${location}/publishers/anthropic/models/claude-opus-5-6:streamRawPredict`
            )
            expect(sent[0]!.headers.authorization).toBe('Bearer google-token')
            expect(sent[0]!.body.anthropic_version).toBe('vertex-2023-10-16')
            // the multi-region host counts as Claude on Vertex: the thinking setting stays
            expect(sent[0]!.headers['anthropic-beta']).toBe('thinking-binding-controls-2026-08-01')
            expect(sent[0]!.body.tools[0].eager_input_streaming).toBe(true)
        }
    })

    it('takes the id with the anthropic/ prefix and with no "@" part', async () => {
        await ask(keyFor('global'), 'anthropic/claude-opus-5-6')

        expect(sent[0]!.url).toEndWith(
            '/publishers/anthropic/models/claude-opus-5-6:streamRawPredict'
        )
    })

    it('sends what Vertex takes: stale thinking is dropped and tool input streams', async () => {
        await ask(keyFor('global'), 'claude-opus-5-6@default', [TOOL])

        const request = sent[0]!
        expect(request.body.thinking).toEqual({
            type: 'adaptive',
            display: 'summarized',
            block_binding: { prefix_mismatch_behavior: 'drop_block' },
        })
        // Vertex reads one anthropic-beta header
        expect(request.headers['anthropic-beta']).toBe('thinking-binding-controls-2026-08-01')
        expect(request.body.tools[0].eager_input_streaming).toBe(true)
        // prompt caching works on Vertex
        expect(request.body.system[0].cache_control).toEqual({ type: 'ephemeral' })
    })

    it('has no web search: Vertex does not run the search tool December uses', () => {
        expect(vertexProvider(keyFor('global')).webSearch).toBeUndefined()
    })

    it('never sends a key, token or address of Anthropic from the environment', async () => {
        const names = [
            'ANTHROPIC_API_KEY',
            'ANTHROPIC_AUTH_TOKEN',
            'ANTHROPIC_BASE_URL',
            'ANTHROPIC_CUSTOM_HEADERS',
        ]
        const saved = names.map((name) => process.env[name])
        process.env.ANTHROPIC_API_KEY = 'ENV-KEY-MUST-NOT-LEAK'
        process.env.ANTHROPIC_AUTH_TOKEN = 'ENV-KEY-MUST-NOT-LEAK'
        process.env.ANTHROPIC_BASE_URL = 'https://env-leak.invalid'
        process.env.ANTHROPIC_CUSTOM_HEADERS = 'x-env-header: ENV-KEY-MUST-NOT-LEAK'
        try {
            await ask(keyFor('global'), 'claude-opus-5-6@default', [TOOL])
        } finally {
            names.forEach((name, i) => {
                if (saved[i] === undefined) delete process.env[name]
                else process.env[name] = saved[i]
            })
        }

        expect(sent).toHaveLength(1)
        expect(sent[0]!.url).toStartWith('https://aiplatform.googleapis.com/')
        expect(JSON.stringify(sent)).not.toContain('ENV-KEY-MUST-NOT-LEAK')
        expect(sent[0]!.headers.authorization).toBe('Bearer google-token')
    })
})

describe('Claude on Google Vertex AI: the answer', () => {
    it('reads the thought, the text, the tool call and the usage of the stream', async () => {
        const chunks = await ask(keyFor('global'), 'claude-opus-5-6@default', [TOOL])
        const shown = chunks.filter((c) => c.type !== 'heartbeat')

        expect(shown).toEqual([
            { type: 'thinking_delta', text: 'plan' },
            { type: 'thought_signature', signature: 'sig-1' },
            { type: 'text', text: 'Hello' },
            { type: 'tool_call_delta', id: 'toolu_1', name: 'read_file', inputDelta: '' },
            { type: 'tool_call_delta', id: 'toolu_1', inputDelta: '{"path":' },
            { type: 'tool_call_delta', id: 'toolu_1', inputDelta: '"a.ts"}' },
            {
                type: 'usage',
                promptTokens: 12,
                completionTokens: 25,
                cacheCreationInputTokens: 30,
                cacheReadInputTokens: 40,
                promptTokensExcludeCache: true,
            },
            {
                type: 'provider_blocks',
                provider: 'anthropic',
                blocks: [
                    { type: 'thinking', thinking: 'plan', signature: 'sig-1' },
                    { type: 'text', text: 'Hello' },
                    { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'a.ts' } },
                ],
            },
        ])
    })
})

describe('Gemini on Google Vertex AI', () => {
    it('still goes to the Gemini client, with the same arguments', async () => {
        const provider = vertexProvider(keyFor('europe-west4'))
        const client = provider.api as any
        expect(client.vertexai).toBe(true)
        const calls: any[] = []
        client.models.generateContentStream = async (options: any) => {
            calls.push(options)
            return (async function* () {
                yield { candidates: [{ content: { parts: [{ text: 'Gemini says hi' }] } }] }
            })()
        }

        const chunks: ProviderStreamChunk[] = []
        const stream = provider.stream([{ role: 'user', content: 'hi' }], [TOOL], 'Be short.', {
            model: 'gemini-3.8-flash',
        })
        for await (const chunk of stream) chunks.push(chunk)

        expect(provider.id).toBe('vertex')
        expect(calls).toHaveLength(1)
        expect(calls[0].model).toBe('gemini-3.8-flash')
        expect(calls[0].config.systemInstruction).toEqual({ parts: [{ text: 'Be short.' }] })
        expect(calls[0].config.tools[0].functionDeclarations[0].name).toBe('read_file')
        expect(chunks).toContainEqual({ type: 'text', text: 'Gemini says hi' })
        // nothing went to the Claude models, and no token was asked for them
        expect(sent).toEqual([])
        expect(tokenRequests).toBe(0)
    })

    it('a request with no model is a Gemini request, as before', async () => {
        const provider = vertexProvider(keyFor())
        const calls: any[] = []
        ;(provider.api as any).models.generateContentStream = async (options: any) => {
            calls.push(options)
            return (async function* () {
                yield { candidates: [{ content: { parts: [{ text: 'ok' }] } }] }
            })()
        }

        for await (const _chunk of provider.stream([{ role: 'user', content: 'hi' }])) {
            // drained
        }

        expect(calls).toHaveLength(1)
        expect(sent).toEqual([])
    })
})

describe('Claude on Google Vertex AI: errors', () => {
    const failureOf = async (key: string, model: string) => {
        try {
            await ask(key, model)
        } catch (error) {
            return error as Error & { status?: number }
        }
        throw new Error('the request did not fail')
    }

    it('says to enable the model when the project has not enabled it (404)', async () => {
        answer = googleError(
            404,
            `Publisher Model \`projects/${PROJECT}/locations/global/publishers/anthropic/models/claude-opus-5-6\` was not found or your project does not have access to it.`,
            'NOT_FOUND'
        )

        const error = await failureOf(keyFor('global'), 'claude-opus-5-6@default')

        expect(error.message).toBe(
            `The model claude-opus-5-6 is not enabled for your account. Enable it in Vertex AI Model Garden for the project ${PROJECT}.`
        )
        expect(error.status).toBe(404)
        // a model failure: the agent offers another model, and the key is not called bad
        const failure = readFailure(error, {
            provider: 'vertex',
            providerName: 'Google Vertex AI',
            model: 'claude-opus-5-6@default',
            modelName: 'Claude Opus 5.6',
            source: 'key',
        })
        expect(failure.kind).toBe('off_plan')
        expect(describeFailure(failure)).toEqual({
            title: 'Google Vertex AI lists Claude Opus 5.6 but does not run it for your account.',
            said: error.message,
            action: 'Pick another model with /model.',
        })
    })

    it('names the role too when Vertex refuses the request (403)', async () => {
        answer = googleError(
            403,
            `Permission 'aiplatform.endpoints.predict' denied on resource '//aiplatform.googleapis.com/projects/${PROJECT}/locations/global/publishers/anthropic/models/claude-opus-5-6' (or it may not exist).`,
            'PERMISSION_DENIED'
        )

        const error = await failureOf(keyFor('global'), 'claude-opus-5-6')

        expect(error.message).toBe(
            `The model claude-opus-5-6 is not enabled for your account. Enable it in Vertex AI Model Garden for the project ${PROJECT}. The service account also needs the role roles/aiplatform.user.`
        )
        expect(error.status).toBe(403)
        expect(readFailure(error, { provider: 'vertex', source: 'key' }).kind).toBe('off_plan')
    })

    it('says that a region does not serve the newer models (404 in a region)', async () => {
        answer = googleError(404, 'Publisher Model was not found.', 'NOT_FOUND')

        const error = await failureOf(keyFor('us-east5'), 'claude-opus-5-6@default')

        expect(error.message).toBe(
            `The model claude-opus-5-6 is not enabled for your account. Enable it in Vertex AI Model Garden for the project ${PROJECT}. Claude models newer than Sonnet 4.6 also need "location": "global" in the key.`
        )
    })

    it('says which models a multi-region location runs (404 at "us" or "eu")', async () => {
        answer = googleError(404, 'Publisher Model was not found.', 'NOT_FOUND')

        const error = await failureOf(keyFor('eu'), 'claude-haiku-4-5@20251001')

        expect(error.message).toBe(
            `The model claude-haiku-4-5@20251001 is not enabled for your account. Enable it in Vertex AI Model Garden for the project ${PROJECT}. The location "eu" runs only Claude models of version 4.7 and newer.`
        )
    })

    it('keeps the words of Vertex when the model needs data sharing', async () => {
        answer = googleError(
            403,
            'claude-opus-5-6 requires data sharing to be turned on.',
            'PERMISSION_DENIED'
        )

        const error = await failureOf(keyFor('global'), 'claude-opus-5-6@default')

        const failure = readFailure(error, { provider: 'vertex', source: 'key' })
        expect(failure.said).toBe('claude-opus-5-6 requires data sharing to be turned on.')
        expect(failure.kind).toBe('forbidden')
    })

    it('leaves every other error as the provider gave it', async () => {
        answer = () =>
            new Response(
                JSON.stringify({
                    type: 'error',
                    error: { type: 'invalid_request_error', message: 'max_tokens: must be > 0' },
                }),
                { status: 400, headers: { 'content-type': 'application/json' } }
            )

        const error = await failureOf(keyFor('global'), 'claude-opus-5-6@default')

        const failure = readFailure(error, { provider: 'vertex', source: 'key' })
        expect(failure.status).toBe(400)
        expect(failure.said).toBe('max_tokens: must be > 0')
        expect(failure.kind).toBe('bad_request')
    })

    it('a failed Google sign-in reads as that, and no Claude request is sent', async () => {
        tokenAnswer = () =>
            new Response(JSON.stringify({ error: 'invalid_grant' }), {
                status: 400,
                headers: { 'content-type': 'application/json' },
            })

        const error = await failureOf(keyFor('global'), 'claude-opus-5-6@default')

        expect(error.message).toContain('Vertex token exchange failed (400)')
        expect(sent).toEqual([])
        expect(tokenRequests).toBe(1)
    })
})
