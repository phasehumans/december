import { prisma } from '@december/database'
import { ARTIFACT_MAX_SCREENSHOTS, SCREEN_SIGNAL_CHANNEL, screenKeys } from '@december/shared'
import { getRedisClient } from '@december/shared/queue'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { redisClient as serverRedis } from '../../src/config/redis'
import { ensureStorageBucket } from '../../src/config/s3'
import {
    setMockSandboxBytesWriter,
    setMockSandboxRunner,
} from '../../src/modules/platform/platform.utils'
import { getBinaryFile, putBinaryFile } from '../../src/shared/project-storage'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])

// the Computer tab's ⋯ menu (DT8-A, DT11-A, DT12-A): restart, clipboard, size, screenshot
describe('screen tools routes', () => {
    const stamp = Date.now()
    const sharedRedis = getRedisClient()
    const savedPublish = sharedRedis.publish
    const events: Array<{ channel: string; message: any }> = []
    const commands: SandboxCommandOptions[] = []
    let answer: (options: SandboxCommandOptions) => string = () => ''

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }

    const redis = () => serverRedis!
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    const as = (token: string) => ({
        get: (path: string) =>
            request(app)
                .get(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        post: (path: string, body: Record<string, unknown> = {}) =>
            request(app)
                .post(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)
                .send(body),
    })

    const runningSession = (title: string, fields: Record<string, unknown> = {}) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title,
                vmId: `vm-tools-${title}-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'RUNNING',
                ...fields,
            },
        })

    const markLive = async (session: { id: string; vmId: string | null }) => {
        await redis().set(
            screenKeys.state(session.id),
            JSON.stringify({
                status: 'live',
                step: 'ready',
                sandboxId: session.vmId,
                at: Date.now(),
            })
        )
    }

    const sessionEvents = (sessionId: string) =>
        events
            .filter((event) => event.channel === `session_events:${sessionId}`)
            .map((event) => event.message)

    const notices = (sessionId: string) =>
        prisma.message.findMany({
            where: { sessionId, role: 'SYSTEM' },
            orderBy: { sequence: 'asc' },
            select: { content: true, blocks: true, sequence: true },
        })

    beforeAll(async () => {
        await ensureStorageBucket()
        sharedRedis.publish = (async (channel: string, message: string) => {
            events.push({ channel, message: JSON.parse(message) })
            return 1
        }) as any
        for (let i = 0; i < 50 && serverRedis?.status !== 'ready'; i++) await sleep(100)
        expect(serverRedis?.status).toBe('ready')
        owner = await createSignedInUser({ email: `screentools-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `screentools-other-${stamp}@example.com` })
    })

    beforeEach(() => {
        events.length = 0
        commands.length = 0
        answer = () => ''
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            return { exitCode: 0, stdout: answer(options), stderr: '' }
        })
    })

    afterEach(() => {
        setMockSandboxRunner(null)
    })

    afterAll(async () => {
        sharedRedis.publish = savedPublish
        const ids = [owner.userId, stranger.userId]
        const sessions = await prisma.session.findMany({
            where: { userId: { in: ids } },
            select: { id: true },
        })
        for (const session of sessions) {
            await redis().del(
                screenKeys.state(session.id),
                screenKeys.userUsed(session.id),
                screenKeys.timeZone(session.id),
                screenKeys.size(session.id)
            )
        }
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) await cleanupTestUser({ id })
    })

    describe('owner checks and 409s', () => {
        it("answers 404 for another user's session on every route and runs nothing", async () => {
            const session = await runningSession('stranger')
            await markLive(session)
            const responses = await Promise.all([
                as(stranger.token).post(`/session/${session.id}/screen/restart`, {
                    target: 'chromium',
                }),
                as(stranger.token).get(`/session/${session.id}/screen/clipboard`),
                as(stranger.token).post(`/session/${session.id}/screen/size`, { size: '1280x800' }),
                as(stranger.token).post(`/session/${session.id}/screen/screenshot`),
                as(stranger.token).post(`/session/${session.id}/screen/open-port`, { port: 3000 }),
            ])
            expect(responses.map((res) => res.status)).toEqual([404, 404, 404, 404, 404])
            expect(commands).toHaveLength(0)
        })

        it('asks for a sign in', async () => {
            const session = await runningSession('anon')
            const res = await request(app)
                .get(`/api/v1/session/${session.id}/screen/clipboard`)
                .set('x-forwarded-for', getRandomIP())
            expect(res.status).toBe(401)
        })

        it('answers 409 when there is no machine, it is paused, or the screen is off', async () => {
            const gone = await runningSession('gone', { vmId: null, sandboxStatus: 'STOPPED' })
            const paused = await runningSession('paused', { sandboxStatus: 'PAUSED' })
            const off = await runningSession('off')

            const noMachine = await as(owner.token).post(`/session/${gone.id}/screen/restart`, {
                target: 'chromium',
            })
            expect(noMachine.status).toBe(409)
            expect(noMachine.body.message).toMatch(/no machine/i)

            const pausedRes = await as(owner.token).get(`/session/${paused.id}/screen/clipboard`)
            expect(pausedRes.status).toBe(409)
            expect(pausedRes.body.message).toMatch(/paused/i)

            for (const res of [
                await as(owner.token).get(`/session/${off.id}/screen/clipboard`),
                await as(owner.token).post(`/session/${off.id}/screen/size`, { size: '1280x800' }),
                await as(owner.token).post(`/session/${off.id}/screen/screenshot`),
                await as(owner.token).post(`/session/${off.id}/screen/open-port`, { port: 3000 }),
                await as(owner.token).post(`/session/${off.id}/screen/restart`, {
                    target: 'screen',
                }),
            ]) {
                expect(res.status).toBe(409)
                expect(res.body.message).toMatch(/screen is not on/i)
            }
            expect(commands).toHaveLength(0)
        })

        it('refuses bodies outside the menu', async () => {
            const session = await runningSession('bodies')
            await markLive(session)
            const target = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'firefox',
            })
            const size = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                size: '4000x4000',
            })
            expect(target.status).toBe(400)
            expect(size.status).toBe(400)
            for (const body of [
                { width: 1284, height: 800, source: 'tab' },
                { width: 1016, height: 800, source: 'tab' },
                { width: 1608, height: 800, source: 'user' },
                { width: 1280, height: 632, source: 'tab' },
                { width: 1280, height: 1208, source: 'tab' },
                { width: 1280, height: 800, source: 'agent' },
                { width: 1280.5, height: 800, source: 'tab' },
            ]) {
                const res = await as(owner.token).post(`/session/${session.id}/screen/size`, body)
                expect(res.status).toBe(400)
            }
            for (const port of [6080, 9222, 0, 70000, '3000']) {
                const res = await as(owner.token).post(`/session/${session.id}/screen/open-port`, {
                    port,
                })
                expect(res.status).toBe(400)
            }
            expect(commands).toHaveLength(0)
        })
    })

    describe('POST /session/:id/screen/restart', () => {
        it('restarts Chromium without a live screen and adds the chat row', async () => {
            const session = await runningSession('chromium')
            answer = () => 'DECEMBER_RESTART:ok\n'

            const res = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'chromium',
            })
            expect(res.status).toBe(200)
            expect(res.body.data.ok).toBe(true)
            expect(commands).toHaveLength(1)
            expect(commands[0]!.sandboxId).toBe(session.vmId)
            expect(commands[0]!.command).toContain("pkill -f -- '--remote-debugging-port=922[2]'")

            const rows = await notices(session.id)
            expect(rows).toHaveLength(1)
            expect(rows[0]!.content).toMatch(/restarted Chromium/)
            expect(rows[0]!.blocks).toEqual([
                { type: 'notice', kind: 'screen_restart', text: 'You restarted Chromium' },
            ])
            expect(res.body.data.notice.blocks[0].text).toBe('You restarted Chromium')
            expect(sessionEvents(session.id)).toContainEqual(
                expect.objectContaining({ type: 'ChatNotice' })
            )
            // the agent's next computer step looks first
            expect(await redis().get(screenKeys.userUsed(session.id))).toBe('1')
        })

        it('restarts the screen with the saved time zone, closes the sockets and adds the row', async () => {
            const session = await runningSession('screen')
            await markLive(session)
            await redis().set(screenKeys.timeZone(session.id), 'Europe/Berlin')
            await redis().set(
                screenKeys.size(session.id),
                JSON.stringify({ size: '1280x800', at: 1 })
            )
            answer = () => 'DECEMBER_RESTART:ok\n'

            const res = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'screen',
            })
            expect(res.status).toBe(200)
            // the screen comes back at the size it had (the older `{ size }` is the user's)
            expect(commands[0]!.envs).toEqual({
                PASS_FILE: '/home/user/.december/vnc.pass',
                SCREEN_TZ: 'Europe/Berlin',
                DECEMBER_SCREEN_SIZE: '1280x800',
                DECEMBER_SCREEN_SIZE_SOURCE: 'user',
            })
            expect(commands[0]!.command).not.toContain('Europe/Berlin')
            // then the real size is read
            expect(commands[1]!.command).toContain('december-screen size 2>/dev/null')
            expect(JSON.parse((await redis().get(screenKeys.size(session.id)))!).size).toBe(
                '1280x800'
            )
            expect(events).toContainEqual({
                channel: SCREEN_SIGNAL_CHANNEL,
                message: { sessionId: session.id, closed: true },
            })
            const statuses = sessionEvents(session.id).filter((e) => e.type === 'ScreenStatus')
            expect(statuses.map((e) => e.status)).toEqual(['starting', 'live'])
            const rows = await notices(session.id)
            expect(rows.map((row) => (row.blocks as any)[0].text)).toEqual([
                'You restarted the screen',
            ])
            // the answer says live (Q2); the chat row is told once (Q13)
            expect(res.body.data.status).toBe('live')
            expect(sessionEvents(session.id).filter((e) => e.type === 'ChatNotice')).toHaveLength(1)
        })

        it('holds the start lock and says starting while it restarts, live after the size (Q2, Q3)', async () => {
            const session = await runningSession('screen-lock')
            await markLive(session)
            const seen: Array<{ state: any; lock: string | null }> = []
            answer = (options) => {
                if (options.command.includes('december-screen stop')) {
                    return 'DECEMBER_RESTART:ok\n'
                }
                return ''
            }
            setMockSandboxRunner(async (options) => {
                commands.push(options)
                const [state, lock] = await redis().mget(
                    screenKeys.state(session.id),
                    screenKeys.startLock(session.id)
                )
                seen.push({ state: JSON.parse(state ?? 'null'), lock })
                return { exitCode: 0, stdout: answer(options), stderr: '' }
            })

            const res = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'screen',
            })
            expect(res.status).toBe(200)
            // during the script: starting, and the lock is held (a worker start waits)
            expect(seen[0]!.state.status).toBe('starting')
            expect(seen[0]!.state.sandboxId).toBe(session.vmId)
            expect(seen[0]!.lock).toMatch(/^server:/)
            // the size is read on a live screen, before the live event goes out
            expect(seen[1]!.state.status).toBe('live')
            expect(JSON.parse((await redis().get(screenKeys.state(session.id)))!).status).toBe(
                'live'
            )
            expect(await redis().get(screenKeys.startLock(session.id))).toBeNull()
            await redis().del(screenKeys.state(session.id))
        })

        it('answers 409 while another start holds the lock, and runs nothing', async () => {
            const session = await runningSession('screen-locked')
            await markLive(session)
            await redis().set(screenKeys.startLock(session.id), 'a-worker', 'EX', 60)
            const res = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'screen',
            })
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('The screen is starting. Try again in a moment.')
            expect(commands).toHaveLength(0)
            expect(await redis().get(screenKeys.startLock(session.id))).toBe('a-worker')
            await redis().del(screenKeys.startLock(session.id), screenKeys.state(session.id))
        })

        it('a screen that does not come back is off, with no chat row', async () => {
            const session = await runningSession('screen-fails')
            await markLive(session)
            answer = () => 'DECEMBER_RESTART:failed\n'

            const res = await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'screen',
            })
            expect(res.status).toBe(502)
            expect(await redis().get(screenKeys.state(session.id))).toBeNull()
            const statuses = sessionEvents(session.id).filter((e) => e.type === 'ScreenStatus')
            expect(statuses.map((e) => e.status)).toEqual(['starting', 'off'])
            expect(await notices(session.id)).toHaveLength(0)
        })

        it('adds each row after the last message', async () => {
            const session = await runningSession('order')
            await prisma.message.create({
                data: { sessionId: session.id, role: 'USER', content: 'hi', sequence: 1 },
            })
            answer = () => 'DECEMBER_RESTART:ok\n'
            await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'chromium',
            })
            await as(owner.token).post(`/session/${session.id}/screen/restart`, {
                target: 'chromium',
            })
            expect((await notices(session.id)).map((row) => row.sequence)).toEqual([2, 3])
        })
    })

    describe('GET /session/:id/screen/clipboard', () => {
        it('gives the text of the clipboard', async () => {
            const session = await runningSession('clip')
            await markLive(session)
            answer = () => 'DECEMBER_CLIPBOARD\nhello\nwörld'
            const res = await as(owner.token).get(`/session/${session.id}/screen/clipboard`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ text: 'hello\nwörld' })
            expect(res.headers['cache-control']).toBe('no-store')
            expect(commands[0]!.command).toContain('xclip -o -selection clipboard')
        })

        it('cuts the text at 100 KB', async () => {
            const session = await runningSession('clip-big')
            await markLive(session)
            answer = () => `DECEMBER_CLIPBOARD\n${'a'.repeat(200 * 1024)}`
            const res = await as(owner.token).get(`/session/${session.id}/screen/clipboard`)
            expect(res.status).toBe(200)
            expect(res.body.data.text.length).toBe(100 * 1024)
        })

        it('answers 409 on a computer with no xclip', async () => {
            const session = await runningSession('clip-none')
            await markLive(session)
            answer = () => 'DECEMBER_NO_CLIPBOARD\n'
            const res = await as(owner.token).get(`/session/${session.id}/screen/clipboard`)
            expect(res.status).toBe(409)
        })
    })

    describe('POST /session/:id/screen/size', () => {
        const savedSize = async (sessionId: string) =>
            JSON.parse((await redis().get(screenKeys.size(sessionId))) ?? 'null')
        const sizeEvents = (sessionId: string) =>
            sessionEvents(sessionId).filter((event) => event.type === 'ScreenSize')
        const status = async (sessionId: string) =>
            (await as(owner.token).get(`/session/${sessionId}/screen`)).body.data

        it('takes any size the tab sends, saves it and tells the tabs', async () => {
            const session = await runningSession('size-tab')
            await markLive(session)
            expect((await status(session.id)).size).toEqual({
                width: 1024,
                height: 768,
                source: 'tab',
            })
            answer = () => 'DECEMBER_SIZE:ok\n'
            const res = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1280,
                height: 880,
                source: 'tab',
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                width: 1280,
                height: 880,
                source: 'tab',
                applied: true,
            })
            expect(commands[0]!.envs).toEqual({ SIZE: '1280x880', SOURCE: 'tab' })
            expect(commands[0]!.command).toContain(
                'december-screen size "$SIZE" --source "$SOURCE"'
            )
            expect(await savedSize(session.id)).toMatchObject({
                width: 1280,
                height: 880,
                source: 'tab',
            })
            expect(sizeEvents(session.id)).toEqual([
                {
                    type: 'ScreenSize',
                    sessionId: session.id,
                    width: 1280,
                    height: 880,
                    source: 'tab',
                },
            ])
            expect((await status(session.id)).size).toEqual({
                width: 1280,
                height: 880,
                source: 'tab',
            })
        })

        it('Q1: a picked size stays; tab sizes change nothing until Fit the tab', async () => {
            const session = await runningSession('size-pick')
            await markLive(session)
            answer = () => 'DECEMBER_SIZE:ok\n'
            const picked = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1024,
                height: 768,
                source: 'user',
            })
            expect(picked.body.data).toEqual({
                width: 1024,
                height: 768,
                source: 'user',
                applied: true,
            })

            const tab = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1600,
                height: 1000,
                source: 'tab',
            })
            expect(tab.status).toBe(200)
            expect(tab.body.data).toEqual({
                width: 1024,
                height: 768,
                source: 'user',
                applied: false,
            })
            expect(commands).toHaveLength(1)
            expect(sizeEvents(session.id)).toHaveLength(1)

            // the older body is a pick too
            const older = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                size: '1280x800',
            })
            expect(older.body.data).toEqual({
                width: 1280,
                height: 800,
                source: 'user',
                applied: true,
            })

            const fit = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1600,
                height: 1000,
                source: 'tab',
                fit: true,
            })
            expect(fit.body.data).toEqual({
                width: 1600,
                height: 1000,
                source: 'tab',
                applied: true,
            })
            expect(await savedSize(session.id)).toMatchObject({ source: 'tab', width: 1600 })

            // the tab leads again
            const next = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1280,
                height: 800,
                source: 'tab',
            })
            expect(next.body.data.applied).toBe(true)
            expect(commands).toHaveLength(4)
        })

        it('answers 409 when the screen cannot take the size, 502 when it fails', async () => {
            const session = await runningSession('size-none')
            await markLive(session)
            answer = () => 'DECEMBER_SIZE:none\n'
            const none = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1280,
                height: 880,
                source: 'tab',
            })
            expect(none.status).toBe(409)
            answer = () => 'DECEMBER_SIZE:failed\n'
            const failed = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                width: 1280,
                height: 880,
                source: 'tab',
            })
            expect(failed.status).toBe(502)
            expect(await savedSize(session.id)).toBeNull()
            expect(sizeEvents(session.id)).toEqual([])
        })

        it('counts 20 changes a minute per session', async () => {
            const session = await runningSession('size-limit')
            await markLive(session)
            answer = () => 'DECEMBER_SIZE:ok\n'
            const codes: number[] = []
            for (let i = 0; i < 21; i++) {
                const res = await as(owner.token).post(`/session/${session.id}/screen/size`, {
                    width: 1024 + 8 * i,
                    height: 768,
                    source: 'tab',
                })
                codes.push(res.status)
            }
            expect(codes.slice(0, 20).every((code) => code === 200)).toBe(true)
            expect(codes[20]).toBe(429)

            // another session of the same user has its own count
            const other = await runningSession('size-limit-other')
            await markLive(other)
            const res = await as(owner.token).post(`/session/${other.id}/screen/size`, {
                width: 1024,
                height: 768,
                source: 'tab',
            })
            expect(res.status).toBe(200)
        })
    })

    describe('POST /session/:id/screen/open-port', () => {
        const savePorts = (sessionId: string, ports: number[]) =>
            redis().set(
                `session_preview_port:${sessionId}`,
                JSON.stringify({ port: ports[0], ports, previewUrl: null })
            )

        it("opens an app port of the session in the screen's Chromium", async () => {
            const session = await runningSession('open')
            await markLive(session)
            await savePorts(session.id, [3000, 5173])
            answer = () => 'DECEMBER_OPEN:ok\n'
            const res = await as(owner.token).post(`/session/${session.id}/screen/open-port`, {
                port: 5173,
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ ok: true })
            expect(commands).toHaveLength(1)
            expect(commands[0]!.envs).toEqual({ PORT: '5173' })
            expect(commands[0]!.command).toContain(
                'december-open chromium "http://localhost:$PORT"'
            )
            // the agent's browser has a new tab: its next step looks first
            expect(await redis().get(screenKeys.userUsed(session.id))).toBe('1')
            await redis().del(`session_preview_port:${session.id}`)
        })

        it('answers 409 for a port no app of the session runs on, and runs nothing', async () => {
            const session = await runningSession('open-other')
            await markLive(session)
            await savePorts(session.id, [3000])
            const res = await as(owner.token).post(`/session/${session.id}/screen/open-port`, {
                port: 8080,
            })
            expect(res.status).toBe(409)
            expect(res.body.message).toMatch(/:8080/)
            const none = await runningSession('open-none')
            await markLive(none)
            const noPorts = await as(owner.token).post(`/session/${none.id}/screen/open-port`, {
                port: 3000,
            })
            expect(noPorts.status).toBe(409)
            expect(commands).toHaveLength(0)
            await redis().del(`session_preview_port:${session.id}`)
        })

        it('answers 409 on a computer with no december-open and 502 when it fails', async () => {
            const session = await runningSession('open-fails')
            await markLive(session)
            await savePorts(session.id, [3000])
            answer = () => 'DECEMBER_OPEN:none\n'
            const none = await as(owner.token).post(`/session/${session.id}/screen/open-port`, {
                port: 3000,
            })
            expect(none.status).toBe(409)
            answer = () => 'DECEMBER_OPEN:failed\n'
            const failed = await as(owner.token).post(`/session/${session.id}/screen/open-port`, {
                port: 3000,
            })
            expect(failed.status).toBe(502)
            await redis().del(`session_preview_port:${session.id}`)
        })
    })

    // ONE1-B: an HTML artifact opened in the screen's Chromium
    describe('POST /session/:id/artifacts/:artifactId/open', () => {
        const written: Array<{ sandboxId?: string | null; path: string; content: Uint8Array }> = []

        beforeEach(() => {
            written.length = 0
            setMockSandboxBytesWriter(async (options) => {
                written.push(options)
            })
        })

        afterEach(() => {
            setMockSandboxBytesWriter(null)
        })

        const artifactOf = async (
            sessionId: string,
            name: string,
            contentType: string,
            body: string
        ) => {
            const id = crypto.randomUUID()
            const fileKey = `sessions/${sessionId}/artifacts/${id}/${name}`
            await putBinaryFile({ key: fileKey, content: Buffer.from(body), contentType })
            return prisma.sessionArtifact.create({
                data: {
                    id,
                    sessionId,
                    kind: 'FILE',
                    name,
                    contentType,
                    sizeBytes: body.length,
                    fileKey,
                },
            })
        }

        it('writes the page into the machine and opens it in a new Chromium tab', async () => {
            const session = await runningSession('open-artifact')
            await markLive(session)
            const artifact = await artifactOf(
                session.id,
                'my page.html',
                'text/html',
                '<h1>hi</h1>'
            )
            answer = () => 'DECEMBER_OPEN:ok\n'
            const res = await as(owner.token).post(
                `/session/${session.id}/artifacts/${artifact.id}/open`
            )
            expect(res.status).toBe(200)
            const path = `/home/user/.december/artifacts/${artifact.id}/my_page.html`
            expect(res.body.data).toEqual({ ok: true, path })
            expect(written).toHaveLength(1)
            expect(written[0]!.path).toBe(path)
            expect(written[0]!.sandboxId).toBe(session.vmId)
            expect(Buffer.from(written[0]!.content).toString()).toBe('<h1>hi</h1>')
            expect(commands).toHaveLength(1)
            expect(commands[0]!.envs).toEqual({ URL: `file://${path}` })
            expect(commands[0]!.command).toContain('december-open chromium "$URL"')
            expect(await redis().get(screenKeys.userUsed(session.id))).toBe('1')
        })

        it('refuses another file, another user, a missing one and a screen that is off', async () => {
            const session = await runningSession('open-artifact-refusals')
            const text = await artifactOf(session.id, 'notes.txt', 'text/plain', 'x')
            const page = await artifactOf(session.id, 'a.html', 'text/html', '<p>')

            let res = await as(owner.token).post(`/session/${session.id}/artifacts/${text.id}/open`)
            expect(res.status).toBe(400)
            expect(res.body.message).toBe('Only HTML files open on the computer.')
            res = await as(stranger.token).post(`/session/${session.id}/artifacts/${page.id}/open`)
            expect(res.status).toBe(404)
            res = await as(owner.token).post(
                `/session/${session.id}/artifacts/${crypto.randomUUID()}/open`
            )
            expect(res.status).toBe(404)
            // no live screen: 409 with the words of the screen
            res = await as(owner.token).post(`/session/${session.id}/artifacts/${page.id}/open`)
            expect(res.status).toBe(409)
            expect(commands).toHaveLength(0)
            expect(written).toHaveLength(0)
        })

        it('answers 409 with no december-open and 502 when it fails', async () => {
            const session = await runningSession('open-artifact-fails')
            await markLive(session)
            const page = await artifactOf(session.id, 'b.htm', 'text/plain', '<p>')
            answer = () => 'DECEMBER_OPEN:none\n'
            let res = await as(owner.token).post(`/session/${session.id}/artifacts/${page.id}/open`)
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('This computer cannot open apps on its screen.')
            answer = () => 'DECEMBER_OPEN:failed\n'
            res = await as(owner.token).post(`/session/${session.id}/artifacts/${page.id}/open`)
            expect(res.status).toBe(502)
        })
    })

    describe('POST /session/:id/screen/screenshot', () => {
        it('keeps the screen as a SCREENSHOT artifact and tells the open tabs', async () => {
            const session = await runningSession('shot')
            await markLive(session)
            answer = () => `DECEMBER_SCREENSHOT:${JPEG.toString('base64')}\n`

            const res = await as(owner.token).post(`/session/${session.id}/screen/screenshot`)
            expect(res.status).toBe(201)
            const artifact = res.body.data.artifact
            expect(artifact).toMatchObject({
                kind: 'screenshot',
                contentType: 'image/jpeg',
                sizeBytes: JPEG.length,
            })
            expect(artifact.name).toMatch(/^screenshot-\d{8}-\d{6}\.jpg$/)

            const row = await prisma.sessionArtifact.findUnique({ where: { id: artifact.id } })
            expect(row?.fileKey).toBe(
                `sessions/${session.id}/artifacts/${artifact.id}/${artifact.name}`
            )
            const file = await getBinaryFile(row!.fileKey)
            expect(Buffer.from(file!.body).equals(JPEG)).toBe(true)
            expect(sessionEvents(session.id)).toContainEqual(
                expect.objectContaining({ type: 'ArtifactShared', artifact })
            )
        })

        it('answers 409 at the screenshot cap and 502 when no picture came', async () => {
            const full = await runningSession('shot-full')
            await markLive(full)
            await prisma.sessionArtifact.createMany({
                data: Array.from({ length: ARTIFACT_MAX_SCREENSHOTS }, (_, i) => ({
                    sessionId: full.id,
                    kind: 'SCREENSHOT' as const,
                    name: `s-${i}.jpg`,
                    contentType: 'image/jpeg',
                    sizeBytes: 1,
                    fileKey: `sessions/${full.id}/artifacts/x/s-${i}.jpg`,
                })),
            })
            const capped = await as(owner.token).post(`/session/${full.id}/screen/screenshot`)
            expect(capped.status).toBe(409)
            expect(commands).toHaveLength(0)

            const empty = await runningSession('shot-empty')
            await markLive(empty)
            answer = () => ''
            const failed = await as(owner.token).post(`/session/${empty.id}/screen/screenshot`)
            expect(failed.status).toBe(502)
            expect(await prisma.sessionArtifact.count({ where: { sessionId: empty.id } })).toBe(0)
        })
    })
})
