import { enqueueJob, publishEvent } from '@december/shared/queue'

import { AppError } from '../../shared/appError'
import { secretsService } from '../secrets/secrets.service'
import { usageService } from '../usage/usage.service'

import { machineRepository } from './machine.repository'
import {
    AGENT_WORKING_MESSAGE,
    PAUSE_FAILED_MESSAGE,
    SEARCH_HAS_NO_COMPUTER,
    START_FAILED_MESSAGE,
    WORKING_VM_STATUSES,
    hasSandboxSlot,
    maxRunningSandboxes,
    noCreditsRefusal,
    refuse,
    runsOnOwnKey,
    sandboxLimitRefusal,
} from './machine.utils'

import type {
    AssertCanRunMachine,
    MachineSessionRef,
    PauseMachineResult,
    PublishSandboxStatus,
    QueueMachineStart,
    QueueResume,
    StartMachineResult,
} from './machine.types'

/**
 * AS4-A: a computer starts or wakes only when the user can run it. On December credits the
 * balance must cover a run (the check a prompt makes: 1 cent); the user's own key pays for
 * its own runs. At the limit of running computers there must be an idle one to pause.
 */
const assertCanRunMachine = async (data: AssertCanRunMachine): Promise<void> => {
    const { userId, sessionId, config } = data
    if (!runsOnOwnKey(config)) {
        const hasBalance = await usageService.hasMinimumBalance({ userId, minBalanceInCents: 1 })
        if (!hasBalance) refuse(noCreditsRefusal())
    }
    const maxRunning = maxRunningSandboxes()
    const others = await machineRepository.findOtherLiveSandboxes(userId, sessionId)
    if (!hasSandboxSlot({ others, maxRunning })) refuse(sandboxLimitRefusal(maxRunning))
}

/** the computer events go to every open tab of the session (relayed as `agent_event`) */
const publishSandboxStatus = async (data: PublishSandboxStatus) => {
    const { sessionId, sandboxStatus } = data
    await publishEvent(`session_events:${sessionId}`, {
        type: 'SandboxStatus',
        sandboxStatus,
    }).catch((error: unknown) => {
        // the tab reads the session again every 3 s while it starts
        console.warn('[machine] could not publish the status:', error)
    })
}

/**
 * Queues the worker's start (a new sandbox, or a wake) or resume of a computer the tab
 * asked for. The session is STARTING already (markStarting): a job that cannot be queued
 * puts the status back.
 */
const queueMachineStart = async (data: QueueMachineStart): Promise<void> => {
    const { userId, sessionId, action, sandboxId, previousStatus } = data

    let secrets: Array<{ key: string; value: string }> = []
    try {
        secrets = await secretsService.getAllDecryptedSecrets({ userId, sessionId })
    } catch (error) {
        // the computer still starts; a woken one keeps the secrets file of its last run
        console.warn('[machine] could not read the secrets for a start', error)
    }

    await machineRepository.markStartQueued(sessionId)
    try {
        await enqueueJob('sandbox_control', {
            taskType: 'sandbox_control',
            action,
            sessionId,
            userId,
            sandboxId,
            previousStatus,
            secrets,
        })
    } catch (error) {
        console.error(`[machine] could not queue the ${action}:`, error)
        await machineRepository.restoreStatus({ sessionId, sandboxStatus: previousStatus })
        await machineRepository.forgetStartQueued(sessionId)
        throw new AppError(
            action === 'resume' ? 'could not resume the computer. try again' : START_FAILED_MESSAGE,
            503
        )
    }
    await publishSandboxStatus({ sessionId, sandboxStatus: 'STARTING' })
}

/**
 * The Resume button and the Computer tab's wake (AS1-B): a paused computer, checked by
 * the session's resume, is marked STARTING and its wake queued, once for two clicks.
 */
const queueResume = async (data: QueueResume): Promise<void> => {
    const { userId, sessionId, sandboxId } = data
    if (!(await machineRepository.markStarting({ sessionId }))) return
    await queueMachineStart({
        userId,
        sessionId,
        action: 'resume',
        sandboxId,
        previousStatus: 'PAUSED',
    })
}

/**
 * Start computer (AS2-B, G3, G6): a computer for a session without a prompt. A session
 * with no machine, or whose machine stopped, gets a new sandbox made the way a prompt
 * makes one (the template, the clone, the secrets); a paused one wakes.
 */
const startMachine = async (data: MachineSessionRef): Promise<StartMachineResult> => {
    const { userId, sessionId } = data
    const session = await machineRepository.findMachineSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    if (session.type === 'SEARCH') throw new AppError(SEARCH_HAS_NO_COMPUTER, 409)
    if (session.sandboxStatus === 'RUNNING') return { sessionId, sandboxStatus: 'RUNNING' }
    if (session.sandboxStatus === 'STARTING') return { sessionId, sandboxStatus: 'STARTING' }

    await assertCanRunMachine({ userId, sessionId, config: session.settings?.config ?? null })

    // two clicks: only the call that made it STARTING queues the start
    if (!(await machineRepository.markStarting({ sessionId }))) {
        return { sessionId, sandboxStatus: 'STARTING' }
    }
    await queueMachineStart({
        userId,
        sessionId,
        action: 'start',
        sandboxId: session.vmId,
        previousStatus: session.sandboxStatus,
    })
    return { sessionId, sandboxStatus: 'STARTING' }
}

/**
 * Cancel on "Waking your computer" (AS1-B): a start or resume the tab asked for is
 * stopped, or its computer paused as soon as it is up. An idle running computer is
 * paused. A computer December works in, or starts for a prompt, is left alone.
 */
const pauseMachine = async (data: MachineSessionRef): Promise<PauseMachineResult> => {
    const { userId, sessionId } = data
    const session = await machineRepository.findMachineSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    if (session.sandboxStatus === 'STARTING') {
        if (!(await machineRepository.isStartQueued(sessionId))) {
            throw new AppError(AGENT_WORKING_MESSAGE, 409)
        }
        await machineRepository.requestCancel(sessionId)
        return { sessionId, cancelled: true }
    }

    if (session.sandboxStatus !== 'RUNNING' || !session.vmId) {
        return { sessionId, cancelled: false }
    }
    if (WORKING_VM_STATUSES.has(session.vmStatus)) throw new AppError(AGENT_WORKING_MESSAGE, 409)
    try {
        await enqueueJob('sandbox_control', {
            taskType: 'sandbox_control',
            action: 'pause',
            sessionId,
            sandboxId: session.vmId,
        })
    } catch (error) {
        console.error('[machine] could not queue the pause:', error)
        throw new AppError(PAUSE_FAILED_MESSAGE, 503)
    }
    return { sessionId, cancelled: true }
}

export const machineService = {
    assertCanRunMachine,
    queueMachineStart,
    queueResume,
    startMachine,
    pauseMachine,
}
