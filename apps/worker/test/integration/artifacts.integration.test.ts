import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { prismaArtifactStore, saveScreenshotArtifact, storeArtifact } from '../../src/artifacts'
import { loadAttachmentBytes } from '../../src/attachments'
import { createShareFileTool } from '../../src/share-file-tool'

import type { SessionArtifactView } from '@december/shared'

/** the bucket of the test file store; the server tests make it too */
const ensureBucket = async () => {
    const client = new S3Client({
        region: process.env.S3_REGION || 'us-east-1',
        endpoint: process.env.S3_ENDPOINT,
        credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY || '',
            secretAccessKey: process.env.S3_SECRET_KEY || '',
        },
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    })
    await client
        .send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET || 'december-storage' }))
        .catch((error: { name?: string }) => {
            if (
                error?.name !== 'BucketAlreadyOwnedByYou' &&
                error?.name !== 'BucketAlreadyExists'
            ) {
                throw error
            }
        })
}

// the artifacts of a cloud session, saved in the test database and the test file store
describe('artifacts in the database and the file store', () => {
    const stamp = Date.now()
    let userId: string
    let sessionId: string

    beforeAll(async () => {
        await ensureBucket()
        const user = await prisma.user.create({
            data: { name: 'artifacts', email: `worker-artifacts-${stamp}@example.com` },
        })
        userId = user.id
        const session = await prisma.session.create({ data: { userId, title: 'artifacts' } })
        sessionId = session.id
        // the first database and file store calls of a cold run can be slow
    }, 20_000)

    afterAll(async () => {
        await prisma.session.deleteMany({ where: { userId } })
        await prisma.user.delete({ where: { id: userId } }).catch(() => {
            // Intentionally swallowed: the user may be gone already
        })
    })

    it('stores the bytes and the row of a shared file', async () => {
        const published: SessionArtifactView[] = []
        const tool = createShareFileTool({
            sessionId,
            exec: async () => ({ exitCode: 0, output: 'regular file|5\n' }),
            readBytes: async () => new TextEncoder().encode('a,b\n1'),
            publish: async (artifact) => {
                published.push(artifact)
            },
        })

        const answer = await tool.execute({ path: 'out/data.csv' }, {} as any)

        expect(answer).toBe('Shared data.csv. The user sees it in the Artifacts tab.')
        const row = await prisma.sessionArtifact.findFirstOrThrow({
            where: { sessionId, kind: 'FILE' },
        })
        expect(row.name).toBe('data.csv')
        expect(row.contentType).toBe('text/csv')
        expect(row.sourcePath).toBe('/workspace/out/data.csv')
        expect(row.fileKey).toBe(`sessions/${sessionId}/artifacts/${row.id}/data.csv`)
        const bytes = await loadAttachmentBytes(row.fileKey)
        expect(new TextDecoder().decode(bytes!)).toBe('a,b\n1')
        expect(published[0]).toEqual({
            id: row.id,
            kind: 'file',
            name: 'data.csv',
            title: null,
            contentType: 'text/csv',
            sizeBytes: 5,
            sourcePath: '/workspace/out/data.csv',
            createdAt: row.createdAt.toISOString(),
        })
    })

    it('counts the artifacts of a session by kind', async () => {
        await saveScreenshotArtifact({
            sessionId,
            screenshotBase64: `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff]).toString('base64')}`,
            url: 'http://localhost:3000/',
            title: 'Home',
            publish: async () => {
                // nothing to tell
            },
        })

        expect(await prismaArtifactStore.countArtifacts({ sessionId, kind: 'SCREENSHOT' })).toBe(1)
        expect(await prismaArtifactStore.countArtifacts({ sessionId, kind: 'FILE' })).toBe(1)
    })

    it('removes the bytes again when the row cannot be saved', async () => {
        let storedKey = ''
        const store = {
            ...prismaArtifactStore,
            putBytes: async (data: { key: string; bytes: Uint8Array; contentType: string }) => {
                storedKey = data.key
                await prismaArtifactStore.putBytes(data)
            },
        }

        // a session id that does not exist: the row cannot point at it
        await expect(
            storeArtifact({
                store,
                sessionId: crypto.randomUUID(),
                kind: 'FILE',
                name: 'a.txt',
                title: null,
                contentType: 'text/plain',
                bytes: new TextEncoder().encode('a'),
                sourcePath: null,
            })
        ).rejects.toThrow()

        expect(storedKey).not.toBe('')
        await expect(loadAttachmentBytes(storedKey)).rejects.toThrow()
    })
})
