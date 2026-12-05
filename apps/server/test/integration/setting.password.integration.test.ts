import { prisma } from '@december/database'
import bcrypt from 'bcrypt'
import { describe, it, expect, afterAll } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { authCookieToken, cleanupTestUser, getRandomIP } from '../helpers'

const login = (email: string, password: string) =>
    request(app)
        .post('/api/v1/auth/login')
        .set('x-forwarded-for', getRandomIP())
        .send({ email, password })

const authed = (token: string) => ({
    get: (path: string) =>
        request(app)
            .get(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`),
    patch: (path: string, body: object) =>
        request(app)
            .patch(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body),
})

describe('Settings: set and change the password', () => {
    const stamp = Date.now()
    const email = `setting-pw-${stamp}@example.com`
    const socialEmail = `setting-pw-social-${stamp}@example.com`

    afterAll(async () => {
        await cleanupTestUser({ email })
        await cleanupTestUser({ email: socialEmail })
    })

    it('the profile says if a password is set, and never sends the hash', async () => {
        await prisma.user.create({
            data: {
                name: 'pw',
                email,
                emailVerified: true,
                password: await bcrypt.hash('first-password-1', env.BCRYPT_SALT_ROUNDS),
            },
        })
        const token = authCookieToken(await login(email, 'first-password-1'))

        const profile = await authed(token).get('/setting')
        expect(profile.status).toBe(200)
        expect(profile.body.data.hasPassword).toBe(true)
        expect(profile.body.data.password).toBeUndefined()
    })

    it('a change needs the right current password', async () => {
        const token = authCookieToken(await login(email, 'first-password-1'))

        const missing = await authed(token).patch('/setting/password', {
            newPassword: 'second-password-2',
        })
        expect(missing.status).toBe(400)

        const wrong = await authed(token).patch('/setting/password', {
            currentPassword: 'not-it-at-all',
            newPassword: 'second-password-2',
        })
        expect(wrong.status).toBe(401)
    })

    it('a change keeps this sign-in and ends the others', async () => {
        const other = authCookieToken(await login(email, 'first-password-1'))
        const current = authCookieToken(await login(email, 'first-password-1'))

        const res = await authed(current).patch('/setting/password', {
            currentPassword: 'first-password-1',
            newPassword: 'second-password-2',
        })
        expect(res.status).toBe(200)

        expect((await authed(current).get('/setting')).status).toBe(200)
        expect((await authed(other).get('/setting')).status).toBe(401)
        expect((await login(email, 'first-password-1')).status).toBe(401)
        expect((await login(email, 'second-password-2')).status).toBe(200)
    })

    it('an account made with github sets a first password without a current one', async () => {
        const user = await prisma.user.create({
            data: { name: 'social', email: socialEmail, emailVerified: true, githubId: `${stamp}` },
        })
        const session = await prisma.authSession.create({
            data: {
                userId: user.id,
                refreshTokenHash: `test-hash-${user.id}`,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            },
        })
        const { generateAccessToken } = await import('../../src/modules/auth/auth.utils')
        const token = generateAccessToken({ userId: user.id, sessionId: session.id })

        expect((await authed(token).get('/setting')).body.data.hasPassword).toBe(false)

        const res = await authed(token).patch('/setting/password', {
            newPassword: 'social-password-1',
        })
        expect(res.status).toBe(200)
        expect((await authed(token).get('/setting')).body.data.hasPassword).toBe(true)
        expect((await login(socialEmail, 'social-password-1')).status).toBe(200)
    })
})
