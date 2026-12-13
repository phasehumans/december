import { ARTIFACT_MAX_SCREENSHOTS } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import { parseScreenshot, saveScreenshotArtifact, screenshotName } from '../../src/artifacts'
import { RemotePlatformAdapter } from '../../src/remote-operations'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')
const SHOT = `data:image/jpeg;base64,${JPEG_BASE64}`

const fakeStore = (options: { count?: number; failPut?: boolean } = {}) => {
    const rows: NewArtifactRow[] = []
    const store: ArtifactStore = {
        countArtifacts: async () => options.count ?? 0,
        putBytes: async () => {
            if (options.failPut) throw new Error('file store down')
        },
        deleteBytes: async () => {
            // nothing stored in memory
        },
        createArtifact: async (row) => {
            rows.push(row)
            return {
                id: row.id,
                kind: row.kind === 'SCREENSHOT' ? 'screenshot' : 'file',
                name: row.name,
                title: row.title,
                contentType: row.contentType,
                sizeBytes: row.sizeBytes,
                sourcePath: row.sourcePath,
                createdAt: '2026-12-13T12:00:00.000Z',
            }
        },
    }
    return { store, rows }
}

const fakeRedis = () => {
    const published: Array<{ channel: string; message: any }> = []
    return {
        published,
        redis: {
            publish: mock(async (channel: string, message: string) => {
                published.push({ channel, message: JSON.parse(message) })
                return 1
            }),
            set: mock(async () => 'OK'),
        },
    }
}

/** an adapter whose browser runner answers `result` for every step */
const adapterWith = (result: Record<string, unknown>, store: ArtifactStore) => {
    const { redis, published } = fakeRedis()
    const adapter = new RemotePlatformAdapter('mock-vm-shots', {
        sessionId: 'sess-shots',
        redisClient: redis,
        artifactStore: store,
    })
    adapter.bash.exec = mock(async (cmd: string) => {
        if (cmd.includes('december-browser-runner')) {
            return { exitCode: 0, output: `DECEMBER_BROWSER_RESULT:${JSON.stringify(result)}\n` }
        }
        return { exitCode: 0, output: '' }
    }) as any
    return { adapter, published }
}

describe('screenshot artifacts', () => {
    it('names a screenshot by its UTC time', () => {
        const at = new Date('2026-12-13T09:05:07.000Z')
        expect(screenshotName(at, 'image/jpeg')).toBe('screenshot-20261213-090507.jpg')
        expect(screenshotName(at, 'image/png')).toBe('screenshot-20261213-090507.png')
    })

    it('reads the picture of a data url, and refuses other data', () => {
        const jpeg = parseScreenshot(SHOT)
        expect(jpeg?.contentType).toBe('image/jpeg')
        expect(jpeg?.bytes[0]).toBe(0xff)
        expect(parseScreenshot(`data:image/png;base64,${JPEG_BASE64}`)?.contentType).toBe(
            'image/png'
        )
        expect(parseScreenshot(JPEG_BASE64)?.contentType).toBe('image/jpeg')
        expect(parseScreenshot('data:text/html;base64,PGgxPg==')).toBeNull()
        expect(parseScreenshot('')).toBeNull()
    })

    it('saves a screenshot with its page title and url, and tells the web', async () => {
        const { store, rows } = fakeStore()
        const published: string[] = []

        const artifact = await saveScreenshotArtifact({
            sessionId: 'sess-1',
            screenshotBase64: SHOT,
            url: 'http://localhost:3000/login',
            title: 'Sign in',
            store,
            now: new Date('2026-12-13T10:00:00.000Z'),
            publish: async (item) => {
                published.push(item.id)
            },
        })

        expect(artifact?.kind).toBe('screenshot')
        expect(rows[0]).toMatchObject({
            sessionId: 'sess-1',
            kind: 'SCREENSHOT',
            name: 'screenshot-20261213-100000.jpg',
            title: 'Sign in',
            contentType: 'image/jpeg',
            sizeBytes: 7,
            sourcePath: 'http://localhost:3000/login',
        })
        expect(published).toEqual([artifact!.id])
    })

    it(`keeps no more than ${ARTIFACT_MAX_SCREENSHOTS} screenshots for a session`, async () => {
        const { store, rows } = fakeStore({ count: ARTIFACT_MAX_SCREENSHOTS })

        const artifact = await saveScreenshotArtifact({
            sessionId: 'sess-1',
            screenshotBase64: SHOT,
            url: null,
            title: null,
            store,
            publish: async () => {
                // nothing to tell
            },
        })

        expect(artifact).toBeNull()
        expect(rows).toHaveLength(0)
    })

    it('never throws when the save fails', async () => {
        const { store } = fakeStore({ failPut: true })

        const artifact = await saveScreenshotArtifact({
            sessionId: 'sess-1',
            screenshotBase64: SHOT,
            url: null,
            title: null,
            store,
            publish: async () => {
                // nothing to tell
            },
        })

        expect(artifact).toBeNull()
    })

    it('keeps the picture of the screenshot action and announces it on the session channel', async () => {
        const { store, rows } = fakeStore()
        const { adapter, published } = adapterWith(
            {
                success: true,
                action: 'screenshot',
                url: 'http://localhost:3000/',
                title: 'Home',
                screenshotBase64: SHOT,
            },
            store
        )

        const result = await adapter.browser.action({ action: 'screenshot' } as any)

        expect(result.success).toBe(true)
        expect(rows).toHaveLength(1)
        expect(rows[0]!.title).toBe('Home')
        expect(rows[0]!.sourcePath).toBe('http://localhost:3000/')
        const shared = published.filter((item) => item.message.type === 'ArtifactShared')
        expect(shared).toHaveLength(1)
        expect(shared[0]!.channel).toBe('session_events:sess-shots')
        expect(shared[0]!.message.sessionId).toBe('sess-shots')
        expect(shared[0]!.message.artifact.name).toMatch(/^screenshot-\d{8}-\d{6}\.jpg$/)
        // the viewport event of the Computer tab still goes out
        expect(published.some((item) => item.message.type === 'BrowserViewportUpdate')).toBe(true)
    })

    it('keeps no picture of navigate, click or type', async () => {
        for (const action of ['navigate', 'click', 'type']) {
            const { store, rows } = fakeStore()
            const { adapter, published } = adapterWith(
                { success: true, action, url: 'http://localhost:3000/', screenshotBase64: SHOT },
                store
            )

            if (action === 'navigate') await adapter.browser.navigate('http://localhost:3000/')
            else await adapter.browser.action({ action, selector: '#go' } as any)

            expect(rows).toHaveLength(0)
            expect(published.some((item) => item.message.type === 'ArtifactShared')).toBe(false)
        }
    })

    it('does not fail the browser step when the save fails', async () => {
        const { store } = fakeStore({ failPut: true })
        const { adapter, published } = adapterWith(
            { success: true, action: 'screenshot', screenshotBase64: SHOT },
            store
        )

        const result = await adapter.browser.action({ action: 'screenshot' } as any)

        expect(result.success).toBe(true)
        expect(result.screenshotBase64).toBe(SHOT)
        expect(published.some((item) => item.message.type === 'ArtifactShared')).toBe(false)
    })
})
