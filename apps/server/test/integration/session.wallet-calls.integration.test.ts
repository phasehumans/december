import { prisma } from '@december/database'
import { describe, it, expect, afterAll, beforeAll, beforeEach, spyOn } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cliDispatcher, resolveServerProvider } from '../../src/modules/cli/cli.dispatcher'
import { usageService } from '../../src/modules/usage/usage.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

/**
 * The calls December pays for on the server (December Search, smart search, /btw and the
 * cli proxy) run Claude on December's Anthropic key and charge the prompt cache at its own
 * price. No call leaves the process: the Anthropic client is swapped for a fake that
 * records what it was asked and answers with a usage chunk that has cache tokens.
 *
 * Prices (USD per 1M tokens) the expected values come from:
 * - Claude Haiku 5.5: $0.10 input, $0.50 output; over 100K prompt tokens $0.50 / $2.50
 * - Claude Opus 5.5: $4 input, $20 output, cache reads $0.20
 * - Claude Sonnet 5.5: $2 input, $10 output, cache reads $0.10
 * - cache writes cost 1.25x the input price; cache reads with no own price 0.1x input
 */
describe('calls December pays for: Claude only, cache tokens charged', () => {
    const stamp = Date.now()
    const userEmail = `wallet-calls-${stamp}@example.com`
    let userId: string
    let token: string

    /** what resolveServerProvider was asked for, and what each stream call got */
    const askedModels: Array<string | undefined> = []
    const streamCalls: Array<{ options: Record<string, unknown>; system: string }> = []
    let replyText = 'an answer'
    let usageChunk: Record<string, unknown> = {}

    /**
     * Haiku 5.5, short prompt: 10,000 plain + 4,000 cache write + 20,000 cache read =
     * 34,000 prompt tokens (under 100K), 2,000 output.
     * $0.001 input + $0.001 output + $0.0005 cache write + $0.0002 cache read = $0.0027
     */
    const HAIKU_SHORT = {
        chunk: {
            type: 'usage',
            promptTokens: 10_000,
            completionTokens: 2_000,
            cacheCreationInputTokens: 4_000,
            cacheReadInputTokens: 20_000,
            promptTokensExcludeCache: true,
        },
        savedInputTokens: 34_000,
        outputTokens: 2_000,
        totalTokens: 36_000,
        cents: 0.27,
    }

    /**
     * Haiku 5.5, long prompt: 50,000 plain + 30,000 cache write + 40,000 cache read =
     * 120,000 prompt tokens, over 100K, so the long prompt rates apply, though the plain
     * input alone is under 100K. 4,000 output.
     * $0.025 input + $0.01 output + $0.01875 cache write + $0.002 cache read = $0.05575
     */
    const HAIKU_LONG = {
        chunk: {
            type: 'usage',
            promptTokens: 50_000,
            completionTokens: 4_000,
            cacheCreationInputTokens: 30_000,
            cacheReadInputTokens: 40_000,
            promptTokensExcludeCache: true,
        },
        savedInputTokens: 120_000,
        outputTokens: 4_000,
        totalTokens: 124_000,
        cents: 5.575,
    }

    let resolveSpy: ReturnType<typeof spyOn>

    const balance = async () =>
        (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).creditBalance

    const auth = <T extends { set: (k: string, v: string) => T }>(req: T) =>
        req.set('x-forwarded-for', getRandomIP()).set('Authorization', `Bearer ${token}`)

    const dailyEvent = (kind: string) =>
        prisma.usageEvent.findFirst({
            where: { userId, externalRequestId: { startsWith: `${kind}:` } },
        })

    const waitFor = async <T>(read: () => Promise<T | null>): Promise<T | null> => {
        const end = Date.now() + 5000
        while (Date.now() < end) {
            const value = await read()
            if (value) return value
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return null
    }

    beforeAll(async () => {
        resolveSpy = spyOn(cliDispatcher, 'resolveServerProvider').mockImplementation(
            (modelInput?: string) => {
                askedModels.push(modelInput)
                // the real resolution (Claude only, the default model, the 400 refusal),
                // with the Anthropic client swapped for a fake
                const real = resolveServerProvider(modelInput)
                return {
                    ...real,
                    provider: {
                        id: 'anthropic',
                        name: 'Anthropic (fake)',
                        stream: async function* (
                            _messages: unknown,
                            _tools: unknown,
                            system: string,
                            options: Record<string, unknown>
                        ) {
                            streamCalls.push({ options: { ...options }, system })
                            yield { type: 'text', text: replyText }
                            yield usageChunk
                        },
                    },
                }
            }
        )

        const user = await createSignedInUser({ email: userEmail, name: 'Wallet Calls' })
        userId = user.userId
        token = user.token
        await prisma.user.update({ where: { id: userId }, data: { creditBalance: 1000 } })
    })

    beforeEach(async () => {
        askedModels.length = 0
        streamCalls.length = 0
        replyText = 'an answer'
        usageChunk = HAIKU_SHORT.chunk
        await prisma.usageEvent.deleteMany({ where: { userId } })
    })

    afterAll(async () => {
        resolveSpy?.mockRestore()
        if (userId) {
            await prisma.usageEvent.deleteMany({ where: { userId } })
            await prisma.session.deleteMany({ where: { userId } })
            await cleanupTestUser({ id: userId })
        }
    })

    describe('December Search', () => {
        const startSearch = async () => {
            const res = await auth(request(app).post('/api/v1/session')).send({
                title: 'search',
                type: 'SEARCH',
            })
            expect(res.status).toBe(201)
            return res.body.data.session.id as string
        }

        const doneEvent = (text: string) => {
            const match = /event: done\ndata: (.+)\n/.exec(text)
            return match ? JSON.parse(match[1]!) : null
        }

        it('asks for Claude Haiku 5.5 at the low reasoning level, with no temperature', async () => {
            const sessionId = await startSearch()
            const res = await auth(
                request(app).post(`/api/v1/session/${sessionId}/search/stream`)
            ).send({ prompt: 'what is a monad?' })

            expect(res.status).toBe(200)
            expect(askedModels).toEqual(['claude-haiku-5-5'])
            expect(streamCalls).toHaveLength(1)
            expect(streamCalls[0]!.options).toEqual({
                model: 'claude-haiku-5-5',
                thinkingLevel: 'low',
            })
            expect('temperature' in streamCalls[0]!.options).toBe(false)
        })

        it('charges the cache tokens at their price and saves every input token', async () => {
            const sessionId = await startSearch()
            const before = await balance()

            const res = await auth(
                request(app).post(`/api/v1/session/${sessionId}/search/stream`)
            ).send({ prompt: 'explain prompt caching' })
            expect(res.status).toBe(200)

            const event = await prisma.usageEvent.findFirstOrThrow({ where: { sessionId } })
            expect(event.model).toBe('claude-haiku-5-5')
            expect(event.inputTokens).toBe(HAIKU_SHORT.savedInputTokens)
            expect(event.outputTokens).toBe(HAIKU_SHORT.outputTokens)
            expect(event.totalTokens).toBe(HAIKU_SHORT.totalTokens)
            expect(event.costInCents).toBeCloseTo(HAIKU_SHORT.cents, 6)
            expect(before - (await balance())).toBeCloseTo(HAIKU_SHORT.cents, 6)

            // the answer reports the same cost and the whole prompt in the total
            const done = doneEvent(res.text)
            expect(done.costInCents).toBeCloseTo(HAIKU_SHORT.cents, 6)
            expect(done.totalTokens).toBe(HAIKU_SHORT.totalTokens)
            expect(done.outputTokens).toBe(HAIKU_SHORT.outputTokens)
        })

        it('prices a prompt over 100K tokens, cache included, at the Haiku long prompt rates', async () => {
            usageChunk = HAIKU_LONG.chunk
            const sessionId = await startSearch()
            const before = await balance()

            const res = await auth(
                request(app).post(`/api/v1/session/${sessionId}/search/stream`)
            ).send({ prompt: 'a long question' })
            expect(res.status).toBe(200)

            const event = await prisma.usageEvent.findFirstOrThrow({ where: { sessionId } })
            expect(event.inputTokens).toBe(HAIKU_LONG.savedInputTokens)
            expect(event.totalTokens).toBe(HAIKU_LONG.totalTokens)
            expect(event.costInCents).toBeCloseTo(HAIKU_LONG.cents, 6)
            expect(before - (await balance())).toBeCloseTo(HAIKU_LONG.cents, 6)
        })
    })

    describe('smart search', () => {
        const smartSearch = (q: string) =>
            auth(request(app).get('/api/v1/session/smart-search')).query({ q })

        it('asks for Claude Haiku 5.5 at the low reasoning level, with no temperature', async () => {
            replyText = '{"topic":["stripe"]}'
            const res = await smartSearch(`stripe wallet ${stamp} a`)
            expect(res.status).toBe(200)

            expect(askedModels).toEqual(['claude-haiku-5-5'])
            expect(streamCalls).toHaveLength(1)
            expect(streamCalls[0]!.options).toEqual({
                model: 'claude-haiku-5-5',
                thinkingLevel: 'low',
            })
            expect('temperature' in streamCalls[0]!.options).toBe(false)
        })

        it('adds each call with its cache tokens to the daily event, at the cache price', async () => {
            replyText = '{"topic":["stripe"]}'
            const before = await balance()

            await smartSearch(`stripe wallet ${stamp} b`)
            await smartSearch(`stripe wallet ${stamp} c`)

            const event = await dailyEvent('search-filters')
            expect(event).not.toBeNull()
            expect(event!.model).toBe('claude-haiku-5-5')
            expect((event!.metadata as Record<string, unknown>).calls).toBe(2)
            expect(event!.inputTokens).toBe(2 * HAIKU_SHORT.savedInputTokens)
            expect(event!.outputTokens).toBe(2 * HAIKU_SHORT.outputTokens)
            expect(event!.totalTokens).toBe(2 * HAIKU_SHORT.totalTokens)
            expect(event!.costInCents).toBeCloseTo(2 * HAIKU_SHORT.cents, 6)
            expect(before - (await balance())).toBeCloseTo(2 * HAIKU_SHORT.cents, 6)
        })

        it('charges cached tokens inside the prompt once, at the cache price (R5)', async () => {
            // 30,000 prompt tokens with 20,000 of them read from the cache, counted inside:
            // 10,000 x $0.10 / 1M + 20,000 x $0.01 / 1M = $0.0012
            replyText = '{"topic":["stripe"]}'
            usageChunk = {
                type: 'usage',
                promptTokens: 30_000,
                completionTokens: 0,
                cacheReadInputTokens: 20_000,
            }
            await smartSearch(`stripe wallet ${stamp} d`)

            const event = await dailyEvent('search-filters')
            expect(event!.inputTokens).toBe(30_000)
            expect(event!.costInCents).toBeCloseTo(0.12, 6)
        })
    })

    describe('session commands', () => {
        const makeSession = async () => {
            const session = await prisma.session.create({
                data: { userId, title: 'checkout flow' },
            })
            await prisma.message.createMany({
                data: [
                    { sessionId: session.id, role: 'USER', content: 'add stripe', sequence: 1 },
                    { sessionId: session.id, role: 'ASSISTANT', content: 'done', sequence: 2 },
                ],
            })
            return session.id
        }

        it('/btw asks for Claude Haiku 5.5 at the low reasoning level, with no temperature', async () => {
            const sessionId = await makeSession()
            replyText = 'It uses stripe.'
            const res = await auth(request(app).post(`/api/v1/session/${sessionId}/btw`)).send({
                question: 'which payment provider?',
            })

            expect(res.status).toBe(200)
            expect(res.body.data.answer).toBe('It uses stripe.')
            expect(askedModels).toEqual(['claude-haiku-5-5'])
            expect(streamCalls[0]!.options).toEqual({
                model: 'claude-haiku-5-5',
                thinkingLevel: 'low',
            })
            expect('temperature' in streamCalls[0]!.options).toBe(false)
        })

        it('/btw charges the cache tokens into the daily event at the long prompt price', async () => {
            usageChunk = HAIKU_LONG.chunk
            const sessionId = await makeSession()
            const before = await balance()

            const res = await auth(request(app).post(`/api/v1/session/${sessionId}/btw`)).send({
                question: 'what is left to do?',
            })
            expect(res.status).toBe(200)

            const event = await dailyEvent('session-btw')
            expect(event).not.toBeNull()
            expect(event!.model).toBe('claude-haiku-5-5')
            expect(event!.inputTokens).toBe(HAIKU_LONG.savedInputTokens)
            expect(event!.outputTokens).toBe(HAIKU_LONG.outputTokens)
            expect(event!.costInCents).toBeCloseTo(HAIKU_LONG.cents, 6)
            expect(before - (await balance())).toBeCloseTo(HAIKU_LONG.cents, 6)
        })
    })

    describe('the cli proxy on December credits', () => {
        /**
         * Opus 5.5: 10,000 plain + 2,000 cache write + 50,000 cache read = 62,000 prompt
         * tokens, 1,000 output.
         * $0.04 input + $0.02 output + $0.01 cache write ($5 per 1M) + $0.01 cache read = $0.08
         */
        const OPUS_CHUNK = {
            type: 'usage',
            promptTokens: 10_000,
            completionTokens: 1_000,
            cacheCreationInputTokens: 2_000,
            cacheReadInputTokens: 50_000,
            promptTokensExcludeCache: true,
        }

        const proxyEvent = () =>
            prisma.usageEvent.findFirst({
                where: { userId, externalRequestId: { startsWith: 'proxy-' } },
            })

        const complete = (body: Record<string, unknown>) =>
            auth(request(app).post('/api/v1/cli/chat/completions')).send({
                messages: [{ role: 'user', content: 'hi' }],
                ...body,
            })

        it('reports the whole prompt to the cli and charges the cache at the Opus 5.5 price', async () => {
            usageChunk = OPUS_CHUNK
            const before = await balance()

            const res = await complete({ model: 'claude-opus-5-5' })
            expect(res.status).toBe(200)
            expect(askedModels).toEqual(['claude-opus-5-5'])
            expect(streamCalls[0]!.options.model).toBe('claude-opus-5-5')

            // the OpenAI usage the cli reads counts cache tokens in prompt_tokens
            expect(res.text).toContain(
                '"usage":{"prompt_tokens":62000,"completion_tokens":1000,"total_tokens":63000}'
            )

            const event = await waitFor(proxyEvent)
            expect(event).not.toBeNull()
            expect(event!.model).toBe('claude-opus-5-5')
            expect(event!.inputTokens).toBe(62_000)
            expect(event!.outputTokens).toBe(1_000)
            expect(event!.totalTokens).toBe(63_000)
            expect(event!.costInCents).toBeCloseTo(8, 6)
            expect(before - (await balance())).toBeCloseTo(8, 6)
        })

        it('runs no model, auto and december-auto on Claude Opus 5.5 and charges that price', async () => {
            // Opus 5.5, 10,000 input and 1,000 output: $0.04 + $0.02 = $0.06
            usageChunk = { type: 'usage', promptTokens: 10_000, completionTokens: 1_000 }
            for (const body of [{}, { model: 'auto' }, { model: 'december-auto' }]) {
                await prisma.usageEvent.deleteMany({ where: { userId } })
                streamCalls.length = 0
                const res = await complete(body)
                expect(res.status).toBe(200)
                expect(streamCalls[0]!.options.model).toBe('claude-opus-5-5')
                const event = await waitFor(proxyEvent)
                expect(event!.model).toBe('claude-opus-5-5')
                expect(event!.costInCents).toBeCloseTo(6, 6)
            }
        })

        it('refuses a model of another provider with a 400 and charges nothing', async () => {
            const before = await balance()
            const res = await complete({ model: 'gpt-4o' })

            expect(res.status).toBe(400)
            expect(res.body.message).toContain('Claude')
            expect(streamCalls).toHaveLength(0)
            await new Promise((resolve) => setTimeout(resolve, 100))
            expect(await proxyEvent()).toBeNull()
            expect(await balance()).toBe(before)
        })
    })

    describe('usage records', () => {
        /**
         * Sonnet 5.5: 1,000 plain + 2,000 cache write + 100,000 cache read, 500 output.
         * $0.002 input + $0.005 output + $0.005 cache write + $0.01 cache read = $0.022
         */
        const SONNET_CALL = {
            model: 'claude-sonnet-5-5',
            inputTokens: 1_000,
            outputTokens: 500,
            cacheWriteTokens: 2_000,
            cacheReadTokens: 100_000,
        }

        it('recordUsageEvent saves every input token and charges the cache at its price', async () => {
            const before = await balance()
            const { event, idempotent } = await usageService.recordUsageEvent({
                userId,
                ...SONNET_CALL,
                totalTokens: 103_500,
                externalRequestId: `wallet-calls-${stamp}-event`,
            })

            expect(idempotent).toBe(false)
            expect(event.inputTokens).toBe(103_000)
            expect(event.outputTokens).toBe(500)
            expect(event.totalTokens).toBe(103_500)
            expect(event.costInCents).toBeCloseTo(2.2, 6)
            expect(before - (await balance())).toBeCloseTo(2.2, 6)
        })

        it('recordUsageEvent with no cache tokens saves and charges the plain input only', async () => {
            // Sonnet 5.5, 1,000 input and 500 output: $0.002 + $0.005 = $0.007
            const { event } = await usageService.recordUsageEvent({
                userId,
                model: 'claude-sonnet-5-5',
                inputTokens: 1_000,
                outputTokens: 500,
                totalTokens: 1_500,
            })
            expect(event.inputTokens).toBe(1_000)
            expect(event.costInCents).toBeCloseTo(0.7, 6)
        })

        it('recordDailyUsage adds each call with its cache tokens to one event a day', async () => {
            const before = await balance()
            const kind = `wallet-calls-${stamp}`
            await usageService.recordDailyUsage({ userId, kind, ...SONNET_CALL })
            await usageService.recordDailyUsage({ userId, kind, ...SONNET_CALL })

            const event = await dailyEvent(kind)
            expect(event).not.toBeNull()
            expect((event!.metadata as Record<string, unknown>).calls).toBe(2)
            expect(event!.inputTokens).toBe(206_000)
            expect(event!.outputTokens).toBe(1_000)
            expect(event!.totalTokens).toBe(207_000)
            expect(event!.costInCents).toBeCloseTo(4.4, 6)
            expect(before - (await balance())).toBeCloseTo(4.4, 6)
        })

        // the worker saves { cacheWriteTokens, cacheReadTokens } in the metadata of a run's
        // usage event (apps/worker/src/listener.ts); the server's recordUsageEvent and
        // recordDailyUsage take the counts but keep them out of the metadata, so a saved
        // event cannot tell cache tokens from plain input
        it.todo('recordUsageEvent keeps the cache token counts in the metadata', async () => {
            const { event } = await usageService.recordUsageEvent({
                userId,
                ...SONNET_CALL,
                totalTokens: 103_500,
                metadata: { type: 'search' },
            })
            expect(event.metadata).toMatchObject({
                type: 'search',
                cacheWriteTokens: 2_000,
                cacheReadTokens: 100_000,
            })
        })

        it.todo('recordDailyUsage adds up the cache token counts in the metadata', async () => {
            const kind = `wallet-calls-meta-${stamp}`
            await usageService.recordDailyUsage({ userId, kind, ...SONNET_CALL })
            await usageService.recordDailyUsage({ userId, kind, ...SONNET_CALL })
            const event = await dailyEvent(kind)
            expect(event!.metadata).toMatchObject({
                calls: 2,
                cacheWriteTokens: 4_000,
                cacheReadTokens: 200_000,
            })
        })
    })
})
