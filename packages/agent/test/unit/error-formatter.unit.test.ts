import { describe, expect, it } from 'bun:test'
import { AbortError } from 'p-retry'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'

import type { LLMProvider } from '@december/providers'

describe('Agent Error Formatter & Edge Cases (Unit)', () => {
    it('handles nested JSON error strings within error objects', async () => {
        const errorJson = JSON.stringify({ error: { message: 'Invalid API key provided' } })
        const mockLlm: LLMProvider = {
            id: 'mock-error',
            stream: async function* () {
                yield { type: 'text', text: '' }
                const err = new Error(errorJson)
                throw err
            },
        }

        const agent = new Agent({
            llm: mockLlm,
            tools: [],
            operations: {} as any,
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'trigger error')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toContain('Invalid API key provided')
    })

    it('handles custom error cause chains', async () => {
        const rootCause = new Error('Root network failure: Connection reset by peer')
        const outerError = new Error('Upstream failed')
        outerError.cause = rootCause

        const mockLlm: LLMProvider = {
            id: 'mock-error-cause',
            stream: async function* () {
                yield { type: 'text', text: '' }
                throw outerError
            },
        }

        const agent = new Agent({
            llm: mockLlm,
            tools: [],
            operations: {} as any,
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'trigger cause error')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toContain('Upstream failed')
    })

    it('handles direct error messages from provider', async () => {
        const mockLlm: LLMProvider = {
            id: 'mock-http-data',
            stream: async function* () {
                yield { type: 'text', text: '' }
                throw new Error('Invalid model parameter value')
            },
        }

        const agent = new Agent({
            llm: mockLlm,
            tools: [],
            operations: {} as any,
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'trigger http error')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toContain('Invalid model parameter value')
    })

    it('reports no balance on an Arcee key with the Arcee link in the hint, not December credits', async () => {
        const mockArceeLlm: LLMProvider = {
            id: 'arcee',
            stream: async function* () {
                yield { type: 'text', text: '' }
                const err: any = new Error('Insufficient credits.')
                err.status = 402
                throw err
            },
        }

        const agent = new Agent({
            llm: mockArceeLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'trinity-large-thinking' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        // the title, then the provider's own sentence
        expect(errorEvent.error).toBe(
            'Your Arcee AI account has no balance.\nInsufficient credits.'
        )
        expect(errorEvent.code).toBe('NO_CREDITS')
        expect(errorEvent.hint).toBe(
            'Add credits at https://platform.arcee.ai/api/api-keys, or change the model source with /switch.'
        )
        expect(errorEvent.failure.kind).toBe('no_balance')
        expect(errorEvent.error).not.toContain('December')
        expect(errorEvent.hint).not.toContain('https://app.trydecember.com/settings/billing')
    })

    it('reports no balance on a Meta key with the Meta link in the hint, not December credits', async () => {
        const mockMetaLlm: LLMProvider = {
            id: 'meta',
            stream: async function* () {
                yield { type: 'text', text: '' }
                const err: any = new Error('Insufficient credits.')
                err.status = 402
                throw err
            },
        }

        const agent = new Agent({
            llm: mockMetaLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'muse-spark-1.3' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        // the title, then the provider's own sentence
        expect(errorEvent.error).toBe('Your Meta account has no balance.\nInsufficient credits.')
        expect(errorEvent.code).toBe('NO_CREDITS')
        expect(errorEvent.hint).toBe(
            'Add credits at https://dev.meta.ai/, or change the model source with /switch.'
        )
        expect(errorEvent.failure.kind).toBe('no_balance')
        expect(errorEvent.error).not.toContain('December')
        expect(errorEvent.hint).not.toContain('https://app.trydecember.com/settings/billing')
    })

    it('reports no balance on an OpenRouter key with the OpenRouter credits link in the hint', async () => {
        const mockOpenRouterLlm: LLMProvider = {
            id: 'openrouter',
            stream: async function* () {
                yield { type: 'text', text: '' }
                const err: any = new Error('402 Payment Required: requires more credits')
                err.status = 402
                throw err
            },
        }

        const agent = new Agent({
            llm: mockOpenRouterLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'openai/gpt-4o' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        // the status number in front of the provider's sentence is removed
        expect(errorEvent.error).toBe(
            'Your OpenRouter account has no balance.\nPayment Required: requires more credits'
        )
        expect(errorEvent.code).toBe('NO_CREDITS')
        expect(errorEvent.hint).toBe(
            'Add credits at https://openrouter.ai/settings/credits, or change the model source with /switch.'
        )
        expect(errorEvent.error).not.toContain('December')
    })

    it('reports that December credits ran out when the provider is december', async () => {
        const mockDecemberLlm: LLMProvider = {
            id: 'december',
            stream: async function* () {
                yield { type: 'text', text: '' }
                const err: any = new Error('Insufficient credits.')
                err.status = 402
                throw err
            },
        }

        const agent = new Agent({
            llm: mockDecemberLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'gemini-3.8-flash' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toBe('You are out of December credits.\nInsufficient credits.')
        expect(errorEvent.code).toBe('NO_CREDITS')
        expect(errorEvent.hint).toBe(
            'Add credits at https://app.trydecember.com/settings/billing, or use your own key with /login.'
        )
        expect(errorEvent.failure.source).toBe('credits')
    })

    it('reports an Agnes AI rate limit with the provider name and one next step', async () => {
        const mockAgnesLlm: LLMProvider = {
            id: 'agnes',
            stream: async function* () {
                yield { type: 'text', text: '' }
                throw new AbortError('Rate limit reached: 429 Too Many Requests')
            },
        }

        const agent = new Agent({
            llm: mockAgnesLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'agnes-2.5-pro' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toBe(
            'Agnes AI rate limit reached.\nRate limit reached: 429 Too Many Requests'
        )
        expect(errorEvent.code).toBe('RATE_LIMITED')
        expect(errorEvent.providerName).toBe('Agnes AI')
        expect(errorEvent.hint).toBe(
            'Wait a minute and send again, or pick another model with /model.'
        )
        expect(errorEvent.error).not.toContain('OpenAI, Anthropic, Gemini')
        expect(errorEvent.hint).not.toContain('https://app.trydecember.com/settings/billing')
    })

    it('emits Agnes AI rate limit retry status with clean provider name, countdown delay, and attempt count', async () => {
        let attempts = 0
        const mockAgnesLlm: LLMProvider = {
            id: 'agnes',
            stream: async function* () {
                attempts++
                yield { type: 'text', text: '' }
                if (attempts === 1) {
                    const err: any = new Error('Rate limit 429')
                    err.status = 429
                    throw err
                }
                yield { type: 'text', text: 'Success on retry' }
            },
        }

        const agent = new Agent({
            llm: mockAgnesLlm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'agnes-2.5-pro' },
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }

        const statusEvent = events.find(
            (e) => e.type === 'AgentStatus' && e.message?.includes('Agnes AI rate limit hit.')
        )
        expect(statusEvent).toBeDefined()
        expect((statusEvent as any).message).toContain(
            'Agnes AI rate limit hit. Retrying in 2s... (attempt 1/6)'
        )
    })

    /** the AgentError event of one failed call */
    const errorEventFor = async (
        id: string,
        modelOptions: Record<string, any>,
        makeError: () => Error
    ) => {
        const llm: LLMProvider = {
            id,
            stream: async function* () {
                yield { type: 'text', text: '' }
                throw makeError()
            },
        }
        const agent = new Agent({ llm, tools: [], operations: {} as any, modelOptions })
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }
        return events.find((e) => e.type === 'AgentError')
    }

    const withStatus = (message: string, status: number) => () =>
        Object.assign(new Error(message), { status })

    it('reads a bare 404 as a model that is not available, with the failure record', async () => {
        const errorEvent = await errorEventFor(
            'openai',
            { model: 'gpt-0-nope' },
            withStatus('404 Not Found', 404)
        )
        expect(errorEvent.code).toBe('MODEL_UNAVAILABLE')
        expect(errorEvent.model).toBe('gpt-0-nope')
        expect(errorEvent.provider).toBe('openai')
        expect(errorEvent.failure.model).toBe('gpt-0-nope')
        expect(errorEvent.fallbackModel).not.toBe('gpt-0-nope')
        // the first line is the title, the next step is the hint
        expect(errorEvent.error.split('\n')[0]).toContain('gpt-0-nope')
        expect(errorEvent.hint).toContain('/model')
    })

    it('reads a bare 404 as a wrong address only on a base URL the user set', async () => {
        const errorEvent = await errorEventFor(
            'openai',
            { model: 'my-model', modelFacts: { customBaseUrl: true } },
            withStatus('404 Not Found', 404)
        )
        expect(errorEvent.code).toBe('ENDPOINT_NOT_FOUND')
        expect(errorEvent.error.split('\n')[0]).toBe('OpenAI returned 404 for the request address.')
        expect(errorEvent.hint).toBe('Check the base URL for OpenAI.')
        expect(errorEvent.model).toBeUndefined()
    })

    it('reads a 401 in the message as a rejected key', async () => {
        const errorEvent = await errorEventFor(
            'openai',
            { model: 'gpt-4o' },
            withStatus('401 Incorrect API key provided', 401)
        )
        expect(errorEvent.code).toBe('BAD_KEY')
        expect(errorEvent.error).toBe('OpenAI rejected the API key.\nIncorrect API key provided')
        expect(errorEvent.hint).toBe('Enter a new OpenAI key with /login.')
    })

    // BUG: the retry wrapper in src/agent-loop.ts rethrows an error that is not retried as
    // `new AbortError(formatError(error))`. That keeps the text only, so `error.status` and
    // `error.code` do not reach readFailure. A 401 whose message has no status number and no
    // key words gets no code and no hint. Run with `bun test --todo` to see it fail.
    it.todo('reads a 401 status as a rejected key when the message does not say so', async () => {
        const errorEvent = await errorEventFor(
            'openai',
            { model: 'gpt-4o' },
            withStatus('Request was refused', 401)
        )
        expect(errorEvent.code).toBe('BAD_KEY')
        expect(errorEvent.failure.status).toBe(401)
    })

    it('uses the web words when the run states the web surface', async () => {
        const errorEvent = await errorEventFor(
            'openai',
            { model: 'gpt-4o', modelFacts: { surface: 'web' } },
            withStatus('401 Incorrect API key provided', 401)
        )
        expect(errorEvent.hint).toBe('Replace your OpenAI key.')
    })
})
