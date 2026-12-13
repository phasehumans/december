import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { ensureStorageBucket } from '../../src/config/s3'
import { getBinaryFile, putBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('rest of the picture'),
])

// the Artifacts tab: screenshots and files the agent shared, read and removed by the owner
describe('session artifacts', () => {
    const stamp = Date.now()

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let sessionId: string

    const call = (method: 'get' | 'delete', token: string | null, path: string) => {
        const req = request(app)[method](`/api/v1${path}`).set('x-forwarded-for', getRandomIP())
        return token ? req.set('Authorization', `Bearer ${token}`) : req
    }

    /** an artifact row with its bytes in the file store, as the worker saves it */
    const addArtifact = async (data: {
        session: string
        name: string
        contentType: string
        body: Buffer
        kind?: 'FILE' | 'SCREENSHOT'
        createdAt?: Date
        store?: boolean
    }) => {
        const { session, name, contentType, body, kind = 'FILE', createdAt, store = true } = data
        const id = crypto.randomUUID()
        const fileKey = `sessions/${session}/artifacts/${id}/${name}`
        if (store) await putBinaryFile({ key: fileKey, content: body, contentType })
        await prisma.sessionArtifact.create({
            data: {
                id,
                sessionId: session,
                kind,
                name,
                title: kind === 'SCREENSHOT' ? 'Dashboard' : null,
                contentType,
                sizeBytes: body.length,
                fileKey,
                sourcePath: kind === 'SCREENSHOT' ? 'http://localhost:3000/' : `/workspace/${name}`,
                ...(createdAt ? { createdAt } : {}),
            },
        })
        return { id, fileKey }
    }

    beforeAll(async () => {
        await ensureStorageBucket()
        owner = await createSignedInUser({ email: `artifact-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `artifact-other-${stamp}@example.com` })
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'artifacts' },
        })
        sessionId = session.id
    })

    afterAll(async () => {
        const ids = [owner.userId, stranger.userId]
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) {
            await cleanupTestUser({ id })
        }
    })

    describe('list', () => {
        it('lists the artifacts of the session newest first, in the shared shape', async () => {
            const session = await prisma.session.create({
                data: { userId: owner.userId, title: 'list' },
            })
            const older = await addArtifact({
                session: session.id,
                name: 'report.md',
                contentType: 'text/markdown',
                body: Buffer.from('# report'),
                createdAt: new Date('2026-12-13T10:00:00.000Z'),
            })
            const newer = await addArtifact({
                session: session.id,
                name: 'screenshot-20261213-110000.jpg',
                contentType: 'image/jpeg',
                body: PNG,
                kind: 'SCREENSHOT',
                createdAt: new Date('2026-12-13T11:00:00.000Z'),
            })

            const res = await call('get', owner.token, `/session/${session.id}/artifacts`)

            expect(res.status).toBe(200)
            const { artifacts } = res.body.data
            expect(artifacts.map((item: { id: string }) => item.id)).toEqual([newer.id, older.id])
            expect(artifacts[0]).toEqual({
                id: newer.id,
                kind: 'screenshot',
                name: 'screenshot-20261213-110000.jpg',
                title: 'Dashboard',
                contentType: 'image/jpeg',
                sizeBytes: PNG.length,
                sourcePath: 'http://localhost:3000/',
                createdAt: '2026-12-13T11:00:00.000Z',
            })
            expect(artifacts[1].kind).toBe('file')
            expect(artifacts[1].sourcePath).toBe('/workspace/report.md')
            // the place in the file store stays on the server
            expect(artifacts[1].fileKey).toBeUndefined()
        })

        it('answers an empty list for a session with no artifacts', async () => {
            const session = await prisma.session.create({
                data: { userId: owner.userId, title: 'empty' },
            })
            const res = await call('get', owner.token, `/session/${session.id}/artifacts`)

            expect(res.status).toBe(200)
            expect(res.body.data.artifacts).toEqual([])
        })

        it('answers 404 for a session of another user', async () => {
            await addArtifact({
                session: sessionId,
                name: 'secret.txt',
                contentType: 'text/plain',
                body: Buffer.from('owner only'),
            })
            const res = await call('get', stranger.token, `/session/${sessionId}/artifacts`)

            expect(res.status).toBe(404)
            expect(res.body.message).toBe('Session not found')
        })

        it('answers 401 with no sign-in and 400 for an id that is not valid', async () => {
            expect((await call('get', null, `/session/${sessionId}/artifacts`)).status).toBe(401)
            expect((await call('get', owner.token, '/session/not-a-uuid/artifacts')).status).toBe(
                400
            )
        })

        it('works on the /sessions path too', async () => {
            const res = await call('get', owner.token, `/sessions/${sessionId}/artifacts`)
            expect(res.status).toBe(200)
        })
    })

    describe('content', () => {
        it('sends the bytes with the stored type and the safety headers', async () => {
            const { id } = await addArtifact({
                session: sessionId,
                name: 'shot.png',
                contentType: 'image/png',
                body: PNG,
            })

            const res = await call(
                'get',
                owner.token,
                `/session/${sessionId}/artifacts/${id}/content`
            ).buffer(true)

            expect(res.status).toBe(200)
            expect(res.headers['content-type']).toBe('image/png')
            expect(Buffer.compare(res.body as Buffer, PNG)).toBe(0)
            expect(res.headers['x-content-type-options']).toBe('nosniff')
            expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
            expect(res.headers['cache-control']).toBe('private, max-age=300')
            expect(res.headers['content-disposition']).toBe('inline; filename="shot.png"')
        })

        it('sends HTML and SVG as plain text, never as a page or an image the browser runs', async () => {
            const html = await addArtifact({
                session: sessionId,
                name: 'page.html',
                contentType: 'text/html',
                body: Buffer.from('<script>alert(1)</script>'),
            })
            const svg = await addArtifact({
                session: sessionId,
                name: 'logo.svg',
                contentType: 'image/svg+xml',
                body: Buffer.from('<svg onload="alert(1)"></svg>'),
            })

            for (const { id } of [html, svg]) {
                const res = await call(
                    'get',
                    owner.token,
                    `/session/${sessionId}/artifacts/${id}/content`
                )
                expect(res.status).toBe(200)
                expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
                expect(res.headers['x-content-type-options']).toBe('nosniff')
                expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
            }
            const page = await call(
                'get',
                owner.token,
                `/session/${sessionId}/artifacts/${html.id}/content`
            )
            expect(page.text).toBe('<script>alert(1)</script>')
        })

        it('sends a file to save with ?download=1', async () => {
            const { id } = await addArtifact({
                session: sessionId,
                name: 'data.csv',
                contentType: 'text/csv',
                body: Buffer.from('a,b\n1,2\n'),
            })

            const res = await call(
                'get',
                owner.token,
                `/session/${sessionId}/artifacts/${id}/content?download=1`
            )

            expect(res.status).toBe(200)
            expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
            expect(res.headers['content-disposition']).toBe('attachment; filename="data.csv"')
            expect(res.text).toBe('a,b\n1,2\n')
        })

        it('answers 404 to another user, and for an artifact of another session', async () => {
            const { id } = await addArtifact({
                session: sessionId,
                name: 'notes.txt',
                contentType: 'text/plain',
                body: Buffer.from('hello'),
            })
            const other = await prisma.session.create({
                data: { userId: owner.userId, title: 'other' },
            })

            const stolen = await call(
                'get',
                stranger.token,
                `/session/${sessionId}/artifacts/${id}/content`
            )
            expect(stolen.status).toBe(404)
            expect(stolen.body.message).toBe('Artifact not found')

            const wrongSession = await call(
                'get',
                owner.token,
                `/session/${other.id}/artifacts/${id}/content`
            )
            expect(wrongSession.status).toBe(404)
        })

        it('answers 404 when the stored bytes are missing', async () => {
            const { id } = await addArtifact({
                session: sessionId,
                name: 'gone.txt',
                contentType: 'text/plain',
                body: Buffer.from('gone'),
                store: false,
            })

            const res = await call(
                'get',
                owner.token,
                `/session/${sessionId}/artifacts/${id}/content`
            )

            expect(res.status).toBe(404)
            expect(res.body.message).toBe('Artifact not found')
        })

        it('answers 404 for an unknown artifact', async () => {
            const res = await call(
                'get',
                owner.token,
                `/session/${sessionId}/artifacts/${crypto.randomUUID()}/content`
            )
            expect(res.status).toBe(404)
        })
    })

    describe('delete', () => {
        it('removes the stored bytes and the row', async () => {
            const { id, fileKey } = await addArtifact({
                session: sessionId,
                name: 'old.txt',
                contentType: 'text/plain',
                body: Buffer.from('old'),
            })

            const res = await call('delete', owner.token, `/session/${sessionId}/artifacts/${id}`)

            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ deleted: true })
            expect(await prisma.sessionArtifact.findUnique({ where: { id } })).toBeNull()
            expect(await getBinaryFile(fileKey)).toBeNull()
        })

        it('answers 404 to another user, and keeps the artifact', async () => {
            const { id, fileKey } = await addArtifact({
                session: sessionId,
                name: 'kept.txt',
                contentType: 'text/plain',
                body: Buffer.from('kept'),
            })

            const res = await call(
                'delete',
                stranger.token,
                `/session/${sessionId}/artifacts/${id}`
            )

            expect(res.status).toBe(404)
            expect(await prisma.sessionArtifact.findUnique({ where: { id } })).not.toBeNull()
            expect(await getBinaryFile(fileKey)).not.toBeNull()
        })

        it('answers 400 for an id that is not valid', async () => {
            const res = await call('delete', owner.token, `/session/${sessionId}/artifacts/nope`)
            expect(res.status).toBe(400)
        })

        it('deleting the session removes its artifacts and their rows', async () => {
            const session = await prisma.session.create({
                data: { userId: owner.userId, title: 'to delete' },
            })
            const { id, fileKey } = await addArtifact({
                session: session.id,
                name: 'report.pdf',
                contentType: 'application/pdf',
                body: Buffer.from('%PDF-1.7'),
            })

            const res = await call('delete', owner.token, `/session/${session.id}`)

            expect(res.status).toBe(200)
            expect(await prisma.sessionArtifact.findUnique({ where: { id } })).toBeNull()
            expect(await getBinaryFile(fileKey)).toBeNull()
        })
    })
})
