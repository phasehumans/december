import Redis from 'ioredis'

import { E2BSandboxService } from './e2b-sandbox.service'
import { subscribeWhenReady } from './redis-subscriber'
import { KeyedQueue, ViewerSet, claimOwner, refreshOwner, releaseOwner } from './session-owner'
import { cutScrollback, withoutQueries } from './terminal-scrollback'

import type { OwnerRedis } from './session-owner'
import type {
    DestroyPtySessionInput,
    EnsurePtySessionInput,
    HandleShellActionInput,
    HandleTerminalAttachInput,
    HandleTerminalDetachInput,
    HandleTerminalInputInput,
    HandleTerminalResizeInput,
    OnSandboxReadyInput,
    TerminalPtySession,
    TerminalShellInfo,
    TerminalStatus,
} from './terminal-bridge.types'

const MAX_BUFFER_LENGTH = 100_000 // 100KB scrollback ring buffer per shell
// keys typed while the shell starts; more than this is dropped
const MAX_INPUT_QUEUE_LENGTH = 64 * 1024
// how long this worker trusts its claim before it asks Redis again
const OWNER_CACHE_MS = 20_000
// how long a worker that lost the claim stays out of the session
const NOT_OWNER_CACHE_MS = 5_000
const OWNER_REFRESH_MS = 20_000
// TM2-B: Shell 1 to Shell 4, each its own PTY
const MAX_SHELLS = 4
const DEFAULT_SHELL_ID = 's1'
const SHELL_ID = /^s[1-4]$/
const MAX_SHELL_NAME_LENGTH = 32
// W6: a terminal size from the web is a whole number from 1 to 1000
const MAX_TERMINAL_SIZE = 1000

/** session id to its shells, by shell id */
const ptySessions = new Map<string, Map<string, TerminalPtySession>>()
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

/**
 * The Redis channel of one shell. Shell 1 keeps the channel of the one shell of before
 * (`<base>:<session>`), so a server or worker of the last release still serves it; the
 * others add their id (`<base>:<session>:s2`).
 */
const shellChannel = (base: string, sessionId: string, shellId: string): string =>
    shellId === DEFAULT_SHELL_ID ? `${base}:${sessionId}` : `${base}:${sessionId}:${shellId}`

/** the session and shell of a channel such as `session_terminal_input:<id>:s2` */
const readShellChannel = (
    prefix: string,
    channel: string
): { sessionId: string; shellId: string } | null => {
    const [sessionId, shellId = DEFAULT_SHELL_ID, extra] = channel.slice(prefix.length).split(':')
    if (!sessionId || extra !== undefined || !SHELL_ID.test(shellId)) return null
    return { sessionId, shellId }
}

const broadcastTerminalData = async (
    sessionId: string,
    shellId: string,
    data: string
): Promise<void> => {
    await publish(shellChannel('session_terminal_data', sessionId, shellId), data)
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

const shellNumber = (shellId: string) => Number(shellId.slice(1))

const defaultShellName = (shellId: string) => `Shell ${shellNumber(shellId)}`

const getShell = (sessionId: string, shellId: string): TerminalPtySession | undefined =>
    ptySessions.get(sessionId)?.get(shellId)

const putShell = (shell: TerminalPtySession) => {
    let shells = ptySessions.get(shell.sessionId)
    if (!shells) {
        shells = new Map()
        ptySessions.set(shell.sessionId, shells)
    }
    shells.set(shell.shellId, shell)
}

const deleteShell = (sessionId: string, shellId: string) => {
    const shells = ptySessions.get(sessionId)
    if (!shells) return
    shells.delete(shellId)
    if (shells.size === 0) ptySessions.delete(sessionId)
}

/** the shells of a session, Shell 1 first */
const shellsOf = (sessionId: string): TerminalPtySession[] =>
    Array.from(ptySessions.get(sessionId)?.values() ?? []).sort(
        (a, b) => shellNumber(a.shellId) - shellNumber(b.shellId)
    )

/** one shell for the shell switch, with its pid when it runs (V5) */
const toShellInfo = (shell: TerminalPtySession): TerminalShellInfo => ({
    id: shell.shellId,
    name: shell.name,
    ...(shell.pid > 0 && { pid: shell.pid }),
})

/** the shell switch of every open terminal of the session (TM2-B) */
const publishShells = async (sessionId: string): Promise<void> => {
    const shells = shellsOf(sessionId).map(toShellInfo)
    await publish(`session_terminal_shells:${sessionId}`, JSON.stringify({ shells }))
}

/** a name from the web: one line of printable text, at most 32 characters */
const cleanShellName = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null
    // eslint-disable-next-line no-control-regex
    const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()
    return name ? name.slice(0, MAX_SHELL_NAME_LENGTH) : null
}

/** where a shell opens: the repository, or the home folder when the session has none */
const WORKSPACE_DIR = '/workspace'
const HOME_DIR = '/home/user'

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

const newPtySession = (
    sessionId: string,
    shellId: string = DEFAULT_SHELL_ID,
    cols?: number,
    rows?: number
): TerminalPtySession => ({
    sessionId,
    shellId,
    name: defaultShellName(shellId),
    pid: 0,
    cols: cols || 80,
    rows: rows || 24,
    attachedCount: 0,
    buffer: '',
    isSpawning: false,
    inputQueue: [],
    outbox: '',
    isSending: false,
})

/** W6: a size the PTY can take: a whole number from 1 to 1000 */
const isTerminalSize = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_TERMINAL_SIZE

const queueInput = (session: TerminalPtySession, input: string) => {
    const queued = session.inputQueue.reduce((sum, item) => sum + item.length, 0)
    if (queued + input.length > MAX_INPUT_QUEUE_LENGTH) return
    session.inputQueue.push(input)
}

/**
 * Output of one PTY. Its own streaming decoder keeps a character that is split over two
 * chunks (日, an emoji) whole: the first bytes wait for the rest (W2).
 */
const handleOutputChunk = async (
    sessionId: string,
    shellId: string,
    chunk: Uint8Array | string,
    decoder: TextDecoder
): Promise<void> => {
    const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    if (!text) return
    const session = getShell(sessionId, shellId)
    if (session) {
        session.buffer = cutScrollback(session.buffer + text, MAX_BUFFER_LENGTH)
    }
    await broadcastTerminalData(sessionId, shellId, text)
}

// the longest one send of keys may take; the SDK's own limit is a minute
const SEND_INPUT_TIMEOUT_MS = 8_000

const sendInputToPty = async (
    sandbox: any,
    pid: number,
    handle: any,
    input: string
): Promise<void> => {
    const payload = Buffer.from(input)
    if (sandbox?.pty && typeof sandbox.pty.sendInput === 'function') {
        // a slow trip to E2B (seen up to 2.5 s) must not hold every later key for a minute
        await sandbox.pty
            .sendInput(pid, payload, { requestTimeoutMs: SEND_INPUT_TIMEOUT_MS })
            .catch((error: unknown) => {
                console.warn(
                    `[TerminalBridgeService] keys to pid ${pid} not sent:`,
                    (error as Error)?.message || error
                )
            })
    } else if (handle && typeof handle.sendStdin === 'function') {
        await handle.sendStdin(input).catch(() => {
            // Intentionally swallowed: Handle sendStdin fallback
        })
    }
}

/** keys for a running shell, in the order they came; past 64 KB waiting they are dropped */
const addKeys = (session: TerminalPtySession, input: string) => {
    if (session.outbox.length + input.length > MAX_INPUT_QUEUE_LENGTH) return
    session.outbox += input
}

/**
 * Sends a shell's waiting keys. One send at a time per shell: the keys typed while a send
 * is on its way go together in the next one, so fast typing costs a few trips to the
 * sandbox and not one trip per key.
 */
const sendKeys = async (session: TerminalPtySession): Promise<void> => {
    if (session.isSending) return
    session.isSending = true
    try {
        while (session.outbox) {
            const keys = session.outbox
            session.outbox = ''
            // a closed shell or a new PTY of the same shell: these keys are not for it
            if (getShell(session.sessionId, session.shellId) !== session || session.pid <= 0) {
                return
            }
            await sendInputToPty(session.sandbox, session.pid, session.handle, keys)
        }
    } finally {
        session.isSending = false
    }
}

/** terminal input is sandbox activity: it keeps the sandbox from the idle pause (the
 * service itself calls E2B at most once a minute) */
const keepAliveForInput = (sessionId: string) => {
    void E2BSandboxService.keepSandboxAlive({ sessionId }).catch(() => {
        // Intentionally swallowed: keep-alive is best effort
    })
}

const killShell = async (session: TerminalPtySession): Promise<void> => {
    if (session.pid <= 0) return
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

/**
 * A shell ended. When the sandbox paused or stopped, every shell is gone and the bar says
 * why. When the user typed `exit`, only that shell goes; the next key in it makes a new one.
 */
const watchShellEnd = (sessionId: string, shellId: string, handle: any, pid: number) => {
    if (!handle || typeof handle.wait !== 'function') return
    Promise.resolve()
        .then(() => handle.wait())
        .catch(() => {
            // Intentionally swallowed: a shell that ends with an error or a lost sandbox ends all the same
        })
        .then(async () => {
            const current = getShell(sessionId, shellId)
            if (!current || current.pid !== pid) return
            deleteShell(sessionId, shellId)
            const state = await E2BSandboxService.readSandboxState(sessionId)
            const status = toTerminalStatus(state)
            if (status !== 'ready') {
                for (const shell of shellsOf(sessionId)) deleteShell(sessionId, shell.shellId)
            }
            if (shellsOf(sessionId).length === 0) {
                E2BSandboxService.forgetSessionSandbox(sessionId)
                await releaseSession(sessionId)
            }
            await publishShells(sessionId)
            await publishStatus(sessionId, status)
        })
        .catch((error: unknown) => {
            console.warn(`[TerminalBridgeService] shell end of ${sessionId}/${shellId}:`, error)
        })
}

const ensurePtySession = async (
    data: EnsurePtySessionInput
): Promise<TerminalPtySession | null> => {
    const { sessionId, shellId = DEFAULT_SHELL_ID, cols, rows, sandbox: explicitSandbox } = data

    const existing = getShell(sessionId, shellId)
    if (existing && existing.pid > 0) {
        return existing
    }
    if (existing?.isSpawning) {
        return existing
    }

    const sandbox = explicitSandbox || (await E2BSandboxService.getSessionSandbox({ sessionId }))
    if (!sandbox) {
        if (!existing) {
            const pendingSession = newPtySession(sessionId, shellId, cols, rows)
            putShell(pendingSession)
            return pendingSession
        }
        return existing
    }

    const session: TerminalPtySession = existing || newPtySession(sessionId, shellId, cols, rows)
    // the first shell of the session: the terminal says it starts, then that it is ready
    const startsTerminal = !shellsOf(sessionId).some(
        (shell) => shell.shellId !== shellId && shell.pid > 0
    )

    session.isSpawning = true
    putShell(session)

    const effectiveCols = cols || session.cols || 80
    const effectiveRows = rows || session.rows || 24

    try {
        let handle: any = null
        let pid = 0

        if (sandbox.pty && typeof sandbox.pty.create === 'function') {
            // F2: a new shell beside a running one does not cover the terminal with "starting"
            if (startsTerminal) await publishStatus(sessionId, 'starting')
            const openPty = (cwd: string) => {
                const decoder = new TextDecoder('utf-8')
                return sandbox.pty.create({
                    cols: effectiveCols,
                    rows: effectiveRows,
                    cwd,
                    // no time limit: the shell lives as long as the sandbox (the default is 60 s)
                    timeoutMs: 0,
                    envs: {
                        TERM: 'xterm-256color',
                        COLORTERM: 'truecolor',
                    },
                    onData: (chunk: Uint8Array | string) => {
                        void handleOutputChunk(sessionId, shellId, chunk, decoder)
                    },
                })
            }
            // a session with no repository has no /workspace: the shell opens in the home folder
            handle = await openPty(WORKSPACE_DIR).catch((error: unknown) => {
                console.warn(
                    `[TerminalBridgeService] ${shellId} of ${sessionId} opens in ${HOME_DIR}:`,
                    error
                )
                return openPty(HOME_DIR)
            })
            pid = handle?.pid || 1
        }

        session.pid = pid
        session.handle = handle
        session.sandbox = sandbox
        session.isSpawning = false
        session.cols = effectiveCols
        session.rows = effectiveRows

        // the keys typed while the shell started go first, in one send, before any new key
        if (session.inputQueue.length > 0) {
            addKeys(session, session.inputQueue.join(''))
            session.inputQueue = []
            await sendKeys(session)
        }

        if (pid > 0) {
            if (startsTerminal) await publishStatus(sessionId, 'ready')
            watchShellEnd(sessionId, shellId, handle, pid)
        }
        return session
    } catch (err) {
        session.isSpawning = false
        // W1: keys for a shell that did not start never run later
        session.inputQueue = []
        console.error(
            `[TerminalBridgeService] Failed to create PTY ${shellId} for session ${sessionId}:`,
            err
        )
        return session
    }
}

/**
 * No shell can start now: say why, and give the session up. The keys that waited for a
 * shell are dropped (W1): they must not run when the computer starts again, maybe days later.
 * While another shell of the session runs or starts here, the session stays with this worker
 * (W4): another worker that claims it would end that shell.
 */
const reportNoShell = async (sessionId: string) => {
    for (const shell of shellsOf(sessionId)) {
        if (shell.pid <= 0) shell.inputQueue = []
    }
    const state = await E2BSandboxService.readSandboxState(sessionId)
    const status = toTerminalStatus(state)
    if (shellsOf(sessionId).some((shell) => shell.pid > 0 || shell.isSpawning)) {
        // one failed shell, or a state that could not be read, does not cover a live terminal
        // with "starting" or "none". a pause is true for every shell
        if (status === 'ready' || status === 'paused') await publishStatus(sessionId, status)
        return
    }
    await publishStatus(sessionId, status)
    await releaseSession(sessionId)
}

/** a shell that takes keys now */
const isRunning = (shell: TerminalPtySession): boolean => shell.pid > 0 && !shell.isSpawning

const handleTerminalInput = async (data: HandleTerminalInputInput): Promise<void> => {
    const { sessionId, shellId = DEFAULT_SHELL_ID, data: inputData } = data
    if (!inputData || !SHELL_ID.test(shellId)) return

    // a running shell: the keys skip the session's job queue, so a new shell, a resize or
    // the keys of another shell never wait behind them (B3). They are added before any
    // await, so they keep the order they came in.
    const running = getShell(sessionId, shellId)
    if (running && isRunning(running)) {
        addKeys(running, inputData)
        if (!(await isOwner(sessionId))) {
            running.outbox = ''
            return
        }
        keepAliveForInput(sessionId)
        await sendKeys(running)
        return
    }

    await jobs.run(sessionId, async () => {
        if (!(await isOwner(sessionId))) return
        keepAliveForInput(sessionId)

        const current = getShell(sessionId, shellId)
        if (current && isRunning(current)) {
            addKeys(current, inputData)
            await sendKeys(current)
            return
        }

        // a shell that ended (exit) starts again on the next key, up to the shell limit
        if (!current && shellsOf(sessionId).length >= MAX_SHELLS) return
        const session = current || newPtySession(sessionId, shellId)
        putShell(session)
        queueInput(session, inputData)
        if (session.isSpawning) return
        const ready = await ensurePtySession({ sessionId, shellId })
        if (!ready?.pid) {
            await reportNoShell(sessionId)
            return
        }
        if (!current) await publishShells(sessionId)
    })
}

const handleTerminalResize = async (data: HandleTerminalResizeInput): Promise<void> => {
    const { sessionId, shellId = DEFAULT_SHELL_ID, cols, rows } = data
    // W6: the server checks the size too; a bad one never reaches the saved size or the PTY
    if (!isTerminalSize(cols) || !isTerminalSize(rows)) return
    await jobs.run(sessionId, async () => {
        const session = getShell(sessionId, shellId)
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

/** the old output of one shell: only to the socket that opened the terminal (B4) */
const replayShell = async (shell: TerminalPtySession, socketId?: string): Promise<void> => {
    const data = withoutQueries(shell.buffer)
    if (!data) return
    if (!socketId) {
        await broadcastTerminalData(shell.sessionId, shell.shellId, data)
        return
    }
    await publish(
        `session_terminal_replay:${shell.sessionId}`,
        JSON.stringify({
            socketId,
            data,
            ...(shell.shellId !== DEFAULT_SHELL_ID && { shellId: shell.shellId }),
        })
    )
}

const handleTerminalAttach = async (data: HandleTerminalAttachInput): Promise<void> => {
    const { sessionId, socketId, refresh } = data
    // every worker keeps the list, so the one that starts the sandbox knows to make a shell
    viewers.add(sessionId, socketId)
    if (refresh) return

    await jobs.run(sessionId, async () => {
        if (!(await isOwner(sessionId))) return
        // every shell the session has comes back (TM2-B); a session with none gets Shell 1
        const known = shellsOf(sessionId)
        const wanted = known.length > 0 ? known.map((shell) => shell.shellId) : [DEFAULT_SHELL_ID]
        for (const shellId of wanted) {
            await ensurePtySession({ sessionId, shellId })
        }
        const shells = shellsOf(sessionId).filter((shell) => shell.pid > 0)
        if (shells.length === 0) {
            await reportNoShell(sessionId)
            return
        }

        for (const shell of shells) shell.attachedCount += 1
        await publishStatus(sessionId, 'ready')
        await publishShells(sessionId)
        for (const shell of shells) await replayShell(shell, socketId)
    })
}

const handleTerminalDetach = async (data: HandleTerminalDetachInput): Promise<void> => {
    const { sessionId, socketId } = data
    viewers.remove(sessionId, socketId)
    for (const shell of shellsOf(sessionId)) {
        shell.attachedCount = Math.max(0, shell.attachedCount - 1)
    }
}

/** the lowest free shell id, or null at the limit of 4 */
const freeShellId = (sessionId: string): string | null => {
    for (let n = 1; n <= MAX_SHELLS; n += 1) {
        const id = `s${n}`
        if (!getShell(sessionId, id)) return id
    }
    return null
}

/** the + and the ⋯ menu of a shell (TM2-B): new shell, rename, clear, close */
const handleShellAction = async (data: HandleShellActionInput): Promise<void> => {
    const { sessionId, action, shellId, name } = data
    if (shellId !== undefined && !SHELL_ID.test(shellId)) return
    await jobs.run(sessionId, async () => {
        if (!(await isOwner(sessionId))) return
        switch (action) {
            case 'create': {
                const id = freeShellId(sessionId)
                if (!id) break
                const like = shellsOf(sessionId)[0]
                const shell = await ensurePtySession({
                    sessionId,
                    shellId: id,
                    cols: like?.cols,
                    rows: like?.rows,
                })
                if (!shell?.pid) {
                    deleteShell(sessionId, id)
                    await reportNoShell(sessionId)
                    return
                }
                shell.attachedCount = like?.attachedCount ?? 0
                break
            }
            case 'rename': {
                const shell = shellId ? getShell(sessionId, shellId) : undefined
                const clean = cleanShellName(name)
                if (!shell || !clean) return
                shell.name = clean
                break
            }
            case 'clear': {
                const shell = shellId ? getShell(sessionId, shellId) : undefined
                // the web clears its screen; the replay after a reload starts empty too
                if (shell) shell.buffer = ''
                return
            }
            case 'close': {
                const shell = shellId ? getShell(sessionId, shellId) : undefined
                if (!shell) return
                deleteShell(sessionId, shell.shellId)
                await killShell(shell)
                break
            }
            default:
                return
        }
        await publishShells(sessionId)
    })
}

const onSandboxReady = async (data: OnSandboxReadyInput): Promise<void> => {
    const { sessionId, sandbox } = data
    await jobs.run(sessionId, async () => {
        const existing = shellsOf(sessionId)
        const wanted =
            viewers.count(sessionId) > 0 ||
            existing.some((shell) => shell.inputQueue.length > 0 || shell.attachedCount > 0)
        if (!wanted) {
            await publishStatus(sessionId, 'ready')
            return
        }
        // this worker holds the sandbox now: it claims at once
        forgetOwnership(sessionId)
        if (!(await isOwner(sessionId))) return
        for (const shell of existing) {
            // a shell of the sandbox before the pause is gone
            if (shell.pid > 0 && shell.sandbox !== sandbox) deleteShell(sessionId, shell.shellId)
        }
        const left = shellsOf(sessionId)
        const shellIds = left.length > 0 ? left.map((shell) => shell.shellId) : [DEFAULT_SHELL_ID]
        for (const shellId of shellIds) {
            const current = getShell(sessionId, shellId)
            await ensurePtySession({
                sessionId,
                shellId,
                cols: current?.cols,
                rows: current?.rows,
                sandbox,
            })
        }
        await publishShells(sessionId)
    })
}

const destroyPtySession = async (data: DestroyPtySessionInput): Promise<void> => {
    const { sessionId, status } = data
    const shells = shellsOf(sessionId)
    ptySessions.delete(sessionId)
    for (const shell of shells) await killShell(shell)
    E2BSandboxService.forgetSessionSandbox(sessionId)
    await releaseSession(sessionId)
    if (status) await publishStatus(sessionId, status)
}

/**
 * Forgets what this worker still holds of terminals it does not serve (W10, #664): a claim
 * that ran out, and the place of a shell that never started and nobody looks at. A session
 * that ends on another worker says nothing here, so they would stay until a restart.
 */
const forgetOldSessions = (): void => {
    const now = Date.now()
    for (const claims of [ownerUntil, notOwnerUntil]) {
        for (const [sessionId, until] of claims) {
            if (until <= now) claims.delete(sessionId)
        }
    }
    for (const sessionId of Array.from(ptySessions.keys())) {
        if (viewers.count(sessionId) > 0) continue
        for (const shell of shellsOf(sessionId)) {
            const isWaiting = shell.isSpawning || shell.inputQueue.length > 0
            if (shell.pid <= 0 && !isWaiting) deleteShell(sessionId, shell.shellId)
        }
    }
}

/** keeps the claim of every shell this worker serves; a lost claim ends the shells here */
const refreshOwnedSessions = async (): Promise<void> => {
    forgetOldSessions()
    for (const sessionId of Array.from(ptySessions.keys())) {
        if (!shellsOf(sessionId).some((shell) => shell.pid > 0)) continue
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
    'session_terminal_shell:*',
]

const SHELL_ACTIONS = ['create', 'rename', 'clear', 'close']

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
                const target = readShellChannel('session_terminal_input:', channel)
                if (!target) return
                await handleTerminalInput({ ...target, data: message })
            } else if (pattern === 'session_terminal_resize:*') {
                const sessionId = channel.replace('session_terminal_resize:', '')
                const parsed = JSON.parse(message)
                await handleTerminalResize({
                    sessionId,
                    shellId: typeof parsed.shellId === 'string' ? parsed.shellId : undefined,
                    cols: parsed.cols,
                    rows: parsed.rows,
                })
            } else if (pattern === 'session_terminal_attach:*') {
                const sessionId = channel.replace('session_terminal_attach:', '')
                await handleTerminalAttach({ sessionId, ...readViewerMessage(message) })
            } else if (pattern === 'session_terminal_detach:*') {
                const sessionId = channel.replace('session_terminal_detach:', '')
                await handleTerminalDetach({ sessionId, ...readViewerMessage(message) })
            } else if (pattern === 'session_terminal_shell:*') {
                const sessionId = channel.replace('session_terminal_shell:', '')
                const parsed = JSON.parse(message || '{}')
                if (!SHELL_ACTIONS.includes(parsed.action)) return
                await handleShellAction({
                    sessionId,
                    action: parsed.action,
                    shellId: typeof parsed.shellId === 'string' ? parsed.shellId : undefined,
                    name: typeof parsed.name === 'string' ? parsed.name : undefined,
                })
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

const getPtySession = (
    sessionId: string,
    shellId: string = DEFAULT_SHELL_ID
): TerminalPtySession | undefined => getShell(sessionId, shellId)

/** how many sessions each list holds, for tests */
const countHeld = () => ({
    shells: ptySessions.size,
    owned: ownerUntil.size,
    notOwned: notOwnerUntil.size,
})

/** the shells of a session, for tests and the shell switch */
const listShells = (sessionId: string): TerminalShellInfo[] => shellsOf(sessionId).map(toShellInfo)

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
    handleShellAction,
    onSandboxReady,
    destroyPtySession,
    publishStatus,
    getPtySession,
    listShells,
    refreshOwnedSessions,
    countHeld,
    setMockRedisPublisher,
    setMockRedisSubscriber,
    resetForTesting,
}
