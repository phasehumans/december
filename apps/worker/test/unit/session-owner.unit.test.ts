import { describe, expect, it, mock } from 'bun:test'

import {
    KeyedQueue,
    OWNER_DEFER_MS,
    ViewerSet,
    VIEWER_TTL_MS,
    WORKER_ID,
    checkOwner,
    claimOwner,
    refreshOwner,
    releaseOwner,
} from '../../src/session-owner'

/** a Redis with SET NX, GET, EXPIRE and the release script, in memory */
const memoryRedis = (initial: Record<string, string> = {}) => {
    const store = new Map(Object.entries(initial))
    return {
        store,
        status: 'ready',
        set: mock(async (key: string, value: string, ...args: any[]) => {
            if (args.includes('NX') && store.has(key)) return null
            store.set(key, value)
            return 'OK'
        }),
        get: mock(async (key: string) => store.get(key) ?? null),
        expire: mock(async () => 1),
        eval: mock(async (_script: string, _n: number, key: string, owner: string) => {
            if (store.get(key) === owner) {
                store.delete(key)
                return 1
            }
            return 0
        }),
    }
}

const noSleep = mock(async () => {})

describe('one worker serves a terminal or a screen (B3)', () => {
    it('serves with no Redis (one worker, tests)', async () => {
        expect(await claimOwner({ redis: null, key: 'k', hasLocal: false })).toBe(true)
        expect(
            await claimOwner({ redis: { publish: () => 1 } as any, key: 'k', hasLocal: false })
        ).toBe(true)
    })

    it('claims a free key, and keeps one it holds', async () => {
        const redis = memoryRedis()
        expect(await claimOwner({ redis, key: 'k', hasLocal: true, sleep: noSleep })).toBe(true)
        expect(redis.store.get('k')).toBe(WORKER_ID)
        expect(await claimOwner({ redis, key: 'k', hasLocal: true, sleep: noSleep })).toBe(true)
        expect(redis.expire).toHaveBeenCalled()
    })

    it('leaves a key another worker holds', async () => {
        const redis = memoryRedis({ k: 'other-worker' })
        expect(await claimOwner({ redis, key: 'k', hasLocal: true, sleep: noSleep })).toBe(false)
    })

    it('waits a moment when it has no sandbox in memory, so the holder wins', async () => {
        const redis = memoryRedis()
        const sleep = mock(async () => {})
        await claimOwner({ redis, key: 'k', hasLocal: false, sleep })
        expect(sleep).toHaveBeenCalledWith(OWNER_DEFER_MS)
        const sleep2 = mock(async () => {})
        await claimOwner({ redis: memoryRedis(), key: 'k', hasLocal: true, sleep: sleep2 })
        expect(sleep2).not.toHaveBeenCalled()
    })

    it('serves only with the sandbox in memory when Redis fails or is not ready', async () => {
        const broken = { status: 'ready', set: async () => Promise.reject(new Error('down')) }
        expect(await claimOwner({ redis: broken, key: 'k', hasLocal: false, sleep: noSleep })).toBe(
            false
        )
        expect(await claimOwner({ redis: broken, key: 'k', hasLocal: true, sleep: noSleep })).toBe(
            true
        )
        const closed = { ...memoryRedis(), status: 'connecting' }
        expect(await claimOwner({ redis: closed, key: 'k', hasLocal: false })).toBe(false)
    })

    it('releases only a key it holds', async () => {
        const mine = memoryRedis({ k: WORKER_ID })
        await releaseOwner({ redis: mine, key: 'k' })
        expect(mine.store.has('k')).toBe(false)
        const theirs = memoryRedis({ k: 'other-worker' })
        await releaseOwner({ redis: theirs, key: 'k' })
        expect(theirs.store.get('k')).toBe('other-worker')
    })

    it('refreshes its key, takes a lapsed one back, and sees a lost one', async () => {
        expect(await refreshOwner({ redis: memoryRedis({ k: WORKER_ID }), key: 'k' })).toBe(true)
        const lapsed = memoryRedis()
        expect(await refreshOwner({ redis: lapsed, key: 'k' })).toBe(true)
        expect(lapsed.store.get('k')).toBe(WORKER_ID)
        expect(await refreshOwner({ redis: memoryRedis({ k: 'other' }), key: 'k' })).toBe(false)
    })

    it('a claim lives 60 s, or as long as the caller says', async () => {
        const redis = memoryRedis()
        await claimOwner({ redis, key: 'k', hasLocal: true })
        expect(redis.set).toHaveBeenLastCalledWith('k', WORKER_ID, 'EX', 60, 'NX')
        await claimOwner({ redis, key: 'k', hasLocal: true, ttlSeconds: 15 })
        expect(redis.expire).toHaveBeenLastCalledWith('k', 15)

        const short = memoryRedis()
        await claimOwner({ redis: short, key: 'k', hasLocal: true, ttlSeconds: 15 })
        expect(short.set).toHaveBeenLastCalledWith('k', WORKER_ID, 'EX', 15, 'NX')
        await refreshOwner({ redis: short, key: 'k' })
        expect(short.expire).toHaveBeenLastCalledWith('k', 60)
        await refreshOwner({ redis: short, key: 'k', ttlSeconds: 15 })
        expect(short.expire).toHaveBeenLastCalledWith('k', 15)

        const lapsed = memoryRedis()
        await refreshOwner({ redis: lapsed, key: 'k', ttlSeconds: 15 })
        expect(lapsed.set).toHaveBeenLastCalledWith('k', WORKER_ID, 'EX', 15, 'NX')
    })

    it('a check says when Redis could not be asked: that is not a held claim', async () => {
        expect(await checkOwner({ redis: memoryRedis({ k: WORKER_ID }), key: 'k' })).toBe('held')
        expect(await checkOwner({ redis: memoryRedis(), key: 'k' })).toBe('held')
        expect(await checkOwner({ redis: memoryRedis({ k: 'other' }), key: 'k' })).toBe('lost')
        // one worker, no Redis: the worker serves
        expect(await checkOwner({ redis: null, key: 'k' })).toBe('held')

        const closed = { ...memoryRedis({ k: WORKER_ID }), status: 'connecting' }
        expect(await checkOwner({ redis: closed, key: 'k' })).toBe('unknown')
        const broken = { status: 'ready', get: async () => Promise.reject(new Error('down')) }
        expect(await checkOwner({ redis: broken, key: 'k' })).toBe('unknown')
        // the worker keeps serving until Redis answers again
        expect(await refreshOwner({ redis: closed, key: 'k' })).toBe(true)
        expect(await refreshOwner({ redis: broken, key: 'k' })).toBe(true)
    })
})

describe('viewers', () => {
    it('counts the sockets of a session and forgets silent ones', () => {
        const viewers = new ViewerSet()
        viewers.add('s', 'a', 1000)
        viewers.add('s', 'b', 1000)
        expect(viewers.count('s', 1000)).toBe(2)
        viewers.remove('s', 'a')
        expect(viewers.count('s', 1000)).toBe(1)
        expect(viewers.count('s', 1000 + VIEWER_TTL_MS + 1)).toBe(0)
        expect(viewers.sessions()).toEqual([])
    })
})

describe('keyed queue', () => {
    it('runs the jobs of one key in order, even when the first is slow', async () => {
        const queue = new KeyedQueue()
        const order: string[] = []
        const slow = queue.run('k', async () => {
            await new Promise((resolve) => setTimeout(resolve, 20))
            order.push('first')
        })
        const fast = queue.run('k', async () => {
            order.push('second')
        })
        await Promise.all([slow, fast])
        expect(order).toEqual(['first', 'second'])
    })

    it('goes on after a failed job', async () => {
        const queue = new KeyedQueue()
        const failed = queue.run('k', async () => {
            throw new Error('boom')
        })
        await expect(failed).rejects.toThrow('boom')
        expect(await queue.run('k', async () => 'next')).toBe('next')
    })
})
