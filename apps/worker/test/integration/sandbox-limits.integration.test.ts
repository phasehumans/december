import { createPrismaClient, prisma } from '@december/database'
import { DEFAULT_MAX_RUNNING_COMPUTERS, sessionStatusChannel } from '@december/shared'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { createPlaceInLine } from '../../src/computer-line'
import {
    E2BSandboxService,
    SandboxWaitHandedOnError,
    SandboxWaitStoppedError,
    WAKE_FAILED_WORDS,
} from '../../src/e2b-sandbox.service'
import {
    ALL_BUSY_WORDS,
    isE2bFull,
    SandboxBusyError,
    YOURS_BUSY_WORDS,
} from '../../src/sandbox-busy'
import {
    IdleSandboxSweeper,
    maxRunningSandboxesPerUser,
    reserveSandboxSlot,
    SANDBOX_IDLE_PAUSE_MS,
    takeIdleComputers,
    touchSandboxActivity,
} from '../../src/sandbox-limits'

const stamp = Date.now()
const LIMIT = DEFAULT_MAX_RUNNING_COMPUTERS
const savedLimit = process.env.MAX_CONCURRENT_SESSIONS_PER_USER
let userId: string

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000)

// a sandbox that is up while its agent is idle (the turn ended)
const createRunning = async (
    lastActivity: Date,
    label: string,
    agent: 'STOPPED' | 'RUNNING' = 'STOPPED'
) =>
    prisma.session.create({
        data: {
            userId,
            title: label,
            vmId: `vm-${label}-${stamp}`,
            vmStatus: agent,
            sandboxStatus: 'RUNNING',
            vmLastActivityAt: lastActivity,
        },
    })

const runningCount = () =>
    prisma.session.count({ where: { userId, sandboxStatus: { in: ['RUNNING', 'STARTING'] } } })

const sandboxOf = async (id: string) =>
    (await prisma.session.findUnique({ where: { id } }))?.sandboxStatus

/** a 429 of E2B, as the SDK throws it */
const e2bRefusal = (words: string) =>
    Object.assign(new Error(`Rate limit exceeded, please try again later - ${words}`), {
        name: 'RateLimitError',
    })

const clearSessions = () => prisma.session.deleteMany({ where: { userId } })

const recordingSweeper = () => {
    const paused: string[] = []
    const extended: string[] = []
    const sweeper = new IdleSandboxSweeper({
        pause: async ({ sessionId }) => {
            paused.push(sessionId)
        },
        extend: async ({ sessionId }) => {
            extended.push(sessionId)
        },
    })
    return { sweeper, paused, extended }
}

// other files in this run replace prisma.session / prisma.user methods with mocks and do not
// all put them back. this suite needs the real database, so it binds a fresh client's methods.
const fresh = createPrismaClient()
const useRealDelegates = () => {
    for (const model of ['session', 'user'] as const) {
        const delegate = (fresh as any)[model]
        for (const method of Object.getOwnPropertyNames(delegate)) {
            if (typeof delegate[method] === 'function') {
                ;(prisma as any)[model][method] = delegate[method].bind(delegate)
            }
        }
    }
}

describe('sandbox limits (#624 part 4)', () => {
    beforeAll(async () => {
        useRealDelegates()
        // the default limit, whatever .env.test sets
        delete process.env.MAX_CONCURRENT_SESSIONS_PER_USER
        const user = await prisma.user.create({
            data: { name: 'Sandbox Limit User', email: `sandbox-limits-${stamp}@example.com` },
        })
        userId = user.id
    })

    afterAll(async () => {
        if (savedLimit !== undefined) process.env.MAX_CONCURRENT_SESSIONS_PER_USER = savedLimit
        await prisma.user.delete({ where: { id: userId } }).catch(() => {
            // Intentionally swallowed: test cleanup fallback
        })
        await fresh.$disconnect()
    })

    describe('the whole E2B account (L1)', () => {
        const liveOnAccount = () =>
            prisma.session.count({ where: { sandboxStatus: { in: ['RUNNING', 'STARTING'] } } })

        it('a full account pauses the idle computer used longest ago (L1-C)', async () => {
            await clearSessions()
            const idle = await createRunning(new Date('2000-01-01T00:00:00Z'), 'acct-idle')
            const next = await prisma.session.create({ data: { userId, title: 'acct-next' } })

            const { toPause } = await reserveSandboxSlot({
                userId,
                sessionId: next.id,
                maxOnAccount: await liveOnAccount(),
            })

            expect(toPause).toEqual([{ sessionId: idle.id, vmId: idle.vmId }])
            expect(await sandboxOf(idle.id)).toBe('PAUSED')
            expect(await sandboxOf(next.id)).toBe('STARTING')
        })

        it('with every computer working it throws SANDBOX_BUSY and claims nothing (L1-B)', async () => {
            await clearSessions()
            const working = await createRunning(minutesAgo(1), 'acct-working', 'RUNNING')
            const next = await prisma.session.create({ data: { userId, title: 'acct-wait' } })

            const error = await reserveSandboxSlot({
                userId,
                sessionId: next.id,
                maxOnAccount: 1,
            }).catch((e: unknown) => e)

            expect(error).toBeInstanceOf(SandboxBusyError)
            expect((error as SandboxBusyError).fromCount).toBe(true)
            expect(isE2bFull(error)).toBe(true)
            expect(await sandboxOf(working.id)).toBe('RUNNING')
            expect(await sandboxOf(next.id)).toBeNull()
        })

        it('no cap set: the account is not counted', async () => {
            await clearSessions()
            const next = await prisma.session.create({ data: { userId, title: 'acct-free' } })
            const { toPause } = await reserveSandboxSlot({
                userId,
                sessionId: next.id,
                maxOnAccount: 0,
            })
            expect(toPause).toEqual([])
            expect(await sandboxOf(next.id)).toBe('STARTING')
        })

        it('takeIdleComputers marks the oldest idle computer paused for a refusal from E2B', async () => {
            await clearSessions()
            const idle = await createRunning(new Date('2000-01-02T00:00:00Z'), 'take-idle')
            await createRunning(minutesAgo(1), 'take-busy', 'RUNNING')
            const taken = await takeIdleComputers({ count: 1, excludeSessionId: 'none' })
            expect(taken).toEqual([{ sessionId: idle.id, vmId: idle.vmId }])
            expect(await sandboxOf(idle.id)).toBe('PAUSED')
        })
    })

    it('allows 3 running sandboxes per user (#668)', () => {
        expect(maxRunningSandboxesPerUser()).toBe(3)
        expect(SANDBOX_IDLE_PAUSE_MS).toBe(10 * 60 * 1000)
    })

    it('a 4th sandbox pauses the least recently used one', async () => {
        await clearSessions()
        const oldest = await createRunning(minutesAgo(9), 'oldest')
        for (let i = 0; i < LIMIT - 1; i++) {
            await createRunning(minutesAgo(i), `recent-${i}`)
        }
        const next = await prisma.session.create({ data: { userId, title: 'fourth' } })

        const { toPause } = await reserveSandboxSlot({ userId, sessionId: next.id })

        expect(toPause).toEqual([{ sessionId: oldest.id, vmId: oldest.vmId }])
        expect(await sandboxOf(oldest.id)).toBe('PAUSED')
        const reserved = await prisma.session.findUnique({ where: { id: next.id } })
        expect(reserved?.sandboxStatus).toBe('STARTING')
        expect(reserved?.vmStatus).toBe('PROVISIONING')
        expect(reserved?.vmLastActivityAt).not.toBeNull()
    })

    // R3 + R4: the server marked the run as starting; a run that follows another stays Running
    it('the sandbox start keeps a Running agent Running, and marks an idle one as starting', async () => {
        await clearSessions()
        const follows = await prisma.session.create({
            data: { userId, title: 'follow-up', vmStatus: 'RUNNING' },
        })
        const fresh = await prisma.session.create({ data: { userId, title: 'new run' } })

        await reserveSandboxSlot({ userId, sessionId: follows.id })
        await reserveSandboxSlot({ userId, sessionId: fresh.id })

        const kept = await prisma.session.findUnique({ where: { id: follows.id } })
        expect(kept?.vmStatus).toBe('RUNNING')
        expect(kept?.sandboxStatus).toBe('STARTING')
        expect((await prisma.session.findUnique({ where: { id: fresh.id } }))?.vmStatus).toBe(
            'PROVISIONING'
        )
    })

    // a wake wrote "starting" and then "stopped" over the status of the agent: a failed wake
    // stayed on Starting, and a prompt sent during a wake read as stopped
    it('a computer that starts or wakes with no prompt leaves the agent status', async () => {
        await clearSessions()
        const agentOf = async (id: string) =>
            (await prisma.session.findUnique({ where: { id } }))?.vmStatus
        const started = await prisma.session.create({ data: { userId, title: 'tab start' } })
        await reserveSandboxSlot({ userId, sessionId: started.id, withoutRun: true })
        expect(await sandboxOf(started.id)).toBe('STARTING')
        expect(await agentOf(started.id)).toBe('STOPPED')

        const paused = await prisma.session.create({
            data: { userId, title: 'wake', vmId: `vm-wake-${stamp}`, sandboxStatus: 'PAUSED' },
        })
        const announced: string[] = []
        const sub = new Redis(process.env.REDIS_URL!)
        await sub.subscribe(sessionStatusChannel(paused.id))
        sub.on('message', (channel) => announced.push(channel))
        E2BSandboxService.setMockClient({
            resume: async ({ snapshotId }: any) => {
                // the server takes a prompt while the computer wakes
                await prisma.session.update({
                    where: { id: paused.id },
                    data: { vmStatus: 'PROVISIONING' },
                })
                return { sandboxId: snapshotId }
            },
        })
        const woken = await E2BSandboxService.wakeSandbox({ sessionId: paused.id, userId })
        expect(woken.status).toBe('RUNNING')
        expect(await sandboxOf(paused.id)).toBe('RUNNING')
        expect(await agentOf(paused.id)).toBe('PROVISIONING')
        // the lists hear that the computer is on
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(announced.length).toBeGreaterThan(0)
        await sub.quit()
        E2BSandboxService.resetMockClient()
    })

    it('pauses a sandbox with an idle agent before one whose agent is working', async () => {
        await clearSessions()
        const working = await createRunning(minutesAgo(30), 'working', 'RUNNING')
        const idle = await createRunning(minutesAgo(8), 'idle')
        for (let i = 0; i < LIMIT - 2; i++) {
            await createRunning(minutesAgo(i), `recent-${i}`)
        }
        const next = await prisma.session.create({ data: { userId, title: 'new' } })

        const { toPause } = await reserveSandboxSlot({ userId, sessionId: next.id })

        expect(toPause.map((s) => s.sessionId)).toEqual([idle.id])
        expect(await sandboxOf(working.id)).toBe('RUNNING')
    })

    it('never pauses a working agent: the start waits and claims nothing (#668)', async () => {
        await clearSessions()
        const working = []
        for (let i = 0; i < LIMIT; i++) {
            working.push(await createRunning(minutesAgo(30 - i), `works-${i}`, 'RUNNING'))
        }
        const next = await prisma.session.create({ data: { userId, title: 'waits' } })

        const error = await reserveSandboxSlot({ userId, sessionId: next.id }).catch(
            (e: unknown) => e
        )
        expect(error).toBeInstanceOf(SandboxBusyError)
        expect((error as SandboxBusyError).scope).toBe('user')
        expect(await sandboxOf(next.id)).toBeNull()
        expect(await runningCount()).toBe(LIMIT)

        // one agent ends: its computer is idle now and makes room
        await prisma.session.update({
            where: { id: working[1]!.id },
            data: { vmStatus: 'STOPPED' },
        })
        const { toPause } = await reserveSandboxSlot({ userId, sessionId: next.id })
        expect(toPause.map((s) => s.sessionId)).toEqual([working[1]!.id])
    })

    it('a session whose own computer runs does not wait past the limit (#668)', async () => {
        await clearSessions()
        for (let i = 0; i < LIMIT; i++) await createRunning(minutesAgo(5), `w-${i}`, 'RUNNING')
        const own = await createRunning(minutesAgo(1), 'own')
        const { toPause } = await reserveSandboxSlot({ userId, sessionId: own.id })
        expect(toPause).toEqual([])
        expect(await runningCount()).toBe(LIMIT + 1)
    })

    it('a user already over the limit keeps them until the next start (#668)', async () => {
        await clearSessions()
        for (let i = 0; i < 6; i++) {
            await createRunning(minutesAgo(8 - i), `over-${i}`)
        }
        const { sweeper, paused } = recordingSweeper()
        await sweeper.sweep()
        expect(paused).toEqual([])
        expect(await runningCount()).toBe(6)

        const next = await prisma.session.create({ data: { userId, title: 'over-next' } })
        const { toPause } = await reserveSandboxSlot({ userId, sessionId: next.id })
        expect(toPause).toHaveLength(4)
        expect(await runningCount()).toBe(LIMIT)
    })

    it('does not pause anything under the limit, and paused sandboxes do not count', async () => {
        await clearSessions()
        for (let i = 0; i < LIMIT - 1; i++) {
            await createRunning(minutesAgo(i), `run-${i}`)
        }
        await prisma.session.create({
            data: { userId, title: 'paused', vmId: `vm-paused-${stamp}`, sandboxStatus: 'PAUSED' },
        })
        const next = await prisma.session.create({ data: { userId, title: 'third' } })

        const { toPause } = await reserveSandboxSlot({ userId, sessionId: next.id })

        expect(toPause).toEqual([])
    })

    it('keeps the limit when two workers start sandboxes at the same time', async () => {
        await clearSessions()
        for (let i = 0; i < LIMIT - 1; i++) {
            await createRunning(minutesAgo(20 - i), `busy-${i}`)
        }
        const a = await prisma.session.create({ data: { userId, title: 'worker-a' } })
        const b = await prisma.session.create({ data: { userId, title: 'worker-b' } })

        const results = await Promise.all([
            reserveSandboxSlot({ userId, sessionId: a.id }),
            reserveSandboxSlot({ userId, sessionId: b.id }),
        ])

        // 2 running + 2 new = 4, so exactly one older sandbox is paused
        expect(results.flatMap((r) => r.toPause)).toHaveLength(1)
        expect(await runningCount()).toBe(LIMIT)
    })

    it('the sweeper pauses sandboxes idle for 10 minutes', async () => {
        await clearSessions()
        const idle = await createRunning(minutesAgo(11), 'idle')
        const active = await createRunning(minutesAgo(2), 'active')
        const { sweeper, paused } = recordingSweeper()

        await sweeper.sweep()

        expect(paused).toContain(idle.id)
        expect(paused).not.toContain(active.id)
        expect(await sandboxOf(idle.id)).toBe('PAUSED')
        expect(await runningCount()).toBe(1)
    })

    it('the sweeper leaves a working agent alone, but pauses an abandoned run', async () => {
        await clearSessions()
        const longToolCall = await createRunning(minutesAgo(15), 'long-tool', 'RUNNING')
        const abandoned = await createRunning(minutesAgo(90), 'abandoned', 'RUNNING')
        const { sweeper, paused } = recordingSweeper()

        await sweeper.sweep()

        expect(paused).not.toContain(longToolCall.id)
        expect(paused).toContain(abandoned.id)
        const after = await prisma.session.findUnique({ where: { id: abandoned.id } })
        expect(after?.vmStatus).toBe('STOPPED')
    })

    it('activity (agent step, terminal input or preview request) keeps a sandbox running', async () => {
        await clearSessions()
        const previewed = await createRunning(minutesAgo(30), 'previewed')

        await touchSandboxActivity({ sessionId: previewed.id, force: true })

        const { sweeper, paused, extended } = recordingSweeper()
        await sweeper.sweep()
        expect(paused).not.toContain(previewed.id)
        // its E2B timeout is pushed forward too, since preview traffic goes to E2B directly
        expect(extended).toContain(previewed.id)
    })

    it('the sweeper uses the idle time of each user (#637)', async () => {
        await clearSessions()
        await prisma.user.update({ where: { id: userId }, data: { idleStopMinutes: 30 } })
        const idle11 = await createRunning(minutesAgo(11), 'idle-11')
        const idle20 = await createRunning(minutesAgo(20), 'idle-20')
        const idle31 = await createRunning(minutesAgo(31), 'idle-31')
        const { sweeper, paused, extended } = recordingSweeper()

        await sweeper.sweep()
        await prisma.user.update({ where: { id: userId }, data: { idleStopMinutes: 10 } })

        expect(paused).toEqual([idle31.id])
        // idle past the middle of the E2B timeout: the timeout is pushed forward
        expect(extended).toEqual([idle20.id])
        expect(await sandboxOf(idle11.id)).toBe('RUNNING')
        expect(await sandboxOf(idle20.id)).toBe('RUNNING')
        expect(await sandboxOf(idle31.id)).toBe('PAUSED')
    })

    it('a paused session resumes its own sandbox on the next prompt', async () => {
        await clearSessions()
        const session = await prisma.session.create({
            data: {
                userId,
                title: 'paused',
                vmId: `vm-resume-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'PAUSED',
            },
        })
        const resumed: string[] = []
        E2BSandboxService.setMockClient({
            resume: async ({ snapshotId }: any) => {
                resumed.push(snapshotId)
                return { sandboxId: snapshotId }
            },
            create: async () => {
                throw new Error('a paused session must not get a new sandbox')
            },
        })

        const result = await E2BSandboxService.acquireSessionSandbox({
            sessionId: session.id,
            userId,
        })

        expect(resumed).toEqual([`vm-resume-${stamp}`])
        expect(result.sandboxId).toBe(`vm-resume-${stamp}`)
        expect(await sandboxOf(session.id)).toBe('RUNNING')
        E2BSandboxService.resetMockClient()
    })

    it('a worker still holding a sandbox that another worker paused resumes it', async () => {
        await clearSessions()
        const session = await prisma.session.create({ data: { userId, title: 'held' } })
        const resumed: string[] = []
        E2BSandboxService.setMockClient({
            create: async () => ({ sandboxId: `vm-held-${stamp}` }),
            resume: async ({ snapshotId }: any) => {
                resumed.push(snapshotId)
                return { sandboxId: snapshotId }
            },
        })
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        // the sweeper on another worker pauses it by id
        await prisma.session.update({
            where: { id: session.id },
            data: { sandboxStatus: 'PAUSED', vmStatus: 'STOPPED' },
        })

        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })

        expect(resumed).toEqual([`vm-held-${stamp}`])
        E2BSandboxService.resetMockClient()
    })

    it('a follow-up tells the open tabs that a paused or stopped computer starts and runs', async () => {
        await clearSessions()
        const session = await prisma.session.create({
            data: {
                userId,
                title: 'told',
                vmId: `vm-told-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'PAUSED',
            },
        })
        // the state a tab reads when it hears each event (undefined: another event)
        const heard: Array<[string, Promise<string | null | undefined>]> = []
        const sub = new Redis(process.env.REDIS_URL!)
        await sub.subscribe(`session_events:${session.id}`)
        sub.on('message', (_channel, message) => {
            const event = JSON.parse(message)
            if (event.type === 'SandboxStatus') {
                heard.push([event.sandboxStatus, sandboxOf(session.id)])
            }
        })
        const states = async () =>
            Promise.all(heard.splice(0).map(async ([event, saved]) => [event, await saved]))
        E2BSandboxService.setMockClient({
            resume: async ({ snapshotId }: any) => {
                await new Promise((resolve) => setTimeout(resolve, 150))
                return { sandboxId: snapshotId }
            },
            create: async () => {
                await new Promise((resolve) => setTimeout(resolve, 150))
                return { sandboxId: `vm-again-${stamp}` }
            },
            stillThere: async () => false,
        })
        const settled = () => new Promise((resolve) => setTimeout(resolve, 100))
        const expected = [
            ['STARTING', 'STARTING'],
            ['RUNNING', 'RUNNING'],
        ]

        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        await settled()
        expect(await states()).toEqual(expected)

        // the computer still runs for the next prompt: nothing changed, nothing is said
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        await settled()
        expect(await states()).toEqual([])

        await prisma.session.update({
            where: { id: session.id },
            data: { sandboxStatus: 'STOPPED', vmStatus: 'STOPPED' },
        })
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        await settled()
        expect(await states()).toEqual(expected)

        await sub.quit()
        E2BSandboxService.resetMockClient()
    })

    it('a resume that failed leaves the computer paused, so the next prompt resumes it', async () => {
        await clearSessions()
        const session = await prisma.session.create({
            data: {
                userId,
                title: 'kept',
                vmId: `vm-kept-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'PAUSED',
            },
        })
        let e2bAnswers = false
        E2BSandboxService.setMockClient({
            resume: async ({ snapshotId }: any) => {
                if (!e2bAnswers) throw new Error('request timed out')
                return { sandboxId: snapshotId }
            },
            create: async () => {
                throw new Error('a paused session must not get a new sandbox')
            },
        })
        const error = await E2BSandboxService.acquireSessionSandbox({
            sessionId: session.id,
            userId,
        }).catch((e: unknown) => e)
        expect((error as Error).message).toBe(WAKE_FAILED_WORDS)
        expect(await sandboxOf(session.id)).toBe('PAUSED')

        e2bAnswers = true
        const result = await E2BSandboxService.acquireSessionSandbox({
            sessionId: session.id,
            userId,
        })
        expect(result.sandboxId).toBe(`vm-kept-${stamp}`)
        E2BSandboxService.resetMockClient()
    })

    // Resume was refused before the wake began, and the session stayed on Starting
    it('a Resume with no free computer stays paused and says why', async () => {
        const wakeRefused = async (title: string) => {
            // the server marked it STARTING when it took the click
            const session = await prisma.session.create({
                data: { userId, title, vmId: `vm-${title}-${stamp}`, sandboxStatus: 'STARTING' },
            })
            const events: any[] = []
            const sub = new Redis(process.env.REDIS_URL!)
            await sub.subscribe(`session_events:${session.id}`)
            sub.on('message', (_channel, message) => events.push(JSON.parse(message)))
            const result = await E2BSandboxService.wakeSandbox({ sessionId: session.id, userId })
            await new Promise((resolve) => setTimeout(resolve, 100))
            await sub.quit()
            expect(result).toEqual({ status: 'FAILED' })
            expect(await sandboxOf(session.id)).toBe('PAUSED')
            return events.map((event) => event.error).filter(Boolean)
        }

        // an agent works in every computer the user may run
        await clearSessions()
        for (let i = 0; i < LIMIT; i++) {
            await createRunning(minutesAgo(5), `resume-${i}`, 'RUNNING')
        }
        expect(await wakeRefused('resume-user')).toEqual([YOURS_BUSY_WORDS])

        // our own count of the account is full
        await clearSessions()
        await createRunning(minutesAgo(1), 'resume-acct', 'RUNNING')
        const savedCap = process.env.E2B_MAX_RUNNING
        process.env.E2B_MAX_RUNNING = '1'
        try {
            expect(await wakeRefused('resume-account')).toEqual([ALL_BUSY_WORDS])
        } finally {
            if (savedCap === undefined) delete process.env.E2B_MAX_RUNNING
            else process.env.E2B_MAX_RUNNING = savedCap
        }

        // E2B itself says the account is full
        await clearSessions()
        E2BSandboxService.setMockClient({
            resume: async () => {
                throw e2bRefusal('maximum number of concurrent E2B sandboxes (10)')
            },
        })
        try {
            expect(await wakeRefused('resume-e2b')).toEqual([ALL_BUSY_WORDS])
        } finally {
            E2BSandboxService.resetMockClient()
        }
    })

    it('a prompt waits while an agent works in every computer, then starts (#668)', async () => {
        await clearSessions()
        E2BSandboxService.setMockClient({
            create: async () => ({ sandboxId: `vm-waited-${stamp}`, isMock: true }),
        })
        const working = []
        for (let i = 0; i < LIMIT; i++) {
            working.push(await createRunning(minutesAgo(9 - i), `hold-${i}`, 'RUNNING'))
        }
        const next = await prisma.session.create({ data: { userId, title: 'queued' } })
        let sleeps = 0
        const result = await E2BSandboxService.acquireSessionSandbox({
            sessionId: next.id,
            userId,
            sleep: async () => {
                sleeps += 1
                // nothing was paused, and the run that waits holds no place
                expect(await runningCount()).toBe(LIMIT)
                expect(await sandboxOf(next.id)).toBeNull()
                await prisma.session.update({
                    where: { id: working[0]!.id },
                    data: { sandboxStatus: 'PAUSED', vmStatus: 'STOPPED' },
                })
            },
        })
        expect(sleeps).toBe(1)
        expect(result.sandboxId).toBe(`vm-waited-${stamp}`)
        E2BSandboxService.resetMockClient()
    })

    it('a prompt gives up after the wait, with no working agent paused (#668)', async () => {
        await clearSessions()
        for (let i = 0; i < LIMIT; i++) await createRunning(minutesAgo(3), `full-${i}`, 'RUNNING')
        const next = await prisma.session.create({ data: { userId, title: 'gives-up' } })
        let clock = 0
        const error = await E2BSandboxService.acquireSessionSandbox({
            sessionId: next.id,
            userId,
            now: () => clock,
            sleep: async (ms) => {
                clock += ms
            },
        }).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(SandboxBusyError)
        expect((error as SandboxBusyError).scope).toBe('user')
        expect(await runningCount()).toBe(LIMIT)
    })

    describe('the line for a free computer', () => {
        const withCap = async (cap: number, run: () => Promise<void>) => {
            const saved = process.env.E2B_MAX_RUNNING
            process.env.E2B_MAX_RUNNING = String(cap)
            try {
                await run()
            } finally {
                if (saved === undefined) delete process.env.E2B_MAX_RUNNING
                else process.env.E2B_MAX_RUNNING = saved
                E2BSandboxService.resetMockClient()
            }
        }
        const until = async (check: () => boolean) => {
            for (let i = 0; i < 400 && !check(); i += 1) await Bun.sleep(5)
            expect(check()).toBe(true)
        }
        const shortSleep = () => Bun.sleep(5)
        const newSession = (title: string) => prisma.session.create({ data: { userId, title } })
        const workingOthers = () =>
            prisma.session.count({ where: { sandboxStatus: { in: ['RUNNING', 'STARTING'] } } })

        it('the run that waited the longest gets the next one, and a new run waits behind it', async () => {
            await clearSessions()
            const busy = await createRunning(minutesAgo(1), 'line-busy', 'RUNNING')
            const got: string[] = []
            E2BSandboxService.setMockClient({
                create: async ({ sessionId }: any) => {
                    got.push(sessionId)
                    return { sandboxId: `vm-${sessionId}` }
                },
            })
            await withCap(await workingOthers(), async () => {
                const [first, second, third] = await Promise.all(
                    ['line-1', 'line-2', 'line-3'].map(newSession)
                )
                const waiting: string[] = []
                const acquire = (sessionId: string, since: number) =>
                    E2BSandboxService.acquireSessionSandbox({
                        sessionId,
                        userId,
                        sleep: shortSleep,
                        waitingSince: since,
                        onWaiting: () => waiting.push(sessionId),
                    })
                const free = (id: string) =>
                    prisma.session.update({
                        where: { id },
                        data: { sandboxStatus: 'PAUSED', vmStatus: 'STOPPED' },
                    })
                const now = Date.now()
                // the one that waited less comes to the line first
                const runs = [acquire(second!.id, now - 1000)]
                await until(() => waiting.length === 1)
                runs.push(acquire(first!.id, now - 2000))
                await until(() => waiting.length === 2)
                expect(got).toEqual([])

                await free(busy.id)
                await until(() => got.length === 1)
                // a new run does not pass the one that still waits
                runs.push(acquire(third!.id, now))
                await until(() => waiting.length === 3)
                await free(first!.id)
                await until(() => got.length === 2)
                await free(second!.id)
                await Promise.all(runs)
                expect(got).toEqual([first!.id, second!.id, third!.id])
            })
        })

        it('a session whose computer runs starts at once while others wait', async () => {
            await clearSessions()
            const own = await createRunning(minutesAgo(1), 'line-own')
            await prisma.session.update({
                where: { id: own.id },
                data: { vmLastActivityAt: new Date() },
            })
            const next = await newSession('line-waits')
            E2BSandboxService.setMockClient({
                resume: async ({ snapshotId }: any) => ({ sandboxId: snapshotId }),
            })
            await withCap(1, async () => {
                let stopped = false
                let isWaiting = false
                const waits = E2BSandboxService.acquireSessionSandbox({
                    sessionId: next.id,
                    userId,
                    sleep: shortSleep,
                    isStopped: () => stopped,
                    onWaiting: () => {
                        isWaiting = true
                    },
                }).catch((e: unknown) => e)
                await until(() => isWaiting)
                const result = await E2BSandboxService.acquireSessionSandbox({
                    sessionId: own.id,
                    userId,
                    onWaiting: () => {
                        throw new Error('it has a computer')
                    },
                })
                expect(result.sandboxId).toBe(own.vmId as string)
                stopped = true
                expect((await waits) as Error).toBeInstanceOf(SandboxWaitStoppedError)
                // a stopped run left the line
                const redis = new Redis(process.env.REDIS_URL!)
                expect(await redis.zscore('computer_line:account', next.id)).toBeNull()
                await redis.quit()
            })
        })

        it('Resume does not take the computer that a run waits for', async () => {
            await clearSessions()
            const redis = new Redis(process.env.REDIS_URL!)
            const line = createPlaceInLine({
                redis,
                userId: 'someone-else',
                sessionId: `waits-${stamp}`,
                since: Date.now() - 1000,
            })
            await line.stand('account')
            const paused = await prisma.session.create({
                data: { userId, title: 'line-wake', vmId: 'vm-x', sandboxStatus: 'PAUSED' },
            })
            const result = await E2BSandboxService.wakeSandbox({ sessionId: paused.id, userId })
            await line.leave()
            await redis.quit()
            expect(result).toEqual({ status: 'FAILED' })
            expect(await sandboxOf(paused.id)).toBe('PAUSED')
        })

        it('a too fast answer is tried again: nothing is paused, no admin gets a note', async () => {
            await clearSessions()
            const idle = await createRunning(new Date('2000-01-03T00:00:00Z'), 'fast-idle')
            const admins = process.env.ADMIN_EMAILS
            process.env.ADMIN_EMAILS = `sandbox-limits-${stamp}@example.com`
            const redis = new Redis(process.env.REDIS_URL!)
            await redis.del('e2b:account-full')
            let calls = 0
            let answers = 2
            E2BSandboxService.setMockClient({
                create: async () => {
                    calls += 1
                    if (calls <= answers) throw e2bRefusal('Rate limit exceeded')
                    return { sandboxId: `vm-fast-${calls}` }
                },
            })
            try {
                const quick = await newSession('fast-1')
                let waited = 0
                const acquire = (sessionId: string) =>
                    E2BSandboxService.acquireSessionSandbox({
                        sessionId,
                        userId,
                        sleep: shortSleep,
                        onWaiting: () => {
                            waited += 1
                        },
                    })
                await acquire(quick.id)
                expect([calls, waited]).toEqual([3, 0])

                // it stays too fast past the quick tries: the run waits, with the same rules
                calls = 0
                answers = 7
                const slow = await newSession('fast-2')
                await acquire(slow.id)
                expect([calls, waited]).toEqual([8, 1])

                expect(await sandboxOf(idle.id)).toBe('RUNNING')
                expect(await redis.exists('e2b:account-full')).toBe(0)
                expect(await prisma.notification.count({ where: { userId } })).toBe(0)
            } finally {
                if (admins === undefined) delete process.env.ADMIN_EMAILS
                else process.env.ADMIN_EMAILS = admins
                await redis.quit()
                E2BSandboxService.resetMockClient()
            }
        })

        it('a shutdown ends the wait and keeps the time it began', async () => {
            await clearSessions()
            for (let i = 0; i < LIMIT; i++) {
                await createRunning(minutesAgo(3), `handed-${i}`, 'RUNNING')
            }
            const next = await newSession('handed-on')
            const since = Date.now() - 5000
            let handedOn = false
            const error = await E2BSandboxService.acquireSessionSandbox({
                sessionId: next.id,
                userId,
                waitingSince: since,
                isHandedOn: () => handedOn,
                sleep: async () => {
                    handedOn = true
                },
            }).catch((e: unknown) => e)
            expect(error).toBeInstanceOf(SandboxWaitHandedOnError)
            expect((error as SandboxWaitHandedOnError).since).toBe(since)
            expect(await sandboxOf(next.id)).toBeNull()
        })
    })

    it('saves when the sandbox started: at a new sandbox and at a resume, not at a reuse', async () => {
        await clearSessions()
        const session = await prisma.session.create({
            data: { userId, title: 'started-at', createdAt: new Date('2026-11-01T08:00:00Z') },
        })
        const startedAt = async () =>
            (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).sandboxStartedAt
        E2BSandboxService.setMockClient({
            create: async () => ({ sandboxId: `vm-started-${stamp}` }),
            resume: async ({ snapshotId }: any) => ({ sandboxId: snapshotId }),
        })
        expect(await startedAt()).toBe(null)

        const before = Date.now()
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        const first = await startedAt()
        expect(first!.getTime()).toBeGreaterThanOrEqual(before)

        // the next prompt uses the sandbox that runs: the same start
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        expect(await startedAt()).toEqual(first)

        // paused and resumed: a new start
        await prisma.session.update({
            where: { id: session.id },
            data: { sandboxStatus: 'PAUSED', vmStatus: 'STOPPED' },
        })
        await new Promise((resolve) => setTimeout(resolve, 5))
        await E2BSandboxService.acquireSessionSandbox({ sessionId: session.id, userId })
        expect((await startedAt())!.getTime()).toBeGreaterThan(first!.getTime())
        E2BSandboxService.resetMockClient()
    })

    it('pauses the least recently used sandbox even when another worker started it', async () => {
        await clearSessions()
        const oldest = await createRunning(minutesAgo(15), 'other-worker')
        for (let i = 0; i < LIMIT - 1; i++) {
            await createRunning(minutesAgo(i), `mine-${i}`)
        }
        const next = await prisma.session.create({ data: { userId, title: 'new' } })
        const pausedById: string[] = []
        E2BSandboxService.setMockClient({
            pauseById: async (sandboxId: string) => {
                pausedById.push(sandboxId)
            },
            create: async () => ({ sandboxId: `vm-new-${stamp}` }),
        })

        await E2BSandboxService.acquireSessionSandbox({ sessionId: next.id, userId })

        expect(pausedById).toEqual([oldest.vmId as string])
        expect(await runningCount()).toBe(LIMIT)
        E2BSandboxService.resetMockClient()
    })
})

describe('maxRunningSandboxesPerUser', () => {
    it('reads MAX_CONCURRENT_SESSIONS_PER_USER and falls back to 3', () => {
        const before = process.env.MAX_CONCURRENT_SESSIONS_PER_USER
        try {
            process.env.MAX_CONCURRENT_SESSIONS_PER_USER = '7'
            expect(maxRunningSandboxesPerUser()).toBe(7)
            process.env.MAX_CONCURRENT_SESSIONS_PER_USER = ''
            expect(maxRunningSandboxesPerUser()).toBe(3)
            process.env.MAX_CONCURRENT_SESSIONS_PER_USER = 'abc'
            expect(maxRunningSandboxesPerUser()).toBe(3)
        } finally {
            if (before === undefined) delete process.env.MAX_CONCURRENT_SESSIONS_PER_USER
            else process.env.MAX_CONCURRENT_SESSIONS_PER_USER = before
        }
    })
})
