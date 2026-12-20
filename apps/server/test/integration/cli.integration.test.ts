import { prisma } from '@december/database'
import { describe, it, expect, beforeAll, afterAll, spyOn } from 'bun:test'
import jwt from 'jsonwebtoken'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { cliDispatcher } from '../../src/modules/cli/cli.dispatcher'

describe('CLI API Endpoints', () => {
    let testUserId: string
    let testAuthSessionId: string
    let authToken: string

    beforeAll(async () => {
        const user = await prisma.user.create({
            data: {
                name: 'CLI Test User',
                email: `cli-test-${Date.now()}@example.com`,
                creditBalance: 100,
            },
        })
        testUserId = user.id

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
        const session = await prisma.authSession.create({
            data: {
                userId: testUserId,
                refreshTokenHash: `hash-${Date.now()}`,
                expiresAt,
            },
        })
        testAuthSessionId = session.id

        authToken = jwt.sign(
            { userId: testUserId, sessionId: testAuthSessionId },
            env.ACCESS_TOKEN_SECRET,
            { expiresIn: '1h' }
        )
    })

    afterAll(async () => {
        await prisma.usageEvent.deleteMany({ where: { userId: testUserId } })
        await prisma.session.deleteMany({ where: { userId: testUserId } })
        await prisma.authSession.deleteMany({ where: { userId: testUserId } })
        await prisma.user.delete({ where: { id: testUserId } })
    })

    it('GET /cli/handoff/upload-url returns 404 as handoff has been deprecated and removed', async () => {
        const res = await request(app)
            .get('/api/v1/cli/handoff/upload-url')
            .set('Authorization', `Bearer ${authToken}`)

        expect(res.status).toBe(404)
    })

    it('POST /cli/handoff/complete returns 404 as handoff has been deprecated and removed', async () => {
        const res = await request(app)
            .post('/api/v1/cli/handoff/complete')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
                title: 'Handoff Test Session',
                objectKey: `handoffs/${testUserId}/test.tar.gz`,
            })

        expect(res.status).toBe(404)
    })

    it('POST /cli/chat/completions rejects request with invalid body schema', async () => {
        const res = await request(app)
            .post('/api/v1/cli/chat/completions')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
                messages: [], // empty messages array should fail Zod validation
            })

        expect(res.status).toBe(400)
        expect(res.body.success).toBe(false)
    })

    it('POST /cli/chat/completions returns 402 when user has insufficient wallet credits', async () => {
        // Ensure user has 0 credit balance
        await prisma.user.update({
            where: { id: testUserId },
            data: { creditBalance: 0 },
        })

        const res = await request(app)
            .post('/api/v1/cli/chat/completions')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
                model: 'gemini-3.6-flash',
                messages: [{ role: 'user', content: 'hello' }],
            })

        expect(res.status).toBe(402)
        expect(res.body.message).toContain('Insufficient credits in December Wallet')
        expect(res.body.message).toContain(`${env.APP_URL}/settings/billing`)
        expect(res.body.message).toContain('Bring Your Own Key (BYOK)')
    })

    it('POST /cli/chat/completions streams SSE response when user has balance and valid payload', async () => {
        // Give user credits
        await prisma.user.update({
            where: { id: testUserId },
            data: { creditBalance: 100 },
        })

        const mockProvider = {
            id: 'gemini',
            name: 'Gemini',
            stream: async function* () {
                yield { type: 'thinking_delta', text: 'Thinking about tools...' }
                yield {
                    type: 'tool_call_delta',
                    id: JSON.stringify({ id: 'call_1', thoughtSignature: 'sig_123' }),
                    name: 'write_file',
                    inputDelta: '{"path":"/workspace/TASK.md"}',
                }
                yield { type: 'usage', promptTokens: 15, completionTokens: 25 }
            },
        }

        const resolveSpy = spyOn(cliDispatcher, 'resolveServerProvider').mockReturnValue({
            provider: mockProvider as any,
            providerName: 'gemini',
            model: 'gemini-3.6-flash',
        })

        const res = await request(app)
            .post('/api/v1/cli/chat/completions')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
                model: 'gemini-3.6-flash',
                messages: [{ role: 'user', content: 'hi' }],
            })

        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toContain('text/event-stream')
        expect(res.text).toContain('Thinking about tools...')
        expect(res.text).toContain('write_file')
        expect(res.text).toContain('data: [DONE]')

        resolveSpy.mockRestore()
    })

    it('POST /cli/chat/completions saves each model call of the reply with its terminal session (R8)', async () => {
        await prisma.user.update({ where: { id: testUserId }, data: { creditBalance: 1000 } })
        const mockProvider = {
            id: 'anthropic',
            name: 'Anthropic',
            stream: async function* () {
                // the search ran on a cheaper model before the answer
                yield {
                    type: 'usage',
                    kind: 'search',
                    model: 'claude-haiku-5-5',
                    promptTokens: 10_000,
                    completionTokens: 1_000,
                    webSearches: 2,
                    promptTokensExcludeCache: true,
                }
                yield { type: 'text', text: 'found it' }
                yield {
                    type: 'usage',
                    promptTokens: 1_000,
                    completionTokens: 100,
                    promptTokensExcludeCache: true,
                }
            },
        }
        const resolveSpy = spyOn(cliDispatcher, 'resolveServerProvider').mockReturnValue({
            provider: mockProvider as any,
            providerName: 'anthropic',
            model: 'claude-opus-5-5',
        })
        const before = new Date()
        const res = await request(app)
            .post('/api/v1/cli/chat/completions')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
                model: 'claude-opus-5-5',
                messages: [{ role: 'user', content: 'search it' }],
                december_session: { id: 'cli-abc', title: 'Find the release date' },
            })
        resolveSpy.mockRestore()
        expect(res.status).toBe(200)

        // the rows are saved after the reply ends
        let rows: Awaited<ReturnType<typeof prisma.usageEvent.findMany>> = []
        for (let tries = 0; tries < 40 && rows.length < 2; tries++) {
            await new Promise((resolve) => setTimeout(resolve, 50))
            // the rows of this terminal session: the reply of the test before saves its own
            // row late, after its reply ended
            rows = (
                await prisma.usageEvent.findMany({
                    where: { userId: testUserId, createdAt: { gte: before } },
                })
            ).filter((row) => (row.metadata as any)?.cliSessionId === 'cli-abc')
        }
        expect(rows).toHaveLength(2)
        const [search, answer] = [
            rows.find((row) => row.model === 'claude-haiku-5-5')!,
            rows.find((row) => row.model === 'claude-opus-5-5')!,
        ]
        expect(search.metadata).toMatchObject({
            kind: 'search',
            webSearches: 2,
            cliSessionId: 'cli-abc',
            cliSessionTitle: 'Find the release date',
        })
        // 10K * $0.10 + 1K * $0.50 = 0.15 cents, plus 2 searches at 1 cent each
        expect(search.costInCents).toBeCloseTo(2.15, 6)
        expect(answer.metadata).toMatchObject({ cliSessionId: 'cli-abc' })
        // 1K * $4 + 100 * $20 = 0.6 cents
        expect(answer.costInCents).toBeCloseTo(0.6, 6)
        expect(search.externalRequestId).not.toBe(answer.externalRequestId)
    })
})
