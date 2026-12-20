import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { ensureStorageBucket } from '../../src/config/s3'
import { getBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// the announcement card on Home (review WBiqZmf1ixYrCt65iYkXzM): admin writes and publishes,
// each person sees the next live one until they close it or click its button
describe('announcements', () => {
    const stamp = Date.now()
    const adminEmail = `announce-admin-${stamp}@example.com`
    const savedAdminEmails = process.env.ADMIN_EMAILS
    const APP_ORIGIN = 'http://localhost:3000'
    // the smallest valid png and a jpeg header
    const PNG = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
        'hex'
    )
    const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex')

    let admin: { userId: string; token: string }
    let member: { userId: string; token: string }
    let newcomer: { userId: string; token: string }
    const createdIds: string[] = []

    const asAdmin = {
        get: (path: string) =>
            request(app)
                .get(`/api/v1/admin${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Origin', APP_ORIGIN)
                .set('Cookie', `accessToken=${admin.token}`),
        post: (path: string, body: object = {}) =>
            request(app)
                .post(`/api/v1/admin${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Origin', APP_ORIGIN)
                .set('Cookie', `accessToken=${admin.token}`)
                .send(body),
        upload: (path: string, bytes: Buffer) =>
            request(app)
                .post(`/api/v1/admin${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Origin', APP_ORIGIN)
                .set('Cookie', `accessToken=${admin.token}`)
                .set('Content-Type', 'application/octet-stream')
                .send(bytes),
    }

    const as = (token: string) => ({
        get: (path: string) =>
            request(app)
                .get(`/api/v1/announcements${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        post: (path: string) =>
            request(app)
                .post(`/api/v1/announcements${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
    })

    const fields = (over: Record<string, unknown> = {}) => ({
        title: 'Mention @trydecember on an issue',
        body: 'It reads the issue, opens a pull request, and fixes it if checks fail.',
        actionLabel: 'Install GitHub App',
        actionUrl: '/settings/repositories',
        priority: 900,
        ...over,
    })

    const createDraft = async (over: Record<string, unknown> = {}) => {
        const res = await asAdmin.post('/announcements', fields(over))
        expect(res.status).toBe(201)
        createdIds.push(res.body.data.announcement.id)
        return res.body.data.announcement as { id: string; status: string }
    }

    // other test files may leave live announcements; these tests use priorities near 900 so
    // theirs never come first
    const nextId = async (token: string) => {
        const res = await as(token).get('/next')
        expect(res.status).toBe(200)
        return res.body.data.announcement?.id ?? null
    }

    beforeAll(async () => {
        await ensureStorageBucket()
        process.env.ADMIN_EMAILS = adminEmail
        admin = await createSignedInUser({ email: adminEmail })
        member = await createSignedInUser({ email: `announce-member-${stamp}@example.com` })
        newcomer = await createSignedInUser({ email: `announce-new-${stamp}@example.com` })
        await prisma.user.updateMany({
            where: { id: { in: [admin.userId, member.userId] } },
            data: { onboardingCompletedAt: new Date() },
        })
        await prisma.authSession.updateMany({
            where: { userId: admin.userId },
            data: { adminVerifiedAt: new Date() },
        })
        // Super Crew already seen, so only admin announcements are in the queue for the member
        await prisma.featureWaitlist.create({
            data: { userId: member.userId, feature: 'super-crew', popupSeenAt: new Date() },
        })
    })

    afterAll(async () => {
        process.env.ADMIN_EMAILS = savedAdminEmails
        await prisma.announcement.deleteMany({ where: { id: { in: createdIds } } })
        await prisma.adminAuditLog.deleteMany({ where: { adminUserId: admin.userId } })
        for (const user of [admin, member, newcomer]) {
            await prisma.featureWaitlist.deleteMany({ where: { userId: user.userId } })
            await cleanupTestUser({ id: user.userId })
        }
    })

    describe('who can write', () => {
        it('hides the admin routes from everyone else (404)', async () => {
            const res = await request(app)
                .get('/api/v1/admin/announcements')
                .set('x-forwarded-for', getRandomIP())
                .set('Origin', APP_ORIGIN)
                .set('Cookie', `accessToken=${member.token}`)
            expect(res.status).toBe(404)
        })

        it('needs a sign-in for the user routes (401)', async () => {
            const res = await request(app)
                .get('/api/v1/announcements/next')
                .set('x-forwarded-for', getRandomIP())
            expect(res.status).toBe(401)
        })
    })

    describe('fields', () => {
        it('refuses links that are not an app path or https', async () => {
            for (const actionUrl of [
                'javascript:alert(1)',
                'http://example.com',
                '//evil.example.com',
                '/\\evil.example.com',
                'data:text/html,hi',
                '/settings with space',
            ]) {
                const res = await asAdmin.post('/announcements', fields({ actionUrl }))
                expect(res.status).toBe(400)
            }
        })

        it('refuses empty and over-long text, unknown fields, and an end before the start', async () => {
            expect((await asAdmin.post('/announcements', fields({ title: '  ' }))).status).toBe(400)
            expect(
                (await asAdmin.post('/announcements', fields({ body: 'x'.repeat(201) }))).status
            ).toBe(400)
            expect((await asAdmin.post('/announcements', fields({ pictureKey: 'x' }))).status).toBe(
                400
            )
            const res = await asAdmin.post(
                '/announcements',
                fields({ startsAt: '2026-12-20T10:00:00.000Z', endsAt: '2026-12-19T10:00:00.000Z' })
            )
            expect(res.status).toBe(400)
        })

        it('takes "cli-install" as the link (the card copies the install command)', async () => {
            const made = await asAdmin.post('/announcements', fields({ actionUrl: 'cli-install' }))
            expect(made.status).toBe(201)
            createdIds.push(made.body.data.announcement.id)
            expect(made.body.data.announcement.actionUrl).toBe('cli-install')
            const res = await asAdmin.post('/announcements', fields({ actionUrl: 'cli-installer' }))
            expect(res.status).toBe(400)
        })

        it('takes an https link and writes the audit log', async () => {
            const draft = await createDraft({ actionUrl: 'https://github.com/apps/trydecember' })
            expect(draft.status).toBe('draft')
            const logs = await prisma.adminAuditLog.count({
                where: {
                    adminUserId: admin.userId,
                    action: 'announcement.create',
                    targetId: draft.id,
                },
            })
            expect(logs).toBe(1)
        })
    })

    describe('the queue', () => {
        it('shows nothing before onboarding is done, and a draft to nobody', async () => {
            const draft = await createDraft()
            expect(await nextId(newcomer.token)).toBeNull()
            expect(await nextId(member.token)).not.toBe(draft.id)
            expect((await as(member.token).post(`/${draft.id}/seen`)).status).toBe(404)
        })

        it('shows the highest priority live one, then the next after close or click', async () => {
            const low = await createDraft({ priority: 901, title: 'second' })
            const high = await createDraft({ priority: 902, title: 'first' })
            await asAdmin.post(`/announcements/${low.id}/publish`)
            await asAdmin.post(`/announcements/${high.id}/publish`)

            expect(await nextId(member.token)).toBe(high.id)
            // seen alone keeps it (a reload shows it again)
            expect((await as(member.token).post(`/${high.id}/seen`)).status).toBe(200)
            expect(await nextId(member.token)).toBe(high.id)

            expect((await as(member.token).post(`/${high.id}/close`)).status).toBe(200)
            expect(await nextId(member.token)).toBe(low.id)

            expect((await as(member.token).post(`/${low.id}/click`)).status).toBe(200)
            expect(await nextId(member.token)).not.toBe(low.id)

            const list = await asAdmin.get('/announcements')
            const row = list.body.data.announcements.find((a: { id: string }) => a.id === high.id)
            expect(row.counts).toEqual({ shown: 1, closed: 1, clicked: 0 })
            expect(row.status).toBe('live')
        })

        it('keeps scheduled and ended ones out', async () => {
            const later = await createDraft({
                priority: 903,
                startsAt: new Date(Date.now() + 86_400_000).toISOString(),
            })
            const over = await createDraft({
                priority: 904,
                endsAt: new Date(Date.now() - 60_000).toISOString(),
            })
            const a = await asAdmin.post(`/announcements/${later.id}/publish`)
            const b = await asAdmin.post(`/announcements/${over.id}/publish`)
            expect(a.body.data.announcement.status).toBe('scheduled')
            expect(b.body.data.announcement.status).toBe('ended')
            const next = await nextId(member.token)
            expect([later.id, over.id]).not.toContain(next)
        })

        it('gives Super Crew to someone who has not seen it, after admin announcements', async () => {
            await prisma.featureWaitlist.deleteMany({ where: { userId: member.userId } })
            const top = await createDraft({ priority: 905 })
            await asAdmin.post(`/announcements/${top.id}/publish`)
            expect(await nextId(member.token)).toBe(top.id)
            await as(member.token).post(`/${top.id}/close`)

            // close every other live one so only Super Crew is left
            const live = await prisma.announcement.findMany({
                where: { publishedAt: { not: null } },
            })
            for (const row of live) await as(member.token).post(`/${row.id}/close`)
            const res = await as(member.token).get('/next')
            expect(res.body.data.announcement).toMatchObject({
                id: 'super-crew',
                kind: 'super-crew',
            })

            await prisma.featureWaitlist.create({
                data: { userId: member.userId, feature: 'super-crew', popupSeenAt: new Date() },
            })
            expect(await nextId(member.token)).toBeNull()
        })

        it('stops showing an unpublished one', async () => {
            const draft = await createDraft({ priority: 906 })
            await asAdmin.post(`/announcements/${draft.id}/publish`)
            expect(await nextId(newcomer.token)).toBeNull()
            await prisma.user.update({
                where: { id: newcomer.userId },
                data: { onboardingCompletedAt: new Date() },
            })
            await prisma.featureWaitlist.create({
                data: { userId: newcomer.userId, feature: 'super-crew', popupSeenAt: new Date() },
            })
            expect(await nextId(newcomer.token)).toBe(draft.id)
            await asAdmin.post(`/announcements/${draft.id}/unpublish`)
            expect(await nextId(newcomer.token)).not.toBe(draft.id)
        })
    })

    describe('pictures', () => {
        it('takes a png, checks the bytes, and serves it only once published', async () => {
            const draft = await createDraft({ priority: -5 })
            const bad = await asAdmin.upload(
                `/announcements/${draft.id}/picture`,
                Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')
            )
            expect(bad.status).toBe(400)

            const up = await asAdmin.upload(`/announcements/${draft.id}/picture`, PNG)
            expect(up.status).toBe(200)
            expect(up.body.data.announcement.pictureVersion).toBeTruthy()

            // the admin preview reads drafts; people do not
            const preview = await asAdmin.get(`/announcements/${draft.id}/picture`)
            expect(preview.status).toBe(200)
            expect(preview.headers['content-type']).toBe('image/png')
            expect((await as(member.token).get(`/${draft.id}/picture`)).status).toBe(404)

            await asAdmin.post(`/announcements/${draft.id}/publish`)
            const res = await as(member.token).get(`/${draft.id}/picture`)
            expect(res.status).toBe(200)
            expect(res.headers['content-type']).toBe('image/png')

            // a jpeg replaces it
            await asAdmin.upload(`/announcements/${draft.id}/picture`, JPEG)
            const again = await as(member.token).get(`/${draft.id}/picture`)
            expect(again.headers['content-type']).toBe('image/jpeg')
        })

        it('refuses a picture over 2 MB (413)', async () => {
            const draft = await createDraft({ priority: -5 })
            // supertest under bun does not finish a body of this size, so this request goes to a
            // listening server
            const server = app.listen(0)
            try {
                const { port } = server.address() as { port: number }
                const res = await fetch(
                    `http://127.0.0.1:${port}/api/v1/admin/announcements/${draft.id}/picture`,
                    {
                        method: 'POST',
                        headers: {
                            Cookie: `accessToken=${admin.token}`,
                            Origin: APP_ORIGIN,
                            'Content-Type': 'application/octet-stream',
                            'x-forwarded-for': getRandomIP(),
                        },
                        body: Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1)]),
                    }
                )
                expect(res.status).toBe(413)
            } finally {
                server.close()
            }
        })

        it('deletes the picture with the announcement', async () => {
            const draft = await createDraft({ priority: -5 })
            await asAdmin.upload(`/announcements/${draft.id}/picture`, PNG)
            const key = `announcements/${draft.id}/picture`
            expect(await getBinaryFile(key)).not.toBeNull()
            const res = await asAdmin.post(`/announcements/${draft.id}/delete`)
            expect(res.status).toBe(200)
            expect(await getBinaryFile(key)).toBeNull()
            expect(await prisma.announcement.findUnique({ where: { id: draft.id } })).toBeNull()
            expect((await asAdmin.post(`/announcements/${draft.id}/publish`)).status).toBe(404)
        })
    })
})
