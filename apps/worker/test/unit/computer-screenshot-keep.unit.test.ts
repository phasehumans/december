import { Agent, runAgentLoop } from '@december/agent'
import { TOOL_IMAGE_MARKER } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import { createComputerTool } from '../../src/computer-tool'

import { fakeScreen } from './computer-fake-screen'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'
import type { LLMProvider, Message } from '@december/providers'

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
    const removed: string[] = []
    const store: ArtifactStore = {
        countArtifacts: async () => count,
        putBytes: async () => undefined,
        deleteBytes: async (key) => void removed.push(String(key)),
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
    return { store, rows, removed }
}

const setup = (count = 0) => {
    const events: Array<Record<string, unknown>> = []
    const { store, rows, removed } = fakeStore(count)
    const tool = createComputerTool({
        sessionId: SESSION,
        exec: fakeScreen({ shot: SHOT_BYTES }).exec,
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
    return { run, rows, events, tool, removed }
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

    it('stays in the Artifacts tab when its picture leaves what the model reads', async () => {
        const { tool, rows, removed } = setup()
        const seen: Message[][] = []
        // the first call keeps its screenshot, then nine more screenshots, then the answer
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* (messages) {
                seen.push(structuredClone(messages))
                if (seen.length > 10) {
                    yield { type: 'text', text: 'Done.' }
                    return
                }
                const input =
                    seen.length === 1
                        ? { action: 'screenshot', keep: true, title: 'Home' }
                        : { action: 'screenshot' }
                yield {
                    type: 'tool_call',
                    toolCall: {
                        id: `call_${seen.length}`,
                        name: 'computer',
                        input: JSON.stringify(input),
                    },
                }
            },
        }
        const agent = new Agent({
            llm,
            tools: [tool],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
            tracer: {
                startSession: () => {},
                startTurn: () => {},
                recordGeneration: () => {},
                recordToolExecution: () => {},
                endTurn: () => {},
                endSession: () => {},
                flush: async () => {},
            },
        })
        for await (const event of runAgentLoop(agent, 'look at the screen')) void event
        await tool.drainSteps()

        const results = seen.at(-1)!.filter((message) => message.role === 'tool')
        expect(results).toHaveLength(10)
        // the model reads the label and the note of the kept one. The 9th screenshot cut
        // the pictures to the last 3, and the 10th came after
        expect(results[0]!.content).toBe(
            `Took a screenshot. Kept in the Artifacts tab.\n${TOOL_IMAGE_MARKER}`
        )
        expect(results.map((message) => message.images?.length ?? 0)).toEqual([
            0, 0, 0, 0, 0, 0, 1, 1, 1, 1,
        ])
        // the artifact is as it was saved
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ kind: 'SCREENSHOT', title: 'Home' })
        expect(removed).toEqual([])
    })
})
