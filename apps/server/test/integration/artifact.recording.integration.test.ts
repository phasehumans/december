import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { ensureStorageBucket } from '../../src/config/s3'
import { parseByteRange, servedContentType } from '../../src/modules/artifact/artifact.utils'
import { putBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const VIDEO = Buffer.from('0123456789abcdefghij')

describe('parseByteRange', () => {
    it('reads one bytes range of a body', () => {
        expect(parseByteRange({ header: undefined, size: 20 })).toBeNull()
        expect(parseByteRange({ header: 'bytes=0-', size: 20 })).toEqual({ start: 0, end: 19 })
        expect(parseByteRange({ header: 'bytes=5-9', size: 20 })).toEqual({ start: 5, end: 9 })
        expect(parseByteRange({ header: 'bytes=5-999', size: 20 })).toEqual({ start: 5, end: 19 })
        expect(parseByteRange({ header: 'bytes=-4', size: 20 })).toEqual({ start: 16, end: 19 })
        expect(parseByteRange({ header: 'bytes=20-', size: 20 })).toBe('unsatisfiable')
        // several ranges, other units and nonsense send the whole body
        expect(parseByteRange({ header: 'bytes=0-1,4-5', size: 20 })).toBeNull()
        expect(parseByteRange({ header: 'items=0-1', size: 20 })).toBeNull()
        expect(parseByteRange({ header: 'bytes=9-5', size: 20 })).toBeNull()
    })

    it('serves recordings as video', () => {
        expect(servedContentType('video/mp4')).toBe('video/mp4')
        expect(servedContentType('video/webm')).toBe('video/webm')
    })
})

// DV3-B: the computer tool's recordings in the Artifacts tab
describe('recording artifacts', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let sessionId: string
    let artifactId: string

    const get = (path: string, range?: string) => {
        const req = request(app)
            .get(`/api/v1${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
            .buffer(true)
            .parse((res, done) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => done(null, Buffer.concat(chunks)))
            })
        return range ? req.set('Range', range) : req
    }

    beforeAll(async () => {
        await ensureStorageBucket()
        owner = await createSignedInUser({ email: `recording-${stamp}@example.com` })
        sessionId = (await prisma.session.create({ data: { userId: owner.userId, title: 'rec' } }))
            .id
        artifactId = crypto.randomUUID()
        const fileKey = `sessions/${sessionId}/artifacts/${artifactId}/recording-20261213-140502.mp4`
        await putBinaryFile({ key: fileKey, content: VIDEO, contentType: 'video/mp4' })
        await prisma.sessionArtifact.create({
            data: {
                id: artifactId,
                sessionId,
                kind: 'RECORDING',
                name: 'recording-20261213-140502.mp4',
                title: 'Sign-up flow',
                contentType: 'video/mp4',
                sizeBytes: VIDEO.length,
                fileKey,
            },
        })
    })

    afterAll(async () => {
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await cleanupTestUser({ id: owner.userId })
    })

    it('lists a recording with kind recording', async () => {
        const res = await request(app)
            .get(`/api/v1/session/${sessionId}/artifacts`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(res.status).toBe(200)
        expect(res.body.data.artifacts).toEqual([
            expect.objectContaining({
                id: artifactId,
                kind: 'recording',
                contentType: 'video/mp4',
                title: 'Sign-up flow',
            }),
        ])
    })

    it('serves the whole video with Accept-Ranges', async () => {
        const res = await get(`/session/${sessionId}/artifacts/${artifactId}/content`)
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toBe('video/mp4')
        expect(res.headers['accept-ranges']).toBe('bytes')
        expect(Buffer.from(res.body)).toEqual(VIDEO)
    })

    it('answers a Range request with 206 and the part', async () => {
        const res = await get(
            `/session/${sessionId}/artifacts/${artifactId}/content`,
            'bytes=10-14'
        )
        expect(res.status).toBe(206)
        expect(res.headers['content-range']).toBe(`bytes 10-14/${VIDEO.length}`)
        expect(res.headers['content-length']).toBe('5')
        expect(Buffer.from(res.body).toString()).toBe('abcde')
    })

    it('answers a range past the end with 416', async () => {
        const res = await get(`/session/${sessionId}/artifacts/${artifactId}/content`, 'bytes=99-')
        expect(res.status).toBe(416)
        expect(res.headers['content-range']).toBe(`bytes */${VIDEO.length}`)
    })
})
