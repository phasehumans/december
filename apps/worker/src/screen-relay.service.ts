import Redis from 'ioredis'

import {
    SCREENCAST_SCRIPT,
    SCREENCAST_SCRIPT_PATH,
    SCREEN_FRAME_MARKER,
    SCREEN_IDLE_LINE,
} from './browser-runner-script'
import { E2BSandboxService } from './e2b-sandbox.service'
import { subscribeWhenReady } from './redis-subscriber'
import { KeyedQueue, ViewerSet, claimOwner, refreshOwner, releaseOwner } from './session-owner'

import type { OwnerRedis } from './session-owner'

/**
 * The live Computer tab (CV-B). While someone looks at a session's Computer tab, one
 * worker runs the screencast script in the sandbox and sends its frames to the server,
 * which sends them to the open tabs. Nothing runs while nobody looks.
 */

// one run of the script at most; a viewer that stays gets a new one
const SCREENCAST_MAX_MS = 10 * 60 * 1000
const OWNER_REFRESH_MS = 15_000
// a frame larger than this is dropped (1024 wide JPEG frames are far smaller)
const MAX_FRAME_LENGTH = 1_500_000

type ScreenStatus = 'idle' | 'live'

type ScreenStream = {
    handle: any
    status: ScreenStatus | null
    stopping: boolean
}

const viewers = new ViewerSet()
const jobs = new KeyedQueue()
const streams = new Map<string, ScreenStream>()
const scriptWritten = new WeakSet<object>()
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
    if (mockRedisPubOverride) return mockRedisPubOverride
    if (!redisPub) {
        redisPub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisPub.on('error', () => {
            // Intentionally swallowed: the connection retries by itself
        })
        redisPub.connect().catch(() => {
            // Intentionally swallowed: redis is offline (tests); the client tries again
        })
    }
    return redisPub
}

const getRedisSub = (): Redis => {
    if (mockRedisSubOverride) return mockRedisSubOverride
    if (!redisSub) {
        redisSub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisSub.on('error', () => {
            // Intentionally swallowed: the connection retries by itself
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
        // Intentionally swallowed: a lost frame is followed by the next one
    }
}

const ownerKey = (sessionId: string) => `screen_owner:${sessionId}`

const publishStatus = async (sessionId: string, status: ScreenStatus) => {
    await publish(`session_screen_status:${sessionId}`, JSON.stringify({ status }))
}

/**
 * Reads the lines of the script. Returns the part of the last line that has not ended yet.
 */
export const readScreenLines = (data: {
    buffer: string
    chunk: string
    onFrame: (json: string) => void
    onIdle: () => void
}): string => {
    const { buffer, chunk, onFrame, onIdle } = data
    const text = buffer + chunk
    const lines = text.split('\n')
    const rest = lines.pop() ?? ''
    for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith(SCREEN_FRAME_MARKER)) {
            const json = trimmed.slice(SCREEN_FRAME_MARKER.length)
            if (json.length <= MAX_FRAME_LENGTH) onFrame(json)
        } else if (trimmed === SCREEN_IDLE_LINE) {
            onIdle()
        }
    }
    // a line that never ends (a broken script) is not kept for ever
    return rest.length > MAX_FRAME_LENGTH ? '' : rest
}

const setStatus = async (sessionId: string, stream: ScreenStream, status: ScreenStatus) => {
    if (stream.status === status) return
    stream.status = status
    await publishStatus(sessionId, status)
}

const writeScript = async (sandbox: any) => {
    if (scriptWritten.has(sandbox)) return
    const base64Script = Buffer.from(SCREENCAST_SCRIPT).toString('base64')
    await sandbox.commands.run(`echo '${base64Script}' | base64 -d > ${SCREENCAST_SCRIPT_PATH}`, {
        timeoutMs: 30_000,
    })
    scriptWritten.add(sandbox)
}

const stopStream = async (sessionId: string) => {
    const stream = streams.get(sessionId)
    streams.delete(sessionId)
    if (stream) {
        stream.stopping = true
        if (stream.handle && typeof stream.handle.kill === 'function') {
            await Promise.resolve(stream.handle.kill()).catch(() => {
                // Intentionally swallowed: the script may have ended already
            })
        }
    }
    await releaseOwner({ redis: getRedisPub() as unknown as OwnerRedis, key: ownerKey(sessionId) })
}

/** starts the frames of a session when someone looks and no worker sends them yet */
const startStream = async (sessionId: string) => {
    if (streams.has(sessionId) || viewers.count(sessionId) === 0) return

    const owned = await claimOwner({
        redis: getRedisPub() as unknown as OwnerRedis,
        key: ownerKey(sessionId),
        hasLocal: Boolean(E2BSandboxService.getActiveSandbox(sessionId)),
    })
    if (!owned) return

    const sandbox = await E2BSandboxService.getSessionSandbox({ sessionId })
    if (!sandbox?.commands || typeof sandbox.commands.run !== 'function') {
        // a paused or stopped computer has no browser to show
        await publishStatus(sessionId, 'idle')
        await releaseOwner({
            redis: getRedisPub() as unknown as OwnerRedis,
            key: ownerKey(sessionId),
        })
        return
    }

    const stream: ScreenStream = { handle: null, status: null, stopping: false }
    streams.set(sessionId, stream)
    let buffer = ''
    try {
        await writeScript(sandbox)
        stream.handle = await sandbox.commands.run(
            `node ${SCREENCAST_SCRIPT_PATH} ${SCREENCAST_MAX_MS}`,
            {
                background: true,
                cwd: '/tmp',
                // the script ends itself after SCREENCAST_MAX_MS
                timeoutMs: 0,
                onStdout: (chunk: string) => {
                    buffer = readScreenLines({
                        buffer,
                        chunk: typeof chunk === 'string' ? chunk : String(chunk),
                        onFrame: (json) => {
                            void setStatus(sessionId, stream, 'live')
                            void publish(`session_screen_frame:${sessionId}`, json)
                        },
                        onIdle: () => {
                            void setStatus(sessionId, stream, 'idle')
                        },
                    })
                },
            }
        )
    } catch (error) {
        console.warn(
            `[ScreenRelay] could not start the screencast of ${sessionId}:`,
            (error as Error)?.message || error
        )
        streams.delete(sessionId)
        await publishStatus(sessionId, 'idle')
        await releaseOwner({
            redis: getRedisPub() as unknown as OwnerRedis,
            key: ownerKey(sessionId),
        })
        return
    }

    const handle = stream.handle
    if (handle && typeof handle.wait === 'function') {
        Promise.resolve()
            .then(() => handle.wait())
            .catch(() => {
                // Intentionally swallowed: killed, timed out or the sandbox paused: it ends all the same
            })
            .then(async () => {
                if (streams.get(sessionId) !== stream) return
                streams.delete(sessionId)
                if (!stream.stopping) await publishStatus(sessionId, 'idle')
                await releaseOwner({
                    redis: getRedisPub() as unknown as OwnerRedis,
                    key: ownerKey(sessionId),
                })
                // the next refresh of a viewer that stays starts a new one
            })
            .catch((error: unknown) => {
                console.warn(`[ScreenRelay] end of the screencast of ${sessionId}:`, error)
            })
    }
}

const handleScreenAttach = async (data: {
    sessionId: string
    socketId?: string
    refresh?: boolean
}) => {
    const { sessionId, socketId } = data
    viewers.add(sessionId, socketId)
    if (streams.has(sessionId)) return
    await jobs.run(sessionId, () => startStream(sessionId))
}

const handleScreenDetach = async (data: { sessionId: string; socketId?: string }) => {
    const { sessionId, socketId } = data
    viewers.remove(sessionId, socketId)
    if (viewers.count(sessionId) > 0) return
    await jobs.run(sessionId, () => stopStream(sessionId))
}

/** ends the frames nobody looks at, and the ones another worker took over */
const refreshStreams = async () => {
    for (const sessionId of Array.from(streams.keys())) {
        if (viewers.count(sessionId) === 0) {
            await jobs.run(sessionId, () => stopStream(sessionId))
            continue
        }
        const still = await refreshOwner({
            redis: getRedisPub() as unknown as OwnerRedis,
            key: ownerKey(sessionId),
        })
        if (!still) {
            const stream = streams.get(sessionId)
            streams.delete(sessionId)
            if (stream?.handle && typeof stream.handle.kill === 'function') {
                stream.stopping = true
                await Promise.resolve(stream.handle.kill()).catch(() => {
                    // Intentionally swallowed: the script may have ended already
                })
            }
        }
    }
}

const PATTERNS = ['session_screen_attach:*', 'session_screen_detach:*']

const start = async (): Promise<void> => {
    const sub = getRedisSub()
    subscribeWhenReady({
        client: sub,
        subscribe: () => sub.psubscribe(...PATTERNS),
        label: 'ScreenRelay',
    })
    sub.on('pmessage', async (pattern: string, channel: string, message: string) => {
        try {
            const parsed = JSON.parse(message || '{}')
            const socketId = typeof parsed.socketId === 'string' ? parsed.socketId : undefined
            if (pattern === 'session_screen_attach:*') {
                const sessionId = channel.replace('session_screen_attach:', '')
                await handleScreenAttach({ sessionId, socketId, refresh: parsed.refresh === true })
            } else if (pattern === 'session_screen_detach:*') {
                const sessionId = channel.replace('session_screen_detach:', '')
                await handleScreenDetach({ sessionId, socketId })
            }
        } catch (error) {
            console.error(`[ScreenRelay] Error processing message on ${channel}:`, error)
        }
    })
    if (!refreshTimer) {
        refreshTimer = setInterval(() => {
            void refreshStreams().catch((error: unknown) => {
                console.warn('[ScreenRelay] refresh failed:', error)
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
    for (const sessionId of Array.from(streams.keys())) {
        await stopStream(sessionId)
    }
    viewers.clear()
    if (redisSub) {
        try {
            await redisSub.punsubscribe(...PATTERNS)
            await redisSub.quit()
        } catch {
            // Intentionally swallowed: the worker stops anyway
        }
        redisSub = null
    }
    if (redisPub) {
        try {
            await redisPub.quit()
        } catch {
            // Intentionally swallowed: the worker stops anyway
        }
        redisPub = null
    }
}

const isStreaming = (sessionId: string) => streams.has(sessionId)

const resetForTesting = () => {
    streams.clear()
    viewers.clear()
    mockRedisPubOverride = null
    mockRedisSubOverride = null
}

export const ScreenRelayService = {
    start,
    stop,
    handleScreenAttach,
    handleScreenDetach,
    refreshStreams,
    isStreaming,
    setMockRedisPublisher,
    setMockRedisSubscriber,
    resetForTesting,
}
