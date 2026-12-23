import { prisma } from '@december/database'
import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test'

import { processGrpcStream } from '../../src/listener'

// #658: the time of a thought is saved, so the chat says "Thought for 6s" after a reload
describe('the time of a thought', () => {
    const real = {
        sessionUpdate: prisma.session.update,
        sessionFindUnique: prisma.session.findUnique,
        findFirst: prisma.message.findFirst,
        create: prisma.message.create,
    }
    let saved: any[][] = []

    beforeEach(() => {
        saved = []
        prisma.session.update = mock(async () => ({})) as any
        prisma.session.findUnique = mock(async () => null) as any
        prisma.message.findFirst = mock(async () => null) as any
        prisma.message.create = mock(async ({ data }: any) => {
            saved.push(structuredClone(data.blocks ?? []))
            return {}
        }) as any
    })

    afterEach(() => {
        setSystemTime()
        prisma.session.update = real.sessionUpdate
        prisma.session.findUnique = real.sessionFindUnique
        prisma.message.findFirst = real.findFirst
        prisma.message.create = real.create
    })

    /** runs the events, each at its second of the run */
    const run = async (events: Array<[number, Record<string, unknown>]>) => {
        const start = Date.now()
        const stream = (async function* () {
            for (const [second, event] of events) {
                setSystemTime(new Date(start + second * 1000))
                yield { data: JSON.stringify(event) }
            }
        })()
        await processGrpcStream(`sess-thought-${start}`, stream)
        return saved.flat()
    }
    const thought = (content: string) => ({ type: 'ThinkingChunk', content })
    const seconds = (blocks: any[]) =>
        blocks
            .filter((block) => block.type === 'thinking')
            .map((block) => Math.round(block.durationMs / 1000))

    it('ends when the text starts', async () => {
        const blocks = await run([
            [0, thought('a')],
            [4, thought('b')],
            [6, { type: 'StreamChunk', content: 'Hi' }],
            [20, { type: 'StreamChunk', content: ' there' }],
            [30, { type: 'AgentEnd' }],
        ])
        expect(blocks[0]).toMatchObject({ type: 'thinking', content: 'ab' })
        expect(seconds(blocks)).toEqual([6])
        // only what the web reads is saved
        expect(Object.keys(blocks[0]).sort()).toEqual(['content', 'durationMs', 'type'])
    })

    it('ends when a tool call starts, and the next thought has its own time', async () => {
        const blocks = await run([
            [0, thought('a')],
            [3, { type: 'ToolCallStart', toolCall: { id: 't1', name: 'read_file', input: {} } }],
            [10, thought('b')],
            [12, { type: 'StreamChunk', content: 'Done' }],
            [13, { type: 'AgentEnd' }],
        ])
        expect(seconds(blocks)).toEqual([3, 2])
    })

    it('ends with the turn, an error or a stop', async () => {
        expect(
            seconds(
                await run([
                    [0, thought('a')],
                    [5, { type: 'AgentEnd' }],
                ])
            )
        ).toEqual([5])
        saved = []
        const failed = await run([
            [0, thought('a')],
            [7, { type: 'AgentError', error: 'no' }],
            [9, { type: 'AgentEnd' }],
        ])
        expect(seconds(failed)).toEqual([7])
        saved = []
        const stopped = await run([
            [0, thought('a')],
            [8, { type: 'AgentEnd', stopped: true }],
        ])
        expect(seconds(stopped)).toEqual([8])
    })
})
