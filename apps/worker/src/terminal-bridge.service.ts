import Redis from 'ioredis'

import { E2BSandboxService } from './e2b-sandbox.service'
import { subscribeWhenReady } from './redis-subscriber'
import { KeyedQueue, ViewerSet, claimOwner, refreshOwner, releaseOwner } from './session-owner'

import type { OwnerRedis } from './session-owner'
import type {
    DestroyPtySessionInput,
    EnsurePtySessionInput,
    HandleTerminalAttachInput,
    HandleTerminalDetachInput,
    HandleTerminalInputInput,
    HandleTerminalResizeInput,
    OnSandboxReadyInput,
    TerminalPtySession,
    TerminalStatus,
} from './terminal-bridge.types'

const MAX_BUFFER_LENGTH = 100_000 // 100KB per-session scrollback ring buffer
// keys typed while the shell starts; more than this is dropped
const MAX_INPUT_QUEUE_LENGTH = 64 * 1024
// how long this worker trusts its claim before it asks Redis again
const OWNER_CACHE_MS = 20_000
// how long a worker that lost the claim stays out of the session
const NOT_OWNER_CACHE_MS = 5_000
const OWNER_REFRESH_MS = 20_000

const ptySessions = new Map<string, TerminalPtySession>()
const viewers = new ViewerSet()
const jobs = new KeyedQueue()
const ownerUntil = new Map<string, number>()
const notOwnerUntil = new Map<string, number>()
let refreshTimer: ReturnType<typeof setInterval> | null = null

let redisPub: Redis | null = null
let redisSub: Redis | null = null
let mockRedisPubOverride: any = null
let mockRedisSubOverride: any = null

const setMockRedisPublisher = (mock: any) => {
    mockRedisPubOverride = mock
}

const setMockRedisSubscriber = (mock: any) => {
    mockRedisSubOverride = mock
}

const getRedisPub = (): Redis => {
    if (mockRedisPubOverride) {
        return mockRedisPubOverride
    }
    if (!redisPub) {
        const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'
        redisPub = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisPub.on('error', () => {
            // Intentionally swallowed: Suppress unhandled redis pub connection noise in test environment
        })
        // lazy with no offline queue: nothing opens it by itself, and the terminal output
        // is only sent on a ready connection. open it now
        redisPub.connect().catch(() => {
            // Intentionally swallowed: redis is offline (tests); the client tries again
        })
    }
    return redisPub
}

const getRedisSub = (): Redis => {
    if (mockRedisSubOverride) {
        return mockRedisSubOverride
    }
    if (!redisSub) {
        const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'
        redisSub = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisSub.on('error', () => {
            // Intentionally swallowed: Suppress unhandled redis sub connection noise in test environment
        })
    }
    return redisSub
}

const publish = async (channel: string, message: string): Promise<void> => {
    try {
        const pub = getRedisPub()
        if (pub && (mockRedisPubOverride || pub.status === 'ready')) {
            await pub.publish(channel, message)
        }
    } catch {
        // Intentionally swallowed: Redis broadcast fallback in test environment
    }
}

const broadcastTerminalData = async (sessionId: string, data: string): Promise<void> => {
    await publish(`session_terminal_data:${sessionId}`, data)
}

/** what the terminal can do now, for the bar of every open terminal (B2) */
const publishStatus = async (sessionId: string, status: TerminalStatus): Promise<void> => {
    await publish(`session_terminal_status:${sessionId}`, JSON.stringify({ status }))
}

/** the saved state as a terminal status */
const toTerminalStatus = (
    state: { vmId: string | null; sandboxStatus: string | null } | null
): TerminalStatus => {
    if (!state?.vmId) return 'none'
    if (state.sandboxStatus === 'RUNNING') return 'ready'
    if (state.sandboxStatus === 'STARTING') return 'starting'
    if (state.sandboxStatus === 'PAUSED') return 'paused'
    return 'none'
}

const ownerKey = (sessionId: string) => `terminal_owner:${sessionId}`

const forgetOwnership = (sessionId: string) => {
    ownerUntil.delete(sessionId)
    notOwnerUntil.delete(sessionId)
}

/** true when this worker serves the session's terminal (B3) */
const isOwner = async (sessionId: string): Promise<boolean> => {
    const now = Date.now()
    if ((ownerUntil.get(sessionId) ?? 0) > now) return true
    if ((notOwnerUntil.get(sessionId) ?? 0) > now) return false
    const owned = await claimOwner({
        redis: getRedisPub() as unknown as OwnerRedis,
        key: ownerKey(sessionId),
        hasLocal: Boolean(E2BSandboxService.getActiveSandbox(sessionId)),
    })
    if (owned) {
        ownerUntil.set(sessionId, now + OWNER_CACHE_MS)
        notOwnerUntil.delete(sessionId)
    } else {
        notOwnerUntil.set(sessionId, now + NOT_OWNER_CACHE_MS)
        ownerUntil.delete(sessionId)
    }
    return owned
}

/** gives the session up, so the worker that starts its sandbox can serve it */
const releaseSession = async (sessionId: string) => {
    forgetOwnership(sessionId)
    await releaseOwner({ redis: getRedisPub() as unknown as OwnerRedis, key: ownerKey(sessionId) })
}

const newPtySession = (sessionId: string, cols?: number, rows?: number): TerminalPtySession => ({
    sessionId,
    pid: 0,
    cols: cols || 80,
    rows: rows || 24,
    attachedCount: 0,
    buffer: '',
    isSpawning: false,
    inputQueue: [],
})

const queueInput = (session: TerminalPtySession, input: string) => {
    const queued = session.inputQueue.reduce((sum, item) => sum + item.length, 0)
    if (queued + input.length > MAX_INPUT_QUEUE_LENGTH) return
    session.inputQueue.push(input)
}

const handleOutputChunk = async (sessionId: string, chunk: Uint8Array | string): Promise<void> => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf-8')
    const session = ptySessions.get(sessionId)
    if (session) {
        session.buffer += text
        if (session.buffer.length > MAX_BUFFER_LENGTH) {
            session.buffer = session.buffer.slice(session.buffer.length - MAX_BUFFER_LENGTH)
        }
    }
    await broadcastTerminalData(sessionId, text)
}

const sendInputToPty = async (
    sandbox: any,
    pid: number,
    handle: any,
    input: string
): Promise<void> => {
    const payload = Buffer.from(input)
    if (sandbox?.pty && typeof sandbox.pty.sendInput === 'function') {
        await sandbox.pty.sendInput(pid, payload).catch(() => {
            // Intentionally swallowed: PTY sendInput fallback
        })
    } else if (handle && typeof handle.sendStdin === 'function') {
        await handle.sendStdin(input).catch(() => {
            // Intentionally swallowed: Handle sendStdin fallback
        })
    }
}

/** the shell ended (exit, or the sandbox paused or stopped): the next open makes a new one */
const watchShellEnd = (sessionId: string, handle: any, pid: number) => {
    if (!handle || typeof handle.wait !== 'function') return
    Promise.resolve()
        .then(() => handle.wait())
        .catch(() => {
            // Intentionally swallowed: a shell that ends with an error or a lost sandbox ends all the same
        })
        .then(async () => {
            const current = ptySessions.get(sessionId)
            if (!current || current.pid !== pid) return
            ptySessions.delete(sessionId)
            E2BSandboxService.forgetSessionSandbox(sessionId)
            await releaseSession(sessionId)
            const state = await E2BSandboxService.readSandboxState(sessionId)
            await publishStatus(sessionId, toTerminalStatus(state))
        })
        .catch((error: unknown) => {
            console.warn(`[TerminalBridgeService] shell end of ${sessionId}:`, error)
        })
}

const ensurePtySession = async (
    data: EnsurePtySessionInput
): Promise<TerminalPtySession | null> => {
    const { sessionId, cols, rows, sandbox: explicitSandbox } = data

    const existing = ptySessions.get(sessionId)
    if (existing && existing.pid > 0) {
        return existing
    }
    if (existing?.isSpawning) {
        return existing
    }

    const sandbox = explicitSandbox || (await E2BSandboxService.getSessionSandbox({ sessionId }))
    if (!sandbox) {
        if (!existing) {
            const pendingSession = newPtySession(sessionId, cols, rows)
            ptySessions.set(sessionId, pendingSession)
            return pendingSession
        }
        return existing
    }

    const session: TerminalPtySession = existing || newPtySession(sessionId, cols, rows)

    session.isSpawning = true
    ptySessions.set(sessionId, session)

    const effectiveCols = cols || session.cols || 80
    const effectiveRows = rows || session.rows || 24

    try {
        let handle: any = null
        let pid = 0

        if (sandbox.pty && typeof sandbox.pty.create === 'function') {
            await publishStatus(sessionId, 'starting')
            handle = await sandbox.pty.create({
                cols: effectiveCols,
                rows: effectiveRows,
                cwd: '/workspace',
                // no time limit: the shell lives as long as the sandbox (the default is 60 s)
                timeoutMs: 0,
                envs: {
                    TERM: 'xterm-256color',
                    COLORTERM: 'truecolor',
                },
                onData: (chunk: Uint8Array | string) => {
                    void handleOutputChunk(sessionId, chunk)
                },
            })
            pid = handle?.pid || 1
        }

        session.pid = pid
        session.handle = handle
        session.sandbox = sandbox
        session.isSpawning = false
        session.cols = effectiveCols
        session.rows = effectiveRows

        // Flush any queued input that arrived while PTY was booting
        if (session.inputQueue.length > 0) {
            const queueToFlush = [...session.inputQueue]
            session.inputQueue = []
            for (const item of queueToFlush) {
                await sendInputToPty(sandbox, pid, handle, item)
            }
        }

        if (pid > 0) {
            await publishStatus(sessionId, 'ready')
            watchShellEnd(sessionId, handle, pid)
        }
        return session
    } catch (err) {
        session.isSpawning = false
        console.error(`[TerminalBridgeService] Failed to create PTY for session ${sessionId}:`, err)
        return session
    }
}

/** no shell can start now: say why, and give the session up */
const reportNoShell = async (sessionId: string) => {
    const state = await E2BSandboxService.readSandboxState(sessionId)
    await publishStatus(sessionId, toTerminalStatus(state))
    await releaseSession(sessionId)
}

const handleTerminalInput = async (data: HandleTerminalInputInput): Promise<void> => {
    const { sessionId, data: inputData } = data
    if (!inputData) return
    await jobs.run(sessionId, async () => {
        if (!(await isOwner(sessionId))) return
        // terminal input is sandbox activity: it keeps the sandbox from the idle pause
        void E2BSandboxService.keepSandboxAlive({ sessionId }).catch(() => {
            // Intentionally swallowed: keep-alive is best effort
        })

        const current = ptySessions.get(sessionId)
        if (current && current.pid > 0 && !current.isSpawning) {
            await sendInputToPty(current.sandbox, current.pid, current.handle, inputData)
            return
        }

        const session = current || newPtySession(sessionId)
        ptySessions.set(sessionId, session)
        queueInput(session, inputData)
        if (session.isSpawning) return
        const ready = await ensurePtySession({ sessionId })
        if (!ready?.pid) await reportNoShell(sessionId)
    })
}

const handleTerminalResize = async (data: HandleTerminalResizeInput): Promise<void> => {
    const { sessionId, cols, rows } = data
    await jobs.run(sessionId, async () => {
        const session = ptySessions.get(sessionId)
        if (!session) return
        session.cols = cols
        session.rows = rows
        if (session.pid <= 0) return
        const sandbox = session.sandbox
        if (sandbox?.pty && typeof sandbox.pty.resize === 'function') {
            await sandbox.pty.resize(session.pid, { cols, rows }).catch(() => {
                // Intentionally swallowed: PTY resize failure fallback
            })
        } else if (session.handle && typeof session.handle.resize === 'function') {
            await session.handle.resize({ cols, rows }).catch(() => {
                // Intentionally swallowed: Handle resize failure fallback
            })
        }
    })
}

const handleTerminalAttach = async (data: HandleTerminalAttachInput): Promise<void> => {
    const { sessionId, socketId, refresh } = data
    // every worker keeps the list, so the one that starts the sandbox knows to make a shell
    viewers.add(sessionId, socketId)
    if (refresh) return

    await jobs.run(sessionId, async () => {
        if (!(await isOwner(sessionId))) return
        const session = await ensurePtySession({ sessionId })
        if (!session?.pid) {
            await reportNoShell(sessionId)
            return
        }

        session.attachedCount += 1
        await publishStatus(sessionId, 'ready')
        if (session.buffer && session.buffer.length > 0) {
            // only the socket that opened the terminal gets the old output (B4)
            if (socketId) {
                await publish(
                    `session_terminal_replay:${sessionId}`,
                    JSON.stringify({ socketId, data: session.buffer })
                )
            } else {
                await broadcastTerminalData(sessionId, session.buffer)
            }
        }
    })
}

const handleTerminalDetach = async (data: HandleTerminalDetachInput): Promise<void> => {
    const { sessionId, socketId } = data
    viewers.remove(sessionId, socketId)
    const session = ptySessions.get(sessionId)
    if (session) {
        session.attachedCount = Math.max(0, session.attachedCount - 1)
    }
}

const onSandboxReady = async (data: OnSandboxReadyInput): Promise<void> => {
    const { sessionId, sandbox } = data
    await jobs.run(sessionId, async () => {
        const existing = ptySessions.get(sessionId)
        const wanted =
            viewers.count(sessionId) > 0 ||
            Boolean(existing && (existing.inputQueue.length > 0 || existing.attachedCount > 0))
        if (!wanted) {
            await publishStatus(sessionId, 'ready')
            return
        }
        // this worker holds the sandbox now: it claims at once
        forgetOwnership(sessionId)
        if (!(await isOwner(sessionId))) return
        if (existing && existing.pid > 0 && existing.sandbox !== sandbox) {
            // a shell of the sandbox before the pause is gone
            ptySessions.delete(sessionId)
        }
        const current = ptySessions.get(sessionId)
        await ensurePtySession({
            sessionId,
            cols: current?.cols,
            rows: current?.rows,
            sandbox,
        })
    })
}

const destroyPtySession = async (data: DestroyPtySessionInput): Promise<void> => {
    const { sessionId, status } = data
    const session = ptySessions.get(sessionId)
    if (session) {
        if (session.pid > 0) {
            const sandbox = session.sandbox
            if (sandbox?.pty && typeof sandbox.pty.kill === 'function') {
                await sandbox.pty.kill(session.pid).catch(() => {
                    // Intentionally swallowed: PTY kill error fallback
                })
            } else if (session.handle && typeof session.handle.kill === 'function') {
                await session.handle.kill().catch(() => {
                    // Intentionally swallowed: Handle kill error fallback
                })
            }
        }
        ptySessions.delete(sessionId)
    }
    E2BSandboxService.forgetSessionSandbox(sessionId)
    await releaseSession(sessionId)
    if (status) await publishStatus(sessionId, status)
}

/** keeps the claim of every shell this worker serves; a lost claim ends the shell here */
const refreshOwnedSessions = async (): Promise<void> => {
    for (const [sessionId, session] of Array.from(ptySessions.entries())) {
        if (session.pid <= 0) continue
        const still = await refreshOwner({
            redis: getRedisPub() as unknown as OwnerRedis,
            key: ownerKey(sessionId),
        })
        if (!still) {
            console.warn(
                `[TerminalBridgeService] lost the terminal of ${sessionId} to another worker`
            )
            await destroyPtySession({ sessionId })
        }
    }
}

const PATTERNS = [
    'session_terminal_input:*',
    'session_terminal_resize:*',
    'session_terminal_attach:*',
    'session_terminal_detach:*',
]

const readViewerMessage = (message: string) => {
    const parsed = JSON.parse(message || '{}')
    return {
        userId: typeof parsed.userId === 'string' ? parsed.userId : undefined,
        socketId: typeof parsed.socketId === 'string' ? parsed.socketId : undefined,
        refresh: parsed.refresh === true,
    }
}

const start = async (): Promise<void> => {
    const sub = getRedisSub()
    // the subscriber is lazy and has no offline queue: a psubscribe sent before "ready" is
    // refused, and no terminal input would ever reach this worker
    subscribeWhenReady({
        client: sub,
        subscribe: () => sub.psubscribe(...PATTERNS),
        label: 'TerminalBridgeService',
    })

    sub.on('pmessage', async (pattern, channel, message) => {
        try {
            if (pattern === 'session_terminal_input:*') {
                const sessionId = channel.replace('session_terminal_input:', '')
                await handleTerminalInput({ sessionId, data: message })
            } else if (pattern === 'session_terminal_resize:*') {
                const sessionId = channel.replace('session_terminal_resize:', '')
                const parsed = JSON.parse(message)
                await handleTerminalResize({
                    sessionId,
                    cols: parsed.cols,
                    rows: parsed.rows,
                })
            } else if (pattern === 'session_terminal_attach:*') {
                const sessionId = channel.replace('session_terminal_attach:', '')
                await handleTerminalAttach({ sessionId, ...readViewerMessage(message) })
            } else if (pattern === 'session_terminal_detach:*') {
                const sessionId = channel.replace('session_terminal_detach:', '')
                await handleTerminalDetach({ sessionId, ...readViewerMessage(message) })
            }
        } catch (err) {
            console.error(`[TerminalBridgeService] Error processing message on ${channel}:`, err)
        }
    })

    if (!refreshTimer) {
        refreshTimer = setInterval(() => {
            void refreshOwnedSessions().catch((error: unknown) => {
                console.warn('[TerminalBridgeService] claim refresh failed:', error)
            })
        }, OWNER_REFRESH_MS)
        refreshTimer.unref?.()
    }
}

const stop = async (): Promise<void> => {
    if (refreshTimer) {
        clearInterval(refreshTimer)
        refreshTimer = null
    }

    for (const sessionId of Array.from(ptySessions.keys())) {
        await destroyPtySession({ sessionId })
    }
    ptySessions.clear()
    viewers.clear()

    if (redisSub) {
        try {
            await redisSub.punsubscribe(...PATTERNS)
            await redisSub.quit()
        } catch {
            // Intentionally swallowed: Redis sub disconnect fallback
        }
        redisSub = null
    }

    if (redisPub) {
        try {
            await redisPub.quit()
        } catch {
            // Intentionally swallowed: Redis pub disconnect fallback
        }
        redisPub = null
    }
}

const getPtySession = (sessionId: string): TerminalPtySession | undefined => {
    return ptySessions.get(sessionId)
}

const resetForTesting = (): void => {
    ptySessions.clear()
    viewers.clear()
    ownerUntil.clear()
    notOwnerUntil.clear()
    mockRedisPubOverride = null
    mockRedisSubOverride = null
}

export const TerminalBridgeService = {
    start,
    stop,
    ensurePtySession,
    handleTerminalInput,
    handleTerminalResize,
    handleTerminalAttach,
    handleTerminalDetach,
    onSandboxReady,
    destroyPtySession,
    publishStatus,
    getPtySession,
    setMockRedisPublisher,
    setMockRedisSubscriber,
    resetForTesting,
}
