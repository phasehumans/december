import { describe, expect, it } from 'bun:test'

import { createRunReplay, createSaveQueue } from '../../src/run-replay'

/** a Redis connection in memory: the commands it got, in order */
const fakeRedis = () => {
    const lists = new Map<string, string[]>()
    const commands: string[] = []
    const redis = {
        status: 'ready',
        multi: () => {
            const queued: Array<() => void> = []
            const chain = {
                rpush: (key: string, value: string) => {
                    queued.push(() => {
                        commands.push(`rpush ${key}`)
                        lists.set(key, [...(lists.get(key) ?? []), value])
                    })
                    return chain
                },
                ltrim: () => chain,
                expire: () => chain,
                exec: async () => {
                    for (const run of queued) run()
                    return []
                },
            }
            return chain
        },
        del: async (key: string) => {
            commands.push(`del ${key}`)
            lists.delete(key)
            return 1
        },
    }
    return { redis: redis as any, lists, commands }
}

// S2-A, S3-A: the events of a run are numbered and kept; saves run behind the stream
describe('run replay in the worker', () => {
    it('numbers each event from the run start and keeps it', async () => {
        const { redis, lists } = fakeRedis()
        const replay = createRunReplay({ redis, sessionId: 's1', now: 1_000_000 })
        expect(replay.lastSeq()).toBeNull()
        const first = replay.stamp({ type: 'TurnStart' })
        replay.keep(first)
        const second = replay.stamp({ type: 'StreamChunk', content: 'hi' })
        replay.keep(second)
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(JSON.parse(first).seq).toBe(1_000_000_001)
        expect(JSON.parse(second)).toEqual({
            type: 'StreamChunk',
            content: 'hi',
            seq: 1_000_000_002,
        })
        expect(replay.lastSeq()).toBe(1_000_000_002)
        expect(lists.get('session_replay:s1')).toEqual([first, second])

        await replay.clear()
        expect(lists.has('session_replay:s1')).toBe(false)
    })

    it('does nothing with no Redis connection', async () => {
        const replay = createRunReplay({ redis: null, sessionId: 's1', now: 0 })
        replay.keep(replay.stamp({ type: 'TurnStart' }))
        await replay.clear()
        expect(replay.lastSeq()).toBe(1)
    })

    it('runs saves one after another, and keeps a stale lease for the loop', async () => {
        class Fence extends Error {}
        const order: string[] = []
        const saves = createSaveQueue({ sessionId: 's1', isFence: (e) => e instanceof Fence })
        void saves.enqueue(async () => {
            await new Promise((resolve) => setTimeout(resolve, 5))
            order.push('turn 1')
        })
        void saves.enqueue(async () => {
            order.push('tool')
            throw new Fence('stale')
        })
        void saves.enqueue(async () => {
            order.push('turn 2')
        })
        await saves.drain()
        expect(order).toEqual(['turn 1', 'tool', 'turn 2'])
        expect(saves.fenced()).toBeInstanceOf(Fence)
    })
})
