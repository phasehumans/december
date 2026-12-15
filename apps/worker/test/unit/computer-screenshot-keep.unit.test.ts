import { describe, expect, it, mock } from 'bun:test'

import { createComputerTool, READ_SIZE_COMMAND } from '../../src/computer-tool'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'

const SESSION = 'sess-keep-1'
const SHOT_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

const fakeRedis = () => {
    const values: Record<string, string> = {}
    return {
        get: mock(async (key: string) => values[key] ?? null),
        getdel: mock(async (key: string) => {
            const value = values[key] ?? null
            delete values[key]
            return value
        }),
        set: mock(async (key: string, value: string) => {
            values[key] = value
            return 'OK'
        }),
        del: mock(async () => 1),
        rpush: mock(async () => 1),
        expire: mock(async () => 1),
        lpop: mock(async () => null),
        publish: mock(async () => 1),
    }
}

const fakeStore = (count = 0) => {
    const rows: NewArtifactRow[] = []
    const store: ArtifactStore = {
        countArtifacts: async () => count,
        putBytes: async () => undefined,
        deleteBytes: async () => undefined,
        createArtifact: async (row) => {
            rows.push(row)
            return {
                id: row.id,
                kind: 'screenshot',
                name: row.name,
                title: row.title,
                contentType: row.contentType,
                sizeBytes: row.sizeBytes,
                sourcePath: row.sourcePath,
                createdAt: '2026-12-15T10:00:00.000Z',
            }
        },
    }
    return { store, rows }
}

const setup = (count = 0) => {
    const events: Array<Record<string, unknown>> = []
    const { store, rows } = fakeStore(count)
    const tool = createComputerTool({
        sessionId: SESSION,
        exec: async (command) =>
            command === READ_SIZE_COMMAND
                ? { exitCode: 0, output: '' }
                : { exitCode: 0, output: '' },
        readBytes: async () => SHOT_BYTES,
        ensureScreen: async () => undefined,
        publish: async (event) => {
            events.push(event)
        },
        redis: fakeRedis() as any,
        sleep: async () => undefined,
        artifactStore: store,
        now: () => new Date('2026-12-15T10:19:31Z'),
    })
    const run = (input: Record<string, unknown>) =>
        tool.execute(input as any, { toolCallId: 'call-1' } as any) as any
    return { run, rows, events }
}

describe('S2-A: computer screenshot keep', () => {
    it('a plain screenshot stays a step picture: no artifact', async () => {
        const { run, rows, events } = setup()
        const result = await run({ action: 'screenshot' })
        expect(result.text).toBe('Took a screenshot.')
        expect(rows).toHaveLength(0)
        expect(events.some((event) => event.type === 'ArtifactShared')).toBe(false)
    })

    it('keep: true saves it to the Artifacts tab and tells the tab', async () => {
        const { run, rows, events } = setup()
        const result = await run({ action: 'screenshot', keep: true, title: 'Dark settings' })
        expect(result.text).toBe('Took a screenshot. Kept in the Artifacts tab.')
        expect(result.images).toHaveLength(1)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            kind: 'SCREENSHOT',
            name: 'screenshot-20261215-101931.jpg',
            title: 'Dark settings',
            contentType: 'image/jpeg',
        })
        expect(events.find((event) => event.type === 'ArtifactShared')).toMatchObject({
            sessionId: SESSION,
            artifact: { id: rows[0]!.id },
        })
    })

    it('at the screenshot cap it is not kept, and the agent hears so', async () => {
        const { run, rows } = setup(50)
        const result = await run({ action: 'screenshot', keep: true })
        expect(result.text).toContain('could not be kept')
        expect(rows).toHaveLength(0)
    })
})
