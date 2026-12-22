import type { MachineRefusalCode } from '@december/shared'
import type { GitProviderName } from '@december/shared/git'

/** the session's computer, started, woken or paused from the Computer tab (AS1-B, AS2-B) */

export type MachineSessionRef = {
    userId: string
    sessionId: string
}

export type SandboxStatusValue = 'STARTING' | 'RUNNING' | 'PAUSED' | 'STOPPED'

/** the fields of a session the machine routes read */
export type MachineSession = {
    id: string
    type: string
    vmId: string | null
    vmStatus: string
    sandboxStatus: SandboxStatusValue | null
    settings: { config: unknown } | null
}

/** another session of the user whose computer starts or runs */
export type LiveSandbox = {
    sandboxStatus: SandboxStatusValue | null
    vmStatus: string
}

export type CheckSandboxSlot = {
    others: LiveSandbox[]
    maxRunning: number
}

export type AssertCanRunMachine = MachineSessionRef & {
    /** the saved run config of the session: a provider in it means the user's own key */
    config: unknown
}

export type AssertSandboxSlot = {
    userId: string
    /** the session that starts; none for a computer that has no session yet */
    sessionId?: string
}

/** a computer made ready for a prompt that is typed */
export type WarmMachine = {
    userId: string
    repoUrl: string
    provider: GitProviderName
    branch?: string
    billingSource?: 'CREDITS' | 'OWN_KEY'
    keyProvider?: string
}

export type WarmMachineResult = {
    queued: boolean
}

export type MachineRefusal = {
    code: MachineRefusalCode
    message: string
    status: number
}

/** marks the session STARTING; the count says whether this call made the change */
export type MarkMachineStarting = {
    sessionId: string
}

export type RestoreMachineStatus = {
    sessionId: string
    sandboxStatus: SandboxStatusValue | null
}

/** queues the worker's start or resume of a computer the tab asked for */
export type QueueMachineStart = MachineSessionRef & {
    action: 'start' | 'resume'
    sandboxId: string | null
    previousStatus: SandboxStatusValue | null
}

export type QueueResume = MachineSessionRef & {
    sandboxId: string
}

export type PublishSandboxStatus = {
    sessionId: string
    sandboxStatus: SandboxStatusValue
}

export type StartMachineResult = {
    sessionId: string
    sandboxStatus: 'STARTING' | 'RUNNING'
}

export type PauseMachineResult = {
    sessionId: string
    cancelled: boolean
}
