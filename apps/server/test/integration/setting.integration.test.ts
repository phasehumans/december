import { prisma } from '@december/database'
import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, getRandomIP } from '../helpers'

describe('Setting Module Integration Tests', () => {
    let testUserId: string
    let testEmail: string
    let accessToken: string

    beforeAll(async () => {
        const timestamp = Date.now()
        testEmail = `settingtest-${timestamp}@example.com`

        const user = await prisma.user.create({
            data: {
                name: 'Setting Test User',
                email: testEmail,
                emailVerified: true,
            },
        })
        testUserId = user.id

        const { generateAccessToken } = await import('../../src/modules/auth/auth.utils')
        const session = await prisma.authSession.create({
            data: {
                userId: testUserId,
                refreshTokenHash: `test-hash-${timestamp}`,
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
        })

        accessToken = generateAccessToken({ userId: testUserId, sessionId: session.id })
    })

    afterAll(async () => {
        if (testUserId) {
            await prisma.feedback.deleteMany({ where: { userId: testUserId } }).catch(() => {
                // Intentionally swallowed: test cleanup fallback
            })
            await prisma.authSession.deleteMany({ where: { userId: testUserId } }).catch(() => {
                // Intentionally swallowed: test cleanup fallback
            })
            await cleanupTestUser({ id: testUserId })
        }
    })

    it('1. GET /api/v1/setting - unauthorized without token (401)', async () => {
        const res = await request(app).get('/api/v1/setting').set('x-forwarded-for', getRandomIP())

        expect(res.status).toBe(401)
    })

    it('2. GET /api/v1/setting/me - returns user basic info', async () => {
        const res = await request(app)
            .get('/api/v1/setting/me')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(res.status).toBe(200)
        expect(res.body.data.fullName).toBe('Setting Test User')
        expect(res.body.data.isGithubConnected).toBe(false)
    })

    it('3. GET /api/v1/setting - returns user profile', async () => {
        const res = await request(app)
            .get('/api/v1/setting')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(res.status).toBe(200)
        expect(res.body.data.id).toBe(testUserId)
        expect(res.body.data.email).toBe(testEmail)
        expect(res.body.data.hasPassword).toBe(false)
        expect(res.body.data).not.toHaveProperty('password')
    })

    it('4. PATCH /api/v1/setting/name - updates display name', async () => {
        const res = await request(app)
            .patch('/api/v1/setting/name')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ name: 'Updated Name' })

        expect(res.status).toBe(200)
        expect(res.body.data.name).toBe('Updated Name')

        const dbUser = await prisma.user.findUnique({ where: { id: testUserId } })
        expect(dbUser?.name).toBe('Updated Name')
    })

    it('6. PATCH /api/v1/setting/notifications - updates notification preferences', async () => {
        const res = await request(app)
            .patch('/api/v1/setting/notifications')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({
                notifyProductUpdates: false,
                notifyLevel: 'ALL',
                timezone: 'Asia/Kolkata',
            })

        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({
            notifyProductUpdates: false,
            notifySecurityAlerts: true,
            notifyLevel: 'ALL',
            notifyPush: false,
            timezone: 'Asia/Kolkata',
        })

        // security alerts cannot be turned off
        const off = await request(app)
            .patch('/api/v1/setting/notifications')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ notifySecurityAlerts: false })
        expect(off.status).toBe(400)
    })

    it('7. a new user starts with onboarding not done', async () => {
        const profile = await request(app)
            .get('/api/v1/setting')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(profile.status).toBe(200)
        expect(profile.body.data.onboardingCompletedAt).toBeNull()

        const res = await request(app)
            .get('/api/v1/setting/onboarding')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(res.status).toBe(200)
        expect(res.body.data.completedAt).toBeNull()
        expect(res.body.data.step).toBeNull()
        expect(res.body.data.steps).toEqual({ models: false, github: false })
    })

    it('8. PATCH /api/v1/setting/onboarding - saves the step to resume at', async () => {
        const res = await request(app)
            .patch('/api/v1/setting/onboarding')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ step: 'start' })

        expect(res.status).toBe(200)
        expect(res.body.data.step).toBe('start')

        const bad = await request(app)
            .patch('/api/v1/setting/onboarding')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ step: 'welcome' })

        expect(bad.status).toBe(400)
    })

    it('9. POST /api/v1/setting/onboarding/complete - sets the date once', async () => {
        const first = await request(app)
            .post('/api/v1/setting/onboarding/complete')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(first.status).toBe(200)
        expect(first.body.data.completedAt).not.toBeNull()

        const second = await request(app)
            .post('/api/v1/setting/onboarding/complete')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(second.status).toBe(200)
        expect(second.body.data.completedAt).toBe(first.body.data.completedAt)

        const profile = await request(app)
            .get('/api/v1/setting')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(profile.body.data.onboardingCompletedAt).toBe(first.body.data.completedAt)
    })

    it('10. POST /api/v1/setting/feedback - submits user feedback', async () => {
        const res = await request(app)
            .post('/api/v1/setting/feedback')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)
            .send({
                rating: 'happy',
                feedback: 'Everything works smoothly!',
            })

        expect(res.status).toBe(200)
        expect(res.body.data.id).toBeDefined()

        const fb = await prisma.feedback.findFirst({ where: { userId: testUserId } })
        expect(fb).not.toBeNull()
        expect(fb?.rating).toBe('happy')
        expect(fb?.feedback).toBe('Everything works smoothly!')
    })

    it('a session report saves its reason and the error card, with no note needed', async () => {
        const session = await prisma.session.create({
            data: { userId: testUserId, title: 'report test' },
        })
        try {
            const res = await request(app)
                .post('/api/v1/setting/feedback')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${accessToken}`)
                .send({
                    rating: null,
                    kind: 'report',
                    sessionId: session.id,
                    feedback: '',
                    reason: 'error',
                    error: {
                        code: 'RATE_LIMITED',
                        provider: 'anthropic',
                        providerName: 'Anthropic',
                        title: 'Rate limit reached',
                        text: 'x'.repeat(2500),
                    },
                })

            expect(res.status).toBe(200)
            const row = await prisma.feedback.findUnique({ where: { id: res.body.data.id } })
            expect(row).toMatchObject({
                kind: 'report',
                sessionId: session.id,
                feedback: '',
                reason: 'error',
            })
            const saved = row?.error as Record<string, string>
            expect(saved).toMatchObject({
                code: 'RATE_LIMITED',
                provider: 'anthropic',
                providerName: 'Anthropic',
                title: 'Rate limit reached',
            })
            // the server keeps at most 2000 characters of the error's text
            expect(saved.text).toHaveLength(2000)
        } finally {
            await prisma.feedback.deleteMany({ where: { sessionId: session.id } })
            await prisma.session.delete({ where: { id: session.id } })
        }
    })

    it('refuses a bad reason, a reason on plain feedback, and a report with nothing in it', async () => {
        const before = await prisma.feedback.count({ where: { userId: testUserId } })
        const send = (body: Record<string, unknown>) =>
            request(app)
                .post('/api/v1/setting/feedback')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${accessToken}`)
                .send(body)

        const sessionId = '00000000-0000-4000-8000-000000000000'
        const badReason = await send({
            rating: null,
            kind: 'report',
            sessionId,
            feedback: 'it broke',
            reason: 'angry',
        })
        expect(badReason.status).toBe(400)

        const reasonOnFeedback = await send({ rating: null, feedback: 'hi', reason: 'other' })
        expect(reasonOnFeedback.status).toBe(400)

        const empty = await send({ rating: null, kind: 'report', sessionId, feedback: '  ' })
        expect(empty.status).toBe(400)

        expect(await prisma.feedback.count({ where: { userId: testUserId } })).toBe(before)
    })

    it('pull request settings: defaults, then a partial save that round-trips', async () => {
        const first = await request(app)
            .get('/api/v1/setting/pull-requests')
            .set('Authorization', `Bearer ${accessToken}`)
            .set('X-Forwarded-For', getRandomIP())
        expect(first.status).toBe(200)
        expect(first.body.data).toMatchObject({
            githubCommentsEnabled: true,
            autoReview: 'asked',
            reviewReplies: 'mention',
        })

        const saved = await request(app)
            .patch('/api/v1/setting/pull-requests')
            .set('Authorization', `Bearer ${accessToken}`)
            .set('X-Forwarded-For', getRandomIP())
            .send({ autoReview: 'mine', githubCommentsEnabled: false })
        expect(saved.status).toBe(200)
        expect(saved.body.data).toMatchObject({
            autoReview: 'mine',
            githubCommentsEnabled: false,
            fixFailedChecks: true,
        })

        const again = await request(app)
            .get('/api/v1/setting/pull-requests')
            .set('Authorization', `Bearer ${accessToken}`)
            .set('X-Forwarded-For', getRandomIP())
        expect(again.body.data.autoReview).toBe('mine')
    })

    it('pull request settings: unknown fields and bad values are refused (400)', async () => {
        for (const body of [{ autoReview: 'always' }, { slackWebhook: 'x' }, {}]) {
            const res = await request(app)
                .patch('/api/v1/setting/pull-requests')
                .set('Authorization', `Bearer ${accessToken}`)
                .set('X-Forwarded-For', getRandomIP())
                .send(body)
            expect(res.status).toBe(400)
        }
    })
})
