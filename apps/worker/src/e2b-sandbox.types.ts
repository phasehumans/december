import type { JobAttachment } from './attachments'
import type { BillingSource } from './llm-source'
import type { RunSteering } from './run-steering'
import type { RunStop } from './run-stop'
import type { LLMProvider } from '@december/providers'
import type { SessionEffort } from '@december/shared'

export interface ProvisionSandboxInput {
    sessionId: string
    userId?: string
    apiKey?: string
    template?: string
    timeoutMs?: number
    backoffDelays?: number[]
    secrets?: Array<{ key: string; value: string }>
    envs?: Record<string, string>
    gitToken?: string
    /** a start of the Computer tab (AS2-B): a failure is not a run failure */
    withoutRun?: boolean
    /**
     * a move to a new computer (computer-move.ts): the old computer's files come back, so
     * the chat gets no "new sandbox" row and the agent no note
     */
    keepsWork?: boolean
    /** true once the user stopped the run: the setup commands end */
    isStopped?: () => boolean
    /** the stop of the run: a clone in flight ends with its computer (#670) */
    stopSignal?: AbortSignal
    /** E2B gave the computer: the run no longer waits for one */
    onComputer?: () => void
}

export interface ProvisionSandboxResult {
    sandboxId: string
    isMock: boolean
    /**
     * set when this sandbox replaced another one of the session: what the agent of the run
     * that follows must know (the old files are gone, which branch came back)
     */
    sandboxNote?: string
}

export interface ExecuteSandboxCommandInput {
    sandboxId: string
    /** the session of the run: a handle this worker lost is connected again by it (K4) */
    sessionId?: string
    command: string
    /** the secrets of the run, for a handle that was connected again and has none saved */
    envs?: Record<string, string>
    /** shown in the log in place of a long command the worker wrote itself */
    label?: string
    cwd?: string
    timeoutMs?: number
    onData?: (chunk: string) => void
    /** the stop signal of the run (#637): when it aborts, the command is killed */
    signal?: AbortSignal
}

export interface ExecuteSandboxCommandResult {
    exitCode: number
    output: string
}

export interface RunAgentSessionInput {
    sessionId: string
    userId?: string
    userRules?: string
    sandboxId?: string
    prompt: string
    workspaceDir?: string
    token?: string
    apiHostUrl?: string
    secrets?: Array<{ key: string; value: string }>
    envs?: Record<string, string>
    /** the model of the run: a wallet model on December credits, the key's model on own key */
    model: string
    /**
     * the model client: the user's own key, or December's Anthropic key on credits. A real
     * run without one fails; only tests and mock sandboxes run without it
     */
    llm?: LLMProvider
    /** what pays for the run (CREDITS or OWN_KEY), so errors name the right source */
    billingSource?: BillingSource
    /** the reasoning level the user picked (low to max); a run without one runs at medium */
    effort?: SessionEffort
    /** write a plan and wait for approval before changing files (#632) */
    planFirst?: boolean
    /** the saved user message of this turn: history stops before it, /rewind snapshots it */
    userMessageSequence?: number
    /** saved skills the user picked with /name for this message (#632) */
    skills?: string[]
    /** saved mcp servers turned off for this session (#632) */
    disabledMcps?: string[]
    /** installed plugins turned off for this session (connections page) */
    disabledPlugins?: string[]
    /** the files sent with this message (#634): copied into the sandbox before the turn */
    attachments?: JobAttachment[]
    /**
     * the free plan run (review SgKC2kAqZKfZZg95nYvCFi): read only, a short run, no
     * connections; `exceeded` is true once the cap stopped a call (G4, G5)
     */
    freePlan?: { exceeded: () => boolean }
    /** the stop watch of this run (#637): a stop aborts the agent and ends the run */
    stop?: RunStop
    /** the messages sent while this run works (#637): the agent reads them at its next turn */
    steering?: RunSteering
    /** the sandbox of this run replaced another one: the words the agent reads first */
    sandboxNote?: string
    /**
     * aborted when the worker shuts down and hands this run to another worker (ST5-B): the
     * agent stops, and a continue run is queued
     */
    handOffSignal?: AbortSignal
}

export interface DestroySandboxInput {
    sandboxId: string
}

export interface EmitSessionEventInput {
    sessionId: string
    event: Record<string, any>
}

export interface EmitRunFailureInput {
    sessionId: string
    /** the AgentError event of the failure */
    error: Record<string, any>
}

export interface PauseSandboxInput {
    sessionId: string
    sandboxId?: string
}

/** a sandbox that is about to be stopped: its work is saved first */
export interface OpenSandboxForBackupInput {
    sessionId: string
    sandboxId: string
}

export interface SandboxStillThereInput {
    sandboxId: string | null | undefined
}

export interface ResumeSandboxInput {
    sessionId: string
    snapshotId?: string
    // used when the sandbox cannot be resumed and a new one is provisioned
    userId?: string
    secrets?: Array<{ key: string; value: string }>
    isStopped?: () => boolean
    stopSignal?: AbortSignal
    onComputer?: () => void
}

export interface AcquireSessionSandboxInput {
    sessionId: string
    userId?: string
    secrets?: Array<{ key: string; value: string }>
    /** true once the user stopped the run: a wait for a free computer ends */
    isStopped?: () => boolean
    /** the same stop as a signal: it ends the clone of a new computer */
    stopSignal?: AbortSignal
    /** the run begins to wait for a free computer: called once, with the time it began */
    onWaiting?: (since: number) => void
    /** when the run began to wait on another worker, so it keeps its place */
    waitingSince?: number
    /** true once this worker shuts down: the wait ends, and goes on on another worker */
    isHandedOn?: () => boolean
    /** tests: the clock and the wait between tries for a free computer */
    now?: () => number
    sleep?: (ms: number, isStopped: () => boolean) => Promise<void>
}

/** the Resume button: wakes a paused sandbox without a prompt */
export interface WakeSandboxInput {
    sessionId: string
    userId?: string
    secrets?: Array<{ key: string; value: string }>
}

export type WakeSandboxResult = {
    /** FAILED: the sandbox is still on E2B but did not wake now (it stays paused) */
    status: 'RUNNING' | 'GONE' | 'SKIPPED' | 'FAILED'
    sandboxId?: string
}

export interface ExtendSandboxTimeoutInput {
    sessionId: string
    sandboxId?: string
}

export interface KeepSandboxAliveInput {
    sessionId: string
}

export interface HandleDisconnectInput {
    sessionId: string
    gracePeriodMs?: number
}

export interface EphemeralTaskInput {
    sessionId?: string
    taskType: 'security_audit' | 'one_click_fix'
    repoUrl?: string
    gitToken?: string
    taskRunner?: (sandbox: any) => Promise<any>
}

export interface EphemeralTaskResult {
    success: boolean
    data?: any
    error?: string
}
