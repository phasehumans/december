import { prisma } from '@december/database'
import {
    MACHINE_CANCEL_TTL_SECONDS,
    MACHINE_STARTING_TTL_SECONDS,
    STALE_SANDBOX_START_MS,
    machineCancelKey,
    machineStartingKey,
} from '@december/shared'

import { redisClient } from '../../config/redis'
import { AppError } from '../../shared/appError'

import { WARM_TTL_SECONDS } from './machine.utils'

import type {
    LiveSandbox,
    MachineSession,
    MarkMachineStarting,
    RestoreMachineStatus,
} from './machine.types'
import type Redis from 'ioredis'

/** the cancel of a start lives in Redis, where the worker reads it: no Redis, no cancel */
const redis = (): Redis => {
    if (!redisClient || redisClient.status !== 'ready') {
        throw new AppError('The computer cannot be paused right now. Try again.', 503)
    }
    return redisClient
}

const redisReady = () => Boolean(redisClient && redisClient.status === 'ready')

/** the session of this user with its computer fields and run config, or null */
async function findMachineSession(
    sessionId: string,
    userId: string
): Promise<MachineSession | null> {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: {
            id: true,
            type: true,
            vmId: true,
            vmStatus: true,
            sandboxStatus: true,
            settings: { select: { config: true } },
        },
    })
}

/** the user's other sessions whose computer runs, or started a short while ago */
async function findOtherLiveSandboxes(userId: string, sessionId?: string): Promise<LiveSandbox[]> {
    return prisma.session.findMany({
        where: {
            userId,
            ...(sessionId ? { id: { not: sessionId } } : {}),
            OR: [
                { sandboxStatus: 'RUNNING' },
                {
                    sandboxStatus: 'STARTING',
                    updatedAt: { gt: new Date(Date.now() - STALE_SANDBOX_START_MS) },
                },
            ],
        },
        select: { sandboxStatus: true, vmStatus: true },
    })
}

/**
 * STARTING at once, so the tab shows it before the worker takes the job. Only a computer
 * that is not starting or running changes: true for the one call that made the change, so
 * two clicks queue one start.
 */
async function markStarting(data: MarkMachineStarting): Promise<boolean> {
    const { sessionId } = data
    const { count } = await prisma.session.updateMany({
        where: {
            id: sessionId,
            OR: [{ sandboxStatus: null }, { sandboxStatus: { in: ['PAUSED', 'STOPPED'] } }],
        },
        data: { sandboxStatus: 'STARTING' },
    })
    return count > 0
}

/** a start that could not be queued: the status it had before */
async function restoreStatus(data: RestoreMachineStatus): Promise<void> {
    const { sessionId, sandboxStatus } = data
    await prisma.session
        .updateMany({
            where: { id: sessionId, sandboxStatus: 'STARTING' },
            data: { sandboxStatus },
        })
        .catch((error: unknown) => {
            // the worker's stale start check frees it after 15 min
            console.warn('[machine] could not put the status back:', error)
        })
}

/** a new start or resume: an older cancel no longer counts, and the tab may cancel this one */
async function markStartQueued(sessionId: string): Promise<void> {
    if (!redisReady()) return
    await redisClient!
        .multi()
        .del(machineCancelKey(sessionId))
        .set(machineStartingKey(sessionId), '1', 'EX', MACHINE_STARTING_TTL_SECONDS)
        .exec()
        .catch((error: unknown) => {
            // without the mark Cancel answers that December starts the computer
            console.warn('[machine] could not mark the start:', error)
        })
}

/** a start that could not be queued is no start */
async function forgetStartQueued(sessionId: string): Promise<void> {
    if (!redisReady()) return
    await redisClient!.del(machineStartingKey(sessionId)).catch((error: unknown) => {
        console.warn('[machine] could not forget the start:', error)
    })
}

/** true while a start or resume of the tab is queued or under way */
async function isStartQueued(sessionId: string): Promise<boolean> {
    return (await redis().exists(machineStartingKey(sessionId))) === 1
}

/** the worker skips the start, or pauses the computer once it is up */
async function requestCancel(sessionId: string): Promise<void> {
    await redis().set(machineCancelKey(sessionId), '1', 'EX', MACHINE_CANCEL_TTL_SECONDS)
}

/** true for the first warm of this key in the time; false while Redis is away */
async function claimWarm(key: string): Promise<boolean> {
    if (!redisReady()) return false
    return (await redisClient!.set(key, '1', 'EX', WARM_TTL_SECONDS, 'NX')) === 'OK'
}

/** a warm that could not be queued may be asked for again */
async function forgetWarm(key: string): Promise<void> {
    if (!redisReady()) return
    await redisClient!.del(key).catch((error: unknown) => {
        console.warn('[machine] could not forget the warm:', error)
    })
}

export const machineRepository = {
    findMachineSession,
    findOtherLiveSandboxes,
    markStarting,
    restoreStatus,
    markStartQueued,
    forgetStartQueued,
    isStartQueued,
    requestCancel,
    claimWarm,
    forgetWarm,
}
