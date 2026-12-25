import { prisma } from '@december/database'
import { MEMORIES_PER_USER_MAX, MEMORY_MAX_CHARS } from '@december/shared/agent-context'
import { describe, it, expect, afterAll, beforeAll, beforeEach } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// December's own notes, saved by the memory tool of a terminal session:
// /connections/memory/notes
describe('Connections: memory notes of a terminal session', () => {
    const stamp = Date.now()

    let ownerId: string
    let otherId: string
    let ownerToken: string
    let otherToken: string

    const call =
        (token: string | null, method: 'get' | 'post' | 'patch' | 'delete') =>
        (path: string, body?: unknown) => {
            let req = request(app)
                [method](`/api/v1/connections/memory${path}`)
                .set('x-forwarded-for', getRandomIP())
            if (token) req = req.set('Authorization', `Bearer ${token}`)
            return body === undefined ? req : req.send(body as object)
        }
    const as = (token: string | null) => ({
        get: call(token, 'get'),
        post: call(token, 'post'),
        patch: call(token, 'patch'),
        delete: call(token, 'delete'),
    })

    const missingId = '00000000-0000-4000-8000-000000000000'

    beforeAll(async () => {
        const owner = await createSignedInUser({
            email: `note-owner-${stamp}@example.com`,
            name: 'Note Owner',
        })
        ownerId = owner.userId
        ownerToken = owner.token
        const other = await createSignedInUser({
            email: `note-other-${stamp}@example.com`,
            name: 'Note Other',
        })
        otherId = other.userId
        otherToken = other.token
    })

    beforeEach(async () => {
        const userId = { in: [ownerId, otherId] }
        await prisma.userMemory.deleteMany({ where: { userId } })
        await prisma.user.updateMany({ where: { id: userId }, data: { memoryEnabled: true } })
    })

    afterAll(async () => {
        await cleanupTestUser({ id: ownerId })
        await cleanupTestUser({ id: otherId })
    })

    it('answers 401 on every notes route without a token', async () => {
        const anon = as(null)
        expect((await anon.post('/notes', { content: 'x' })).status).toBe(401)
        expect((await anon.patch(`/notes/${missingId}`, { content: 'x' })).status).toBe(401)
        expect((await anon.delete(`/notes/${missingId}`)).status).toBe(401)
        expect(await prisma.userMemory.count({ where: { userId: ownerId } })).toBe(0)
    })

    it('saves a note with the source of December, on one line', async () => {
        const saved = await as(ownerToken).post('/notes', {
            content: '  prefers bun\nover npm  ',
            sessionTitle: 'fix the tests',
        })
        expect(saved.status).toBe(201)
        expect(saved.body.data.memory).toMatchObject({
            content: 'prefers bun over npm',
            source: 'agent',
            enabled: true,
            sessionId: null,
            sessionTitle: 'fix the tests',
        })
        const row = await prisma.userMemory.findUnique({
            where: { id: saved.body.data.memory.id },
        })
        expect(row).toMatchObject({
            userId: ownerId,
            source: 'agent',
            content: 'prefers bun over npm',
        })

        // POST / still saves a memory from the user
        const own = await as(ownerToken).post('', { content: 'use tabs' })
        expect(own.body.data.memory.source).toBe('user')
        const list = await as(ownerToken).get('')
        expect(list.body.data.memories.map((m: any) => m.source).sort()).toEqual(['agent', 'user'])
    })

    it('refuses a bad body', async () => {
        const owner = as(ownerToken)
        expect((await owner.post('/notes', {})).status).toBe(400)
        expect((await owner.post('/notes', { content: '   ' })).status).toBe(400)
        expect((await owner.post('/notes', { content: 'x', source: 'user' })).status).toBe(400)
        expect((await owner.post('/notes', { content: 'x', sessionId: missingId })).status).toBe(
            400
        )
        expect(
            (await owner.post('/notes', { content: 'x', sessionTitle: 'a'.repeat(201) })).status
        ).toBe(400)
        expect((await owner.patch('/notes/not-an-id', { content: 'x' })).status).toBe(400)
        expect(await prisma.userMemory.count({ where: { userId: ownerId } })).toBe(0)
    })

    it('keeps the size limit of a note of December', async () => {
        const owner = as(ownerToken)
        const atLimit = await owner.post('/notes', { content: 'a'.repeat(MEMORY_MAX_CHARS) })
        expect(atLimit.status).toBe(201)
        const over = await owner.post('/notes', { content: 'a'.repeat(MEMORY_MAX_CHARS + 1) })
        expect(over.status).toBe(400)
        const edit = await owner.patch(`/notes/${atLimit.body.data.memory.id}`, {
            content: 'b'.repeat(MEMORY_MAX_CHARS + 1),
        })
        expect(edit.status).toBe(400)
    })

    it('keeps the count limit of the account, with the memories from the user', async () => {
        await prisma.userMemory.createMany({
            data: Array.from({ length: MEMORIES_PER_USER_MAX }, (_, index) => ({
                userId: ownerId,
                content: `memory ${index}`,
                source: index % 2 === 0 ? 'user' : 'agent',
            })),
        })
        const full = await as(ownerToken).post('/notes', { content: 'one more' })
        expect(full.status).toBe(409)
        expect(await prisma.userMemory.count({ where: { userId: ownerId } })).toBe(
            MEMORIES_PER_USER_MAX
        )
    })

    it('follows the memory switch of the account', async () => {
        const owner = as(ownerToken)
        const note = await owner.post('/notes', { content: 'likes short answers' })
        const id = note.body.data.memory.id
        await prisma.user.update({ where: { id: ownerId }, data: { memoryEnabled: false } })

        expect((await owner.post('/notes', { content: 'new' })).status).toBe(403)
        expect((await owner.patch(`/notes/${id}`, { content: 'changed' })).status).toBe(403)
        expect((await owner.delete(`/notes/${id}`)).status).toBe(403)
        const rows = await prisma.userMemory.findMany({ where: { userId: ownerId } })
        expect(rows.map((row) => row.content)).toEqual(['likes short answers'])

        await prisma.user.update({ where: { id: ownerId }, data: { memoryEnabled: true } })
        expect((await owner.patch(`/notes/${id}`, { content: 'changed' })).status).toBe(200)
        expect((await owner.delete(`/notes/${id}`)).status).toBe(200)
        expect(await prisma.userMemory.count({ where: { userId: ownerId } })).toBe(0)
    })

    it('changes only the notes of December, never a memory from the user', async () => {
        const owner = as(ownerToken)
        const own = await owner.post('', { content: 'use tabs' })
        const id = own.body.data.memory.id
        expect((await owner.patch(`/notes/${id}`, { content: 'use spaces' })).status).toBe(404)
        expect((await owner.delete(`/notes/${id}`)).status).toBe(404)
        expect((await owner.patch(`/notes/${missingId}`, { content: 'x' })).status).toBe(404)
        const row = await prisma.userMemory.findUnique({ where: { id } })
        expect(row?.content).toBe('use tabs')
    })

    it("never changes another user's note", async () => {
        const note = await as(ownerToken).post('/notes', { content: 'works at night' })
        const id = note.body.data.memory.id
        expect((await as(otherToken).patch(`/notes/${id}`, { content: 'x' })).status).toBe(404)
        expect((await as(otherToken).delete(`/notes/${id}`)).status).toBe(404)
        const row = await prisma.userMemory.findUnique({ where: { id } })
        expect(row).toMatchObject({ userId: ownerId, content: 'works at night' })
    })

    it('stops a client that saves in a loop', async () => {
        // one address, so the limit of this user is the one that counts
        const ip = getRandomIP()
        const statuses: number[] = []
        for (let index = 0; index < 32; index++) {
            const res = await request(app)
                .patch(`/api/v1/connections/memory/notes/${missingId}`)
                .set('x-forwarded-for', ip)
                .set('Authorization', `Bearer ${otherToken}`)
                .send({ content: 'x' })
            statuses.push(res.status)
        }
        // the limit is 30 a minute for one user; the tests above used a few of them
        expect(statuses[0]).toBe(404)
        expect(statuses.filter((status) => status === 404).length).toBeLessThanOrEqual(30)
        expect(statuses[31]).toBe(429)
    })
})
