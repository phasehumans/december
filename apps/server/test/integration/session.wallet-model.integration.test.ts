import { prisma } from '@december/database'
import { describe, it, expect, afterAll, beforeAll, beforeEach } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { sessionService } from '../../src/modules/session/session.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/**
 * The model and reasoning level of a cloud session: picked with a new session and with each
 * message. December credits run Claude only; the user's own key runs the models of the key.
 */
describe('session model and reasoning level', () => {
    const stamp = Date.now()
    let creditsUser: { userId: string; token: string }
    let ownKeyUser: { userId: string; token: string }

    const post = (token: string, body: object) =>
        request(app)
            .post('/api/v1/session')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body)

    const savedConfig = async (sessionId: string) =>
        (await prisma.sessionSettings.findUnique({ where: { sessionId } }))?.config as Record<
            string,
            unknown
        >

    const sessionCount = (userId: string) => prisma.session.count({ where: { userId } })

    beforeAll(async () => {
        creditsUser = await createSignedInUser({
            email: `wallet-model-credits-${stamp}@example.com`,
        })
        ownKeyUser = await createSignedInUser({ email: `wallet-model-ownkey-${stamp}@example.com` })
        await prisma.user.update({
            where: { id: creditsUser.userId },
            data: { creditBalance: 10_000 },
        })
        // an OpenAI key that serves gpt-5.1, and enough credits that a credits session
        // would start if its model were allowed
        await prisma.user.update({
            where: { id: ownKeyUser.userId },
            data: { creditBalance: 10_000 },
        })
        await prisma.providerCredential.create({
            data: {
                userId: ownKeyUser.userId,
                provider: 'openai',
                encryptedKey: 'not-a-real-key',
                keyHint: 'abcd',
                models: ['gpt-5.1', 'gpt-4o'],
                defaultModel: 'gpt-5.1',
                verifiedAt: new Date(),
            },
        })
    })

    beforeEach(async () => {
        await prisma.session.deleteMany({
            where: { userId: { in: [creditsUser.userId, ownKeyUser.userId] } },
        })
    })

    afterAll(async () => {
        for (const user of [creditsUser, ownKeyUser]) {
            if (!user) continue
            await prisma.session.deleteMany({ where: { userId: user.userId } })
            await prisma.providerCredential.deleteMany({ where: { userId: user.userId } })
            await cleanupTestUser({ id: user.userId })
        }
    })

    describe('a new session', () => {
        it('keeps each reasoning level it is sent', async () => {
            for (const effort of LEVELS) {
                const res = await post(creditsUser.token, { prompt: 'x', effort })
                expect(res.status).toBe(201)
                expect(res.body.data.session.config.effort).toBe(effort)
                expect((await savedConfig(res.body.data.session.id)).effort).toBe(effort)
            }
        })

        it('saves the speed of a page from before levels as a level', async () => {
            const fast = await post(creditsUser.token, { prompt: 'x', effort: 'fast' })
            const deep = await post(creditsUser.token, { prompt: 'x', effort: 'deep' })
            expect((await savedConfig(fast.body.data.session.id)).effort).toBe('low')
            expect((await savedConfig(deep.body.data.session.id)).effort).toBe('high')
        })

        it('refuses a level that is not one of the five, and the internal off level', async () => {
            for (const effort of ['off', 'extreme', 'LOW', '']) {
                const res = await post(creditsUser.token, { prompt: 'x', effort })
                expect(res.status).toBe(400)
            }
            expect(await sessionCount(creditsUser.userId)).toBe(0)
        })

        it('no longer takes a tier: a tier sent by an old page changes nothing', async () => {
            const res = await post(creditsUser.token, { prompt: 'x', tier: 'deep' })
            expect(res.status).toBe(201)
            expect(res.body.data.session.config.effort).toBe('medium')
            expect(res.body.data.session.config).not.toHaveProperty('model')
        })

        it('on credits saves a picked Claude model by its plain id, on Anthropic', async () => {
            const res = await post(creditsUser.token, {
                prompt: 'x',
                model: 'anthropic/claude-haiku-5-5',
                effort: 'max',
            })
            expect(res.status).toBe(201)
            expect(await savedConfig(res.body.data.session.id)).toMatchObject({
                model: 'claude-haiku-5-5',
                provider: 'anthropic',
                effort: 'max',
            })
        })

        it('on credits saves no model when none is picked', async () => {
            const res = await post(creditsUser.token, { prompt: 'x', billingSource: 'CREDITS' })
            expect(res.status).toBe(201)
            const config = await savedConfig(res.body.data.session.id)
            expect(config).not.toHaveProperty('model')
            expect(config).not.toHaveProperty('provider')
        })

        it('on credits refuses a model of another provider and creates no session', async () => {
            for (const model of ['gpt-4o', 'gemini-2.5-pro', 'deepseek-chat']) {
                const res = await post(creditsUser.token, {
                    prompt: 'x',
                    billingSource: 'CREDITS',
                    model,
                })
                expect(res.status).toBe(400)
                expect(res.body.message).toContain('Claude')
                expect(res.body.message).toContain(model)
            }
            expect(await sessionCount(creditsUser.userId)).toBe(0)
        })

        it('on credits refuses a model of another provider even when the user has that key', async () => {
            const res = await post(ownKeyUser.token, {
                prompt: 'x',
                billingSource: 'CREDITS',
                provider: 'openai',
                model: 'gpt-5.1',
            })
            expect(res.status).toBe(400)
            expect(await sessionCount(ownKeyUser.userId)).toBe(0)
        })

        it('on the own key runs a model of another provider that the key serves', async () => {
            const res = await post(ownKeyUser.token, {
                prompt: 'x',
                billingSource: 'OWN_KEY',
                provider: 'openai',
                model: 'gpt-5.1',
                effort: 'xhigh',
            })
            expect(res.status).toBe(201)
            expect(await savedConfig(res.body.data.session.id)).toMatchObject({
                model: 'gpt-5.1',
                provider: 'openai',
                effort: 'xhigh',
            })
        })

        it('on the own key refuses a provider the user has no key for', async () => {
            const res = await post(creditsUser.token, {
                prompt: 'x',
                billingSource: 'OWN_KEY',
                provider: 'openai',
                model: 'gpt-5.1',
            })
            expect(res.status).toBe(400)
            expect(await sessionCount(creditsUser.userId)).toBe(0)
        })
    })

    describe('the configuration of a turn', () => {
        const newSession = async (body: object = {}) => {
            const res = await post(creditsUser.token, { prompt: 'x', ...body })
            expect(res.status).toBe(201)
            return res.body.data.session.id as string
        }

        it('keeps each reasoning level sent with a message for the next turns', async () => {
            const sessionId = await newSession()
            for (const effort of LEVELS) {
                const turn = await sessionService.resolveTurnConfig({
                    userId: creditsUser.userId,
                    sessionId,
                    billingSource: 'CREDITS',
                    effort,
                })
                expect(turn.effort).toBe(effort)
                const next = await sessionService.resolveTurnConfig({
                    userId: creditsUser.userId,
                    sessionId,
                    billingSource: 'CREDITS',
                })
                expect(next.effort).toBe(effort)
                expect((await savedConfig(sessionId)).effort).toBe(effort)
            }
        })

        it('reads an old speed saved on a session as a level', async () => {
            const sessionId = await newSession()
            for (const [speed, level] of [
                ['fast', 'low'],
                ['deep', 'high'],
            ] as const) {
                await prisma.sessionSettings.update({
                    where: { sessionId },
                    data: { config: { planFirst: false, effort: speed } },
                })
                const turn = await sessionService.resolveTurnConfig({
                    userId: creditsUser.userId,
                    sessionId,
                    billingSource: 'CREDITS',
                })
                expect(turn.effort).toBe(level)
            }
        })

        it('carries the Claude model picked with a new session to the next turn', async () => {
            const sessionId = await newSession({ model: 'claude-haiku-5-5', effort: 'low' })
            const turn = await sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'CREDITS',
            })
            expect(turn).toMatchObject({
                model: 'claude-haiku-5-5',
                provider: 'anthropic',
                effort: 'low',
            })
        })

        it('switches the saved model when a message picks another Claude model', async () => {
            const sessionId = await newSession({ model: 'claude-haiku-5-5' })
            await sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'CREDITS',
                model: 'claude-opus-5-5',
            })
            expect(await savedConfig(sessionId)).toMatchObject({
                model: 'claude-opus-5-5',
                provider: 'anthropic',
            })
            const next = await sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'CREDITS',
            })
            expect(next.model).toBe('claude-opus-5-5')
        })

        it('on credits runs Claude Sonnet 5.5 after an own-key turn saved a model of another provider', async () => {
            const sessionId = await newSession()
            await prisma.sessionSettings.update({
                where: { sessionId },
                data: {
                    config: {
                        planFirst: false,
                        effort: 'medium',
                        model: 'gpt-5.1',
                        provider: 'openai',
                    },
                },
            })
            const turn = await sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'CREDITS',
            })
            expect(turn).toMatchObject({ model: 'claude-sonnet-5-5', provider: 'anthropic' })
            expect(await savedConfig(sessionId)).toMatchObject({
                model: 'claude-sonnet-5-5',
                provider: 'anthropic',
            })
        })

        it('a refused model saves nothing sent with it: not the level, not plan first', async () => {
            const sessionId = await newSession({ model: 'claude-opus-5-5', effort: 'low' })
            const before = await savedConfig(sessionId)

            const refused = sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'CREDITS',
                model: 'gemini-2.5-pro',
                provider: 'gemini',
                effort: 'max',
                planFirst: true,
            })
            await expect(refused).rejects.toMatchObject({ statusCode: 400 })
            expect(await savedConfig(sessionId)).toEqual(before)
        })

        it('on the own key keeps the model and provider of the key, with the level', async () => {
            const sessionId = await newSession({ model: 'claude-opus-5-5' })
            const turn = await sessionService.resolveTurnConfig({
                userId: creditsUser.userId,
                sessionId,
                billingSource: 'OWN_KEY',
                model: 'gemini-2.5-pro',
                provider: 'gemini',
                effort: 'high',
            })
            expect(turn).toMatchObject({
                model: 'gemini-2.5-pro',
                provider: 'gemini',
                effort: 'high',
            })
            expect(await savedConfig(sessionId)).toMatchObject({
                model: 'gemini-2.5-pro',
                provider: 'gemini',
                effort: 'high',
            })
        })
    })
})
