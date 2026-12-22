import { prisma } from '@december/database'
import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, getRandomIP } from '../helpers'

describe('Platform Module Integration Tests', () => {
    let testUserId: string
    let testEmail: string
    let accessToken: string
    let testSessionId: string

    beforeAll(async () => {
        const timestamp = Date.now()
        testEmail = `platformtest-${timestamp}@example.com`

        const user = await prisma.user.create({
            data: {
                name: 'Platform Test User',
                email: testEmail,
                emailVerified: true,
                githubConnected: false,
            },
        })
        testUserId = user.id

        const { generateAccessToken } = await import('../../src/modules/auth/auth.utils')
        const authSession = await prisma.authSession.create({
            data: {
                userId: testUserId,
                refreshTokenHash: `platform-hash-${timestamp}`,
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
        })

        accessToken = generateAccessToken({ userId: testUserId, sessionId: authSession.id })

        const session = await prisma.session.create({
            data: {
                userId: testUserId,
                title: 'Platform Test Session',
                vmStatus: 'STOPPED',
                githubRepoName: 'test-repo',
                githubRepoOwner: 'test-owner',
            },
        })
        testSessionId = session.id
    })

    afterAll(async () => {
        if (testUserId) {
            await prisma.session.deleteMany({ where: { userId: testUserId } }).catch(() => {
                // Intentionally swallowed: test cleanup fallback
            })
            await prisma.authSession.deleteMany({ where: { userId: testUserId } }).catch(() => {
                // Intentionally swallowed: test cleanup fallback
            })
            await cleanupTestUser({ id: testUserId })
        }
    })

    it('the download route is gone: a session zip is no longer served (404)', async () => {
        const res = await request(app)
            .get(`/api/v1/platform/${testSessionId}/download`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${accessToken}`)

        expect(res.status).toBe(404)
        expect(res.headers['content-type']).not.toContain('application/zip')
    })

    // S2: no client called these, and sync wrote a GitHub token into the session's computer
    it('the session github routes are gone: repository, sync and unlink (404)', async () => {
        for (const route of ['repository', 'sync', 'unlink']) {
            const res = await request(app)
                .post(`/api/v1/platform/sessions/${testSessionId}/github/${route}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${accessToken}`)
                .send({ name: 'new-repo', commitMessage: 'sync' })

            expect(res.status).toBe(404)
        }

        const dbSession = await prisma.session.findUnique({ where: { id: testSessionId } })
        expect(dbSession?.githubRepoName).toBe('test-repo')
        expect(dbSession?.githubRepoOwner).toBe('test-owner')
    })
})
