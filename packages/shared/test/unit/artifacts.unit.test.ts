import { describe, expect, it } from 'bun:test'

import {
    ARTIFACT_MAX_BYTES,
    ARTIFACT_MAX_MB,
    ARTIFACT_MAX_PER_SESSION,
    ARTIFACT_MAX_SCREENSHOTS,
    toSessionArtifactView,
} from '../../src/attachments'

describe('artifact limits', () => {
    it('has the defaults of the Artifacts tab', () => {
        expect(ARTIFACT_MAX_MB).toBe(20)
        expect(ARTIFACT_MAX_BYTES).toBe(20 * 1024 * 1024)
        expect(ARTIFACT_MAX_PER_SESSION).toBe(50)
        expect(ARTIFACT_MAX_SCREENSHOTS).toBe(30)
    })
})

describe('toSessionArtifactView', () => {
    it('gives the kind in lower case and the date as ISO', () => {
        const createdAt = new Date('2026-12-13T12:00:00.000Z')
        const row = {
            id: 'a1',
            kind: 'SCREENSHOT' as const,
            name: 'screenshot-20261213-120000.jpg',
            title: 'Home',
            contentType: 'image/jpeg',
            sizeBytes: 10,
            sourcePath: 'http://localhost:3000/',
            createdAt,
            fileKey: 'sessions/s/artifacts/a1/screenshot-20261213-120000.jpg',
        }

        expect(toSessionArtifactView(row)).toEqual({
            id: 'a1',
            kind: 'screenshot',
            name: 'screenshot-20261213-120000.jpg',
            title: 'Home',
            contentType: 'image/jpeg',
            sizeBytes: 10,
            sourcePath: 'http://localhost:3000/',
            createdAt: '2026-12-13T12:00:00.000Z',
        })
        expect(toSessionArtifactView({ ...row, kind: 'FILE' }).kind).toBe('file')
    })
})
