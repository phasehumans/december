import { parseScreenSizeLine } from '@december/shared'

import type {
    PongWatch,
    RfbFilterResult,
    RfbInputFilter,
    ScreenSizeView,
    TicketLimitKey,
    ToScreenMachine,
} from './screen.types'
import type { ScreenMachine } from '@december/shared'

/**
 * The client side of an RFB (VNC) stream, read message by message, so the proxy drops every
 * key, click and clipboard of the browser: the screen is view only (TK1-B, IN3-A), and
 * Xvnc refuses input from VNC clients too. The handshake and the frame requests still pass
 * (the stream needs them). A stream it cannot read (another protocol version, a security
 * type or a message it does not know) is an error: the proxy closes the socket rather than
 * pass input it cannot see.
 *
 * RFB 3.7 / 3.8 client to server: ProtocolVersion (12 bytes), the security type (1), the
 * VNC auth response (16, type 2 only), ClientInit (1), then messages:
 * 0 SetPixelFormat, 2 SetEncodings, 3 FramebufferUpdateRequest, 4 KeyEvent, 5 PointerEvent,
 * 6 ClientCutText, 150 EnableContinuousUpdates, 248 ClientFence, 250 xvp, 251
 * SetDesktopSize, 255 QEMU (extended key event, audio).
 */

/** the 409 words of the screen routes (the tab shows them) */
export const NO_MACHINE_MESSAGE = 'This session has no machine. Send a message to start one.'
export const PAUSED_MESSAGE = 'The computer is paused. Resume it to see this.'
export const STARTING_MESSAGE = 'The computer is starting. Try again in a moment.'
export const SCREEN_OFF_MESSAGE = 'The screen is not on. Start it first.'

/**
 * never passed: keys, pointer, clipboard, screen size, QEMU keys (input), and xvp (asks
 * the server to shut down or reboot)
 */
export const RFB_BLOCKED_TYPES = new Set([4, 5, 6, 250, 251, 255])
/** a clipboard text or a partial message larger than this closes the socket */
export const RFB_MAX_MESSAGE_BYTES = 1024 * 1024

const VERSION_PATTERN = /^RFB 003\.00[78]\n$/

/**
 * The length of the message at the start of `buffer`: a number of bytes, `null` while the
 * header is not all there, or `-1` for a message this reader does not know.
 */
export const rfbClientMessageLength = (buffer: Buffer): number | null => {
    if (buffer.length < 1) return null
    const type = buffer.readUInt8(0)
    switch (type) {
        case 0:
            return 20
        case 2: {
            if (buffer.length < 4) return null
            return 4 + 4 * buffer.readUInt16BE(2)
        }
        case 3:
            return 10
        case 4:
            return 8
        case 5:
            return 6
        case 6: {
            if (buffer.length < 8) return null
            // a negative length is the extended clipboard: its size is the absolute value
            return 8 + Math.abs(buffer.readInt32BE(4))
        }
        case 150:
            return 10
        case 248: {
            if (buffer.length < 9) return null
            return 9 + buffer.readUInt8(8)
        }
        case 250:
            return 4
        case 251: {
            if (buffer.length < 8) return null
            return 8 + 16 * buffer.readUInt8(6)
        }
        case 255: {
            if (buffer.length < 2) return null
            const subtype = buffer.readUInt8(1)
            if (subtype === 0) return 12
            if (subtype === 1) {
                if (buffer.length < 4) return null
                const operation = buffer.readUInt16BE(2)
                if (operation === 0 || operation === 1) return 4
                if (operation === 2) return 10
            }
            return -1
        }
        default:
            return -1
    }
}

type Phase = 'version' | 'security' | 'auth' | 'init' | 'normal' | 'failed'

/** a reader for one socket; `push` each binary message of the browser in order */
export const createRfbInputFilter = (): RfbInputFilter => {
    let phase: Phase = 'version'
    let pending: Buffer = Buffer.alloc(0)

    const fail = (error: string, dropped: number): RfbFilterResult => {
        phase = 'failed'
        pending = Buffer.alloc(0)
        return { forward: null, dropped, error }
    }

    const push = (chunk: Buffer): RfbFilterResult => {
        if (phase === 'failed') return fail('the stream was closed', 0)
        pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
        const parts: Buffer[] = []
        let dropped = 0

        for (;;) {
            if (phase === 'version') {
                if (pending.length < 12) break
                const version = pending.subarray(0, 12).toString('latin1')
                if (!VERSION_PATTERN.test(version)) return fail('unsupported RFB version', dropped)
                parts.push(pending.subarray(0, 12))
                pending = pending.subarray(12)
                phase = 'security'
                continue
            }
            if (phase === 'security') {
                if (pending.length < 1) break
                const securityType = pending.readUInt8(0)
                // 1 None, 2 VNC auth: x11vnc with a password offers only 2
                if (securityType !== 1 && securityType !== 2) {
                    return fail(`unsupported security type ${securityType}`, dropped)
                }
                parts.push(pending.subarray(0, 1))
                pending = pending.subarray(1)
                phase = securityType === 2 ? 'auth' : 'init'
                continue
            }
            if (phase === 'auth') {
                if (pending.length < 16) break
                parts.push(pending.subarray(0, 16))
                pending = pending.subarray(16)
                phase = 'init'
                continue
            }
            if (phase === 'init') {
                if (pending.length < 1) break
                parts.push(pending.subarray(0, 1))
                pending = pending.subarray(1)
                phase = 'normal'
                continue
            }
            // normal messages
            if (pending.length === 0) break
            const length = rfbClientMessageLength(pending)
            if (length === -1) {
                return fail(`unknown RFB message ${pending.readUInt8(0)}`, dropped)
            }
            if (length !== null && length > RFB_MAX_MESSAGE_BYTES) {
                return fail('RFB message too large', dropped)
            }
            if (length === null || pending.length < length) {
                if (pending.length > RFB_MAX_MESSAGE_BYTES) {
                    return fail('RFB message too large', dropped)
                }
                break
            }
            const type = pending.readUInt8(0)
            const message = pending.subarray(0, length)
            pending = pending.subarray(length)
            if (RFB_BLOCKED_TYPES.has(type)) {
                dropped += 1
                continue
            }
            parts.push(message)
        }

        // the rest waits for the next chunk: copied, so the socket's buffer can be reused
        if (pending.length > 0) pending = Buffer.from(pending)
        const forward =
            parts.length === 0 ? null : parts.length === 1 ? parts[0]! : Buffer.concat(parts)
        return { forward, dropped }
    }

    return { push }
}

/** the websocket url of the sandbox's websockify, from the host the worker saved */
export const toScreenUpstreamUrl = (host: string, token?: string | null): string => {
    const base = /^wss?:\/\//.test(host)
        ? host
        : `wss://${host.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/websockify`
    if (!token) return base
    // websockify's TokenFile plugin opens the VNC only for this secret
    const url = new URL(base)
    url.searchParams.set('token', token)
    return url.toString()
}

/** `/api/v1/session/<id>/screen/ws` (or /sessions/): the session id, else null */
export const parseScreenWsPath = (
    url: string | undefined
): {
    sessionId: string
    ticket: string | null
} | null => {
    if (!url) return null
    let parsed: URL
    try {
        parsed = new URL(url, 'http://localhost')
    } catch {
        // Intentionally swallowed: not a url, not ours
        return null
    }
    const match = /^\/api\/v1\/sessions?\/([A-Za-z0-9_-]{1,128})\/screen\/ws\/?$/.exec(
        parsed.pathname
    )
    if (!match) return null
    return { sessionId: match[1]!, ticket: parsed.searchParams.get('ticket') }
}

/** the ws path the web opens with a ticket */
export const toScreenWsPath = (sessionId: string, ticket: string): string =>
    `/api/v1/session/${encodeURIComponent(sessionId)}/screen/ws?ticket=${encodeURIComponent(ticket)}`

const SIZE_MARKER = 'DECEMBER_SCREEN_SIZE:'

/**
 * The size of the screen now (SZ1-C) and who set it: `december-screen size` prints
 * `DECEMBER_SCREEN_SIZE:<W>x<H> <tab|user>` (a size changed on the desktop is the user's).
 * An older template prints nothing: the X screen's own size then, as the user's. `off` when
 * the screen is not live. Exits 0.
 */
export const READ_SCREEN_SIZE_SCRIPT = [
    `if ! command -v december-screen >/dev/null 2>&1 || [ "$(december-screen status 2>/dev/null)" != live ]; then echo ${SIZE_MARKER}off; exit 0; fi`,
    `OUT=$(december-screen size 2>/dev/null | grep '^${SIZE_MARKER}')`,
    `if [ -n "$OUT" ]; then echo "$OUT"; else echo "${SIZE_MARKER}$(DISPLAY=:0 xdotool getdisplaygeometry 2>/dev/null | tr ' ' x) user"; fi`,
].join('\n')

/** the size READ_SCREEN_SIZE_SCRIPT printed, or null (off, or not a size) */
export const parseScreenSizeOutput = (output: string): ScreenSizeView | null => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(SIZE_MARKER))
    return parseScreenSizeLine(line?.slice(SIZE_MARKER.length))
}

/**
 * RN9: the key of the ticket limit: one count per user and session, so a session that
 * reconnects often does not lock the user's other tabs out. null (no user, or no session
 * id of a sane length) counts by the user, as every other limit does.
 */
export const toTicketLimitKey = (data: TicketLimitKey): string | null => {
    const { userId, sessionId } = data
    if (!userId || typeof sessionId !== 'string') return null
    if (sessionId.length === 0 || sessionId.length > 64) return null
    return `user:${userId}:session:${sessionId}`
}

/** RN8: this many pings in a row with no answer and the link counts as dead */
export const SCREEN_MAX_MISSED_PONGS = 2

/**
 * RN8: the proxy pings the browser and websockify every 25 s. `beat` runs before each ping:
 * false when the last `limit` pings got no answer (close the stream), else the ping about
 * to be sent is counted. `heard` (a pong, or any message) clears the count.
 */
export const createPongWatch = (limit: number = SCREEN_MAX_MISSED_PONGS): PongWatch => {
    let unanswered = 0
    return {
        beat: () => {
            if (unanswered >= limit) return false
            unanswered += 1
            return true
        },
        heard: () => {
            unanswered = 0
        },
    }
}

/** IM1-B: a screen someone watches keeps its sandbox awake this long after a socket opens */
export const WATCH_AWAKE_MS = 60 * 60 * 1000

/**
 * IM1-B: whether an open screen socket touches the sandbox's activity now. Watching keeps
 * the computer awake, every `everyMs`, until 60 min after the newest socket opened.
 */
export const watchKeepsAwake = (data: {
    now: number
    openedAt: number[]
    lastTouchAt: number | null
    everyMs: number
}): boolean => {
    const { now, openedAt, lastTouchAt, everyMs } = data
    if (openedAt.length === 0) return false
    const since = Math.max(...openedAt)
    if (now - since >= WATCH_AWAKE_MS) return false
    return now - (lastTouchAt ?? 0) >= everyMs
}

/** the screen and computer events a Computer tab applies: each must name its session (Q1) */
const SESSION_SCOPED_EVENTS = new Set([
    'ScreenStatus',
    'ScreenSize',
    'ComputerStep',
    'SandboxStatus',
])

/**
 * A screen or computer event relayed from `session_events:<id>` gets the session id of its
 * channel when it has none. A page's socket stays in the room of every session it opened,
 * so a tab of another session drops it by this id.
 */
export const withEventSessionId = (event: unknown, sessionId: string): unknown => {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return event
    const record = event as Record<string, unknown>
    if (typeof record.type !== 'string' || !SESSION_SCOPED_EVENTS.has(record.type)) return event
    if (typeof record.sessionId === 'string' && record.sessionId) return event
    return { ...record, sessionId }
}

/**
 * A starting screen whose state was not written for this long is left over from a start
 * that died (a worker that stopped): it counts as off, so Start queues a new one (Q5). A
 * start writes its state on each step and holds its lock for 120 s.
 */
export const SCREEN_START_STALE_MS = 150_000

export const isStaleStart = (state: { status: string; at: number }, now: number): boolean =>
    state.status === 'starting' && now - state.at > SCREEN_START_STALE_MS

/** the code of a screen route refused while the worker pauses the computer (E #1) */
export const PAUSING_CODE = 'pausing'

/**
 * E #2: a start error saved before the sandbox last started or woke ran into the pause
 * before it; the screen of this wake has not failed
 */
export const isOlderThanWake = (
    failed: { at?: number },
    session: { sandboxStartedAt?: Date | null }
): boolean =>
    Boolean(
        session.sandboxStartedAt &&
        typeof failed.at === 'number' &&
        failed.at < session.sandboxStartedAt.getTime()
    )

/**
 * LB1-E: `machine` of GET /screen. The facts are those the worker read on this sandbox
 * (facts of another sandbox, or none: null). `startedAt` is the session's
 * sandboxStartedAt, which the worker sets at every start and wake, while the computer runs.
 */
export const toScreenMachine = (data: ToScreenMachine): ScreenMachine => {
    const { saved, session } = data
    const facts = saved && session.vmId && saved.sandboxId === session.vmId ? saved : null
    const runs = session.sandboxStatus === 'RUNNING' && Boolean(session.vmId)
    return {
        os: facts?.os ?? null,
        osId: facts?.osId ?? null,
        cpuCount: facts?.cpuCount ?? null,
        memoryMb: facts?.memoryMb ?? null,
        startedAt: runs && session.sandboxStartedAt ? session.sandboxStartedAt.toISOString() : null,
    }
}
