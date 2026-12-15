import { prisma } from '@december/database'
import { screenKeys } from '@december/shared'
import { getRedisClient } from '@december/shared/queue'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { redisClient as serverRedis } from '../../src/config/redis'
import { setMockSandboxRunner } from '../../src/modules/platform/platform.utils'
import { screenService } from '../../src/modules/screen/screen.service'
import { READ_SCREEN_SIZE_SCRIPT } from '../../src/modules/screen/screen.utils'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// SZ1-C: syncScreenSize reads the real size of a live screen (after a restart: an older
// template starts at 1024x768 whatever was asked), so GET /screen knows it
describe('screen size read from the screen', () => {
    const stamp = Date.now()
    const sharedRedis = getRedisClient()
    const savedPublish = sharedRedis.publish
    const commands: SandboxCommandOptions[] = []
    const events: Array<{ channel: string; message: any }> = []
    let answer = 'DECEMBER_SCREEN_SIZE:1280x800 user 1\n'
    let owner: { userId: string; token: string }

    const redis = () => serverRedis!
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    const session = (title: string, fields: Record<string, unknown> = {}) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title,
                vmId: `vm-size-${title}-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'RUNNING',
                ...fields,
            },
        })

    /** a live screen (or none), the size saved as the tab's */
    const saved = async (row: { id: string; vmId: string | null }, live = true) => {
        if (live) {
            await redis().set(
                screenKeys.state(row.id),
                JSON.stringify({ status: 'live', sandboxId: row.vmId, at: Date.now() - 60_000 })
            )
        }
        await redis().set(
            screenKeys.size(row.id),
            JSON.stringify({ width: 1024, height: 768, source: 'tab', at: Date.now() })
        )
    }

    const savedSize = async (sessionId: string) =>
        JSON.parse((await redis().get(screenKeys.size(sessionId))) ?? 'null')

    const sizeEvents = (sessionId: string) =>
        events
            .filter((event) => event.channel === `session_events:${sessionId}`)
            .map((event) => event.message)
            .filter((message) => message.type === 'ScreenSize')

    const sync = (sessionId: string) => screenService.syncScreenSize({ sessionId })

    beforeAll(async () => {
        sharedRedis.publish = (async (channel: string, message: string) => {
            events.push({ channel, message: JSON.parse(message) })
            return 1
        }) as any
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            return { exitCode: 0, stdout: answer, stderr: '' }
        })
        for (let i = 0; i < 50 && serverRedis?.status !== 'ready'; i++) await sleep(100)
        owner = await createSignedInUser({ email: `screen-size-${stamp}@example.com` })
    })

    afterEach(() => {
        commands.length = 0
        events.length = 0
        answer = 'DECEMBER_SCREEN_SIZE:1280x800 user 1\n'
    })

    afterAll(async () => {
        setMockSandboxRunner(null)
        sharedRedis.publish = savedPublish
        const rows = await prisma.session.findMany({
            where: { userId: owner.userId },
            select: { id: true },
        })
        for (const row of rows) {
            await redis().del(screenKeys.state(row.id), screenKeys.size(row.id))
        }
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await cleanupTestUser({ id: owner.userId })
    })

    it('reads the size of the screen, saves it and tells the tabs', async () => {
        const row = await session('changed')
        await saved(row)
        await sync(row.id)
        expect(commands.length).toBe(1)
        expect(commands[0]!.sandboxId).toBe(row.vmId!)
        expect(commands[0]!.command).toBe(READ_SCREEN_SIZE_SCRIPT)
        expect(await savedSize(row.id)).toMatchObject({ width: 1280, height: 800, source: 'user' })
        expect(sizeEvents(row.id)).toEqual([
            { type: 'ScreenSize', sessionId: row.id, width: 1280, height: 800, source: 'user' },
        ])

        const status = await request(app)
            .get(`/api/v1/session/${row.id}/screen`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(status.body.data.size).toEqual({ width: 1280, height: 800, source: 'user' })
    })

    it('a size that did not change stays as it is, with no event', async () => {
        const row = await session('same')
        await saved(row)
        answer = 'DECEMBER_SCREEN_SIZE:1024x768 tab 1\n'
        await sync(row.id)
        expect(commands.length).toBe(1)
        expect(await savedSize(row.id)).toMatchObject({ width: 1024, height: 768, source: 'tab' })
        expect(sizeEvents(row.id)).toEqual([])
    })

    it('a screen that cannot say its size keeps the saved one', async () => {
        const row = await session('read-fails')
        await saved(row)
        answer = 'DECEMBER_SCREEN_SIZE:off\n'
        await sync(row.id)
        expect(await savedSize(row.id)).toMatchObject({ width: 1024, height: 768, source: 'tab' })
    })

    it('a paused sandbox or a screen that is off gets no command (it would wake it)', async () => {
        const paused = await session('paused', { sandboxStatus: 'PAUSED' })
        await saved(paused)
        await sync(paused.id)

        const off = await session('screen-off')
        await saved(off, false)
        await sync(off.id)

        expect(commands).toEqual([])
        // the size is never reset: the next start uses it
        expect(await savedSize(paused.id)).toMatchObject({ width: 1024, height: 768 })
    })
})
