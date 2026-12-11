import { prisma } from '@december/database'
import { describe, it, expect, afterAll } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

describe('Auth Account Management & Signout All Integration Tests', () => {
    const testEmail = `accounttest-${Date.now()}@example.com`
    let testUserId: string
    let accessToken: string

    afterAll(async () => {
        if (testUserId) {
            await cleanupTestUser({ id: testUserId })
        }
    })

    it('setup: create user with multiple active sessions', async () => {
        const user = await prisma.user.create({
            data: {
                email: testEmail,
                name: 'Account Test User',
                emailVerified: true,
            },
        })
        testUserId = user.id

        // Login twice to create 2 sessions
        const loginRes1 = await signInWithPassword(app, testEmail)
        accessToken = authCookieToken(loginRes1)

        await signInWithPassword(app, testEmail)

        const activeSessions = await prisma.authSession.findMany({
            where: { userId: testUserId, isRevoked: false },
        })
        expect(activeSessions.length).toBeGreaterThanOrEqual(2)
    })

    it('1. POST /api/v1/auth/signout/all - revokes all active sessions for user', async () => {
        const res = await request(app)
            .post('/api/v1/auth/signout/all')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(res.status).toBe(200)
        expect(res.body.message).toBe('signed out from all devices successfully')

        const activeSessions = await prisma.authSession.findMany({
            where: { userId: testUserId, isRevoked: false },
        })
        expect(activeSessions.length).toBe(0)
    })

    it('2. DELETE /api/v1/auth/account - soft deletes user account and clears OAuth tokens', async () => {
        // Relogin to get fresh token
        const loginRes = await signInWithPassword(app, testEmail)
        const freshAccessToken = authCookieToken(loginRes)
        const installationId = `acct-del-${Date.now()}`
        await prisma.githubAppInstallation.create({
            data: { installationId, userId: testUserId, accountLogin: 'acct-test' },
        })
        await prisma.gitConnection.create({
            data: {
                userId: testUserId,
                provider: 'GITLAB',
                externalId: `acct-del-${Date.now()}`,
                username: 'acct-gl',
                encryptedAccessToken: 'x',
            },
        })
        await prisma.user.update({ where: { id: testUserId }, data: { githubAppInstall: true } })

        const deleteRes = await request(app)
            .delete('/api/v1/auth/account')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${freshAccessToken}`)

        expect(deleteRes.status).toBe(200)
        expect(deleteRes.body.message).toBe('account deleted successfully')

        const user = await prisma.user.findUnique({ where: { id: testUserId } })
        expect(user?.isDeleted).toBe(true)
        expect(user?.deletedAt).not.toBeNull()
        expect(user?.githubAppInstall).toBe(false)

        // git hosts are let go, so a new account can connect them
        const installation = await prisma.githubAppInstallation.findUnique({
            where: { installationId },
        })
        expect(installation?.userId).toBeNull()
        expect(await prisma.gitConnection.count({ where: { userId: testUserId } })).toBe(0)
        await prisma.githubAppInstallation.delete({ where: { installationId } })

        // Signing in to a deleted account should fail
        const loginDeletedRes = await signInWithPassword(app, testEmail)

        expect(loginDeletedRes.status).toBe(403)
        expect(loginDeletedRes.body.message).toMatch(/^This account was deleted\./)
    })
})
