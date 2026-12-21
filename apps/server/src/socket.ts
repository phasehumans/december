import {
    DEFAULT_WALLET_MODEL,
    eventsAfter,
    readSessionEffort,
    runReplayKey,
    SESSION_STATUS_PREFIX,
} from '@december/shared'
import { AGENT_JOB_RETENTION } from '@december/shared/queue'
import { createAdapter } from '@socket.io/redis-adapter'
import { Queue } from 'bullmq'
import Redis from 'ioredis'
import jwt from 'jsonwebtoken'
import { Server, Socket } from 'socket.io'

import { env } from './env'
import { checkSignedInSession } from './middleware/auth.middleware'
import { attachmentService } from './modules/attachment/attachment.service'
import { getTokenIssuedAtMs } from './modules/auth/auth.utils'
import { freeplanService } from './modules/freeplan/freeplan.service'
import { SOCKET_IO_UPGRADE_OPTIONS } from './modules/screen/screen.proxy'
import { withEventSessionId } from './modules/screen/screen.utils'
import { sessionService } from './modules/session/session.service'
import { mergeHeldRun, toPromptWithMentions, toReviewBlock } from './modules/session/session.utils'
import { usageService } from './modules/usage/usage.service'
import { AppError } from './shared/appError'
import {
    TERMINAL_SHELL_ACTIONS,
    WORKER_STREAM_PATTERNS,
    readTerminalShellId,
    readTerminalSize,
    terminalShellChannel,
    toSocketDelivery,
    toTerminalDataDelivery,
} from './shared/socket-delivery'
import { createSocketRateLimiter } from './shared/socket-rate-limit'
import { allowedOrigins, billingUrl, isLocalOrigin } from './shared/urls'

import type { TokenPayload } from './modules/auth/auth.types'
import type { RunReplay } from '@december/shared'

const pubClient = new Redis(env.REDIS_URL || 'redis://localhost:6379', {
    maxRetriesPerRequest: null,
})
pubClient.on('error', (err) => {
    console.error('[Socket Redis PubClient Error]', err?.message || err)
})

const subClient = pubClient.duplicate({ enableReadyCheck: false })
subClient.on('error', (err) => {
    console.error('[Socket Redis SubClient Error]', err?.message || err)
})

// this one is specifically for subscribing to worker session events
const redisSubClient = pubClient.duplicate({ enableReadyCheck: false })
redisSubClient.on('error', (err) => {
    console.error('[Socket Redis EventSubClient Error]', err?.message || err)
})

/**
 * S2-A: the kept events of the run that works in a session, after the number a tab asks for.
 * No list: no run works now (or it has not started its agent yet)
 */
const readRunReplay = async (data: { sessionId: string; after: number }): Promise<RunReplay> => {
    const { sessionId, after } = data
    try {
        const raw = await pubClient.lrange(runReplayKey(sessionId), 0, -1)
        return {
            live: raw.length > 0,
            events: eventsAfter(raw, after).map(
                (event) => withEventSessionId(event, sessionId) as Record<string, unknown>
            ),
        }
    } catch (error) {
        console.error(`[Socket] could not read the run events of ${sessionId}`, error)
        return { live: false, events: [] }
    }
}

const agentJobsQueue = new Queue('agent_jobs', {
    connection: pubClient as any,
    defaultJobOptions: AGENT_JOB_RETENTION,
})

let io: Server

export function initSocket(httpServer: any) {
    const corsOrigins = allowedOrigins()

    io = new Server(httpServer, {
        cors: {
            origin: (origin, callback) => {
                if (!origin || (env.NODE_ENV !== 'production' && origin === 'null')) {
                    return callback(null, true)
                }
                if (
                    corsOrigins.includes(origin) ||
                    (env.NODE_ENV !== 'production' && isLocalOrigin(origin))
                ) {
                    return callback(null, true)
                }
                return callback(null, false)
            },
            credentials: true,
        },
        perMessageDeflate: {
            threshold: 1024, // only compress payloads larger than 1kb
        },
        adapter: createAdapter(pubClient, subClient),
        // the screen's websocket shares this http server: socket.io must not end it
        ...SOCKET_IO_UPGRADE_OPTIONS,
    })

    // subscribe to all session events & terminal streams from redis (worker)
    redisSubClient.psubscribe(
        'session_events:*',
        'session_terminal_data:*',
        ...WORKER_STREAM_PATTERNS,
        'user_notifications:*',
        // R2: a session's run state changed (server or worker): its owner's tabs hear it
        `${SESSION_STATUS_PREFIX}*`,
        (err, count) => {
            if (err) console.error('Failed to psubscribe:', err)
            else console.log(`[Socket] Subscribed to ${count} Redis pattern(s)`)
        }
    )

    // every API server gets each worker message itself, so each one sends it only to its own
    // sockets (io.local): sending through the Redis adapter would repeat it once per server
    redisSubClient.on('pmessage', (pattern, channel, message) => {
        if (pattern === 'session_events:*') {
            const sessionId = channel.replace('session_events:', '')
            try {
                // screen and computer events name their session for the tabs (Q1)
                const event: any = withEventSessionId(
                    typeof message === 'string' ? JSON.parse(message) : message,
                    sessionId
                )
                console.log(
                    `[SERVER CORE -> CLIENT] Relaying event '${event.type || 'unknown'}' to room session:${sessionId}`
                )
                io.local.to(`session:${sessionId}`).emit('agent_event', event)
                // the sessions list marks a session that waits for an answer
                if (event?.type === 'AskQuestionPrompt') {
                    const question = event.questions?.[0]?.question
                    sessionService
                        .markQuestionAsked({
                            sessionId,
                            question: typeof question === 'string' ? question : undefined,
                        })
                        .catch((error: unknown) => {
                            console.error(
                                '[SERVER CORE] could not mark the pending question',
                                error
                            )
                        })
                } else if (event?.type === 'QuestionSettled') {
                    sessionService.markQuestionSettled({ sessionId }).catch((error: unknown) => {
                        console.error('[SERVER CORE] could not clear the pending question', error)
                    })
                } else if (
                    event?.type === 'AgentError' ||
                    event?.type === 'AgentEnd' ||
                    event?.type === 'CreditsLow' ||
                    // a charge or a run start reached a spend limit: the session pauses (#638)
                    event?.type === 'SpendLimitReached' ||
                    // a charge took the balance to $0: the run stops (C1)
                    event?.type === 'OutOfCredits' ||
                    // the worker saved the end of the run: the cached lists are old now
                    event?.type === 'RunClosed' ||
                    // the worker named the session: the cached lists show the old title
                    event?.type === 'SessionTitle'
                ) {
                    // failed, finished and low credits reach the inbox, email and push (#636)
                    sessionService.handleRunEvent({ sessionId, event }).catch((error: unknown) => {
                        console.error('[SERVER CORE] could not notify the run event', error)
                    })
                }
            } catch (err) {
                console.error(`[SERVER CORE] Failed to parse Redis message on ${channel}`, err)
            }
        } else if (pattern === 'session_terminal_data:*') {
            // TM2-B: the output says which shell it came from
            const delivery = toTerminalDataDelivery(channel, message)
            if (delivery) io.local.to(delivery.to).emit(delivery.event, delivery.payload)
        } else if (WORKER_STREAM_PATTERNS.includes(pattern)) {
            const delivery = toSocketDelivery(pattern, channel, message)
            if (delivery) io.local.to(delivery.to).emit(delivery.event, delivery.payload)
        } else if (pattern === `${SESSION_STATUS_PREFIX}*`) {
            // every server reads the row and tells its own sockets of the owner
            const sessionId = channel.slice(SESSION_STATUS_PREFIX.length)
            sessionService.relaySessionStatus({ sessionId }).catch((error: unknown) => {
                console.error('[SERVER CORE] could not relay the session status', error)
            })
        } else if (pattern === 'user_notifications:*') {
            // new inbox notification: every open tab of that user refreshes its badge
            const userId = channel.replace('user_notifications:', '')
            try {
                io.local.to(`user:${userId}`).emit('notification', JSON.parse(message))
            } catch (err) {
                console.error(`[SERVER CORE] Failed to parse notification on ${channel}`, err)
            }
        }
    })

    io.use(async (socket, next) => {
        let token = socket.handshake.auth.token
        if (!token && socket.request.headers.cookie) {
            const cookies = socket.request.headers.cookie.split(';').reduce((acc: any, cookie) => {
                const [key, value] = cookie.trim().split('=')
                if (key) acc[key] = value
                return acc
            }, {})
            token = cookies['accessToken']
        }

        if (!token) {
            return next(new Error('Authentication error'))
        }
        try {
            const decoded = jwt.verify(token, env.ACCESS_TOKEN_SECRET) as TokenPayload | string
            if (typeof decoded === 'string' || !decoded.userId || !decoded.sessionId) {
                return next(new Error('Authentication error'))
            }

            // the same session check as HTTP requests: a signed-out, replaced or deleted
            // sign-in cannot open a socket
            const sessionError = await checkSignedInSession({
                userId: decoded.userId,
                sessionId: decoded.sessionId,
                issuedAtMs: getTokenIssuedAtMs(decoded),
            })
            if (sessionError) {
                return next(new Error('Authentication error'))
            }

            socket.data.userId = decoded.userId
            next()
        } catch (err) {
            next(new Error('Authentication error'))
        }
    })

    io.on('connection', (socket: Socket) => {
        console.log(`[Socket] User connected: ${socket.data.userId} (socket: ${socket.id})`)
        if (socket.data.userId) {
            socket.join(`user:${socket.data.userId}`)
        }
        // W6: the terminal events of this socket, each with its own limit
        const rateLimiter = createSocketRateLimiter()
        const overLimit = (event: string): boolean => {
            if (rateLimiter.allow(event)) return false
            if (env.NODE_ENV !== 'production') {
                console.debug(`[Socket] ${event} over the limit on socket ${socket.id}: dropped`)
            }
            return true
        }

        // `{ sessionId, after }` with an answer callback (S2-A): the socket joins first, then
        // reads the kept events of the run, so nothing falls between the list and the room
        socket.on(
            'join_session',
            async (
                data: string | { sessionId?: unknown; after?: unknown },
                answer?: (replay: RunReplay) => void
            ) => {
                const sessionId = typeof data === 'string' ? data : data?.sessionId
                if (typeof sessionId !== 'string' || !(await canUseSession(socket, sessionId))) {
                    return
                }
                console.log(`[Socket] User ${socket.data.userId} joined session ${sessionId}`)
                socket.data.activeSessionId = sessionId
                socket.join(`session:${sessionId}`)
                const after = typeof data === 'string' ? null : data?.after
                if (typeof answer !== 'function' || typeof after !== 'number') return
                answer(await readRunReplay({ sessionId, after }))
            }
        )

        socket.on('leave_session', (sessionId: string) => {
            socket.leave(`session:${sessionId}`)
            if (socket.data.activeSessionId === sessionId) {
                delete socket.data.activeSessionId
            }
        })

        socket.on('join_session_terminal', async (data: { sessionId: string } | string) => {
            if (overLimit('join_session_terminal')) return
            const sId = typeof data === 'string' ? data : data?.sessionId
            if (sId && (await canUseSession(socket, sId))) {
                console.log(
                    `[Socket] User ${socket.data.userId} joined terminal room for session ${sId}`
                )
                socket.join(`session_terminal:${sId}`)
                if (!socket.data.terminalSessions) {
                    socket.data.terminalSessions = new Set<string>()
                }
                socket.data.terminalSessions.add(sId)
                // the saved state first, so the bar never says ready before the shell is (B2)
                const status = await sessionService
                    .getTerminalStatus({ userId: socket.data.userId, sessionId: sId })
                    .catch((error: unknown) => {
                        console.error('[Socket] could not read the terminal status', error)
                        return 'none' as const
                    })
                socket.emit('TERMINAL_STATUS', { sessionId: sId, status })
                await publishViewer(`session_terminal_attach:${sId}`, socket)
                keepViewersFresh(socket)
            }
        })

        socket.on('leave_session_terminal', async (data: { sessionId: string } | string) => {
            const sId = typeof data === 'string' ? data : data?.sessionId
            // only a terminal this socket joined is left: the join checked the owner
            if (sId && socket.data.terminalSessions?.has(sId)) {
                socket.leave(`session_terminal:${sId}`)
                if (socket.data.terminalSessions) {
                    socket.data.terminalSessions.delete(sId)
                }
                await publishViewer(`session_terminal_detach:${sId}`, socket)
            }
        })

        // the Computer tab (CV-B): frames of the agent's browser while the tab is open
        socket.on('join_session_screen', async (data: { sessionId: string } | string) => {
            const sId = typeof data === 'string' ? data : data?.sessionId
            if (!sId || !(await canUseSession(socket, sId))) return
            socket.join(`session_screen:${sId}`)
            if (!socket.data.screenSessions) socket.data.screenSessions = new Set<string>()
            socket.data.screenSessions.add(sId)
            const status = await sessionService
                .getTerminalStatus({ userId: socket.data.userId, sessionId: sId })
                .catch((error: unknown) => {
                    console.error('[Socket] could not read the computer status', error)
                    return 'none' as const
                })
            // a computer that does not run has no browser to show; the worker says when frames flow
            if (status !== 'ready') {
                socket.emit('SCREEN_STATUS', { sessionId: sId, status: 'idle' })
            }
            await publishViewer(`session_screen_attach:${sId}`, socket)
            keepViewersFresh(socket)
        })

        socket.on('leave_session_screen', async (data: { sessionId: string } | string) => {
            const sId = typeof data === 'string' ? data : data?.sessionId
            if (!sId || !socket.data.screenSessions?.has(sId)) return
            socket.leave(`session_screen:${sId}`)
            socket.data.screenSessions.delete(sId)
            await publishViewer(`session_screen_detach:${sId}`, socket)
        })

        socket.on(
            'TERMINAL_INPUT',
            async (data: { sessionId: string; shellId?: string; data: string }) => {
                if (overLimit('TERMINAL_INPUT')) return
                const shellId = readTerminalShellId(data?.shellId)
                if (
                    data?.sessionId &&
                    shellId &&
                    typeof data.data === 'string' &&
                    data.data &&
                    (await canUseSession(socket, data.sessionId))
                ) {
                    await pubClient
                        .publish(
                            terminalShellChannel('session_terminal_input', data.sessionId, shellId),
                            data.data
                        )
                        .catch(() => {
                            // Intentionally swallowed: Redis publish fallback
                        })
                }
            }
        )

        socket.on(
            'TERMINAL_RESIZE',
            async (data: { sessionId: string; shellId?: string; cols: number; rows: number }) => {
                if (overLimit('TERMINAL_RESIZE')) return
                const shellId = readTerminalShellId(data?.shellId)
                // W6: whole numbers from 1 to 1000 only
                const cols = readTerminalSize(data?.cols)
                const rows = readTerminalSize(data?.rows)
                if (
                    data?.sessionId &&
                    shellId &&
                    cols &&
                    rows &&
                    (await canUseSession(socket, data.sessionId))
                ) {
                    await pubClient
                        .publish(
                            `session_terminal_resize:${data.sessionId}`,
                            JSON.stringify({
                                cols,
                                rows,
                                ...(data.shellId !== undefined && { shellId }),
                            })
                        )
                        .catch(() => {
                            // Intentionally swallowed: Redis publish fallback
                        })
                }
            }
        )

        // TM2-B: + makes a shell (up to 4); a shell's menu renames, clears or closes it
        socket.on(
            'TERMINAL_SHELL',
            async (data: {
                sessionId: string
                action: string
                shellId?: string
                name?: string
            }) => {
                if (overLimit('TERMINAL_SHELL')) return
                const action = TERMINAL_SHELL_ACTIONS.find((item) => item === data?.action)
                const shellId =
                    data?.shellId === undefined ? undefined : readTerminalShellId(data.shellId)
                if (!data?.sessionId || !action || shellId === null) return
                if (action !== 'create' && !shellId) return
                if (!(await canUseSession(socket, data.sessionId))) return
                // only a terminal this socket opened
                if (!socket.data.terminalSessions?.has(data.sessionId)) return
                const name =
                    action === 'rename' && typeof data.name === 'string'
                        ? data.name.slice(0, 64)
                        : undefined
                await pubClient
                    .publish(
                        `session_terminal_shell:${data.sessionId}`,
                        JSON.stringify({
                            action,
                            ...(shellId && { shellId }),
                            ...(name && { name }),
                        })
                    )
                    .catch(() => {
                        // Intentionally swallowed: Redis publish fallback
                    })
            }
        )

        socket.on(
            'QUESTION_ANSWER',
            async (data: { sessionId: string; questionId?: string; answer: string | string[] }) => {
                if (
                    data?.sessionId &&
                    data?.answer !== undefined &&
                    (await canUseSession(socket, data.sessionId))
                ) {
                    // the answer to a spend limit question (#638) goes to the server, not to
                    // the agent: "Continue" starts the run again
                    const limitAnswer = await sessionService
                        .answerLimitQuestion({
                            userId: socket.data.userId,
                            sessionId: data.sessionId,
                            // an answer to another question card goes to the agent
                            questionId:
                                typeof data.questionId === 'string' ? data.questionId : undefined,
                            answer: data.answer,
                        })
                        .catch((error: unknown) => {
                            console.error('[Socket] could not answer the limit question', error)
                            return null
                        })
                    if (limitAnswer?.handled) return
                    await sessionService
                        .clearPendingQuestion({
                            userId: socket.data.userId,
                            sessionId: data.sessionId,
                        })
                        .catch((error: unknown) => {
                            console.error('[Socket] could not clear the pending question', error)
                        })
                    await pubClient
                        .publish(
                            `session_question_answer:${data.sessionId}`,
                            JSON.stringify({
                                sessionId: data.sessionId,
                                questionId: data.questionId,
                                answer: data.answer,
                                answeredAt: Date.now(),
                            })
                        )
                        .catch(() => {
                            // Intentionally swallowed: Redis publish fallback
                        })
                }
            }
        )

        socket.on('disconnect', async () => {
            console.log(`[Socket] User disconnected: ${socket.data.userId} (socket: ${socket.id})`)
            // AFK background execution: do NOT terminate or pause background tasks on client disconnect
            if (socket.data.viewerRefresh) {
                clearInterval(socket.data.viewerRefresh)
                delete socket.data.viewerRefresh
            }
            for (const sId of socket.data.terminalSessions ?? []) {
                await publishViewer(`session_terminal_detach:${sId}`, socket)
            }
            socket.data.terminalSessions?.clear()
            for (const sId of socket.data.screenSessions ?? []) {
                await publishViewer(`session_screen_detach:${sId}`, socket)
            }
            socket.data.screenSessions?.clear()
        })

        // custom application-level heartbeat
        socket.on('ping', () => {
            socket.emit('pong', { timestamp: Date.now() })
        })

        socket.on(
            'send_prompt',
            async (data: {
                sessionId?: string
                prompt: string
                projectId?: string
                model?: string
                provider?: string
                billingSource?: 'CREDITS' | 'OWN_KEY'
                // session configuration for this turn and the next ones (#632). effort is
                // the reasoning level; a page from before levels sends fast or deep
                planFirst?: boolean
                effort?: string
                // skills picked with /name for this message, and the + menu switches
                skills?: string[]
                disabledPlugins?: string[]
                disabledMcps?: string[]
                // the ids of the sessions mentioned with @session: in this prompt
                sessionMentions?: string[]
                // the ids of the files uploaded for this prompt (#634)
                attachments?: string[]
                // the id the web gave this message (#637), sent back with its events
                clientMessageId?: string
                // line comments from the Changes tab, kept on the saved message
                review?: unknown
            }) => {
                const targetSessionId = data.sessionId || data.projectId
                if (!targetSessionId) {
                    socket.emit('error', { message: 'sessionId is required' })
                    return
                }
                // a prompt goes only to a session of this user
                if (!(await canUseSession(socket, targetSessionId))) {
                    socket.emit('error', { message: 'Session not found' })
                    return
                }

                // a prompt with no text starts no run and is never given to a running agent
                if (isBlankPrompt(data.prompt)) {
                    socket.emit('error', { message: 'prompt is required' })
                    return
                }

                socket.data.activeSessionId = targetSessionId
                socket.join(`session:${targetSessionId}`)

                // a new message while December works (#637): `run` starts a run, `steer`
                // reaches the running agent, `queued` stays with the web
                let route: 'run' | 'steer' | 'queued' | null = null
                // the run this prompt claimed: the owner of the session's run mark
                let runId: string | null = null
                // the free plan run of the session (G2): the server's decision, never the web's
                let isFreeRun = false
                const clientMessageId =
                    typeof data.clientMessageId === 'string'
                        ? data.clientMessageId.slice(0, 64)
                        : undefined

                try {
                    console.log(
                        `[SERVER CORE] Prompt received for session '${targetSessionId}' (user: ${socket.data.userId || 'anonymous'}): "${data.prompt?.slice(0, 80)}..."`
                    )

                    const userId = socket.data.userId
                    const billingSource = data.billingSource === 'OWN_KEY' ? 'OWN_KEY' : 'CREDITS'
                    let model = data.model
                    let provider = data.provider

                    // own key: the user's key pays, so no credits are needed. the key itself is
                    // never put in the job: the worker loads and decrypts it.
                    if (billingSource === 'OWN_KEY') {
                        // own keys belong to a signed-in user: stop here, before any lookup
                        if (!userId) {
                            const message = 'Sign in to use your own key.'
                            socket.emit('agent_event', {
                                type: 'AgentError',
                                code: 'BYOK_KEY_MISSING',
                                message,
                            })
                            socket.emit('error', { message })
                            return
                        }
                        try {
                            // no model picked: the model saved for the session, then the
                            // key's own default, never a december model
                            const ownKey = await sessionService.resolveOwnKeyTurnModel({
                                userId,
                                sessionId: targetSessionId,
                                provider: data.provider,
                                model: data.model,
                            })
                            model = ownKey.model
                            provider = ownKey.provider
                        } catch (keyErr: any) {
                            // only our own errors carry a message meant for the user; anything
                            // else (a database error, say) gets the generic message
                            const message =
                                keyErr instanceof AppError
                                    ? keyErr.message
                                    : 'Your own key cannot be used.'
                            if (!(keyErr instanceof AppError)) {
                                console.error('[SERVER CORE] own key check failed:', keyErr)
                            }
                            socket.emit('agent_event', {
                                type: 'AgentError',
                                code: 'BYOK_KEY_MISSING',
                                message,
                            })
                            socket.emit('error', { message })
                            return
                        }
                    } else if (userId) {
                        const hasBalance = await usageService.hasMinimumBalance({
                            userId,
                            minBalanceInCents: 1,
                        })
                        // the first message of a free-plan session runs as the free plan,
                        // once; every other message at $0 stops here as before (G8)
                        if (!hasBalance) {
                            isFreeRun = await freeplanService.takeFreeRun({
                                userId,
                                sessionId: targetSessionId,
                            })
                        }
                        if (!hasBalance && !isFreeRun) {
                            socket.emit('agent_event', {
                                type: 'AgentError',
                                message: `Insufficient wallet credits. Please add credits at ${billingUrl()} to continue.`,
                            })
                            socket.emit('error', {
                                message: `Insufficient wallet credits. Please add credits at ${billingUrl()} to continue.`,
                            })
                            return
                        }
                    }

                    // one run for a session: a prompt that arrives during a run never starts a
                    // second job. on "queue" the web keeps it and sends it when the run ends
                    const routed = await sessionService.routePrompt({
                        userId,
                        sessionId: targetSessionId,
                    })
                    route = routed.route
                    runId = routed.runId
                    // a free run starts only as a new run; queued, it is taken again later
                    if (isFreeRun && route !== 'run') {
                        await freeplanService.releaseFreeRun({ sessionId: targetSessionId })
                        isFreeRun = false
                    }
                    if (route === 'queued') {
                        socket.emit('prompt_queued', {
                            sessionId: targetSessionId,
                            prompt: data.prompt,
                            ...(clientMessageId ? { clientMessageId } : {}),
                        })
                        return
                    }

                    // plan first, the reasoning level and the model of this turn. on credits
                    // the model is a Claude model: another provider's is refused
                    const turn = await sessionService.resolveTurnConfig({
                        userId,
                        sessionId: targetSessionId,
                        billingSource,
                        model,
                        provider,
                        planFirst: typeof data.planFirst === 'boolean' ? data.planFirst : undefined,
                        effort: readSessionEffort(data.effort),
                        disabledPlugins: toNameList(data.disabledPlugins),
                        disabledMcps: toNameList(data.disabledMcps),
                    })

                    // a new prompt counts as "Continue" for a spend limit question (#638).
                    // a prompt that was held at the limit gives its files and skills to
                    // this run; its text is saved in the conversation
                    const atLimit = await sessionService
                        .promptAtLimit({ userId, sessionId: targetSessionId, billingSource })
                        .catch((error: unknown) => {
                            console.error('[SERVER CORE] could not check the spend limit', error)
                            return null
                        })

                    // the prompt is saved first, so the agent's history and /rewind have it
                    const userMessageSequence = await sessionService
                        .recordUserPrompt({
                            userId,
                            sessionId: targetSessionId,
                            prompt: data.prompt,
                            review: toReviewBlock(data.review),
                        })
                        .catch((error: unknown) => {
                            console.error('[SERVER CORE] could not save the prompt', error)
                            return null
                        })

                    // the files of this prompt (#634): the client sends ids only. the
                    // server ties them to the saved message and names their stored bytes
                    const attachments = await attachmentService
                        .attachToPrompt({
                            userId,
                            sessionId: targetSessionId,
                            attachmentIds: toNameList(data.attachments) ?? [],
                            sequence: userMessageSequence,
                        })
                        .catch((error: unknown) => {
                            console.error('[SERVER CORE] could not attach the files', error)
                            return []
                        })
                    // the agent gets the mentioned sessions under the prompt; the saved
                    // message above keeps the user's own text
                    const mentionedSessions = await sessionService
                        .describeMentionedSessions({
                            userId,
                            sessionId: targetSessionId,
                            mentionIds: toNameList(data.sessionMentions) ?? [],
                        })
                        .catch((error: unknown) => {
                            console.error(
                                '[SERVER CORE] could not read the mentioned sessions',
                                error
                            )
                            return []
                        })
                    const agentPrompt = toPromptWithMentions({
                        prompt: data.prompt,
                        sessions: mentionedSessions,
                    })
                    const runParts = mergeHeldRun({
                        heldRun: atLimit?.heldRun ?? null,
                        attachments,
                        skills: toNameList(data.skills) ?? [],
                    })

                    // "send now" during a run: the saved message goes to the running agent,
                    // with no new job. when the run ended in between, a normal run follows
                    if (route === 'steer') {
                        const delivery = await sessionService.deliverSteering({
                            sessionId: targetSessionId,
                            message: {
                                prompt: agentPrompt,
                                skills: runParts.skills,
                                ...(userMessageSequence ? { userMessageSequence } : {}),
                                ...(runParts.attachments.length > 0
                                    ? { attachments: runParts.attachments }
                                    : {}),
                                ...(clientMessageId ? { clientMessageId } : {}),
                            },
                        })
                        if (delivery.delivery === 'steered') {
                            console.log(
                                `[SERVER CORE] Prompt sent to the running agent of session '${targetSessionId}'`
                            )
                            return
                        }
                        route = 'run'
                        runId = delivery.runId
                    }

                    // enqueue to worker
                    console.log(
                        `[SERVER CORE] Enqueuing job 'run_agent' to BullMQ queue 'agent_jobs'...`
                    )
                    const job = await agentJobsQueue.add('run_agent', {
                        sessionId: targetSessionId,
                        projectId: targetSessionId,
                        userId: socket.data.userId,
                        // the owner of the session's run mark: the worker runs only this job
                        ...(runId ? { runId } : {}),
                        // G5: a free run gets the prompt as typed, with no mentioned sessions,
                        // files or skills, on the default model at medium effort
                        ...(isFreeRun
                            ? {
                                  prompt: data.prompt,
                                  model: DEFAULT_WALLET_MODEL,
                                  provider: undefined,
                                  billingSource: 'CREDITS',
                                  planFirst: false,
                                  effort: 'medium',
                                  skills: [],
                                  freePlan: true,
                              }
                            : {
                                  prompt: agentPrompt,
                                  // no secret values in redis: the worker reads them when the
                                  // run starts
                                  model: turn.model,
                                  provider: turn.provider,
                                  billingSource,
                                  planFirst: turn.planFirst,
                                  effort: turn.effort,
                                  skills: runParts.skills,
                                  disabledMcps: turn.disabledMcps,
                                  disabledPlugins: turn.disabledPlugins,
                                  ...(runParts.attachments.length > 0
                                      ? { attachments: runParts.attachments }
                                      : {}),
                              }),
                        ...(userMessageSequence ? { userMessageSequence } : {}),
                    })

                    console.log(
                        `[SERVER CORE] Job #${job.id} enqueued successfully to Redis for session '${targetSessionId}'`
                    )
                } catch (err: any) {
                    console.error('[SERVER CORE] Failed to enqueue agent job:', err)
                    if (route === 'steer') {
                        // the run of the session still works: an `error` would end it in
                        // the web. the web keeps the message, and sends it after the run
                        socket.emit('prompt_queued', {
                            sessionId: targetSessionId,
                            prompt: data.prompt,
                            ...(clientMessageId ? { clientMessageId } : {}),
                        })
                        return
                    }
                    // the run this prompt marked was not queued: the session is free again
                    if (route === 'run' && runId) {
                        await sessionService.releaseRun({ sessionId: targetSessionId, runId })
                    }
                    // a free run that never started gives its claim back
                    if (isFreeRun) {
                        await freeplanService
                            .releaseFreeRun({ sessionId: targetSessionId })
                            .catch((releaseError: unknown) => {
                                console.error(
                                    '[SERVER CORE] could not give the free plan back',
                                    releaseError
                                )
                            })
                    }
                    socket.emit('error', { message: 'Failed to start agent: ' + err.message })
                }
            }
        )

        // the stop button: ends the agent run, the sandbox keeps running (#637). only the
        // owner's stop is sent to the worker
        socket.on('stop_session', async (data: { sessionId: string }) => {
            const sessionId = data?.sessionId
            console.log(`[Socket] Received STOP signal for session ${sessionId}`)
            if (typeof sessionId !== 'string' || !sessionId || !socket.data.userId) return
            // also ends a run whose worker is gone, as the ⋯ menu's Stop does
            await sessionService
                .stopRun({ sessionId, userId: socket.data.userId })
                .catch((error: unknown) => {
                    console.error('[Socket] could not stop the run', error)
                })
        })
    })

    return io
}

/** tells the workers a socket opened or closed a terminal or screen */
async function publishViewer(
    channel: string,
    socket: { id: string; data: { userId?: string } },
    refresh = false
): Promise<void> {
    // a refresh only says the viewer is still there: no replay, no new shell
    const payload = { userId: socket.data.userId, socketId: socket.id, ...(refresh && { refresh }) }
    await pubClient.publish(channel, JSON.stringify(payload)).catch(() => {
        // Intentionally swallowed: Redis publish fallback
    })
}

// the workers forget a viewer they have not heard of for 60 seconds (a server that died)
const VIEWER_REFRESH_MS = 30_000

/** sends the open terminals and screens of a socket again every 30 seconds */
function keepViewersFresh(socket: Socket): void {
    if (socket.data.viewerRefresh) return
    socket.data.viewerRefresh = setInterval(() => {
        for (const sId of socket.data.terminalSessions ?? []) {
            void publishViewer(`session_terminal_attach:${sId}`, socket, true)
        }
        for (const sId of socket.data.screenSessions ?? []) {
            void publishViewer(`session_screen_attach:${sId}`, socket, true)
        }
    }, VIEWER_REFRESH_MS)
}

/**
 * True when the session named by a socket event is a session of the signed-in user.
 * A session that passed once is kept on the socket, so terminal input does not read
 * the database for each key.
 */
export async function canUseSession(
    socket: { data: { userId?: string; ownedSessions?: Set<string> } },
    sessionId: unknown
): Promise<boolean> {
    if (typeof sessionId !== 'string' || !sessionId) return false
    if (socket.data.ownedSessions?.has(sessionId)) return true
    const owned = await sessionService
        .ownsSession({ userId: socket.data.userId, sessionId })
        .catch((error: unknown) => {
            console.error('[Socket] could not check the session owner', error)
            return false
        })
    if (!owned) return false
    if (!socket.data.ownedSessions) socket.data.ownedSessions = new Set<string>()
    socket.data.ownedSessions.add(sessionId)
    return true
}

/** true for a prompt with no text: not a string, empty, or only spaces and line breaks */
export function isBlankPrompt(prompt: unknown): boolean {
    return typeof prompt !== 'string' || prompt.trim().length === 0
}

/** a list of names from the client: strings only, at most 50, or undefined */
function toNameList(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined
    return value
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 64))
        .slice(0, 50)
}

export function getIO(): Server {
    if (!io) {
        throw new Error('Socket.io is not initialized')
    }
    return io
}
