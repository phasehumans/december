import { randomBytes } from 'node:crypto'

import { DEFAULT_SCREEN_SIZE, SCREEN_CONTROL_TTL_SECONDS, screenUseMinutes } from '@december/shared'
import { enqueueJob, publishEvent } from '@december/shared/queue'

import { AppError } from '../../shared/appError'
import { claimOnce } from '../../shared/claim-once'
import { executeSandboxCommand } from '../platform/platform.utils'

import { screenRepository } from './screen.repository'
import {
    NO_MACHINE_MESSAGE,
    PAUSED_MESSAGE,
    READ_SCREEN_SIZE_SCRIPT,
    SCREEN_OFF_MESSAGE,
    STARTING_MESSAGE,
    PAUSING_CODE,
    isOlderThanWake,
    isStaleStart,
    parseScreenSizeOutput,
    screenNoticeForAgent,
    screenNoticeText,
    toScreenWsPath,
} from './screen.utils'

import type {
    AppendScreenNotice,
    ExpireScreenControl,
    RecordGiveBack,
    LiveScreen,
    SaveScreenSize,
    ScreenNoticeRow,
    ScreenSession,
    ScreenSizeView,
    ScreenStatusResult,
    ScreenTicketResult,
    SessionOfUser,
    SetScreenControl,
    SetScreenControlResult,
    StartScreen,
    StartScreenResult,
    SyncScreenSize,
    VerifyScreen,
} from './screen.types'

/** the session of this user, or 404 */
const requireOwnedSession = async (data: SessionOfUser): Promise<ScreenSession> => {
    const { userId, sessionId } = data
    const session = await screenRepository.findScreenSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    return session
}

/**
 * The session of this user with a running sandbox: 404 for a session of someone else,
 * 409 with the words the tab shows when there is no machine, or it is paused or starting.
 * Every screen route that runs something in the sandbox starts here.
 */
const requireScreenSession = async (
    data: SessionOfUser
): Promise<ScreenSession & { vmId: string }> => {
    const { userId, sessionId } = data
    const session = await requireOwnedSession({ userId, sessionId })
    if (session.sandboxStatus === 'PAUSED') throw new AppError(PAUSED_MESSAGE, 409)
    if (session.sandboxStatus === 'STARTING') throw new AppError(STARTING_MESSAGE, 409)
    if (!session.vmId || session.sandboxStatus !== 'RUNNING') {
        throw new AppError(NO_MACHINE_MESSAGE, 409)
    }
    // E #1: the worker pauses it now; a start or a ticket would run into the pause
    if (await screenRepository.isPausing(sessionId)) {
        throw new AppError(PAUSED_MESSAGE, 409, PAUSING_CODE)
    }
    return { ...session, vmId: session.vmId }
}

/** as requireScreenSession, and the screen of that sandbox is live (409 when not) */
const requireLiveScreen = async (data: SessionOfUser): Promise<LiveScreen> => {
    const { userId, sessionId } = data
    const session = await requireScreenSession({ userId, sessionId })
    const state = await screenRepository.readState(sessionId)
    if (!state || state.status !== 'live' || state.sandboxId !== session.vmId) {
        throw new AppError(SCREEN_OFF_MESSAGE, 409)
    }
    return { session, state }
}

/** an agent event for the session's open tabs (relayed as `agent_event`) */
const publishScreenEvent = async (data: { sessionId: string; event: Record<string, unknown> }) => {
    const { sessionId, event } = data
    // every screen event names its session: a tab of another session drops it (Q1)
    await publishEvent(`session_events:${sessionId}`, { sessionId, ...event }).catch(
        (error: unknown) => {
            // the tab reads the state again on its next open; the action itself is done
            console.error('[screen] could not publish the event:', error)
        }
    )
}

/**
 * A chat notice row (role SYSTEM, one `notice` block), and a ChatNotice event for the open
 * tabs. The web draws the block's text as a line in the chat; the agent reads `content` in
 * its history.
 */
const appendScreenNotice = async (data: AppendScreenNotice): Promise<ScreenNoticeRow> => {
    const { sessionId, content, block } = data
    const row = await screenRepository.appendNoticeMessage({ sessionId, content, block })
    const message: ScreenNoticeRow = {
        id: row.id,
        role: 'SYSTEM',
        content: row.content,
        status: 'done',
        blocks: [block],
        sequence: row.sequence,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
    // every open tab adds the row (the same event as the Desktop file rows)
    await publishScreenEvent({ sessionId, event: { type: 'ChatNotice', sessionId, message } })
    return message
}

/** Start screen (CU2-B): asks a worker to start the desktop; the steps come as events */
const startScreen = async (data: StartScreen): Promise<StartScreenResult> => {
    const { userId, sessionId, tz } = data
    const session = await requireScreenSession({ userId, sessionId })
    if (tz) await screenRepository.saveTimeZone(sessionId, tz)

    const state = await screenRepository.readState(sessionId)
    // a start left over from a worker that stopped is queued again (Q5)
    if (state && state.sandboxId === session.vmId && !isStaleStart(state, Date.now())) {
        return { status: state.status }
    }

    // a second click while the first start is queued does nothing
    if (!(await claimOnce(`screen_start_request:${sessionId}`, 5))) return { status: 'starting' }
    try {
        await enqueueJob('sandbox_control', {
            taskType: 'sandbox_control',
            action: 'screen_start',
            sessionId,
            userId,
            sandboxId: session.vmId,
            tz,
        })
    } catch (error) {
        console.error('[screen] could not queue the screen start:', error)
        throw new AppError('Could not start the screen. Try again.', 503)
    }
    return { status: 'starting' }
}

/** a screen check in the sandbox, at most once in this many seconds per session */
const VERIFY_EVERY_SECONDS = 20

/**
 * websockify of a screen that Redis calls live could not be reached, or closed: the
 * worker checks the screen in the sandbox (no 30 s cache) and starts it again when it is
 * off (Xvnc or websockify died). The tab sees starting, then live, and connects again;
 * without this it showed Connection lost until the sandbox paused.
 */
const verifyScreen = async (data: VerifyScreen): Promise<void> => {
    const { sessionId, userId, sandboxId } = data
    if (!(await claimOnce(`screen_verify_request:${sessionId}`, VERIFY_EVERY_SECONDS))) return
    await enqueueJob('sandbox_control', {
        taskType: 'sandbox_control',
        action: 'screen_start',
        sessionId,
        userId,
        sandboxId,
        verify: true,
    })
}

/** what the Computer tab shows when it opens: the screen and who holds it */
const getScreenStatus = async (data: SessionOfUser): Promise<ScreenStatusResult> => {
    const { userId, sessionId } = data
    const session = await requireOwnedSession({ userId, sessionId })
    const size = await readScreenSize({ sessionId })
    if (!session.vmId || session.sandboxStatus !== 'RUNNING')
        return { status: 'off', mode: 'agent', size }
    // E #3: the computer pauses now: the tab shows it paused and starts nothing
    if (await screenRepository.isPausing(sessionId)) {
        return { status: 'off', mode: 'agent', reason: 'pause', size }
    }
    const { state, mode } = await screenRepository.readStateAndControl(sessionId)
    // a start left over from a worker that stopped reads as off, so the tab starts it (Q5)
    if (!state || state.sandboxId !== session.vmId || isStaleStart(state, Date.now())) {
        // a screen that went to sleep shows its last picture and Wake (DT10-A)
        const sleep = await screenRepository.readSleep(sessionId)
        if (sleep && sleep.sandboxId === session.vmId) {
            return {
                status: 'sleeping',
                mode,
                ...(sleep.stepId ? { stepId: sleep.stepId } : {}),
                size,
            }
        }
        // a start of this sandbox failed: the tab says why (no screen, or Try again)
        // E #2: one from before the last wake ran into the pause; the tab starts it again
        const failed = await screenRepository.readStartError(sessionId)
        if (failed && failed.sandboxId === session.vmId && !isOlderThanWake(failed, session)) {
            return { status: 'off', mode, error: failed.error, errorKind: failed.kind, size }
        }
        return { status: 'off', mode, size }
    }
    return { status: state.status, ...(state.step ? { step: state.step } : {}), mode, size }
}

/** a one-use 60 s ticket for the screen's websocket, and the VNC password */
const createTicket = async (data: SessionOfUser): Promise<ScreenTicketResult> => {
    const { userId, sessionId } = data
    const { session } = await requireLiveScreen({ userId, sessionId })
    const password = await screenRepository.readVncPassword(sessionId)
    if (!password) throw new AppError(SCREEN_OFF_MESSAGE, 409)

    const ticket = randomBytes(32).toString('base64url')
    await screenRepository.saveTicket(ticket, { sessionId, userId, sandboxId: session.vmId })
    return { ticket, password, wsPath: toScreenWsPath(sessionId, ticket) }
}

/**
 * Take over and Give back (CU3-B). While the user holds the screen, the proxy passes their
 * keys and clicks and the agent's computer and browser steps wait. A give back adds the
 * "You used the computer · N min" row and marks the agent's next step.
 */
const setControl = async (data: SetScreenControl): Promise<SetScreenControlResult> => {
    const { userId, sessionId, mode } = data

    if (mode === 'user') {
        await requireLiveScreen({ userId, sessionId })
        await screenRepository.holdControl(sessionId)
        await screenRepository.publishSignal({ sessionId, mode: 'user' })
        await publishScreenEvent({ sessionId, event: { type: 'ScreenControl', mode: 'user' } })
        return { mode: 'user' }
    }

    // a give back never fails on the state of the sandbox: the screen may be gone by now
    await requireOwnedSession({ userId, sessionId })
    const since = await screenRepository.releaseControl(sessionId)
    await screenRepository.publishSignal({ sessionId, mode: 'agent' })
    await recordGiveBack({ sessionId, since, endedAt: Date.now() })
    return { mode: 'agent' }
}

/** the saved size of the screen (SZ1-C), or 1024x768 `tab` (the start size) */
const readScreenSize = async (data: { sessionId: string }): Promise<ScreenSizeView> => {
    const { sessionId } = data
    const saved = await screenRepository.readScreenSize(sessionId).catch((error: unknown) => {
        console.warn('[screen] could not read the screen size:', error)
        return null
    })
    if (!saved) return { ...DEFAULT_SCREEN_SIZE, source: 'tab' }
    return { width: saved.width, height: saved.height, source: saved.source }
}

/** a new size of the screen: saved for GET /screen, and the ScreenSize event for the tabs */
const saveScreenSize = async (data: SaveScreenSize): Promise<ScreenSizeView> => {
    const { sessionId, width, height, source } = data
    await screenRepository.saveScreenSize({ sessionId, width, height, source })
    await publishScreenEvent({
        sessionId,
        event: { type: 'ScreenSize', sessionId, width, height, source },
    })
    return { width, height, source }
}

const SIZE_READ_TIMEOUT_MS = 20_000

/**
 * After a take over (L's reset to 1024x768 is gone: the agent reads the real size on each
 * step), the size stays as it is. The user may have changed it on the desktop (Right
 * click > Screen size), so the real size is read and saved when it differs, with its
 * ScreenSize event. Only a live screen of a running sandbox is asked: a command would wake
 * a paused sandbox. Never fails the give back.
 */
const syncScreenSize = async (data: SyncScreenSize): Promise<void> => {
    const { sessionId } = data
    try {
        const state = await screenRepository.readState(sessionId)
        const session = state ? await screenRepository.findSessionSandbox(sessionId) : null
        if (
            state?.status !== 'live' ||
            session?.sandboxStatus !== 'RUNNING' ||
            session.vmId !== state.sandboxId
        ) {
            return
        }
        const { stdout } = await executeSandboxCommand({
            sandboxId: state.sandboxId,
            sessionId,
            command: READ_SCREEN_SIZE_SCRIPT,
            cwd: '/',
            timeoutMs: SIZE_READ_TIMEOUT_MS,
        })
        const real = parseScreenSizeOutput(stdout)
        if (!real) return
        const saved = await screenRepository.readScreenSize(sessionId)
        const sameSize = saved?.width === real.width && saved?.height === real.height
        if (sameSize && saved?.source === real.source) return
        // the same size keeps who set it; a new size is the source the screen says
        await saveScreenSize({
            sessionId,
            ...real,
            source: sameSize && saved ? saved.source : real.source,
        })
    } catch (error) {
        console.warn(`[screen] could not read the screen size of ${sessionId}:`, error)
    }
}

/**
 * The end of a take over (Give back, or the control ran out): the real screen size read,
 * the "You used the computer · N min" row and the agent's mark when the user held it
 * (`since`), then the ScreenControl event for the open tabs.
 */
const recordGiveBack = async (data: RecordGiveBack): Promise<ScreenNoticeRow | undefined> => {
    const { sessionId, since, endedAt } = data
    let notice: ScreenNoticeRow | undefined
    if (since !== null) {
        await syncScreenSize({ sessionId })
        const minutes = screenUseMinutes(since, endedAt)
        await screenRepository.markUserUsed(sessionId)
        notice = await appendScreenNotice({
            sessionId,
            content: screenNoticeForAgent(minutes),
            block: {
                type: 'notice',
                kind: 'screen_control',
                text: screenNoticeText(minutes),
                minutes,
            },
        })
    }
    await publishScreenEvent({
        sessionId,
        event: { type: 'ScreenControl', mode: 'agent', ...(notice ? { notice } : {}) },
    })
    return notice
}

/**
 * A take over whose control ran out (30 min with no key or click, no Give back): written
 * as a give back at the time the user last used the screen. Only one caller (any server
 * node) gets the start time, so the row is written once. Null when the control still runs
 * or was given back.
 */
const expireControl = async (data: ExpireScreenControl): Promise<ScreenNoticeRow | null> => {
    const { sessionId } = data
    const since = await screenRepository.claimExpiredControl(sessionId)
    if (since === null) return null
    // a screen that stopped under the user (pause) ended the take over then (Q11); else
    // the control ran out 30 min after the user's last key or click
    const stoppedAt = await screenRepository.takeControlEnded(sessionId)
    const endedAt =
        stoppedAt !== null && stoppedAt >= since
            ? stoppedAt
            : Math.max(since, Date.now() - SCREEN_CONTROL_TTL_SECONDS * 1000)
    await screenRepository.publishSignal({ sessionId, mode: 'agent' })
    return (await recordGiveBack({ sessionId, since, endedAt })) ?? null
}

/** every take over that ran out, on any session (the proxy runs it every minute) */
const sweepExpiredControls = async (): Promise<number> => {
    let written = 0
    for (const sessionId of await screenRepository.findHeldControlSessions()) {
        try {
            if (await expireControl({ sessionId })) written += 1
        } catch (error) {
            // a deleted session has no chat for the row: the next sessions still go on
            console.warn(`[screen] could not end the take over of ${sessionId}:`, error)
        }
    }
    return written
}

export const screenService = {
    requireOwnedSession,
    requireScreenSession,
    requireLiveScreen,
    publishScreenEvent,
    appendScreenNotice,
    startScreen,
    verifyScreen,
    getScreenStatus,
    createTicket,
    setControl,
    expireControl,
    sweepExpiredControls,
    readScreenSize,
    saveScreenSize,
    syncScreenSize,
}
