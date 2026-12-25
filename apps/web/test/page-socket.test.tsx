import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// one socket for a page and one join for a session (#664 item 7). only socket.io-client is
// mocked: the features run as they are

type Handler = (...args: any[]) => void

class Emitter {
    handlers = new Map<string, Handler[]>()
    on(event: string, handler: Handler) {
        this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
        return this
    }
    off(event: string, handler?: Handler) {
        const rest = handler ? (this.handlers.get(event) ?? []).filter((h) => h !== handler) : []
        this.handlers.set(event, rest)
        return this
    }
    listeners(event: string) {
        return this.handlers.get(event) ?? []
    }
    fire(event: string, ...args: any[]) {
        for (const handler of [...this.listeners(event)]) handler(...args)
    }
}

/** a socket.io socket the test drives: it starts on its way to the server */
class FakeSocket extends Emitter {
    connected = false
    active = true
    closed = false
    connects = 0
    emitted: any[][] = []
    io = new Emitter()
    get disconnected() {
        return !this.connected
    }
    emit(event: string, ...args: any[]) {
        this.emitted.push([event, ...args])
        return this
    }
    connect() {
        this.connects += 1
        this.active = true
        return this
    }
    disconnect() {
        this.connected = false
        this.active = false
        this.closed = true
        return this
    }
    /** the server took the connection */
    up() {
        this.connected = true
        this.fire('connect')
    }
    /** the link dropped: socket.io tries again by itself */
    drop() {
        this.connected = false
        this.fire('disconnect', 'transport close')
    }
    /** up again after a drop */
    back() {
        this.io.fire('reconnect', 1)
        this.up()
    }
    sent(event: string) {
        return this.emitted.filter(([name]) => name === event).map(([, ...args]) => args)
    }
}

const sockets: FakeSocket[] = []
const ioOptions: any[] = []
mock.module('socket.io-client', () => ({
    io: (_url: string, options: any) => {
        const socket = new FakeSocket()
        sockets.push(socket)
        ioOptions.push(options)
        return socket
    },
}))

const { act, cleanup, render, renderHook } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { useChatNotices } = await import('../src/features/chat/hooks/useChatNotices')
const { generationAPI, getSharedSocket, RUN_RECONNECT_TRIES } =
    await import('../src/features/generation/api/generation')
const { useNotificationLive } =
    await import('../src/features/notification/hooks/useNotificationLive')
const { useComputerActivity } = await import('../src/features/preview/hooks/useComputerActivity')
const { usePullRequestLive } = await import('../src/features/preview/hooks/usePullRequestReview')
const { useScreenFeed } = await import('../src/features/preview/hooks/useScreenFeed')
const { useTerminalSocket } = await import('../src/features/preview/hooks/useTerminalSocket')
const { useSessionStatusLive } = await import('../src/features/sessions/hooks/useSessionStatusLive')
const { acquireLiveSocket } = await import('../src/shared/lib/liveSocket')
const { closePageSocket, getPageSocket, joinSessionRoom, PAGE_SOCKET_MAX_WAIT_MS } =
    await import('../src/shared/lib/pageSocket')

const A = 'session-a'
const B = 'session-b'

/** the parts of a session page that use the socket, for one session */
const SessionParts = ({ sessionId }: { sessionId: string }) => {
    useSessionStatusLive(true)
    useNotificationLive(true)
    useChatNotices(sessionId)
    useComputerActivity(sessionId)
    usePullRequestLive(sessionId)
    useTerminalSocket(sessionId, 0, 'ready')
    useScreenFeed(sessionId, true)
    React.useEffect(() => joinSessionRoom(sessionId), [sessionId])
    return null
}

const renderParts = (sessionId: string) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SessionParts sessionId={sessionId} />
        </QueryClientProvider>
    )

/** a stream of the chat: it follows the run of a session */
const followRun = (sessionId: string, replayAfter?: number) => {
    const abort = new AbortController()
    const result = generationAPI.listenToSessionStream(
        sessionId,
        () => {},
        abort.signal,
        replayAfter
    )
    result.catch(() => {
        // Intentionally swallowed: the test reads the result where it needs it
    })
    return { abort, result }
}

const theSocket = () => {
    expect(sockets.length).toBe(1)
    return sockets[0]!
}

const streams: AbortController[] = []

beforeEach(() => {
    closePageSocket()
    sockets.length = 0
    ioOptions.length = 0
    useAppStore.setState({ activeProjectId: A } as any)
})

afterEach(() => {
    for (const stream of streams.splice(0)) stream.abort()
    cleanup()
    closePageSocket()
    useAppStore.setState({ activeProjectId: null } as any)
})

describe('the socket of the page', () => {
    test('calls while it still connects get the same socket', () => {
        const first = getPageSocket()
        expect((first as any).connected).toBe(false)
        expect(getPageSocket()).toBe(first)
        expect(getSharedSocket()).toBe(first)
        expect(acquireLiveSocket()).toBe(first)
        expect(sockets.length).toBe(1)
    })

    test('it never gives up, and its wait stops growing at 30 s', () => {
        getPageSocket()
        expect(ioOptions[0].reconnection).toBe(true)
        expect(ioOptions[0].reconnectionAttempts).toBe(Infinity)
        expect(ioOptions[0].reconnectionDelayMax).toBe(30_000)
        expect(PAGE_SOCKET_MAX_WAIT_MS).toBe(30_000)
        expect(ioOptions[0].withCredentials).toBe(true)
    })

    test('chat, computer, pull request, terminal and screen of a session: one connection, one join', () => {
        renderParts(A)
        const stream = followRun(A)
        streams.push(stream.abort)
        const socket = theSocket()
        // nothing goes out before the socket is up
        expect(socket.emitted).toEqual([])
        act(() => socket.up())
        expect(sockets.length).toBe(1)
        expect(socket.sent('join_session')).toEqual([[A]])
        expect(socket.sent('join_session_terminal')).toEqual([[{ sessionId: A }]])
        expect(socket.sent('join_session_screen')).toEqual([[{ sessionId: A }]])
    })

    test('a part that mounts on a socket that is up joins at once, and only the first one', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const first = joinSessionRoom(A)
        const second = joinSessionRoom(A)
        expect(socket.sent('join_session')).toEqual([[A]])
        first()
        second()
    })

    test('a second session on the page joins its own room once', () => {
        renderParts(A)
        const socket = theSocket()
        act(() => socket.up())
        renderParts(B)
        expect(sockets.length).toBe(1)
        expect(socket.sent('join_session')).toEqual([[A], [B]])
        expect(socket.sent('join_session_terminal')).toEqual([
            [{ sessionId: A }],
            [{ sessionId: B }],
        ])
        expect(socket.sent('join_session_screen')).toEqual([[{ sessionId: A }], [{ sessionId: B }]])
    })

    test('the last user of a room leaves it; the socket stays open', () => {
        const page = renderParts(A)
        const stream = followRun(A)
        const socket = theSocket()
        act(() => socket.up())
        page.unmount()
        // the stream of the chat still uses the room of the session
        expect(socket.sent('leave_session')).toEqual([])
        expect(socket.sent('leave_session_terminal')).toEqual([[{ sessionId: A }]])
        expect(socket.sent('leave_session_screen')).toEqual([[{ sessionId: A }]])
        stream.abort.abort()
        expect(socket.sent('leave_session')).toEqual([[A]])
        expect(socket.closed).toBe(false)
        // no listener of a feature stays on the socket
        for (const event of ['TERMINAL_DATA', 'SCREEN_FRAME', 'pull_request_updated']) {
            expect(socket.listeners(event).length).toBe(0)
        }
    })

    test('a reconnect joins each wanted room again, one time', () => {
        renderParts(A)
        const other = joinSessionRoom(B)
        const gone = joinSessionRoom('session-gone')
        const stream = followRun(A)
        streams.push(stream.abort)
        const socket = theSocket()
        act(() => socket.up())
        gone()
        socket.emitted = []
        act(() => socket.drop())
        act(() => socket.back())
        expect(socket.sent('join_session')).toEqual([[A], [B]])
        expect(socket.sent('join_session_terminal')).toEqual([[{ sessionId: A }]])
        expect(socket.sent('join_session_screen')).toEqual([[{ sessionId: A }]])
        other()
    })

    test('a room that is given back while the socket is down sends no leave', () => {
        const leave = joinSessionRoom(A)
        const socket = theSocket()
        socket.up()
        socket.drop()
        leave()
        expect(socket.sent('leave_session')).toEqual([])
        socket.emitted = []
        socket.back()
        expect(socket.sent('join_session')).toEqual([])
    })
})

describe('the replay join of a stream', () => {
    test('a room that is already joined does not swallow the replay request', () => {
        const leave = joinSessionRoom(A)
        const socket = theSocket()
        socket.up()
        const stream = followRun(A, 7)
        streams.push(stream.abort)
        const joins = socket.sent('join_session')
        expect(joins[0]).toEqual([A])
        expect(joins.length).toBe(2)
        expect(joins[1]![0]).toEqual({ sessionId: A, after: 7 })
        expect(typeof joins[1]![1]).toBe('function')
        leave()
        // the stream still uses the room
        expect(socket.sent('leave_session')).toEqual([])
    })

    test('a stream that starts alone asks for the replay, and sends no plain join with it', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const stream = followRun(A, 3)
        const joins = socket.sent('join_session')
        expect(joins.length).toBe(1)
        expect(joins[0]![0]).toEqual({ sessionId: A, after: 3 })
        stream.abort.abort()
        expect(socket.sent('leave_session')).toEqual([[A]])
    })

    test('a stream that resumes after a reconnect asks for the events after the last one it showed', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const stream = followRun(A)
        streams.push(stream.abort)
        expect(socket.sent('join_session')).toEqual([[A]])
        socket.fire('agent_event', { type: 'AgentStep', sessionId: A, seq: 12 })
        socket.emitted = []
        socket.drop()
        socket.back()
        const joins = socket.sent('join_session')
        // the page joins the room again once, and the stream asks for its replay once
        expect(joins.filter(([data]) => data === A).length).toBe(1)
        const replays = joins.filter(([data]) => typeof data === 'object')
        expect(replays.length).toBe(1)
        expect(replays[0]![0]).toEqual({ sessionId: A, after: 12 })
    })

    test('a stream with no position joins plainly once, also after a reconnect', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const stream = followRun(A)
        streams.push(stream.abort)
        socket.emitted = []
        socket.drop()
        socket.back()
        expect(socket.sent('join_session')).toEqual([[A]])
    })
})

describe('a run and a lost connection', () => {
    test('the stream of a run ends with its error after 10 failed tries; the socket goes on', async () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const stream = followRun(A)
        socket.drop()
        for (let i = 0; i < RUN_RECONNECT_TRIES - 1; i++) socket.io.fire('reconnect_error')
        let error: any = null
        stream.result.catch((reason) => {
            error = reason
        })
        await Promise.resolve()
        expect(error).toBeNull()
        socket.io.fire('reconnect_error')
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(error?.message).toBe('Socket reconnection failed after multiple attempts')
        expect(RUN_RECONNECT_TRIES).toBe(10)
        expect(socket.closed).toBe(false)
        expect(getPageSocket() as any).toBe(socket)
    })

    test('a reconnect starts the count of failed tries again', async () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const stream = followRun(A)
        streams.push(stream.abort)
        let failed = false
        stream.result.catch((reason) => {
            failed = reason?.message !== 'Aborted'
        })
        socket.drop()
        for (let i = 0; i < 9; i++) socket.io.fire('reconnect_error')
        socket.back()
        socket.drop()
        for (let i = 0; i < 9; i++) socket.io.fire('reconnect_error')
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(failed).toBe(false)
    })
})

describe('sign in and sign out', () => {
    const realFetch = globalThis.fetch
    afterEach(() => {
        globalThis.fetch = realFetch
    })

    test('sign out closes the socket; the next use opens a new one that joins the wanted rooms', () => {
        const leave = joinSessionRoom(A)
        const old = theSocket()
        old.up()
        closePageSocket()
        expect(old.closed).toBe(true)
        expect(sockets.length).toBe(1)
        const next = getPageSocket() as any
        expect(next).not.toBe(old)
        expect(sockets.length).toBe(2)
        next.up()
        expect(next.sent('join_session')).toEqual([[A]])
        expect(old.sent('join_session')).toEqual([[A]])
        leave()
    })

    test('the app closes the socket when the user is signed out', () => {
        const SignedIn = ({ isAuthenticated }: { isAuthenticated: boolean }) => {
            React.useEffect(() => {
                if (!isAuthenticated) closePageSocket()
            }, [isAuthenticated])
            useSessionStatusLive(isAuthenticated)
            return null
        }
        const client = new QueryClient()
        const view = render(
            <QueryClientProvider client={client}>
                <SignedIn isAuthenticated />
            </QueryClientProvider>
        )
        const socket = theSocket()
        act(() => socket.up())
        view.rerender(
            <QueryClientProvider client={client}>
                <SignedIn isAuthenticated={false} />
            </QueryClientProvider>
        )
        expect(socket.closed).toBe(true)
        expect(socket.listeners('session_status').length).toBe(0)
    })

    test('a connection the server refused is tried again after a new access token', async () => {
        const calls: string[] = []
        globalThis.fetch = mock(async (url: any) => {
            calls.push(String(url))
            return new Response('{}', { status: 200 })
        }) as any
        getPageSocket()
        const socket = theSocket()
        // socket.io does not try again by itself after the server said no
        socket.active = false
        socket.fire('connect_error', new Error('Authentication error'))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(calls.filter((url) => url.endsWith('/auth/refresh')).length).toBe(1)
        expect(socket.connects).toBe(1)
    })

    test('a connection that fails on the network is left to socket.io', async () => {
        globalThis.fetch = mock(async () => new Response('{}', { status: 200 })) as any
        getPageSocket()
        const socket = theSocket()
        socket.fire('connect_error', new Error('websocket error'))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(socket.connects).toBe(0)
        expect((globalThis.fetch as any).mock.calls.length).toBe(0)
    })
})

describe('the hooks on the shared socket', () => {
    test('the Terminal of a socket that is already up sends its keys and gets its status', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const hook = renderHook(() => useTerminalSocket(A, 0, 'ready'))
        expect(hook.result.current.socketState).toBe('connected')
        expect(socket.sent('join_session_terminal')).toEqual([[{ sessionId: A }]])
        act(() => socket.fire('TERMINAL_STATUS', { sessionId: A, status: 'ready' }))
        expect(hook.result.current.shellStatus).toBe('ready')
        act(() => hook.result.current.send('s1', 'ls\r'))
        expect(socket.sent('TERMINAL_INPUT')).toEqual([
            [{ sessionId: A, shellId: 's1', data: 'ls\r' }],
        ])
        hook.unmount()
        expect(socket.sent('leave_session_terminal')).toEqual([[{ sessionId: A }]])
        expect(socket.closed).toBe(false)
    })

    test('Reconnect of the Terminal leaves and joins again, for a new status and the old output', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const hook = renderHook(({ attempt }) => useTerminalSocket(A, attempt, 'ready'), {
            initialProps: { attempt: 0 },
        })
        hook.rerender({ attempt: 1 })
        expect(socket.emitted.filter(([name]) => name.includes('terminal'))).toEqual([
            ['join_session_terminal', { sessionId: A }],
            ['leave_session_terminal', { sessionId: A }],
            ['join_session_terminal', { sessionId: A }],
        ])
        hook.unmount()
    })

    test('the screen feed shows frames of its session and leaves with its last view', () => {
        getPageSocket()
        const socket = theSocket()
        socket.up()
        const first = renderHook(() => useScreenFeed(A, true))
        const second = renderHook(() => useScreenFeed(A, true))
        expect(socket.sent('join_session_screen')).toEqual([[{ sessionId: A }]])
        act(() => socket.fire('SCREEN_FRAME', { sessionId: B, data: 'AAAA', width: 2, height: 1 }))
        expect(first.result.current.frame).toBeNull()
        act(() => socket.fire('SCREEN_FRAME', { sessionId: A, data: 'AAAA', width: 2, height: 1 }))
        expect(first.result.current.frame?.src).toBe('data:image/jpeg;base64,AAAA')
        expect(second.result.current.status).toBe('live')
        first.unmount()
        expect(socket.sent('leave_session_screen')).toEqual([])
        second.unmount()
        expect(socket.sent('leave_session_screen')).toEqual([[{ sessionId: A }]])
        expect(socket.closed).toBe(false)
    })
})
