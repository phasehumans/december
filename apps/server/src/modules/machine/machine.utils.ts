import { DEFAULT_MAX_RUNNING_COMPUTERS } from '@december/shared'
import { getGitProvider } from '@december/shared/git'

import { env } from '../../env'
import { AppError } from '../../shared/appError'

import type { CheckSandboxSlot, MachineRefusal, WarmMachine } from './machine.types'

/** an agent is working in the session (Session.vmStatus) */
export const WORKING_VM_STATUSES = new Set(['PROVISIONING', 'RUNNING'])

/** one computer is made ready for a user, repository and branch in this time */
export const WARM_TTL_SECONDS = 4 * 60

/** git hosts compare repository names without case, branches with it */
export const machineWarmKey = (data: WarmMachine): string => {
    const { userId, repoUrl, provider, branch } = data
    const path = getGitProvider(provider).parseRepoUrl(repoUrl)?.path ?? repoUrl
    return `machine_warm:${userId}:${provider}:${path.toLowerCase()}:${branch ?? ''}`
}

export const SEARCH_HAS_NO_COMPUTER = 'A search session has no computer.'
export const START_FAILED_MESSAGE = 'Could not start the computer. Try again.'
export const PAUSE_FAILED_MESSAGE = 'Could not pause the computer. Try again.'
export const AGENT_WORKING_MESSAGE =
    'December is working on this computer. Stop the session to pause it.'

export const noCreditsRefusal = (): MachineRefusal => ({
    code: 'no_credits',
    status: 402,
    message: 'You are out of credits. Add credits to start the computer.',
})

export const sandboxLimitRefusal = (maxRunning: number): MachineRefusal => ({
    code: 'sandbox_limit',
    status: 409,
    message: `${maxRunning} computers are running. Stop another session to start this one.`,
})

/**
 * Whether one more computer can start (AS4-A). At the limit the worker pauses the user's
 * least recently used idle computers first, as a prompt does (sandbox-limits.ts); a start
 * is refused only when there are not enough idle running ones to pause, so a start never
 * pauses a computer December works in.
 */
export const hasSandboxSlot = (data: CheckSandboxSlot): boolean => {
    const { others, maxRunning } = data
    const overBy = others.length - maxRunning + 1
    if (overBy <= 0) return true
    const idle = others.filter(
        (other) => other.sandboxStatus === 'RUNNING' && !WORKING_VM_STATUSES.has(other.vmStatus)
    ).length
    return idle >= overBy
}

/** a session whose saved run config names a provider runs on the user's own key */
export const runsOnOwnKey = (config: unknown): boolean => {
    if (!config || typeof config !== 'object') return false
    const provider = (config as { provider?: unknown }).provider
    return typeof provider === 'string' && provider.length > 0
}

/** a refusal as the AppError the web reads its code from */
export const refuse = (refusal: MachineRefusal): never => {
    throw new AppError(refusal.message, refusal.status, refusal.code)
}

/** the limit of running computers per user, the same env key the worker reads */
export const maxRunningSandboxes = (): number => {
    const value = Number(env.MAX_CONCURRENT_SESSIONS_PER_USER)
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_MAX_RUNNING_COMPUTERS
}
