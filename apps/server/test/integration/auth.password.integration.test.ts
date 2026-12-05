import { prisma } from '@december/database'
import bcrypt from 'bcrypt'
import { describe, it, expect, afterAll } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { loginAttempts } from '../../src/modules/auth/auth.cache'
import { authCookieToken, cleanupTestUser, getRandomIP } from '../helpers'

const CODE = '246810'
const PASSWORD = 'first-password-1'
const NEW_PASSWORD = 'second-password-2'

// Replace the emailed code with a known one, as if it was sent 31 s ago (past the resend wait).
const setKnownCode = async (email: string) => {
    await prisma.user.update({
        where: { email },
        data: {
            otpHash: await bcrypt.hash(CODE, env.BCRYPT_SALT_ROUNDS),
            otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000 - 31 * 1000),
            otpAttempts: 0,
        },
    })
}

const post = (path: string, body: object) =>
    request(app).post(`/api/v1/auth${path}`).set('x-forwarded-for', getRandomIP()).send(body)

const signup = (email: string, password = PASSWORD) => post('/signup', { email, password })
const verify = (email: string, otp: string) => post('/verify', { email, otp })
const login = (email: string, password: string) => post('/login', { email, password })

describe('Email and password auth: sign up, log in, forgot password', () => {
    const stamp = Date.now()
    const newEmail = `pw-new-${stamp}@example.com`
    const socialEmail = `pw-social-${stamp}@example.com`
    const lockEmail = `pw-lock-${stamp}@example.com`
    const raceEmail = `pw-race-${stamp}@example.com`
    const guessEmail = `pw-guess-${stamp}@example.com`

    afterAll(async () => {
        for (const email of [newEmail, socialEmail, lockEmail, raceEmail, guessEmail]) {
            await cleanupTestUser({ email })
            await loginAttempts.clear(email)
        }
    })

    it('sign up saves a hashed password on an unverified user and sends a code', async () => {
        const res = await signup(newEmail)

        expect(res.status).toBe(200)
        expect(res.body.message).toBe('otp sent to email')

        const user = await prisma.user.findUnique({ where: { email: newEmail } })
        expect(user?.emailVerified).toBe(false)
        expect(user?.otpHash).not.toBeNull()
        expect(user?.password).not.toBe(PASSWORD)
        expect(await bcrypt.compare(PASSWORD, user!.password!)).toBe(true)
    })

    it('refuses a short password', async () => {
        const res = await signup(`pw-short-${stamp}@example.com`, 'short')
        expect(res.status).toBe(400)
    })

    it('refuses a password over 72 bytes, which bcrypt would cut short', async () => {
        const res = await signup(`pw-long-${stamp}@example.com`, 'a'.repeat(73))
        expect(res.status).toBe(400)
    })

    it('refuses a second code within 30 seconds', async () => {
        expect((await signup(newEmail)).status).toBe(429)
    })

    it('an unfinished sign-up cannot log in, even with the right password', async () => {
        const res = await login(newEmail, PASSWORD)
        expect(res.status).toBe(403)
    })

    it('verifying the code marks the email verified and signs the user in', async () => {
        await setKnownCode(newEmail)

        const res = await verify(newEmail, CODE)

        expect(res.status).toBe(200)
        expect(res.body.data.accessToken).toBeUndefined()
        expect(res.body.data.token).toBeUndefined()
        expect(res.body.data.isNewUser).toBe(true)
        expect(res.headers['set-cookie']).toBeDefined()

        const user = await prisma.user.findUnique({ where: { email: newEmail } })
        expect(user?.emailVerified).toBe(true)
        expect(user?.otpHash).toBeNull()
    })

    it('a code works only once', async () => {
        expect((await verify(newEmail, CODE)).status).toBe(401)
    })

    it('sign up with a verified email is refused, and the password stays', async () => {
        const res = await signup(newEmail, 'attacker-password')
        expect(res.status).toBe(409)

        const user = await prisma.user.findUnique({ where: { email: newEmail } })
        expect(await bcrypt.compare(PASSWORD, user!.password!)).toBe(true)
    })

    it('logs in with the right password, the token only in the cookie', async () => {
        const res = await login(newEmail, PASSWORD)

        expect(res.status).toBe(200)
        expect(res.body.data.accessToken).toBeUndefined()
        expect(authCookieToken(res)).toBeTruthy()
    })

    it('gives the same answer for a wrong password and an unknown email', async () => {
        const wrong = await login(newEmail, 'wrong-password')
        const unknown = await login(`nobody-${stamp}@example.com`, 'wrong-password')

        expect(wrong.status).toBe(401)
        expect(unknown.status).toBe(401)
        expect(wrong.body.message).toBe(unknown.body.message)
    })

    it('an account made with google has no password and is told how to sign in', async () => {
        await prisma.user.create({
            data: { name: 'social', email: socialEmail, emailVerified: true, googleId: 'g-123' },
        })

        const res = await login(socialEmail, 'any-password')

        expect(res.status).toBe(401)
        expect(res.body.message).toContain('no password yet')
    })

    it('forgot password answers the same for an unknown email and sends nothing', async () => {
        const res = await post('/forgot-password/request', {
            email: `nobody-${stamp}@example.com`,
        })
        expect(res.status).toBe(200)
    })

    it('a reset code cannot finish a sign-up or sign in through /verify', async () => {
        expect((await post('/forgot-password/request', { email: newEmail })).status).toBe(200)
        await setKnownCode(newEmail)

        expect((await verify(newEmail, CODE)).status).toBe(401)
    })

    it('reset: checks the code, sets the new password and signs out every device', async () => {
        const before = await login(newEmail, PASSWORD)
        const oldToken = authCookieToken(before)
        await setKnownCode(newEmail)

        const checked = await post('/forgot-password/verify', { email: newEmail, otp: CODE })
        expect(checked.status).toBe(200)

        const reset = await post('/forgot-password/reset', {
            email: newEmail,
            otp: CODE,
            newPassword: NEW_PASSWORD,
        })
        expect(reset.status).toBe(200)

        // the old sign-in is gone
        const profile = await request(app)
            .get('/api/v1/setting')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${oldToken}`)
        expect(profile.status).toBe(401)

        expect((await login(newEmail, PASSWORD)).status).toBe(401)
        expect((await login(newEmail, NEW_PASSWORD)).status).toBe(200)

        // the code was used up
        const again = await post('/forgot-password/reset', {
            email: newEmail,
            otp: CODE,
            newPassword: 'third-password-3',
        })
        expect(again.status).toBe(401)
    })

    it('an account made with google sets a first password through forgot password', async () => {
        await setKnownCode(socialEmail)

        const reset = await post('/forgot-password/reset', {
            email: socialEmail,
            otp: CODE,
            newPassword: NEW_PASSWORD,
        })
        expect(reset.status).toBe(200)
        expect((await login(socialEmail, NEW_PASSWORD)).status).toBe(200)
    })

    it('locks an email after 10 wrong passwords, even for the right one', async () => {
        await prisma.user.create({
            data: {
                name: 'guess',
                email: guessEmail,
                emailVerified: true,
                password: await bcrypt.hash(PASSWORD, env.BCRYPT_SALT_ROUNDS),
            },
        })

        for (let i = 0; i < 10; i++) {
            expect((await login(guessEmail, 'wrong-password')).status).toBe(401)
        }
        expect((await login(guessEmail, PASSWORD)).status).toBe(429)
    })

    it('voids the code after 5 wrong tries, even if the 6th try is right', async () => {
        await prisma.user.create({
            data: { name: 'lock', email: lockEmail, emailVerified: false },
        })
        await setKnownCode(lockEmail)

        for (let i = 0; i < 4; i++) {
            expect((await verify(lockEmail, '000000')).status).toBe(401)
        }
        expect((await verify(lockEmail, '000000')).status).toBe(429)

        expect((await verify(lockEmail, CODE)).status).toBe(401)

        const user = await prisma.user.findUnique({ where: { email: lockEmail } })
        expect(user?.otpHash).toBeNull()
    })

    it('counts guesses sent in parallel against the same 5-try limit', async () => {
        await prisma.user.create({
            data: { name: 'race', email: raceEmail, emailVerified: true },
        })
        await setKnownCode(raceEmail)

        const results = await Promise.all(
            Array.from({ length: 15 }, () =>
                post('/forgot-password/verify', { email: raceEmail, otp: '000000' })
            )
        )
        const statuses = results.map((res) => res.status)

        expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(4)
        expect(statuses.every((status) => status === 401 || status === 429)).toBe(true)

        const user = await prisma.user.findUnique({ where: { email: raceEmail } })
        expect(user?.otpAttempts).toBe(5)
        expect(user?.otpHash).toBeNull()
    })

    it('rejects a badly formed code', async () => {
        expect((await verify(newEmail, '12ab')).status).toBe(400)
    })

    it('the email code sign-in routes are gone', async () => {
        expect((await post('/email/start', { email: newEmail })).status).toBe(404)
    })
})
