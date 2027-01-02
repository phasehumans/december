import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { sessionService } from '../../src/modules/session/session.service'
import { toSentWithBlock } from '../../src/modules/session/session.utils'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// the session prompt box: @session: mentions read only the user's own sessions, and
// GET /session/:id gives the + menu switches saved on the session
describe('session mentions and switches', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let openId: string
    let loginId: string
    let strangerSessionId: string

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `mentions-owner-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `mentions-stranger-${stamp}@example.com` })

        const open = await prisma.session.create({
            data: { userId: owner.userId, title: 'open one' },
        })
        openId = open.id
        await prisma.sessionSettings.create({
            data: {
                sessionId: openId,
                config: {
                    planFirst: false,
                    disabledPlugins: ['release-kit'],
                    disabledMcps: ['linear'],
                },
            },
        })

        const login = await prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'login fix',
                githubRepoOwner: 'acme',
                githubRepoName: 'web',
                branch: 'fix-login',
            },
        })
        loginId = login.id
        await prisma.message.createMany({
            data: [
                {
                    sessionId: loginId,
                    role: 'USER',
                    content: 'fix the login redirect',
                    sequence: 1,
                },
                { sessionId: loginId, role: 'ASSISTANT', content: 'first answer', sequence: 2 },
                { sessionId: loginId, role: 'ASSISTANT', content: 'the last answer', sequence: 3 },
            ],
        })

        const theirs = await prisma.session.create({
            data: { userId: stranger.userId, title: 'secret plans' },
        })
        strangerSessionId = theirs.id
    })

    afterAll(async () => {
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: stranger.userId })
    })

    it('describes a mentioned session of the user with its first request and last reply', async () => {
        const sessions = await sessionService.describeMentionedSessions({
            userId: owner.userId,
            sessionId: openId,
            mentionIds: [loginId],
        })
        expect(sessions).toEqual([
            {
                title: 'login fix',
                repo: 'acme/web',
                branch: 'fix-login',
                prUrl: null,
                firstPrompt: 'fix the login redirect',
                lastReply: 'the last answer',
                // S1-A: no /compact summary, so the last replies; no run left a diff
                summary: null,
                recentReplies: ['first answer', 'the last answer'],
                changedFiles: [],
                moreChangedFiles: 0,
            },
        ])
    })

    it("never reads another user's session, the open session itself, or an unknown id", async () => {
        const sessions = await sessionService.describeMentionedSessions({
            userId: owner.userId,
            sessionId: openId,
            mentionIds: [strangerSessionId, openId, '00000000-0000-0000-0000-000000000000'],
        })
        expect(sessions).toEqual([])
    })

    it('reads nothing for a socket that is not signed in, and at most three sessions', async () => {
        expect(
            await sessionService.describeMentionedSessions({
                sessionId: openId,
                mentionIds: [loginId],
            })
        ).toEqual([])

        const extra = await Promise.all(
            [1, 2, 3].map((n) =>
                prisma.session.create({ data: { userId: owner.userId, title: `extra ${n}` } })
            )
        )
        const sessions = await sessionService.describeMentionedSessions({
            userId: owner.userId,
            sessionId: openId,
            mentionIds: [loginId, ...extra.map((s) => s.id)],
        })
        expect(sessions.map((s) => s.title)).toEqual(['login fix', 'extra 1', 'extra 2'])
    })

    it('GET /session/:id gives what went with a message, for "Try again" (#716)', async () => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'resend' },
        })
        // the first prompt of a new session is saved with its text only
        await prisma.message.create({
            data: { sessionId: session.id, role: 'USER', content: 'do the same', sequence: 1 },
        })
        const sequence = await sessionService.recordUserPrompt({
            userId: owner.userId,
            sessionId: session.id,
            prompt: 'do the same',
            sentWith: toSentWithBlock({ sessions: [loginId], skills: ['deploy'] }),
        })
        expect(sequence).toBe(1)

        const res = await request(app)
            .get(`/api/v1/session/${session.id}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(res.status).toBe(200)
        expect(JSON.stringify(res.body)).toContain(
            JSON.stringify([{ type: 'sent_with', skills: ['deploy'], sessions: [loginId] }])
        )
    })

    it('GET /session/:id gives the plugin and MCP switches saved on the session', async () => {
        const res = await request(app)
            .get(`/api/v1/session/${openId}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(res.status).toBe(200)
        expect(res.body.data.session.config).toMatchObject({
            disabledPlugins: ['release-kit'],
            disabledMcps: ['linear'],
        })
    })

    it('GET /session/:id gives empty switch lists for a session with none saved', async () => {
        const res = await request(app)
            .get(`/api/v1/session/${loginId}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(res.body.data.session.config).toMatchObject({
            disabledPlugins: [],
            disabledMcps: [],
        })
    })
})
