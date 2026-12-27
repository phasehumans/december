import { prisma } from '@december/database'
import {
    DEFAULT_MAX_RUNNING_COMPUTERS,
    IDLE_STOP_MINUTES,
    STALE_SANDBOX_START_MS,
    toIdleStopMinutes,
} from '@december/shared'

import { envInt } from './env-number'
import { isRunClosing, noRunClosingWhere, RUN_CLOSING_SELECT } from './run-closing'
import { SandboxBusyError } from './sandbox-busy'

// #624 part 4: running sandboxes are counted per user in the database (Session.sandboxStatus),
// so the limit holds with any number of workers. paused sandboxes do not count. the limit is
// MAX_CONCURRENT_SESSIONS_PER_USER, the same env key the server checks when a session starts
export const maxRunningSandboxesPerUser = (): number =>
    envInt('MAX_CONCURRENT_SESSIONS_PER_USER', DEFAULT_MAX_RUNNING_COMPUTERS)
// the idle time of a user who did not choose one (User.idleStopMinutes, #637)
export const SANDBOX_IDLE_PAUSE_MS =
    toIdleStopMinutes(process.env.SANDBOX_IDLE_STOP_MINUTES) * 60 * 1000
// E2B pauses a sandbox this long after its timeout was last set (create, resume, extend):
// E2B_SANDBOX_TIMEOUT_MINUTES, 30 when empty
export const E2B_SANDBOX_TIMEOUT_MS = envInt('E2B_SANDBOX_TIMEOUT_MINUTES', 30) * 60 * 1000
// a sandbox that must stay up past the E2B timeout gets it pushed forward from this idle
// time on: half of the timeout, so a few missed sweeps do no harm
const EXTEND_IDLE_FROM_MS = E2B_SANDBOX_TIMEOUT_MS / 2
// a sandbox with activity in this window is in use
const ACTIVE_WINDOW_MS = 2 * 60 * 1000

// an agent run with no event for this long is treated as gone, so its sandbox can be paused
const STALE_AGENT_RUN_MS = 60 * 60 * 1000
// one activity write per session per interval is enough for a 10 minute idle window
const TOUCH_THROTTLE_MS = 30 * 1000
const lastTouchedAt = new Map<string, number>()

const AGENT_WORKING: Array<'PROVISIONING' | 'RUNNING'> = ['PROVISIONING', 'RUNNING']

export type SandboxToPause = { sessionId: string; vmId: string | null }

// L1: the computers that may run at once on the whole E2B account (E2B_MAX_RUNNING, the cap of
// the E2B plan). 0 or empty: no count here, and only a refusal from E2B says the account is full
export const maxRunningOnAccount = (): number => envInt('E2B_MAX_RUNNING', 0)
// L1-B: a run waits this long for a free computer, trying again every BUSY_RETRY_MS
export const BUSY_WAIT_MS = envInt('E2B_BUSY_WAIT_SECONDS', 600) * 1000
export const BUSY_RETRY_MS = 15 * 1000
// a run that is not the first in line looks at the line this often
export const LINE_LOOK_MS = 3 * 1000

const IDLE_OTHERS_WHERE = (now: number, excludeIds: string[]) => ({
    id: { notIn: excludeIds },
    sandboxStatus: 'RUNNING' as const,
    vmStatus: { notIn: AGENT_WORKING },
    vmLastActivityAt: { lt: new Date(now - ACTIVE_WINDOW_MS) },
    // a stopped run that still pushes its work (#670)
    ...noRunClosingWhere(now),
})

/**
 * L1-C: marks up to `count` computers of any user PAUSED (running, agent idle, no activity
 * for 2 minutes, oldest first) and returns them: the caller pauses them in E2B, so a new
 * computer fits on the account
 */
export const takeIdleComputers = async (data: {
    count: number
    excludeSessionId: string
}): Promise<SandboxToPause[]> => {
    const { count, excludeSessionId } = data
    if (count <= 0) return []
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sandbox-slot:account'))`
        const rows = await tx.session.findMany({
            where: IDLE_OTHERS_WHERE(Date.now(), [excludeSessionId]),
            select: { id: true, vmId: true },
            orderBy: [{ vmLastActivityAt: 'asc' }],
            take: count,
        })
        if (rows.length > 0) {
            await tx.session.updateMany({
                where: { id: { in: rows.map((row) => row.id) }, sandboxStatus: 'RUNNING' },
                data: { sandboxStatus: 'PAUSED' },
            })
        }
        return rows.map((row) => ({ sessionId: row.id, vmId: row.vmId }))
    })
}

/**
 * A start that waits for a free computer gives its claim back, so it is not counted while
 * it waits: the sandbox status goes back to what it was
 */
export const releaseSandboxSlot = async (data: {
    sessionId: string
    sandboxStatus: 'RUNNING' | 'PAUSED' | 'STOPPED' | 'STARTING' | null
}): Promise<void> => {
    const { sessionId, sandboxStatus } = data
    await prisma.session
        .updateMany({
            where: { id: sessionId, sandboxStatus: 'STARTING' },
            data: { sandboxStatus: sandboxStatus === 'STARTING' ? null : sandboxStatus },
        })
        .catch((err: any) => {
            console.warn('[SandboxLimits] could not give back the slot:', err?.message || err)
        })
}

type ReserveSandboxSlotInput = {
    userId: string
    sessionId: string
    maxRunning?: number
    // the cap of the whole E2B account (L1), E2B_MAX_RUNNING by default; 0: no cap
    maxOnAccount?: number
    /** the computer starts or wakes with no prompt: the agent status (vmStatus) stays */
    withoutRun?: boolean
    /** a run of this user waited longer for one of the user's computers (computer-line.ts) */
    behindUser?: boolean
    /** a run waited longer for a computer of the account */
    behindAccount?: boolean
}

/**
 * Claim a running slot for this session's sandbox. When the user already has the
 * maximum running, the least recently used ones with an idle agent are marked PAUSED here (so
 * another worker does not count them) and returned: the caller pauses them in E2B. A sandbox
 * whose agent works is never paused: when too few are idle it throws SandboxBusyError with
 * scope `user` and claims nothing. With an account cap (L1) and the account full, the idle
 * computers of other users go too (L1-C); when none is idle it throws SandboxBusyError and
 * claims nothing. A run that waited longer goes first: the start then throws as if no
 * computer is free. A session whose own sandbox already runs takes no new place, so none of
 * this holds it up.
 */
export const reserveSandboxSlot = async (
    data: ReserveSandboxSlotInput
): Promise<{ toPause: SandboxToPause[] }> => {
    const {
        userId,
        sessionId,
        maxRunning = maxRunningSandboxesPerUser(),
        maxOnAccount = maxRunningOnAccount(),
        withoutRun = false,
        behindUser = false,
        behindAccount = false,
    } = data

    return prisma.$transaction(async (tx) => {
        // the account cap counts every user: one start at a time across workers
        if (maxOnAccount > 0) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sandbox-slot:account'))`
        }
        // serializes reservations for one user across workers until the transaction ends
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sandbox-slot:${userId}`}))`

        const live = await tx.session.findMany({
            where: {
                userId,
                id: { not: sessionId },
                OR: [
                    { sandboxStatus: 'RUNNING' },
                    {
                        sandboxStatus: 'STARTING',
                        updatedAt: { gt: new Date(Date.now() - STALE_SANDBOX_START_MS) },
                    },
                ],
            },
            select: {
                id: true,
                vmId: true,
                vmStatus: true,
                sandboxStatus: true,
                ...RUN_CLOSING_SELECT,
            },
            orderBy: [{ vmLastActivityAt: { sort: 'asc', nulls: 'first' } }, { updatedAt: 'asc' }],
        })

        const overBy = live.length - maxRunning + 1
        // a sandbox that is still starting, or whose agent works, is not paused. nor is one
        // whose stopped run still pushes its work (#670)
        const idle = live.filter(
            (s) =>
                s.sandboxStatus === 'RUNNING' &&
                !AGENT_WORKING.includes(s.vmStatus as 'RUNNING') &&
                !isRunClosing(s)
        )
        const victims = overBy > 0 ? idle.slice(0, overBy) : []

        // the server marked the run as starting when it took the prompt (R3). a run that
        // follows another one keeps Running (R4): the sandbox start does not set it back
        const current = await tx.session.findUnique({
            where: { id: sessionId },
            select: { vmStatus: true, sandboxStatus: true },
        })
        // a session whose own sandbox runs takes no new place, so it does not wait for one
        const takesPlace = current?.sandboxStatus !== 'RUNNING'
        if (takesPlace && (behindUser || overBy > victims.length)) {
            throw new SandboxBusyError('every computer of the user is in use', true, 'user')
        }
        // a computer of the user that pauses for this one takes nothing from the account
        if (takesPlace && behindAccount && victims.length === 0) {
            throw new SandboxBusyError('a run that waited longer goes first', true)
        }

        if (takesPlace && maxOnAccount > 0) {
            const onAccount = await tx.session.count({
                where: {
                    id: { not: sessionId },
                    OR: [
                        { sandboxStatus: 'RUNNING' },
                        {
                            sandboxStatus: 'STARTING',
                            updatedAt: { gt: new Date(Date.now() - STALE_SANDBOX_START_MS) },
                        },
                    ],
                },
            })
            const need = onAccount - victims.length - maxOnAccount + 1
            if (need > 0) {
                const others = await tx.session.findMany({
                    where: IDLE_OTHERS_WHERE(Date.now(), [
                        sessionId,
                        ...victims.map((victim) => victim.id),
                    ]),
                    select: {
                        id: true,
                        vmId: true,
                        vmStatus: true,
                        sandboxStatus: true,
                        ...RUN_CLOSING_SELECT,
                    },
                    orderBy: [{ vmLastActivityAt: 'asc' }],
                    take: need,
                })
                if (others.length < need) throw new SandboxBusyError(undefined, true)
                victims.push(...others)
            }
        }

        if (victims.length > 0) {
            await tx.session.updateMany({
                where: { id: { in: victims.map((v) => v.id) }, sandboxStatus: 'RUNNING' },
                data: { sandboxStatus: 'PAUSED' },
            })
        }

        await tx.session.update({
            where: { id: sessionId },
            data: {
                ...(withoutRun || current?.vmStatus === 'RUNNING'
                    ? {}
                    : { vmStatus: 'PROVISIONING' }),
                sandboxStatus: 'STARTING',
                vmLastActivityAt: new Date(),
            },
        })

        return { toPause: victims.map((v) => ({ sessionId: v.id, vmId: v.vmId })) }
    })
}

type TouchSandboxActivityInput = {
    sessionId: string
    // skip the per-process throttle (tests, and callers with their own throttle)
    force?: boolean
}

/** Record an agent step, terminal input or preview request on a running sandbox. */
export const touchSandboxActivity = async (data: TouchSandboxActivityInput): Promise<void> => {
    const { sessionId, force = false } = data
    const now = Date.now()
    const last = lastTouchedAt.get(sessionId) ?? 0
    if (!force && now - last < TOUCH_THROTTLE_MS) return
    lastTouchedAt.set(sessionId, now)

    await prisma.session
        .updateMany({
            where: { id: sessionId, sandboxStatus: { in: ['RUNNING', 'STARTING'] } },
            data: { vmLastActivityAt: new Date(now) },
        })
        .catch((err: any) => {
            // a missed touch only means the idle window starts a little earlier
            console.warn('[SandboxLimits] activity touch failed:', err?.message || err)
        })
}

type PauseAfterIdleInput = {
    // the user's setting (User.idleStopMinutes): 10, 30 or 60
    idleStopMinutes: number
    // the agent is provisioning or running (Session.vmStatus)
    agentWorking: boolean
}

/**
 * How long a sandbox may have no activity before it is paused. A working agent (a long
 * tool call sends no events) is left alone until its run looks abandoned.
 */
export const pauseAfterIdleMs = (data: PauseAfterIdleInput): number => {
    const { idleStopMinutes, agentWorking } = data
    const limitMs = (IDLE_STOP_MINUTES as readonly number[]).includes(idleStopMinutes)
        ? idleStopMinutes * 60 * 1000
        : SANDBOX_IDLE_PAUSE_MS
    return agentWorking ? Math.max(limitMs, STALE_AGENT_RUN_MS) : limitMs
}

export type IdleSandboxAction = 'pause' | 'extend' | 'leave'

type DecideIdleSandboxInput = PauseAfterIdleInput & {
    // time since the last agent step, terminal input or preview request
    idleForMs: number
    // a sandbox with activity in this window is in use. default: 2 minutes
    activeWindowMs?: number
}

/**
 * What the sweeper does with one running sandbox (#637):
 * - pause: no activity for longer than the user's idle time
 * - extend: push the E2B timeout forward. For a sandbox in use (preview requests reach E2B
 *   directly), and for an idle one that must outlive the E2B timeout: a 30 or 60 minute
 *   idle time, or a working agent
 * - leave: nothing. The E2B timeout is still far away
 */
export const decideIdleSandbox = (data: DecideIdleSandboxInput): IdleSandboxAction => {
    const { idleStopMinutes, agentWorking, idleForMs, activeWindowMs = ACTIVE_WINDOW_MS } = data
    if (idleForMs > pauseAfterIdleMs({ idleStopMinutes, agentWorking })) return 'pause'
    if (idleForMs <= activeWindowMs) return 'extend'
    // every pause before this point came from the sweeper; from here on E2B could pause first
    if (idleForMs >= EXTEND_IDLE_FROM_MS) return 'extend'
    return 'leave'
}

type IdleSandboxSweeperOptions = {
    pause: (data: SandboxToPause) => Promise<unknown>
    // pushes the E2B timeout of a sandbox forward (see decideIdleSandbox)
    extend?: (data: SandboxToPause) => Promise<unknown>
    intervalMs?: number
}

/**
 * Pauses (never deletes) sandboxes with no activity for the idle time of their user: 10
 * minutes, or 30 or 60 when the user chose that (#637). Safe with many workers.
 */
export class IdleSandboxSweeper {
    private timer: NodeJS.Timeout | null = null
    private isSweeping = false
    private readonly pause: IdleSandboxSweeperOptions['pause']
    private readonly extend: IdleSandboxSweeperOptions['extend']
    private readonly intervalMs: number

    constructor(options: IdleSandboxSweeperOptions) {
        this.pause = options.pause
        this.extend = options.extend
        this.intervalMs = options.intervalMs ?? 60 * 1000
    }

    start(): void {
        if (this.timer) return
        this.timer = setInterval(() => {
            this.sweep().catch((err) => {
                console.error('[IDLE SANDBOX SWEEPER] sweep failed:', err?.message || err)
            })
        }, this.intervalMs)
    }

    stop(): void {
        if (this.timer) {
            clearInterval(this.timer)
            this.timer = null
        }
    }

    async sweep(): Promise<number> {
        if (this.isSweeping) return 0
        this.isSweeping = true
        let paused = 0

        try {
            const now = Date.now()
            const activeWindowMs = this.intervalMs * 2
            // the shortest idle time: nothing before it is paused or needs a longer timeout
            const idleSince = new Date(now - SANDBOX_IDLE_PAUSE_MS)
            const sessions = await prisma.session.findMany({
                where: {
                    sandboxStatus: 'RUNNING',
                    OR: [
                        { vmLastActivityAt: { gte: new Date(now - activeWindowMs) } },
                        { vmLastActivityAt: { lt: idleSince } },
                        { vmLastActivityAt: null, updatedAt: { lt: idleSince } },
                    ],
                },
                select: {
                    id: true,
                    vmId: true,
                    vmStatus: true,
                    vmLastActivityAt: true,
                    updatedAt: true,
                    ...RUN_CLOSING_SELECT,
                    user: { select: { idleStopMinutes: true } },
                },
                // the longest idle first, so the pauses come before the extends
                orderBy: { vmLastActivityAt: { sort: 'asc', nulls: 'first' } },
                take: 1000,
            })

            for (const session of sessions) {
                const agentWorking =
                    AGENT_WORKING.includes(session.vmStatus as 'RUNNING') || isRunClosing(session)
                const idleStopMinutes = session.user.idleStopMinutes
                const lastActivityAt = session.vmLastActivityAt ?? session.updatedAt
                const action = decideIdleSandbox({
                    idleStopMinutes,
                    agentWorking,
                    idleForMs: now - lastActivityAt.getTime(),
                    activeWindowMs,
                })

                if (action === 'extend') {
                    if (!this.extend || !session.vmId) continue
                    await this.extend({ sessionId: session.id, vmId: session.vmId }).catch(
                        (err) => {
                            console.warn(
                                `[IDLE SANDBOX SWEEPER] could not extend sandbox for session ${session.id}:`,
                                err?.message || err
                            )
                        }
                    )
                    continue
                }
                if (action !== 'pause') continue

                // claim it: a touch, a new run or another worker in between makes this match nothing
                const cutoff = new Date(now - pauseAfterIdleMs({ idleStopMinutes, agentWorking }))
                const claimed = await prisma.session.updateMany({
                    where: {
                        id: session.id,
                        sandboxStatus: 'RUNNING',
                        vmStatus: session.vmStatus,
                        OR: [
                            { vmLastActivityAt: { lt: cutoff } },
                            { vmLastActivityAt: null, updatedAt: { lt: cutoff } },
                        ],
                    },
                    data: { sandboxStatus: 'PAUSED' },
                })
                if (claimed.count === 0) continue

                if (agentWorking) {
                    // an abandoned run: stop showing it as running
                    await prisma.session.updateMany({
                        where: { id: session.id, vmStatus: { in: AGENT_WORKING } },
                        data: { vmStatus: 'STOPPED', status: 'PARKED' },
                    })
                }

                await this.pause({ sessionId: session.id, vmId: session.vmId }).catch((err) => {
                    console.error(
                        `[IDLE SANDBOX SWEEPER] could not pause sandbox for session ${session.id}:`,
                        err?.message || err
                    )
                })
                paused++
            }
        } finally {
            this.isSweeping = false
        }

        return paused
    }
}
