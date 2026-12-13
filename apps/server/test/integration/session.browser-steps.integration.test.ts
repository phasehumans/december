import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { ensureStorageBucket } from '../../src/config/s3'
import { putBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00])

// the step strip of the Computer tab, kept for the life of the session (DT14-A)
describe('GET /session/:id/browser-steps', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }

    const get = (token: string, path: string) =>
        request(app)
            .get(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    /** a kept step as the worker writes it, its picture in the file store */
    const addStep = async (data: {
        sessionId: string
        index: number
        picture?: boolean
        toolCallId?: string | null
    }) => {
        const { sessionId, index, picture = true, toolCallId = null } = data
        const id = crypto.randomUUID()
        const imageKey = picture ? `sessions/${sessionId}/steps/${id}.jpg` : null
        if (imageKey)
            await putBinaryFile({ key: imageKey, content: JPEG, contentType: 'image/jpeg' })
        await prisma.sessionComputerStep.create({
            data: {
                id,
                sessionId,
                toolCallId,
                action: index % 2 ? 'computer_left_click' : 'navigate',
                label: `Step ${index}`,
                url: index % 2 ? null : 'http://localhost:3000/',
                title: null,
                x: index % 2 ? 10 * index : null,
                y: index % 2 ? 5 * index : null,
                imageKey,
                createdAt: new Date(Date.UTC(2026, 11, 13, 12, 0, index)),
            },
        })
        return id
    }

    beforeAll(async () => {
        await ensureStorageBucket()
        owner = await createSignedInUser({ email: `steps-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `steps-other-${stamp}@example.com` })
    })

    afterAll(async () => {
        const ids = [owner.userId, stranger.userId]
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) await cleanupTestUser({ id })
    })

    it('lists the kept steps newest last, with tool call, pointer and picture flag', async () => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'steps' },
        })
        for (let i = 0; i < 4; i++) {
            await addStep({
                sessionId: session.id,
                index: i,
                picture: i !== 2,
                toolCallId: `call-${i}`,
            })
        }

        const res = await get(owner.token, `/session/${session.id}/browser-steps`)
        expect(res.status).toBe(200)
        const steps = res.body.data.steps
        expect(steps.map((step: any) => step.label)).toEqual([
            'Step 0',
            'Step 1',
            'Step 2',
            'Step 3',
        ])
        expect(steps[1]).toMatchObject({
            action: 'computer_left_click',
            url: '',
            title: '',
            toolCallId: 'call-1',
            x: 10,
            y: 5,
            hasPicture: true,
            at: Date.UTC(2026, 11, 13, 12, 0, 1),
        })
        expect(steps[0]).toMatchObject({ url: 'http://localhost:3000/', x: null, y: null })
        expect(steps[2].hasPicture).toBe(false)

        const limited = await get(owner.token, `/session/${session.id}/browser-steps?limit=2`)
        expect(limited.body.data.steps.map((step: any) => step.label)).toEqual(['Step 2', 'Step 3'])

        const tooMany = await get(owner.token, `/session/${session.id}/browser-steps?limit=301`)
        expect(tooMany.status).toBe(400)
    })

    it("answers 404 for another user's session and its pictures", async () => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'private' },
        })
        const stepId = await addStep({ sessionId: session.id, index: 0 })
        expect((await get(stranger.token, `/session/${session.id}/browser-steps`)).status).toBe(404)
        expect(
            (await get(stranger.token, `/session/${session.id}/browser-steps/${stepId}`)).status
        ).toBe(404)
    })

    it('serves the pictures after the sandbox is gone', async () => {
        const session = await prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'gone',
                vmId: null,
                vmStatus: 'STOPPED',
                sandboxStatus: 'STOPPED',
            },
        })
        const withPicture = await addStep({ sessionId: session.id, index: 0 })
        const without = await addStep({ sessionId: session.id, index: 1, picture: false })

        const res = await get(owner.token, `/session/${session.id}/browser-steps/${withPicture}`)
        expect(res.status).toBe(200)
        expect(res.body.data.screenshot).toBe(`data:image/jpeg;base64,${JPEG.toString('base64')}`)

        const none = await get(owner.token, `/session/${session.id}/browser-steps/${without}`)
        expect(none.status).toBe(404)

        // a step of another session is not found here
        const other = await prisma.session.create({
            data: { userId: owner.userId, title: 'other' },
        })
        const foreign = await addStep({ sessionId: other.id, index: 0 })
        expect(
            (await get(owner.token, `/session/${session.id}/browser-steps/${foreign}`)).status
        ).toBe(404)
    })

    it('answers an empty strip for a session with no steps', async () => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'no steps' },
        })
        const res = await get(owner.token, `/session/${session.id}/browser-steps`)
        expect(res.status).toBe(200)
        expect(res.body.data.steps).toEqual([])
    })
})
