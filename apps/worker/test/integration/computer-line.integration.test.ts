import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { createPlaceInLine, isAnyoneWaiting, readPlacesAhead } from '../../src/computer-line'

import type { PlaceInLine } from '../../src/computer-line'

const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
const id = (name: string) => `line-${stamp}-${name}`

describe('the line for a free computer', () => {
    let redis: Redis
    // another worker has its own connection
    let otherWorker: Redis
    const places: PlaceInLine[] = []

    const place = (name: string, since: number, user = 'ann', worker = redis) => {
        const made = createPlaceInLine({
            redis: worker,
            userId: id(user),
            sessionId: id(name),
            since,
        })
        places.push(made)
        return made
    }
    const ahead = (name: string, user = 'ann', since?: number) =>
        readPlacesAhead({
            redis,
            userId: id(user),
            sessionId: id(name),
            ...(since === undefined ? {} : { since }),
        })

    beforeAll(() => {
        redis = new Redis(process.env.REDIS_URL!)
        otherWorker = new Redis(process.env.REDIS_URL!)
    })
    afterEach(async () => {
        for (const made of places.splice(0)) await made.leave()
    })
    afterAll(async () => {
        await redis.quit()
        await otherWorker.quit()
    })

    it('the run that waited the longest is first, across workers', async () => {
        const late = place('late', 200)
        const early = place('early', 100, 'bob', otherWorker)
        await late.stand('account')
        expect(await late.isFirst()).toBe(true)
        // it came to the line later, but it has waited longer
        await early.stand('account')
        expect(await late.isFirst()).toBe(false)
        expect(await early.isFirst()).toBe(true)

        await early.leave()
        expect(await late.isFirst()).toBe(true)
    })

    it('a new run is behind every run that waits, and a run is not behind itself', async () => {
        const waiting = place('waiting', 100)
        expect(await isAnyoneWaiting(redis)).toBe(false)
        await waiting.stand('account')
        expect(await isAnyoneWaiting(redis)).toBe(true)
        expect(await ahead('new')).toEqual({ behindUser: false, behindAccount: true })
        expect(await ahead('waiting')).toEqual({ behindUser: false, behindAccount: false })
        expect(await ahead('older', 'ann', 50)).toEqual({ behindUser: false, behindAccount: false })
    })

    it('a run at the limit of its user holds up only that user', async () => {
        const waiting = place('mine', 100, 'ann')
        await waiting.stand('account')
        await waiting.stand('user')
        expect(await ahead('new', 'ann')).toEqual({ behindUser: true, behindAccount: false })
        expect(await ahead('new', 'bob')).toEqual({ behindUser: false, behindAccount: false })
    })

    it('a renewal does not put a run back that left', async () => {
        const gone = place('gone', 100)
        await gone.stand('account')
        const renewal = gone.isFirst()
        await gone.leave()
        await renewal
        expect(await gone.isFirst()).toBe(true)
        expect(await isAnyoneWaiting(redis)).toBe(false)
    })

    it('a run whose worker was killed leaves the line', async () => {
        const killed = place('killed', 100)
        const next = place('next', 200)
        await killed.stand('account')
        await next.stand('account')
        expect(await next.isFirst()).toBe(false)
        // no sign of life for a minute
        await redis.zadd('computer_line:account:seen', Date.now() - 60_000, id('killed'))
        expect(await next.isFirst()).toBe(true)
        expect(await redis.zscore('computer_line:account', id('killed'))).toBeNull()
    })

    it('with redis down every run may try, as before the line', async () => {
        const down = new Redis('redis://localhost:1', {
            lazyConnect: true,
            enableOfflineQueue: false,
            retryStrategy: () => null,
        })
        const alone = place('down', 100, 'ann', down)
        await alone.stand('account')
        expect(await alone.isFirst()).toBe(true)
        expect(
            await readPlacesAhead({ redis: down, userId: id('ann'), sessionId: id('new') })
        ).toEqual({ behindUser: false, behindAccount: false })
        down.disconnect()
    })
})
