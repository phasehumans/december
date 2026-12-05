import { prisma } from '@december/database'
import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const GROQ_MODELS = ['llama-3.3-70b-versatile', 'qwen-qwq-32b']

const FRESH_DEFAULTS = {
    defaultPlanFirst: false,
}

const authed = (token: string) => ({
    get: (path: string) =>
        request(app)
            .get(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`),
    patch: (path: string, body: unknown) =>
        request(app)
            .patch(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body as object),
})

const addGroqKey = (userId: string) =>
    prisma.providerCredential.create({
        data: {
            userId,
            provider: 'groq',
            encryptedKey: 'encrypted',
            keyHint: '1234',
            models: GROQ_MODELS,
            defaultModel: GROQ_MODELS[0]!,
            verifiedAt: new Date(),
        },
    })

// the defaults that are left after the Defaults page was removed: "save as default" in the
// prompt box (PATCH /setting/defaults: plan first). the model source setting on the API keys
// page is gone too: the prompt box picks credits or a key. there is no pull request default:
// a session opens a pull request only when the user asks for one
describe('session defaults api', () => {
    const stamp = Date.now()
    const userIds: string[] = []
    let user: { userId: string; token: string }
    let other: { userId: string; token: string }
    let counter = 0

    const newUser = async () => {
        counter += 1
        const created = await createSignedInUser({
            email: `defaults-page-${counter}-${stamp}@example.com`,
        })
        userIds.push(created.userId)
        return created
    }

    beforeEach(async () => {
        user = await newUser()
        other = await newUser()
    })

    afterAll(async () => {
        for (const id of userIds) {
            await cleanupTestUser({ id })
        }
    })

    const profileOf = async (token: string) => (await authed(token).get('/setting')).body.data

    it('a new account starts with no plan first, and no pull request default', async () => {
        const profile = await profileOf(user.token)
        for (const [key, value] of Object.entries(FRESH_DEFAULTS)) {
            expect({ key, value: profile[key] }).toEqual({ key, value })
        }
        expect(profile).not.toHaveProperty('defaultOpenPullRequest')
    })

    it('the profile no longer has the removed defaults', async () => {
        const profile = await profileOf(user.token)
        for (const key of [
            'defaultEffort',
            'defaultModelSource',
            'defaultOwnKeyProvider',
            'defaultOwnKeyModel',
            'defaultRepository',
            'defaultBaseBranch',
        ]) {
            expect(profile).not.toHaveProperty(key)
        }
    })

    it('the branch check of the old default base branch is gone', async () => {
        const res = await authed(user.token).get(
            '/platform/repos/branch?repository=acme/web&branch=main'
        )
        expect(res.status).toBe(404)
    })

    it('the endpoint needs a sign-in', async () => {
        const res = await request(app)
            .patch('/api/v1/setting/defaults')
            .set('x-forwarded-for', getRandomIP())
            .send({ defaultPlanFirst: true })
        expect(res.status).toBe(401)
    })

    it('the model source endpoint is gone', async () => {
        await addGroqKey(user.userId)
        const res = await authed(user.token).patch('/setting/model-source', {
            defaultModelSource: 'OWN_KEY',
        })
        expect(res.status).toBe(404)
    })

    describe('PATCH /setting/defaults', () => {
        it('saves plan first, and GET /setting shows it', async () => {
            // fill the profile cache first, so a stale cache would show
            await profileOf(user.token)

            let res = await authed(user.token).patch('/setting/defaults', {
                defaultPlanFirst: true,
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ defaultPlanFirst: true })
            let profile = await profileOf(user.token)
            expect(profile.defaultPlanFirst).toBe(true)

            res = await authed(user.token).patch('/setting/defaults', {
                defaultPlanFirst: false,
            })
            expect(res.status).toBe(200)
            profile = await profileOf(user.token)
            expect(profile.defaultPlanFirst).toBe(false)
        })

        it('a page from before the switch was removed still saves plan first', async () => {
            // the old prompt box sends both: plan first is saved, the pull request one is not
            const res = await authed(user.token).patch('/setting/defaults', {
                defaultPlanFirst: true,
                defaultOpenPullRequest: false,
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ defaultPlanFirst: true })
            const alone = await authed(user.token).patch('/setting/defaults', {
                defaultOpenPullRequest: true,
            })
            expect(alone.status).toBe(200)
            expect((await profileOf(user.token)).defaultPlanFirst).toBe(true)
        })

        it('the pull requests page no longer has its own copy of open pull request', async () => {
            const pr = await authed(user.token).get('/setting/pull-requests')
            expect(pr.status).toBe(200)
            expect(pr.body.data).not.toHaveProperty('prCreate')
        })

        it('a new session takes the saved plan first, and opens no pull request', async () => {
            await prisma.user.update({
                where: { id: user.userId },
                data: { creditBalance: 10_000 },
            })
            await authed(user.token).patch('/setting/defaults', {
                defaultPlanFirst: true,
            })
            const res = await request(app)
                .post('/api/v1/session')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${user.token}`)
                .send({ prompt: 'x' })
            expect(res.status).toBe(201)
            expect(res.body.data.session.config).toEqual({
                planFirst: true,
                effort: 'medium',
                openPullRequest: false,
            })
        })

        it('refuses bad values, the removed fields and unknown fields, and saves nothing', async () => {
            const bad: unknown[] = [
                {},
                { defaultPlanFirst: 'yes' },
                { defaultPlanFirst: null },
                { defaultPlanFirst: 1 },
                // still checked: an old page sends a boolean
                { defaultOpenPullRequest: 'no' },
                // the removed defaults
                { defaultEffort: 'fast' },
                { defaultRepository: 'acme/web' },
                { defaultBaseBranch: 'develop' },
                { defaultOwnKeyProvider: 'groq', defaultOwnKeyModel: GROQ_MODELS[0] },
                // a real field next to one the endpoint does not have
                { defaultPlanFirst: true, defaultEffort: 'deep' },
                { defaultPlanFirst: true, creditBalance: 1_000_000 },
                { defaultPlanFirst: true, isDeleted: true },
                { defaultModelSource: 'OWN_KEY' },
            ]
            for (const body of bad) {
                const res = await authed(user.token).patch('/setting/defaults', body)
                expect({ body, status: res.status }).toEqual({ body, status: 400 })
            }
            const saved = await prisma.user.findUnique({ where: { id: user.userId } })
            expect(saved?.defaultPlanFirst).toBe(false)
            expect(saved?.creditBalance).toBe(0)
            expect(saved?.isDeleted).toBe(false)
        })

        it("changes only the signed-in user's defaults", async () => {
            await authed(user.token).patch('/setting/defaults', {
                defaultPlanFirst: true,
            })
            const profile = await profileOf(other.token)
            expect(profile.defaultPlanFirst).toBe(false)
        })
    })
})
