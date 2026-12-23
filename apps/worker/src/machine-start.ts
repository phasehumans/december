import { machineCancelKey, machineStartingKey } from '@december/shared'

import { isE2bFull } from './sandbox-busy'

import type { ProvisionSandboxResult, WakeSandboxResult } from './e2b-sandbox.types'
import type Redis from 'ioredis'

/**
 * The computer of a session started or woken from the Computer tab, without a prompt
 * (AS1-B, AS2-B): the `start` and `resume` sandbox_control jobs. The server marked the
 * session STARTING and `machine_starting:<id>`; Cancel leaves `machine_start_cancel:<id>`.
 * The sandbox work itself is E2BSandboxService's (passed in, so this file has no E2B).
 */

type Secrets = Array<{ key: string; value: string }>
type SandboxStatusValue = 'STARTING' | 'RUNNING' | 'PAUSED' | 'STOPPED'

export interface MachineStartDeps {
    redis: () => Redis | null
    wake: (data: {
        sessionId: string
        userId?: string
        secrets?: Secrets
    }) => Promise<WakeSandboxResult>
    reserveSlot: (data: {
        userId: string
        sessionId: string
    }) => Promise<{ toPause: Array<{ sessionId: string; vmId: string | null }> }>
    provision: (data: {
        sessionId: string
        userId?: string
        secrets?: Secrets
        withoutRun: true
    }) => Promise<ProvisionSandboxResult>
    pause: (data: { sessionId: string; sandboxId?: string }) => Promise<boolean>
    /** whether the sandbox is still on E2B (paused or running), with the session's files */
    stillThere: (data: { sandboxId: string }) => Promise<boolean>
    /** writes the session's computer fields; never throws */
    saveSession: (data: {
        sessionId: string
        fields: {
            vmId?: string
            vmStatus?: 'STOPPED'
            sandboxStatus: SandboxStatusValue | null
        }
        /** only while the session is still STARTING (a cancel that came first) */
        onlyWhileStarting?: boolean
    }) => Promise<void>
    emit: (data: { sessionId: string; event: Record<string, unknown> }) => Promise<void>
}

export interface MachineStartJob {
    action: 'start' | 'resume'
    sessionId: string
    userId?: string
    /** the session's vmId when the server queued the job */
    sandboxId?: string | null
    /** the sandbox status before the server marked it STARTING */
    previousStatus?: SandboxStatusValue | null
    secrets?: Secrets
}

export type MachineStartOutcome = 'RUNNING' | 'CANCELLED' | 'SKIPPED' | 'GONE' | 'FAILED'

export const START_FAILED_WORDS = 'Could not start the computer. Try again.'
// L1: the E2B account runs as many computers as it may
export const BUSY_WORDS = 'All computers are busy. Try again in a few minutes.'

const STATUSES: readonly string[] = ['STARTING', 'RUNNING', 'PAUSED', 'STOPPED']

/** a status from the job's data, or null */
export const readPreviousStatus = (value: unknown): SandboxStatusValue | null =>
    typeof value === 'string' && STATUSES.includes(value) ? (value as SandboxStatusValue) : null

const redisReady = (redis: Redis | null): redis is Redis =>
    Boolean(redis && redis.status === 'ready')

/** true once when the tab cancelled this start; the mark is removed */
const takeCancel = async (deps: MachineStartDeps, sessionId: string): Promise<boolean> => {
    const redis = deps.redis()
    if (!redisReady(redis)) return false
    try {
        return (await redis.getdel(machineCancelKey(sessionId))) !== null
    } catch (error) {
        console.warn('[MachineStart] could not read the cancel:', (error as Error)?.message)
        return false
    }
}

/** the start is over: Cancel no longer applies */
const clearStarting = async (deps: MachineStartDeps, sessionId: string): Promise<void> => {
    const redis = deps.redis()
    if (!redisReady(redis)) return
    await redis.del(machineStartingKey(sessionId)).catch((error: unknown) => {
        // it runs out after 15 min; Cancel then answers that December starts it
        console.warn('[MachineStart] could not clear the start mark:', (error as Error)?.message)
    })
}

/** back to the status before the start, for a start that never got a computer */
const putBack = async (deps: MachineStartDeps, job: MachineStartJob, error?: string) => {
    const { sessionId } = job
    const previous = readPreviousStatus(job.previousStatus)
    const sandboxStatus = previous === 'STARTING' || previous === 'RUNNING' ? null : previous
    await deps.saveSession({ sessionId, fields: { sandboxStatus }, onlyWhileStarting: true })
    await deps.emit({
        sessionId,
        event: {
            type: 'SandboxStatus',
            sandboxStatus: sandboxStatus ?? 'STOPPED',
            ...(error ? { error } : {}),
        },
    })
}

/** a new sandbox the way a prompt makes one (template, clone, secrets), with no run */
const provisionNew = async (
    deps: MachineStartDeps,
    job: MachineStartJob
): Promise<{ sandboxId: string } | null> => {
    const { sessionId, userId, secrets } = job
    try {
        if (userId) {
            // past the limit of running computers the least recently used idle ones pause first
            const { toPause } = await deps.reserveSlot({ userId, sessionId })
            for (const victim of toPause) {
                await deps.pause({
                    sessionId: victim.sessionId,
                    sandboxId: victim.vmId ?? undefined,
                })
            }
        }
        const { sandboxId } = await deps.provision({ sessionId, userId, secrets, withoutRun: true })
        // the sandbox runs and no agent works in it
        await deps.saveSession({
            sessionId,
            fields: { vmId: sandboxId, vmStatus: 'STOPPED', sandboxStatus: 'RUNNING' },
        })
        await deps.emit({ sessionId, event: { type: 'SandboxStatus', sandboxStatus: 'RUNNING' } })
        return { sandboxId }
    } catch (error) {
        console.error(`[MachineStart] could not start the computer of ${sessionId}:`, error)
        await deps.saveSession({
            sessionId,
            fields: { vmStatus: 'STOPPED', sandboxStatus: 'STOPPED' },
        })
        await deps.emit({
            sessionId,
            event: {
                type: 'SandboxStatus',
                sandboxStatus: 'STOPPED',
                error: isE2bFull(error) ? BUSY_WORDS : START_FAILED_WORDS,
            },
        })
        return null
    }
}

/**
 * Start (a new sandbox, or a wake of a paused one; a paused one that is gone gets a new
 * one) or resume (a wake only, as the Resume button always did). A cancel before the
 * start puts the status back; a cancel during it pauses the computer once it is up.
 */
export const runMachineStart = async (
    job: MachineStartJob,
    deps: MachineStartDeps
): Promise<{ status: MachineStartOutcome; sandboxId?: string }> => {
    const { action, sessionId, userId, sandboxId, secrets } = job
    try {
        if (await takeCancel(deps, sessionId)) {
            await putBack(deps, job)
            return { status: 'CANCELLED' }
        }

        let runningId: string | null = null
        const previous = readPreviousStatus(job.previousStatus)
        const wakes =
            action === 'resume' ||
            (previous === 'PAUSED' && Boolean(sandboxId)) ||
            // marked stopped, but its sandbox is still on E2B: wake it, never a new empty one
            (previous === 'STOPPED' &&
                Boolean(sandboxId) &&
                (await deps.stillThere({ sandboxId: sandboxId as string })))
        if (wakes) {
            const woken = await deps.wake({ sessionId, userId, secrets })
            if (woken.status === 'RUNNING') runningId = woken.sandboxId ?? sandboxId ?? null
            else if (woken.status === 'FAILED') {
                // still on E2B, it did not wake now: it stays paused with its files
                return { status: 'FAILED' }
            } else if (woken.status === 'SKIPPED') {
                await putBack(deps, job)
                return { status: 'SKIPPED' }
            } else if (action === 'resume') {
                // gone: the wake said STOPPED; Start computer makes a new one
                return { status: 'GONE' }
            }
        }

        if (!runningId) {
            const made = await provisionNew(deps, job)
            if (!made) return { status: 'FAILED' }
            runningId = made.sandboxId
        }

        if (await takeCancel(deps, sessionId)) {
            await deps.pause({ sessionId, sandboxId: runningId })
            return { status: 'CANCELLED', sandboxId: runningId }
        }
        return { status: 'RUNNING', sandboxId: runningId }
    } finally {
        await clearStarting(deps, sessionId)
    }
}

const MACHINE_WAIT_MS = 3 * 60 * 1000
const MACHINE_POLL_MS = 1000

/**
 * A prompt that comes while the tab starts the computer waits for that start (at most
 * 3 min), then takes its computer: never a second sandbox for one session.
 */
export const waitForMachineStart = async (data: {
    redis: Redis | null
    sessionId: string
    timeoutMs?: number
    pollMs?: number
}): Promise<boolean> => {
    const { redis, sessionId, timeoutMs = MACHINE_WAIT_MS, pollMs = MACHINE_POLL_MS } = data
    if (!redisReady(redis)) return false
    const deadline = Date.now() + timeoutMs
    let waited = false
    while (Date.now() < deadline) {
        let starting: boolean
        try {
            starting = (await redis.exists(machineStartingKey(sessionId))) === 1
        } catch (error) {
            console.warn('[MachineStart] could not read the start mark:', (error as Error)?.message)
            return waited
        }
        if (!starting) return waited
        waited = true
        await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
    return waited
}
