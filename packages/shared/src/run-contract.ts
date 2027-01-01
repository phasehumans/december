/**
 * The life of a run: what the server and the worker must agree on (#637).
 *
 * `session_run:<sessionId>` is the run mark: the session has a run that is queued or works.
 * Its value is the id of that run (the owner). Whoever queues a run claims the mark first
 * (`claimRunMark`), the job of that run adopts it when it starts and renews it while it
 * works, and only the owner clears it. So two jobs never work on one session.
 *
 * `session_steering:<sessionId>` is the list of messages that wait for the running agent. A
 * stop leaves a mark in it (`stopMark`): the messages before the mark were sent before the
 * stop and go with the stopped run, the messages after it start the next run (#670).
 *
 * `session_interrupts:<sessionId>` is the publish channel of a stop. A publish reaches only
 * a worker that listens, so a stop also leaves `session_stop:<sessionId>` for a short time:
 * the job reads it when it starts, and a run that waits in the queue never starts.
 *
 * Nothing here opens a connection: every function takes the redis client.
 */

export const RUN_MARK_PREFIX = 'session_run:'
export const STEERING_LIST_PREFIX = 'session_steering:'
export const INTERRUPT_CHANNEL_PREFIX = 'session_interrupts:'
export const STOP_REQUEST_PREFIX = 'session_stop:'
/**
 * `session_status:<sessionId>`: the run state of a session changed in the database (R2).
 * The server and the worker publish it after a status write; every API server reads the row
 * again and sends the user-level `session_status` socket event to the owner's tabs.
 */
export const SESSION_STATUS_PREFIX = 'session_status:'

/** the mark of a run that works: renewed by the heartbeat, so a dead worker frees it */
export const RUN_MARK_SECONDS = 90
/** the mark of a run that waits in the queue for a free worker */
export const QUEUED_RUN_MARK_SECONDS = 600
/** a message that no run ever takes is not kept for ever */
export const STEERING_LIST_SECONDS = 3600
/** a stop request lives as long as a run can wait in the queue */
export const STOP_REQUEST_SECONDS = QUEUED_RUN_MARK_SECONDS

/** the choices of "pause an idle sandbox after" in the sandbox settings, in minutes */
export const IDLE_STOP_MINUTES = [10, 30, 60] as const
export type IdleStopMinutes = (typeof IDLE_STOP_MINUTES)[number]
export const DEFAULT_IDLE_STOP_MINUTES: IdleStopMinutes = 10
/** a value (SANDBOX_IDLE_STOP_MINUTES, a saved setting) when it is one of the choices, else 10 */
export const toIdleStopMinutes = (value: unknown): IdleStopMinutes =>
    IDLE_STOP_MINUTES.find((choice) => choice === Number(value)) ?? DEFAULT_IDLE_STOP_MINUTES
/** a sandbox that has been starting this long is left over from a crashed worker */
export const STALE_SANDBOX_START_MS = 15 * 60 * 1000
/** a paused computer with no activity for this many days is deleted (its work is pushed first) */
export const IDLE_COMPUTER_DELETE_DAYS = 7
/** archived sessions are deleted this many days after the archive, with their computer and files */
export const SESSION_DELETE_DAYS = 30

/**
 * The tag on every E2B computer: which December it belongs to (prod, dev, test), so the
 * stray sweep of one never deletes the computers of another that shares the E2B key.
 * E2B_SANDBOX_ENV, else prod in production and dev elsewhere
 */
export const e2bEnvTag = (): string => {
    const set = process.env.E2B_SANDBOX_ENV?.trim()
    if (set) return set
    if (process.env.NODE_ENV === 'test') return 'test'
    return process.env.NODE_ENV === 'production' ? 'prod' : 'dev'
}

export const runMarkKey = (sessionId: string) => `${RUN_MARK_PREFIX}${sessionId}`
export const steeringListKey = (sessionId: string) => `${STEERING_LIST_PREFIX}${sessionId}`
export const interruptChannel = (sessionId: string) => `${INTERRUPT_CHANNEL_PREFIX}${sessionId}`

/** the server asks the worker to read a session's diff again, outside a run */
export const DIFF_REFRESH_CHANNEL_PREFIX = 'session_diff_refresh:'

export const diffRefreshChannel = (sessionId: string) =>
    `${DIFF_REFRESH_CHANNEL_PREFIX}${sessionId}`
export const stopRequestKey = (sessionId: string) => `${STOP_REQUEST_PREFIX}${sessionId}`
export const sessionStatusChannel = (sessionId: string) => `${SESSION_STATUS_PREFIX}${sessionId}`

/** who asked for the stop: the user (stop button) or a spend limit */
export type RunStopReason = 'user' | 'limit' | 'credits'

/**
 * The reason of a stop as it comes over redis. 'limit': a spend limit. 'credits': a charge
 * took the balance to $0 (C1). Anything else is the stop button.
 */
export const parseRunStopReason = (value: unknown): RunStopReason =>
    value === 'limit' || value === 'credits' ? value : 'user'

/** the part of an ioredis client that the run contract uses */
export interface RunContractRedis {
    set: (...args: any[]) => Promise<unknown>
    get: (key: string) => Promise<string | null>
    eval: (...args: any[]) => Promise<unknown>
}

/** a new id for a run: the owner value of its mark */
export const newRunId = (): string => globalThis.crypto.randomUUID()

export interface RunOfSession {
    sessionId: string
    /** the id of the run: the owner of the mark */
    runId: string
}

/**
 * The one way to start a run: true when the session had no run, and is now marked for this
 * one. The caller then queues the job with this `runId`. False: a run is queued or works.
 */
export const claimRunMark = async (
    redis: RunContractRedis,
    data: RunOfSession
): Promise<boolean> => {
    const { sessionId, runId } = data
    const set = await redis.set(runMarkKey(sessionId), runId, 'EX', QUEUED_RUN_MARK_SECONDS, 'NX')
    return set === 'OK'
}

/** the entry a stop of this run leaves in the steering list. it is not a message */
const stopMark = (runId: string) => `{"stop":"${runId}"}`

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    redis.call('DEL', KEYS[1])
    return 1
end
return 0
`

/** removes the mark of a run that was never queued. true when this run held the mark */
export const releaseRunMark = async (
    redis: RunContractRedis,
    data: RunOfSession
): Promise<boolean> => {
    const { sessionId, runId } = data
    return (await redis.eval(RELEASE_SCRIPT, 1, runMarkKey(sessionId), runId)) === 1
}

// '1' is the mark of a server from before marks had an owner
const ADOPT_SCRIPT = `
local owner = redis.call('GET', KEYS[1])
if owner == false or owner == ARGV[1] or owner == '1' then
    redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
    return 1
end
return 0
`

/**
 * The job of a run starts, or its heartbeat: the mark is renewed when this run owns it, and
 * taken when it is free. False when another run owns it: this job must not work.
 */
export const adoptRunMark = async (
    redis: RunContractRedis,
    data: RunOfSession
): Promise<boolean> => {
    const { sessionId, runId } = data
    const adopted = await redis.eval(
        ADOPT_SCRIPT,
        1,
        runMarkKey(sessionId),
        runId,
        String(RUN_MARK_SECONDS)
    )
    return adopted === 1
}

// one step: the worker reads the list and clears the mark in one step too, so a message is
// either on the list before that read, or it finds no mark
const PUSH_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then
    redis.call('RPUSH', KEYS[2], ARGV[1])
    redis.call('EXPIRE', KEYS[2], ARGV[2])
    return 1
end
return 0
`

export interface PushSteeringItem {
    sessionId: string
    /** the message, as json */
    item: string
}

/**
 * Gives a message to the run of the session. False when no run is queued or active: the
 * message was not added, and the caller starts a normal run.
 */
export const pushSteeringItem = async (
    redis: RunContractRedis,
    data: PushSteeringItem
): Promise<boolean> => {
    const { sessionId, item } = data
    const added = await redis.eval(
        PUSH_SCRIPT,
        2,
        runMarkKey(sessionId),
        steeringListKey(sessionId),
        item,
        String(STEERING_LIST_SECONDS)
    )
    return added === 1
}

// the messages up to the stop of this run. the ones sent after it stay for the next run: the
// agent can start a turn between the stop and the moment the worker hears of it
const TAKE_SCRIPT = `
local items = redis.call('LRANGE', KEYS[1], 0, -1)
for i, raw in ipairs(items) do
    if raw == ARGV[1] then
        if i == 1 then
            return {}
        end
        redis.call('LTRIM', KEYS[1], i - 1, -1)
        return {unpack(items, 1, i - 1)}
    end
end
redis.call('DEL', KEYS[1])
return items
`

/** Reads and clears the messages that wait for the agent of this run, in one step. */
export const takeSteeringItems = async (
    redis: RunContractRedis,
    data: RunOfSession
): Promise<string[]> => {
    const { sessionId, runId } = data
    const items = await redis.eval(TAKE_SCRIPT, 1, steeringListKey(sessionId), stopMark(runId))
    return Array.isArray(items) ? items : []
}

// one step, so a message the server adds lands before the read (a run follows) or finds no
// mark (the server starts a normal run). a run that does not own the mark changes nothing.
// only an entry with a prompt that is not blank is a message: the reader drops the others,
// so they must keep no mark (it would block the session until it runs out).
// with ARGV[2] = '0' only the messages after the last stop of this run count
const CLOSE_SCRIPT = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then
    return {}
end
local items = redis.call('LRANGE', KEYS[1], 0, -1)
redis.call('DEL', KEYS[1])
local first = 1
if ARGV[2] ~= '1' then
    first = #items + 1
    for i, raw in ipairs(items) do
        if raw == ARGV[5] then
            first = i + 1
        end
    end
end
local left = {}
for i = first, #items do
    local ok, item = pcall(cjson.decode, items[i])
    if ok and type(item) == 'table' and type(item.prompt) == 'string'
        and string.find(item.prompt, '%S') then
        left[#left + 1] = items[i]
    end
end
if #left > 0 then
    redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
else
    redis.call('DEL', KEYS[2])
end
return left
`

export interface CloseRunMark extends RunOfSession {
    /**
     * true: every message that still waits starts a run. false (the run was stopped, or never
     * started): only the messages sent after the stop of this run do, the others are dropped
     */
    keepMark: boolean
    /** the id of the run that follows, when messages were left */
    nextRunId: string
}

/**
 * The run ended: clears the waiting messages and gives the ones that start a run. When there
 * are any, the mark passes to `nextRunId` (the caller queues that run), else it is cleared. A
 * run that does not own the mark gets nothing and changes nothing.
 */
export const closeRunMark = async (
    redis: RunContractRedis,
    data: CloseRunMark
): Promise<string[]> => {
    const { sessionId, runId, keepMark, nextRunId } = data
    const items = await redis.eval(
        CLOSE_SCRIPT,
        2,
        steeringListKey(sessionId),
        runMarkKey(sessionId),
        runId,
        keepMark ? '1' : '0',
        nextRunId,
        String(QUEUED_RUN_MARK_SECONDS),
        stopMark(runId)
    )
    return Array.isArray(items) ? items : []
}

const STOP_SCRIPT = `
local owner = redis.call('GET', KEYS[1])
if owner == false then
    return false
end
redis.call('SET', KEYS[2], ARGV[1] .. ':' .. owner, 'EX', ARGV[2])
redis.call('RPUSH', KEYS[3], '{"stop":"' .. owner .. '"}')
redis.call('EXPIRE', KEYS[3], ARGV[3])
return owner
`

export interface RequestRunStopKey {
    sessionId: string
    reason: RunStopReason
}

/**
 * Leaves the stop request for the run that holds the mark, and gives the id of that run. In
 * the same step it marks the place of the stop in the steering list (`stopMark`).
 * Null when no run is queued or active: nothing is left, so the next run is not stopped.
 */
export const requestRunStopKey = async (
    redis: RunContractRedis,
    data: RequestRunStopKey
): Promise<string | null> => {
    const { sessionId, reason } = data
    const owner = await redis.eval(
        STOP_SCRIPT,
        3,
        runMarkKey(sessionId),
        stopRequestKey(sessionId),
        steeringListKey(sessionId),
        reason,
        String(STOP_REQUEST_SECONDS),
        String(STEERING_LIST_SECONDS)
    )
    return typeof owner === 'string' ? owner : null
}

/** the reason when a stop was asked for this run, null when not */
export const readStopRequest = async (
    redis: RunContractRedis,
    data: RunOfSession
): Promise<RunStopReason | null> => {
    const { sessionId, runId } = data
    const value = await redis.get(stopRequestKey(sessionId))
    if (!value) return null
    const split = value.indexOf(':')
    if (split < 0 || value.slice(split + 1) !== runId) return null
    return parseRunStopReason(value.slice(0, split))
}

/**
 * The pause of the sandbox that follows a stop (the stop route). It must not pause the
 * sandbox under an agent that is still going to run: when another run holds the mark by the
 * time the pause is done, the sandbox is left as it is.
 */
export const pausesAfterStop = (data: {
    /** the owner of the run mark now, null when the session has no run */
    markOwner: string | null
    /** the run the stop was for, null when the session had no run */
    stoppedRunId: string | null
}): boolean => {
    const { markOwner, stoppedRunId } = data
    return markOwner === null || markOwner === stoppedRunId
}
