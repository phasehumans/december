import { describe, it, expect, afterEach, beforeEach, mock } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { WORKER_ID } from '../../src/session-owner'
import { TERMINAL_CLAIM, TerminalBridgeService } from '../../src/terminal-bridge.service'

describe('TerminalBridgeService (Worker Listener Bridge & PTY Management)', () => {
    let mockPtyHandle: any
    let mockSandbox: any
    let publishedEvents: Array<{ channel: string; message: string }>

    beforeEach(() => {
        publishedEvents = []
        E2BSandboxService.resetMockClient()
        TerminalBridgeService.resetForTesting()

        mockPtyHandle = {
            pid: 4321,
            kill: mock(async () => true),
        }

        mockSandbox = {
            sandboxId: 'sb-term-test',
            pty: {
                create: mock(async (opts: any) => {
                    if (opts?.onData) {
                        mockSandbox.pty._onData = opts.onData
                    }
                    return mockPtyHandle
                }),
                sendInput: mock(async (_pid: number, _data: Uint8Array) => {}),
                resize: mock(async (_pid: number, _size: { cols: number; rows: number }) => {}),
                kill: mock(async (_pid: number) => true),
                _onData: null as ((chunk: Uint8Array | string) => void) | null,
            },
        }

        // Mock redis pub client inside TerminalBridgeService
        TerminalBridgeService.setMockRedisPublisher({
            publish: async (channel: string, message: string) => {
                publishedEvents.push({ channel, message })
                return 1
            },
        })
    })

    it('should spawn interactive pty in sandbox when terminal attaches', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-1' })

        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-1' })

        const ptySession = TerminalBridgeService.getPtySession('term-sess-1')
        expect(ptySession).toBeDefined()
        expect(ptySession?.pid).toBe(4321)
        expect(ptySession?.attachedCount).toBe(1)
        expect(mockSandbox.pty.create).toHaveBeenCalled()
    })

    it('opens the shell in the home folder when the session has no /workspace', async () => {
        const cwds: string[] = []
        mockSandbox.pty.create = mock(async (opts: any) => {
            cwds.push(opts.cwd)
            if (opts.cwd === '/workspace') throw new Error('cwd /workspace does not exist')
            return mockPtyHandle
        })
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-norepo' })

        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-norepo' })

        expect(cwds).toEqual(['/workspace', '/home/user'])
        expect(TerminalBridgeService.getPtySession('term-sess-norepo')?.pid).toBe(4321)
        const shells = publishedEvents.find((event) =>
            event.channel.startsWith('session_terminal_shells:term-sess-norepo')
        )
        expect(JSON.parse(shells?.message ?? '{}').shells).toEqual([
            { id: 's1', name: 'Shell 1', pid: 4321 },
        ])
    })

    it('should forward terminal input keystrokes to active sandbox pty process', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-input' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-input' })

        await TerminalBridgeService.handleTerminalInput({
            sessionId: 'term-sess-input',
            data: 'ls -la\r',
        })

        expect(mockSandbox.pty.sendInput).toHaveBeenCalled()
        const callArgs = (mockSandbox.pty.sendInput as any).mock.calls[0]
        expect(callArgs[0]).toBe(4321)
        expect(Buffer.from(callArgs[1]).toString('utf-8')).toBe('ls -la\r')
    })

    it('drops the keys typed while no shell can start, so they never run on resume (W1)', async () => {
        // the computer is off or paused: no shell starts
        await TerminalBridgeService.handleTerminalInput({
            sessionId: 'term-sess-deferred',
            data: 'rm -rf build\r',
        })
        await TerminalBridgeService.handleTerminalInput({
            sessionId: 'term-sess-deferred',
            data: 'git push\r',
        })
        expect(TerminalBridgeService.getPtySession('term-sess-deferred')?.inputQueue).toEqual([])

        // later the computer starts again and a viewer opens the terminal
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-sess-deferred',
            socketId: 'a',
        })
        await TerminalBridgeService.onSandboxReady({
            sessionId: 'term-sess-deferred',
            sandbox: mockSandbox,
        })

        expect(TerminalBridgeService.getPtySession('term-sess-deferred')?.pid).toBe(4321)
        expect(mockSandbox.pty.sendInput).not.toHaveBeenCalled()

        // a new key goes to the new shell alone
        await TerminalBridgeService.handleTerminalInput({
            sessionId: 'term-sess-deferred',
            data: 'ls\r',
        })
        const sent = (mockSandbox.pty.sendInput as any).mock.calls.map((call: any[]) =>
            Buffer.from(call[1]).toString('utf-8')
        )
        expect(sent).toEqual(['ls\r'])
    })

    it('drops the waiting keys when the PTY fails to start (W1)', async () => {
        mockSandbox.pty.create = mock(async () => {
            throw new Error('sandbox is gone')
        })
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-fail' })

        await TerminalBridgeService.handleTerminalInput({
            sessionId: 'term-sess-fail',
            data: 'make deploy\r',
        })
        expect(TerminalBridgeService.getPtySession('term-sess-fail')?.inputQueue).toEqual([])

        mockSandbox.pty.create = mock(async () => mockPtyHandle)
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-sess-fail',
            socketId: 'a',
        })
        expect(TerminalBridgeService.getPtySession('term-sess-fail')?.pid).toBe(4321)
        expect(mockSandbox.pty.sendInput).not.toHaveBeenCalled()
    })

    it('keeps a character split over two output chunks whole (W2)', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-utf8' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-utf8' })
        publishedEvents = []

        const bytes = new TextEncoder().encode('a日🙂b')
        // 'a' and the first byte of 日, then the rest of 日 and half of the emoji, then the rest
        mockSandbox.pty._onData?.(bytes.slice(0, 2))
        mockSandbox.pty._onData?.(bytes.slice(2, 6))
        mockSandbox.pty._onData?.(bytes.slice(6))
        await new Promise((resolve) => setTimeout(resolve, 0))

        const data = publishedEvents
            .filter((e) => e.channel === 'session_terminal_data:term-utf8')
            .map((e) => e.message)
        expect(data.join('')).toBe('a日🙂b')
        expect(data.join('')).not.toContain('\ufffd')
        expect(TerminalBridgeService.getPtySession('term-utf8')?.buffer).toBe('a日🙂b')
    })

    it('ignores a resize that is not a whole number from 1 to 1000 (W6)', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-bad-size' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-bad-size' })

        const bad: Array<[unknown, unknown]> = [
            [0, 24],
            [-5, 24],
            [80.5, 24],
            [80, 1001],
            [100_000, 100_000],
            ['120', '40'],
            [Number.NaN, 24],
            [null, 24],
        ]
        for (const [cols, rows] of bad) {
            await TerminalBridgeService.handleTerminalResize({
                sessionId: 'term-bad-size',
                cols: cols as number,
                rows: rows as number,
            })
        }
        expect(mockSandbox.pty.resize).not.toHaveBeenCalled()
        expect(TerminalBridgeService.getPtySession('term-bad-size')?.cols).toBe(80)
        expect(TerminalBridgeService.getPtySession('term-bad-size')?.rows).toBe(24)

        await TerminalBridgeService.handleTerminalResize({
            sessionId: 'term-bad-size',
            cols: 1000,
            rows: 1,
        })
        expect(mockSandbox.pty.resize).toHaveBeenCalledWith(4321, { cols: 1000, rows: 1 })
    })

    it('should forward terminal resize events to active sandbox pty', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-resize' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-resize' })

        await TerminalBridgeService.handleTerminalResize({
            sessionId: 'term-sess-resize',
            cols: 120,
            rows: 40,
        })

        expect(mockSandbox.pty.resize).toHaveBeenCalledWith(4321, { cols: 120, rows: 40 })
        const session = TerminalBridgeService.getPtySession('term-sess-resize')
        expect(session?.cols).toBe(120)
        expect(session?.rows).toBe(40)
    })

    it('replays from a clean place, without the questions of the programs (#664)', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-cut' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-cut', socketId: 'a' })
        const line = `\u001b[32m${'x'.repeat(90)}\u001b[0m\r\n`
        for (let index = 0; index < 1200; index += 1) mockSandbox.pty._onData(line)
        mockSandbox.pty._onData('\u001b[6n$ ')

        const saved = TerminalBridgeService.getPtySession('term-cut')?.buffer ?? ''
        expect(saved.length).toBeLessThanOrEqual(100_000)
        expect(saved.length).toBeGreaterThan(99_000)
        expect(saved.startsWith('\u001b[32m')).toBe(true)

        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-cut', socketId: 'b' })
        const replay = publishedEvents.findLast((event) =>
            event.channel.startsWith('session_terminal_replay:')
        )
        const { data } = JSON.parse(replay?.message ?? '{}')
        expect(data).toBe(`${line.repeat(saved.split('\r\n').length - 1)}$ `)
        expect(data).not.toContain('\u001b[6n')
    })

    it('forgets the sessions that ended on another worker (#664)', async () => {
        const realNow = Date.now
        let owner: string | null = 'another-worker'
        TerminalBridgeService.setMockRedisPublisher({
            publish: async () => 1,
            set: async () => (owner === null ? 'OK' : null),
            get: async () => owner,
            expire: async () => 1,
            eval: async () => 1,
        })
        try {
            // two tabs on sessions whose terminal another worker serves
            await TerminalBridgeService.handleTerminalInput({ sessionId: 'else-1', data: 'l' })
            await TerminalBridgeService.handleTerminalInput({ sessionId: 'else-2', data: 'l' })
            // and one whose computer never started here: its shell waits with no pid
            owner = null
            const viewer = { sessionId: 'none-1', socketId: 'a' }
            await TerminalBridgeService.handleTerminalAttach(viewer)
            expect(TerminalBridgeService.countHeld()).toMatchObject({ shells: 1, notOwned: 2 })

            // the user still looks: the shell keeps its place for the start of the computer
            await TerminalBridgeService.refreshOwnedSessions()
            expect(TerminalBridgeService.countHeld().shells).toBe(1)

            await TerminalBridgeService.handleTerminalDetach(viewer)
            Date.now = () => realNow() + 30_000
            await TerminalBridgeService.refreshOwnedSessions()
            expect(TerminalBridgeService.countHeld()).toEqual({ shells: 0, owned: 0, notOwned: 0 })
        } finally {
            Date.now = realNow
        }
    })

    it('the clean-up leaves a shell that runs, with nobody at its terminal', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-left' })
        const viewer = { sessionId: 'term-left', socketId: 'a' }
        await TerminalBridgeService.handleTerminalAttach(viewer)
        await TerminalBridgeService.handleTerminalDetach(viewer)

        await TerminalBridgeService.refreshOwnedSessions()

        expect(TerminalBridgeService.getPtySession('term-left')?.pid).toBe(4321)
        expect(mockSandbox.pty.kill).not.toHaveBeenCalled()
    })

    it('should capture stdout/stderr in scrollback buffer and replay to client across reconnects', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-reconnect' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-reconnect' })

        // Simulate PTY output data chunk
        if (mockSandbox.pty._onData) {
            mockSandbox.pty._onData(Buffer.from('Welcome to December terminal\r\n$ '))
        }

        // Data was broadcast to redis
        expect(
            publishedEvents.some(
                (e) =>
                    e.channel === 'session_terminal_data:term-sess-reconnect' &&
                    e.message.includes('Welcome to December terminal')
            )
        ).toBe(true)

        // Detach client (tab reload or navigation)
        await TerminalBridgeService.handleTerminalDetach({ sessionId: 'term-sess-reconnect' })
        const detachedSession = TerminalBridgeService.getPtySession('term-sess-reconnect')
        expect(detachedSession?.attachedCount).toBe(0)
        expect(detachedSession?.buffer).toContain('Welcome to December terminal')

        // Reconnect client
        publishedEvents = []
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-reconnect' })
        expect(
            publishedEvents.some(
                (e) =>
                    e.channel === 'session_terminal_data:term-sess-reconnect' &&
                    e.message.includes('Welcome to December terminal')
            )
        ).toBe(true)
    })

    it('should kill pty process and clear state when destroyPtySession is called', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-destroy' })
        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-sess-destroy' })

        await TerminalBridgeService.destroyPtySession({ sessionId: 'term-sess-destroy' })

        expect(mockSandbox.pty.kill).toHaveBeenCalledWith(4321)
        expect(TerminalBridgeService.getPtySession('term-sess-destroy')).toBeUndefined()
    })

    it('should consume redis subscriber messages and dispatch to bridge handlers', async () => {
        E2BSandboxService.setMockClient({
            create: async () => mockSandbox,
        })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-sess-redis' })

        let pmessageHandler: any = null
        const mockSub = {
            psubscribe: mock(async () => {}),
            punsubscribe: mock(async () => {}),
            quit: mock(async () => {}),
            on: (event: string, handler: any) => {
                if (event === 'pmessage') {
                    pmessageHandler = handler
                }
            },
        }

        TerminalBridgeService.setMockRedisSubscriber(mockSub)
        await TerminalBridgeService.start()

        expect(mockSub.psubscribe).toHaveBeenCalled()
        expect(pmessageHandler).not.toBeNull()

        // 1. Attach via redis
        await pmessageHandler(
            'session_terminal_attach:*',
            'session_terminal_attach:term-sess-redis',
            '{}'
        )
        const attachedSession = TerminalBridgeService.getPtySession('term-sess-redis')
        expect(attachedSession).toBeDefined()
        expect(attachedSession?.pid).toBe(4321)

        // 2. Input via redis
        await pmessageHandler(
            'session_terminal_input:*',
            'session_terminal_input:term-sess-redis',
            'pwd\r'
        )
        expect(mockSandbox.pty.sendInput).toHaveBeenCalled()

        // 3. Resize via redis
        await pmessageHandler(
            'session_terminal_resize:*',
            'session_terminal_resize:term-sess-redis',
            JSON.stringify({ cols: 100, rows: 35 })
        )
        expect(mockSandbox.pty.resize).toHaveBeenCalledWith(4321, { cols: 100, rows: 35 })

        // 4. Detach via redis
        await pmessageHandler(
            'session_terminal_detach:*',
            'session_terminal_detach:term-sess-redis',
            '{}'
        )
        expect(attachedSession?.attachedCount).toBe(0)

        await TerminalBridgeService.stop()
    })
    it('sends the old output only to the socket that opens the terminal (B4)', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-replay' })
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-replay',
            socketId: 'a',
        })
        mockSandbox.pty._onData?.(Buffer.from('hello\r\n'))

        publishedEvents = []
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-replay',
            socketId: 'b',
        })
        const replays = publishedEvents.filter(
            (e) => e.channel === 'session_terminal_replay:term-replay'
        )
        expect(replays).toHaveLength(1)
        expect(JSON.parse(replays[0]!.message)).toEqual({ socketId: 'b', data: 'hello\r\n' })
        // the room does not get the old output again
        expect(publishedEvents.some((e) => e.channel === 'session_terminal_data:term-replay')).toBe(
            false
        )
    })

    it('says when the shell is ready, and a refresh replays nothing (B2)', async () => {
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-status' })
        publishedEvents = []
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-status',
            socketId: 'a',
        })
        const statuses = publishedEvents
            .filter((e) => e.channel === 'session_terminal_status:term-status')
            .map((e) => JSON.parse(e.message).status)
        expect(statuses).toContain('starting')
        expect(statuses[statuses.length - 1]).toBe('ready')
        // the shell has no time limit (the E2B default is 60 s)
        expect((mockSandbox.pty.create as any).mock.calls[0][0].timeoutMs).toBe(0)

        mockSandbox.pty._onData?.(Buffer.from('old'))
        publishedEvents = []
        await TerminalBridgeService.handleTerminalAttach({
            sessionId: 'term-status',
            socketId: 'a',
            refresh: true,
        })
        expect(publishedEvents).toEqual([])
    })

    it('a worker that does not hold the terminal ignores it (B3)', async () => {
        const store = new Map<string, string>([['terminal_owner:term-other', 'another-worker']])
        TerminalBridgeService.setMockRedisPublisher({
            publish: async (channel: string, message: string) => {
                publishedEvents.push({ channel, message })
                return 1
            },
            set: async (key: string, value: string, ...args: any[]) => {
                if (args.includes('NX') && store.has(key)) return null
                store.set(key, value)
                return 'OK'
            },
            get: async (key: string) => store.get(key) ?? null,
            expire: async () => 1,
        })
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-other' })
        publishedEvents = []

        await TerminalBridgeService.handleTerminalAttach({ sessionId: 'term-other', socketId: 'a' })
        await TerminalBridgeService.handleTerminalInput({ sessionId: 'term-other', data: 'ls\r' })

        expect(mockSandbox.pty.create).not.toHaveBeenCalled()
        expect(mockSandbox.pty.sendInput).not.toHaveBeenCalled()
        expect(TerminalBridgeService.getPtySession('term-other')).toBeUndefined()
    })

    it('makes the shell on a sandbox another worker started (B3)', async () => {
        E2BSandboxService.setMockClient({ connectById: async () => mockSandbox })
        const { prisma } = await import('@december/database')
        const user = await prisma.user.create({
            data: { email: `term-remote-${Date.now()}@example.com`, name: 'Term' },
        })
        const session = await prisma.session.create({
            data: { userId: user.id, title: 't', vmId: 'vm-remote-1', sandboxStatus: 'RUNNING' },
        })
        try {
            await TerminalBridgeService.handleTerminalAttach({
                sessionId: session.id,
                socketId: 'a',
            })
            expect(mockSandbox.pty.create).toHaveBeenCalled()
            expect(TerminalBridgeService.getPtySession(session.id)?.pid).toBe(4321)

            // paused: no connection, the bar says paused
            await TerminalBridgeService.destroyPtySession({ sessionId: session.id })
            await prisma.session.update({
                where: { id: session.id },
                data: { sandboxStatus: 'PAUSED' },
            })
            publishedEvents = []
            await TerminalBridgeService.handleTerminalAttach({
                sessionId: session.id,
                socketId: 'a',
            })
            const last = publishedEvents.filter(
                (e) => e.channel === `session_terminal_status:${session.id}`
            )
            expect(JSON.parse(last[last.length - 1]!.message).status).toBe('paused')
        } finally {
            await prisma.session.delete({ where: { id: session.id } })
            await prisma.user.delete({ where: { id: user.id } })
        }
    })

    it('drops keys past 64 KB while the shell starts', async () => {
        let open: () => void = () => {}
        mockSandbox.pty.create = mock(
            () => new Promise((resolve) => (open = () => resolve(mockPtyHandle)))
        )
        E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'term-cap' })
        // the shell is on its way: keys wait for it
        const starting = TerminalBridgeService.ensurePtySession({ sessionId: 'term-cap' })
        await new Promise((resolve) => setTimeout(resolve, 0))

        const big = 'x'.repeat(40 * 1024)
        await TerminalBridgeService.handleTerminalInput({ sessionId: 'term-cap', data: big })
        await TerminalBridgeService.handleTerminalInput({ sessionId: 'term-cap', data: big })
        expect(TerminalBridgeService.getPtySession('term-cap')?.inputQueue).toEqual([big])

        open()
        await starting
        const call = (mockSandbox.pty.sendInput as any).mock.calls[0]
        expect(Buffer.from(call[1]).toString('utf-8')).toBe(big)
    })

    describe('keys of a running shell (terminal review B2, B3)', () => {
        /** a sendInput that waits until the test lets it go */
        const slowSends = () => {
            const sent: string[] = []
            const waiting: Array<() => void> = []
            mockSandbox.pty.sendInput = mock(
                (_pid: number, data: Uint8Array) =>
                    new Promise<void>((resolve) => {
                        sent.push(Buffer.from(data).toString('utf-8'))
                        waiting.push(resolve)
                    })
            )
            const releaseOne = async () => {
                waiting.shift()?.()
                await new Promise((resolve) => setTimeout(resolve, 0))
            }
            return { sent, releaseOne }
        }

        const attach = async (sessionId: string) => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId })
            await TerminalBridgeService.handleTerminalAttach({ sessionId })
        }

        it('sends the keys typed during a send together in the next one, in order', async () => {
            await attach('keys-batch')
            const { sent, releaseOne } = slowSends()

            const first = TerminalBridgeService.handleTerminalInput({
                sessionId: 'keys-batch',
                data: 'g',
            })
            await new Promise((resolve) => setTimeout(resolve, 0))
            for (const key of 'it status\r') {
                void TerminalBridgeService.handleTerminalInput({
                    sessionId: 'keys-batch',
                    data: key,
                })
            }
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(sent).toEqual(['g'])

            await releaseOne()
            expect(sent).toEqual(['g', 'it status\r'])
            await releaseOne()
            await first
            expect(sent.join('')).toBe('git status\r')
            expect(mockSandbox.pty.sendInput).toHaveBeenCalledTimes(2)
        })

        it('a new shell does not wait behind keys still on their way', async () => {
            await attach('keys-create')
            slowSends()
            void TerminalBridgeService.handleTerminalInput({
                sessionId: 'keys-create',
                data: 'sleep 1\r',
            })
            await new Promise((resolve) => setTimeout(resolve, 0))

            // the send above never ends: the + still makes Shell 2
            await TerminalBridgeService.handleShellAction({
                sessionId: 'keys-create',
                action: 'create',
            })
            expect(TerminalBridgeService.listShells('keys-create').map((s) => s.id)).toEqual([
                's1',
                's2',
            ])
        })

        it('drops the waiting keys of a closed shell', async () => {
            await attach('keys-closed')
            mockSandbox.pty.create = mock(async (opts: any) => ({
                ...mockPtyHandle,
                pid: opts.cwd ? 4321 + TerminalBridgeService.listShells('keys-closed').length : 1,
            }))
            await TerminalBridgeService.handleShellAction({
                sessionId: 'keys-closed',
                action: 'create',
            })
            const { sent, releaseOne } = slowSends()
            void TerminalBridgeService.handleTerminalInput({
                sessionId: 'keys-closed',
                shellId: 's2',
                data: 'a',
            })
            await new Promise((resolve) => setTimeout(resolve, 0))
            void TerminalBridgeService.handleTerminalInput({
                sessionId: 'keys-closed',
                shellId: 's2',
                data: 'b',
            })
            await TerminalBridgeService.handleShellAction({
                sessionId: 'keys-closed',
                action: 'close',
                shellId: 's2',
            })
            await releaseOne()
            expect(sent).toEqual(['a'])
        })

        it('caps the waiting keys of a running shell at 64 KB', async () => {
            await attach('keys-cap')
            const { sent, releaseOne } = slowSends()
            const big = 'x'.repeat(40 * 1024)
            void TerminalBridgeService.handleTerminalInput({ sessionId: 'keys-cap', data: 'a' })
            await new Promise((resolve) => setTimeout(resolve, 0))
            void TerminalBridgeService.handleTerminalInput({ sessionId: 'keys-cap', data: big })
            void TerminalBridgeService.handleTerminalInput({ sessionId: 'keys-cap', data: big })
            await releaseOne()
            expect(sent).toEqual(['a', big])
        })
    })

    describe('shells (TM2-B)', () => {
        let nextPid: number
        let ends: Map<number, () => void>

        beforeEach(() => {
            nextPid = 100
            ends = new Map()
            mockSandbox.pty.create = mock(async (opts: any) => {
                const pid = nextPid++
                const handlers = mockSandbox.pty._handlers ?? new Map()
                handlers.set(pid, opts.onData)
                mockSandbox.pty._handlers = handlers
                return {
                    pid,
                    wait: () => new Promise<void>((resolve) => ends.set(pid, resolve)),
                }
            })
        })

        const shellsPublished = () =>
            publishedEvents
                .filter((e) => e.channel.startsWith('session_terminal_shells:'))
                .map((e) => JSON.parse(e.message).shells)

        it('a new shell beside a running one does not say the terminal starts (F2)', async () => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId: 'shells-f2' })
            await TerminalBridgeService.handleTerminalAttach({
                sessionId: 'shells-f2',
                socketId: 'a',
            })
            publishedEvents = []
            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-f2',
                action: 'create',
            })
            const statuses = publishedEvents.filter(
                (e) => e.channel === 'session_terminal_status:shells-f2'
            )
            expect(statuses).toEqual([])
            // V5: every running shell comes with its pid
            expect(shellsPublished().at(-1)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
                { id: 's2', name: 'Shell 2', pid: 101 },
            ])
        })

        describe('a shell that cannot start beside a running one (W4, #664)', () => {
            const store = new Map<string, string>()
            const statusesOf = (id: string) =>
                publishedEvents
                    .filter((e) => e.channel === `session_terminal_status:${id}`)
                    .map((e) => JSON.parse(e.message).status)

            beforeEach(() => {
                store.clear()
                TerminalBridgeService.setMockRedisPublisher({
                    publish: async (channel: string, message: string) => {
                        publishedEvents.push({ channel, message })
                        return 1
                    },
                    set: async (key: string, value: string, ...args: any[]) => {
                        if (args.includes('NX') && store.has(key)) return null
                        store.set(key, value)
                        return 'OK'
                    },
                    get: async (key: string) => store.get(key) ?? null,
                    expire: async () => 1,
                    eval: async (_script: string, _keys: number, key: string, owner: string) => {
                        if (store.get(key) !== owner) return 0
                        store.delete(key)
                        return 1
                    },
                })
            })

            const openShell1 = async (sessionId: string) => {
                E2BSandboxService.setMockClient({ create: async () => mockSandbox })
                await E2BSandboxService.provisionSandbox({ sessionId })
                await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'a' })
                expect(store.has(`terminal_owner:${sessionId}`)).toBe(true)
                publishedEvents = []
                mockSandbox.pty.create = mock(async () => {
                    throw new Error('no more shells')
                })
            }

            it('a failed + keeps the claim, and does not mark Shell 1 as dead', async () => {
                await openShell1('w4-create')
                await TerminalBridgeService.handleShellAction({
                    sessionId: 'w4-create',
                    action: 'create',
                })
                expect(store.has('terminal_owner:w4-create')).toBe(true)
                // the session is not in the database here, which reads as "none"
                expect(statusesOf('w4-create')).toEqual([])
                expect(TerminalBridgeService.listShells('w4-create')).toEqual([
                    { id: 's1', name: 'Shell 1', pid: 100 },
                ])
            })

            it('keys for a shell that cannot start keep the claim too', async () => {
                await openShell1('w4-keys')
                await TerminalBridgeService.handleTerminalInput({
                    sessionId: 'w4-keys',
                    shellId: 's2',
                    data: 'ls\r',
                })
                expect(store.has('terminal_owner:w4-keys')).toBe(true)
                expect(statusesOf('w4-keys')).toEqual([])
            })

            it('with no running shell the session is given up, waiting shells or not', async () => {
                await TerminalBridgeService.handleTerminalAttach({
                    sessionId: 'w4-none',
                    socketId: 'a',
                })
                // Shell 1 waits with no pid: another worker may start the computer
                expect(TerminalBridgeService.getPtySession('w4-none')?.pid).toBe(0)
                expect(store.has('terminal_owner:w4-none')).toBe(false)
                expect(statusesOf('w4-none')).toEqual(['none'])
            })
        })

        it('makes Shell 2 with its own PTY, and keys and output stay per shell', async () => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId: 'shells-1' })
            await TerminalBridgeService.handleTerminalAttach({
                sessionId: 'shells-1',
                socketId: 'a',
            })
            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-1',
                action: 'create',
            })

            expect(TerminalBridgeService.listShells('shells-1')).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
                { id: 's2', name: 'Shell 2', pid: 101 },
            ])
            expect(TerminalBridgeService.getPtySession('shells-1', 's2')?.pid).toBe(101)
            expect(shellsPublished().at(-1)).toHaveLength(2)

            await TerminalBridgeService.handleTerminalInput({
                sessionId: 'shells-1',
                shellId: 's2',
                data: 'ls\r',
            })
            const call = (mockSandbox.pty.sendInput as any).mock.calls.at(-1)
            expect(call[0]).toBe(101)

            mockSandbox.pty._handlers.get(101)(Buffer.from('in two'))
            mockSandbox.pty._handlers.get(100)(Buffer.from('in one'))
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(
                publishedEvents.filter((e) => e.channel === 'session_terminal_data:shells-1:s2')
            ).toEqual([{ channel: 'session_terminal_data:shells-1:s2', message: 'in two' }])
            // Shell 1 keeps the channel of before
            expect(
                publishedEvents.filter((e) => e.channel === 'session_terminal_data:shells-1')
            ).toEqual([{ channel: 'session_terminal_data:shells-1', message: 'in one' }])

            // a reload gets the old output of each shell, named
            publishedEvents = []
            await TerminalBridgeService.handleTerminalAttach({
                sessionId: 'shells-1',
                socketId: 'b',
            })
            const replays = publishedEvents
                .filter((e) => e.channel === 'session_terminal_replay:shells-1')
                .map((e) => JSON.parse(e.message))
            expect(replays).toEqual([
                { socketId: 'b', data: 'in one' },
                { socketId: 'b', data: 'in two', shellId: 's2' },
            ])
        })

        it('stops at 4 shells, and a closed number is used again', async () => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId: 'shells-cap' })
            await TerminalBridgeService.handleTerminalAttach({ sessionId: 'shells-cap' })
            for (let i = 0; i < 5; i += 1) {
                await TerminalBridgeService.handleShellAction({
                    sessionId: 'shells-cap',
                    action: 'create',
                })
            }
            expect(TerminalBridgeService.listShells('shells-cap').map((s) => s.id)).toEqual([
                's1',
                's2',
                's3',
                's4',
            ])
            expect(mockSandbox.pty.create).toHaveBeenCalledTimes(4)

            // keys for a fifth shell make nothing
            await TerminalBridgeService.handleTerminalInput({
                sessionId: 'shells-cap',
                shellId: 's9',
                data: 'x',
            })
            expect(mockSandbox.pty.create).toHaveBeenCalledTimes(4)

            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-cap',
                action: 'close',
                shellId: 's2',
            })
            expect(mockSandbox.pty.kill).toHaveBeenCalledWith(101)
            expect(TerminalBridgeService.listShells('shells-cap').map((s) => s.id)).toEqual([
                's1',
                's3',
                's4',
            ])
            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-cap',
                action: 'create',
            })
            expect(TerminalBridgeService.listShells('shells-cap').map((s) => s.id)).toEqual([
                's1',
                's2',
                's3',
                's4',
            ])
        })

        it('renames with clean text and clears the replay', async () => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId: 'shells-name' })
            await TerminalBridgeService.handleTerminalAttach({ sessionId: 'shells-name' })

            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-name',
                action: 'rename',
                shellId: 's1',
                name: '  server\u001b[31m logs that are much too long to fit  ',
            })
            expect(TerminalBridgeService.listShells('shells-name')[0]?.name).toBe(
                'server[31m logs that are much to'
            )
            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-name',
                action: 'rename',
                shellId: 's1',
                name: '   ',
            })
            expect(TerminalBridgeService.listShells('shells-name')[0]?.name).toBe(
                'server[31m logs that are much to'
            )

            mockSandbox.pty._handlers.get(100)(Buffer.from('secret'))
            await new Promise((resolve) => setTimeout(resolve, 0))
            await TerminalBridgeService.handleShellAction({
                sessionId: 'shells-name',
                action: 'clear',
                shellId: 's1',
            })
            expect(TerminalBridgeService.getPtySession('shells-name')?.buffer).toBe('')
        })

        it('exit ends only that shell while the sandbox runs', async () => {
            const { prisma } = await import('@december/database')
            const user = await prisma.user.create({
                data: { email: `term-exit-${Date.now()}@example.com`, name: 'Term' },
            })
            const session = await prisma.session.create({
                data: { userId: user.id, title: 't', vmId: 'vm-exit', sandboxStatus: 'RUNNING' },
            })
            try {
                E2BSandboxService.setMockClient({ connectById: async () => mockSandbox })
                await TerminalBridgeService.handleTerminalAttach({ sessionId: session.id })
                await TerminalBridgeService.handleShellAction({
                    sessionId: session.id,
                    action: 'create',
                })
                publishedEvents = []
                ends.get(101)?.()
                const end = Date.now() + 2000
                while (TerminalBridgeService.listShells(session.id).length > 1) {
                    if (Date.now() > end) break
                    await new Promise((resolve) => setTimeout(resolve, 10))
                }
                await new Promise((resolve) => setTimeout(resolve, 20))
                expect(TerminalBridgeService.listShells(session.id)).toEqual([
                    { id: 's1', name: 'Shell 1', pid: 100 },
                ])
                expect(shellsPublished().at(-1)).toEqual([{ id: 's1', name: 'Shell 1', pid: 100 }])
                // the end of one shell says nothing about the computer
                const status = publishedEvents.filter(
                    (e) => e.channel === `session_terminal_status:${session.id}`
                )
                expect(status).toEqual([])
            } finally {
                await TerminalBridgeService.destroyPtySession({ sessionId: session.id })
                await prisma.session.delete({ where: { id: session.id } })
                await prisma.user.delete({ where: { id: user.id } })
            }
        })

        it('reads the shell from the redis channel; a bad shell id is dropped', async () => {
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
            await E2BSandboxService.provisionSandbox({ sessionId: 'shells-redis' })
            let handler: any = null
            TerminalBridgeService.setMockRedisSubscriber({
                psubscribe: mock(async () => {}),
                punsubscribe: mock(async () => {}),
                quit: mock(async () => {}),
                on: (event: string, fn: any) => {
                    if (event === 'pmessage') handler = fn
                },
            })
            await TerminalBridgeService.start()
            await handler('session_terminal_attach:*', 'session_terminal_attach:shells-redis', '{}')
            await handler(
                'session_terminal_shell:*',
                'session_terminal_shell:shells-redis',
                JSON.stringify({ action: 'create' })
            )
            expect(TerminalBridgeService.getPtySession('shells-redis', 's2')?.pid).toBe(101)

            await handler(
                'session_terminal_input:*',
                'session_terminal_input:shells-redis:s2',
                'pwd\r'
            )
            expect((mockSandbox.pty.sendInput as any).mock.calls.at(-1)[0]).toBe(101)
            const before = (mockSandbox.pty.sendInput as any).mock.calls.length
            await handler(
                'session_terminal_input:*',
                'session_terminal_input:shells-redis:../x',
                'pwd\r'
            )
            expect((mockSandbox.pty.sendInput as any).mock.calls.length).toBe(before)

            await handler(
                'session_terminal_resize:*',
                'session_terminal_resize:shells-redis',
                JSON.stringify({ cols: 90, rows: 20, shellId: 's2' })
            )
            expect(mockSandbox.pty.resize).toHaveBeenCalledWith(101, { cols: 90, rows: 20 })

            await handler(
                'session_terminal_shell:*',
                'session_terminal_shell:shells-redis',
                JSON.stringify({ action: 'drop-table' })
            )
            expect(TerminalBridgeService.listShells('shells-redis')).toHaveLength(2)
            await TerminalBridgeService.stop()
        })
    })

    describe('the computer pauses or stops (W5, #664)', () => {
        let store: Map<string, string>
        let ends: Map<number, () => void>
        let closed: number[]
        let handler: (pattern: string, channel: string, message: string) => Promise<void>

        const statusesOf = (id: string) =>
            publishedEvents
                .filter((e) => e.channel === `session_terminal_status:${id}`)
                .map((e) => JSON.parse(e.message).status)

        /** the message of the worker that paused or stopped the computer */
        const computerOff = (sessionId: string, status: string, workerId: string) =>
            handler(
                'session_terminal_off:*',
                `session_terminal_off:${sessionId}`,
                JSON.stringify({ status, workerId })
            )

        const untilNoShell = async (sessionId: string) => {
            const end = Date.now() + 2000
            while (TerminalBridgeService.listShells(sessionId).length > 0 && Date.now() < end) {
                await new Promise((resolve) => setTimeout(resolve, 5))
            }
            await new Promise((resolve) => setTimeout(resolve, 20))
        }

        beforeEach(async () => {
            store = new Map()
            ends = new Map()
            closed = []
            let nextPid = 100
            mockSandbox.pty.create = mock(async () => {
                const pid = nextPid++
                return {
                    pid,
                    wait: () => new Promise<void>((resolve) => ends.set(pid, resolve)),
                    disconnect: async () => void closed.push(pid),
                }
            })
            TerminalBridgeService.setMockRedisPublisher({
                publish: async (channel: string, message: string) => {
                    publishedEvents.push({ channel, message })
                    return 1
                },
                set: async (key: string, value: string, ...args: any[]) => {
                    if (args.includes('NX') && store.has(key)) return null
                    store.set(key, value)
                    return 'OK'
                },
                get: async (key: string) => store.get(key) ?? null,
                expire: async () => 1,
                eval: async (_script: string, _keys: number, key: string, owner: string) => {
                    if (store.get(key) !== owner) return 0
                    store.delete(key)
                    return 1
                },
            })
            TerminalBridgeService.setMockRedisSubscriber({
                psubscribe: mock(async () => {}),
                punsubscribe: mock(async () => {}),
                quit: mock(async () => {}),
                on: (event: string, fn: any) => {
                    if (event === 'pmessage') handler = fn
                },
            })
            await TerminalBridgeService.start()
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        })

        const openTwoShells = async (sessionId: string) => {
            await E2BSandboxService.provisionSandbox({ sessionId })
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'a' })
            await TerminalBridgeService.handleShellAction({ sessionId, action: 'create' })
            expect(TerminalBridgeService.listShells(sessionId)).toHaveLength(2)
            expect(store.get(`terminal_owner:${sessionId}`)).toBe(WORKER_ID)
            publishedEvents = []
        }

        it('the worker that pauses tells the other workers, then the open terminals', async () => {
            await openTwoShells('off-says')
            await TerminalBridgeService.destroyPtySession({
                sessionId: 'off-says',
                status: 'paused',
            })

            const said = publishedEvents.map((e) => e.channel)
            expect(said).toEqual([
                'session_terminal_off:off-says',
                'session_terminal_status:off-says',
            ])
            expect(JSON.parse(publishedEvents[0]!.message)).toEqual({
                status: 'paused',
                workerId: WORKER_ID,
            })
            expect(statusesOf('off-says')).toEqual(['paused'])
        })

        it('a claim that was lost says nothing to the other workers', async () => {
            await openTwoShells('off-quiet')
            await TerminalBridgeService.destroyPtySession({ sessionId: 'off-quiet' })
            expect(publishedEvents).toEqual([])
        })

        it('the worker that serves the terminal drops its shells and its claim', async () => {
            await openTwoShells('off-owner')

            // the streams of the shells did not end: only the message says the computer is off
            await computerOff('off-owner', 'paused', 'another-worker')

            expect(TerminalBridgeService.listShells('off-owner')).toEqual([])
            // another worker, the one that wakes the computer, can claim the terminal
            expect(store.has('terminal_owner:off-owner')).toBe(false)
            expect(TerminalBridgeService.countHeld().owned).toBe(0)
            // the computer is off: nothing is ended in it, and the other worker tells the tabs
            expect(mockSandbox.pty.kill).not.toHaveBeenCalled()
            expect(publishedEvents).toEqual([])
            // the connections that did not end are closed
            expect(closed).toEqual([100, 101])
        })

        it('a stop is heard the same way', async () => {
            await openTwoShells('off-stop')
            await computerOff('off-stop', 'none', 'another-worker')
            expect(TerminalBridgeService.listShells('off-stop')).toEqual([])
            expect(store.has('terminal_owner:off-stop')).toBe(false)
        })

        it('its own message, and a message with no known status, change nothing', async () => {
            await openTwoShells('off-own')
            await computerOff('off-own', 'paused', WORKER_ID)
            await computerOff('off-own', 'ready', 'another-worker')
            await handler('session_terminal_off:*', 'session_terminal_off:off-own', 'not json')

            expect(TerminalBridgeService.listShells('off-own')).toHaveLength(2)
            expect(store.get('terminal_owner:off-own')).toBe(WORKER_ID)
        })

        it('shells that end while the database still says running do not say ready', async () => {
            const { prisma } = await import('@december/database')
            const user = await prisma.user.create({
                data: { email: `term-off-${Date.now()}@example.com`, name: 'Term' },
            })
            // the pause saves PAUSED only at its end: the row still says RUNNING
            const session = await prisma.session.create({
                data: { userId: user.id, title: 't', vmId: 'vm-off', sandboxStatus: 'RUNNING' },
            })
            try {
                E2BSandboxService.setMockClient({ connectById: async () => mockSandbox })
                await TerminalBridgeService.handleTerminalAttach({
                    sessionId: session.id,
                    socketId: 'a',
                })
                await TerminalBridgeService.handleShellAction({
                    sessionId: session.id,
                    action: 'create',
                })
                // another worker paused the computer and said so
                publishedEvents = [
                    {
                        channel: `session_terminal_status:${session.id}`,
                        message: JSON.stringify({ status: 'paused' }),
                    },
                ]
                // the streams of the shells end with the pause
                ends.get(100)?.()
                ends.get(101)?.()
                await untilNoShell(session.id)

                expect(TerminalBridgeService.listShells(session.id)).toEqual([])
                expect(statusesOf(session.id)).toEqual(['paused'])
                // with no shell left the session is given up
                expect(store.has(`terminal_owner:${session.id}`)).toBe(false)
            } finally {
                await TerminalBridgeService.destroyPtySession({ sessionId: session.id })
                await prisma.session.delete({ where: { id: session.id } })
                await prisma.user.delete({ where: { id: user.id } })
            }
        })
    })

    describe('the claim of a terminal after a worker crash (W8, #664)', () => {
        const realNow = Date.now
        let store: Map<string, string>
        let calls: string[]

        beforeEach(() => {
            store = new Map()
            calls = []
            TerminalBridgeService.setMockRedisPublisher({
                publish: async () => 1,
                set: async (key: string, value: string, ...args: any[]) => {
                    calls.push(`set ${key} ${args.join(' ')}`)
                    if (args.includes('NX') && store.has(key)) return null
                    store.set(key, value)
                    return 'OK'
                },
                get: async (key: string) => {
                    calls.push(`get ${key}`)
                    return store.get(key) ?? null
                },
                expire: async (key: string, seconds: number) => {
                    calls.push(`expire ${key} ${seconds}`)
                    return 1
                },
                eval: async (_script: string, _keys: number, key: string, owner: string) => {
                    if (store.get(key) !== owner) return 0
                    store.delete(key)
                    return 1
                },
            })
            E2BSandboxService.setMockClient({ create: async () => mockSandbox })
        })

        afterEach(() => {
            Date.now = realNow
        })

        const open = async (sessionId: string) => {
            await E2BSandboxService.provisionSandbox({ sessionId })
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'a' })
            expect(TerminalBridgeService.getPtySession(sessionId)?.pid).toBe(4321)
        }

        it('the key lives 15 s and is refreshed every 5 s', async () => {
            expect(TERMINAL_CLAIM).toEqual({ ttlSeconds: 15, refreshMs: 5_000, trustMs: 10_000 })
            // the key outlives two missed refreshes, and the trust in it ends before the key
            expect(TERMINAL_CLAIM.refreshMs * 3).toBeLessThanOrEqual(
                TERMINAL_CLAIM.ttlSeconds * 1000
            )
            expect(TERMINAL_CLAIM.trustMs).toBeLessThan(TERMINAL_CLAIM.ttlSeconds * 1000)

            await open('claim-ttl')
            expect(calls).toEqual(['set terminal_owner:claim-ttl EX 15 NX'])

            calls = []
            await TerminalBridgeService.refreshOwnedSessions()
            // one refresh for each terminal this worker serves
            expect(calls).toEqual([
                'get terminal_owner:claim-ttl',
                'expire terminal_owner:claim-ttl 15',
            ])
        })

        it('keys ask Redis nothing while the refresh keeps the claim', async () => {
            await open('claim-trust')
            const start = realNow()
            for (let seconds = 5; seconds <= 60; seconds += 5) {
                Date.now = () => start + seconds * 1000
                await TerminalBridgeService.refreshOwnedSessions()
            }
            calls = []
            await TerminalBridgeService.handleTerminalInput({ sessionId: 'claim-trust', data: 'l' })

            expect(calls).toEqual([])
            expect(mockSandbox.pty.sendInput).toHaveBeenCalledTimes(1)
        })

        it('a claim with no refresh for 10 s is asked for again', async () => {
            await open('claim-old')
            const start = realNow()
            Date.now = () => start + 11_000
            calls = []
            await TerminalBridgeService.handleTerminalInput({ sessionId: 'claim-old', data: 'l' })

            expect(calls).toEqual([
                'set terminal_owner:claim-old EX 15 NX',
                'get terminal_owner:claim-old',
                'expire terminal_owner:claim-old 15',
            ])
            expect(mockSandbox.pty.sendInput).toHaveBeenCalledTimes(1)
        })

        it('a refresh that Redis did not answer does not make the claim newer', async () => {
            await open('claim-down')
            const start = realNow()
            TerminalBridgeService.setMockRedisPublisher({
                publish: async () => 1,
                status: 'reconnecting',
                get: async () => store.get('terminal_owner:claim-down') ?? null,
            })
            Date.now = () => start + 8_000
            await TerminalBridgeService.refreshOwnedSessions()
            // the shells stay: the claim is checked again when Redis is back
            expect(TerminalBridgeService.getPtySession('claim-down')?.pid).toBe(4321)

            // 11 s after the last answer of Redis the claim is not trusted
            store.set('terminal_owner:claim-down', 'another-worker')
            TerminalBridgeService.setMockRedisPublisher({
                publish: async () => 1,
                set: async () => null,
                get: async (key: string) => store.get(key) ?? null,
                expire: async () => 1,
            })
            Date.now = () => start + 11_000
            await TerminalBridgeService.handleTerminalInput({ sessionId: 'claim-down', data: 'l' })
            expect(mockSandbox.pty.sendInput).not.toHaveBeenCalled()
        })

        it('a shell that still starts keeps the claim too', async () => {
            let open: () => void = () => {}
            mockSandbox.pty.create = mock(
                () => new Promise((resolve) => (open = () => resolve(mockPtyHandle)))
            )
            await E2BSandboxService.provisionSandbox({ sessionId: 'claim-slow' })
            const attach = TerminalBridgeService.handleTerminalAttach({
                sessionId: 'claim-slow',
                socketId: 'a',
            })
            await new Promise((resolve) => setTimeout(resolve, 10))
            expect(TerminalBridgeService.getPtySession('claim-slow')?.isSpawning).toBe(true)

            calls = []
            await TerminalBridgeService.refreshOwnedSessions()
            expect(calls).toEqual([
                'get terminal_owner:claim-slow',
                'expire terminal_owner:claim-slow 15',
            ])
            open()
            await attach
        })

        it('the worker that lost the key ends its shells on the next refresh', async () => {
            await open('claim-lost')
            store.set('terminal_owner:claim-lost', 'another-worker')
            await TerminalBridgeService.refreshOwnedSessions()

            expect(TerminalBridgeService.getPtySession('claim-lost')).toBeUndefined()
            expect(store.get('terminal_owner:claim-lost')).toBe('another-worker')
        })
    })

    describe('a deploy keeps the shells (W3, #664)', () => {
        /** one computer on E2B: its shells live in it, whichever worker reads them */
        const makeComputer = (sandboxId: string) => {
            let nextPid = 100
            const vm = {
                sandboxId,
                alive: new Set<number>(),
                output: new Map<number, (chunk: Uint8Array | string) => void>(),
                disconnects: [] as number[],
            }
            /** a connection of one worker to the computer */
            const connectTo = () => {
                const shellOf = (pid: number) => ({
                    pid,
                    wait: () => new Promise<void>(() => {}),
                    disconnect: async () => void vm.disconnects.push(pid),
                })
                const handle: any = {
                    sandboxId,
                    pty: {
                        create: mock(async (opts: any) => {
                            const pid = nextPid++
                            vm.alive.add(pid)
                            vm.output.set(pid, opts.onData)
                            return shellOf(pid)
                        }),
                        connect: mock(async (pid: number, opts: any) => {
                            if (!vm.alive.has(pid)) throw new Error(`process ${pid} not found`)
                            vm.output.set(pid, opts.onData)
                            return shellOf(pid)
                        }),
                        sendInput: mock(async (_pid: number, _data: Uint8Array) => {}),
                        resize: mock(async () => {}),
                        kill: mock(async (pid: number) => vm.alive.delete(pid)),
                    },
                }
                return handle
            }
            return { vm, connectTo }
        }

        let store: Map<string, string>
        let sets: string[]
        let userId = ''
        let sessionId = ''
        let computer: ReturnType<typeof makeComputer>
        let first: any

        const setRedis = () => {
            TerminalBridgeService.setMockRedisPublisher({
                publish: async (channel: string, message: string) => {
                    publishedEvents.push({ channel, message })
                    return 1
                },
                set: async (key: string, value: string, ...args: any[]) => {
                    sets.push(`${key} ${args.join(' ')}`)
                    if (args.includes('NX') && store.has(key)) return null
                    store.set(key, value)
                    return 'OK'
                },
                get: async (key: string) => store.get(key) ?? null,
                del: async (key: string) => (store.delete(key) ? 1 : 0),
                expire: async () => 1,
                eval: async (_script: string, _keys: number, key: string, owner: string) => {
                    if (store.get(key) !== owner) return 0
                    store.delete(key)
                    return 1
                },
            })
        }

        /** a worker that starts after the deploy: nothing in memory, the same Redis */
        const nextWorker = (handle = computer.connectTo()) => {
            E2BSandboxService.resetMockClient()
            E2BSandboxService.setMockClient({ connectById: async () => handle })
            setRedis()
            publishedEvents = []
            return handle
        }

        const savedList = () => JSON.parse(store.get(`terminal_shells:${sessionId}`) ?? 'null')

        const replaysTo = (socketId: string) =>
            publishedEvents
                .filter((e) => e.channel === `session_terminal_replay:${sessionId}`)
                .map((e) => JSON.parse(e.message))
                .filter((replay) => replay.socketId === socketId)

        /** Shell 1 and a second shell named "server", each with output, on the first worker */
        const openTwoShells = async () => {
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'a' })
            await TerminalBridgeService.handleShellAction({ sessionId, action: 'create' })
            await TerminalBridgeService.handleShellAction({
                sessionId,
                action: 'rename',
                shellId: 's2',
                name: 'server',
            })
            await TerminalBridgeService.handleTerminalResize({
                sessionId,
                shellId: 's2',
                cols: 120,
                rows: 40,
            })
            computer.vm.output.get(100)?.('one $ ')
            computer.vm.output.get(101)?.('ready on :3000\r\n')
            await new Promise((resolve) => setTimeout(resolve, 0))
        }

        beforeEach(async () => {
            store = new Map()
            sets = []
            const { prisma } = await import('@december/database')
            const user = await prisma.user.create({
                data: {
                    email: `term-deploy-${Date.now()}-${Math.random()}@example.com`,
                    name: 'T',
                },
            })
            const session = await prisma.session.create({
                data: { userId: user.id, title: 't', vmId: 'vm-deploy', sandboxStatus: 'RUNNING' },
            })
            userId = user.id
            sessionId = session.id
            computer = makeComputer('vm-deploy')
            first = nextWorker()
        })

        afterEach(async () => {
            const { prisma } = await import('@december/database')
            await prisma.session.deleteMany({ where: { userId } })
            await prisma.user.delete({ where: { id: userId } })
        })

        it('a stop leaves the shells alive and saves their list', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()

            expect(first.pty.kill).not.toHaveBeenCalled()
            expect([...computer.vm.alive]).toEqual([100, 101])
            // this worker reads them no more, and gives the terminal up
            expect(computer.vm.disconnects).toEqual([100, 101])
            expect(store.has(`terminal_owner:${sessionId}`)).toBe(false)
            expect(savedList()).toEqual({
                sandboxId: 'vm-deploy',
                shells: [
                    { id: 's1', name: 'Shell 1', pid: 100, cols: 80, rows: 24, buffer: 'one $ ' },
                    {
                        id: 's2',
                        name: 'server',
                        pid: 101,
                        cols: 120,
                        rows: 40,
                        buffer: 'ready on :3000\r\n',
                    },
                ],
            })
            // the list does not stay for good
            expect(sets).toContain(`terminal_shells:${sessionId} EX 86400`)
        })

        it('the next worker reads the same shells again by pid', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            const second = nextWorker()

            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })

            expect(second.pty.create).not.toHaveBeenCalled()
            expect(second.pty.connect.mock.calls.map((call: any[]) => call[0])).toEqual([100, 101])
            // no time limit, as for a new shell
            expect(second.pty.connect.mock.calls[0][1].timeoutMs).toBe(0)
            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
                { id: 's2', name: 'server', pid: 101 },
            ])
            expect(TerminalBridgeService.getPtySession(sessionId, 's2')).toMatchObject({
                cols: 120,
                rows: 40,
            })
            // the old output comes back, each shell its own
            expect(replaysTo('b')).toEqual([
                { socketId: 'b', data: 'one $ ' },
                { socketId: 'b', data: 'ready on :3000\r\n', shellId: 's2' },
            ])
            // the list was for one use
            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)

            // the shell goes on: new output and keys
            publishedEvents = []
            computer.vm.output.get(101)?.('GET / 200\r\n')
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(publishedEvents).toEqual([
                { channel: `session_terminal_data:${sessionId}:s2`, message: 'GET / 200\r\n' },
            ])
            expect(TerminalBridgeService.getPtySession(sessionId, 's2')?.buffer).toBe(
                'ready on :3000\r\nGET / 200\r\n'
            )
            await TerminalBridgeService.handleTerminalInput({ sessionId, shellId: 's2', data: 'q' })
            expect(second.pty.sendInput.mock.calls.at(-1)[0]).toBe(101)
        })

        it('the first key after a deploy goes to the old shell, with no attach', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            const second = nextWorker()

            await TerminalBridgeService.handleTerminalInput({
                sessionId,
                shellId: 's2',
                data: 'ls\r',
            })

            expect(second.pty.create).not.toHaveBeenCalled()
            const call = second.pty.sendInput.mock.calls.at(-1)
            expect(call[0]).toBe(101)
            expect(Buffer.from(call[1]).toString('utf-8')).toBe('ls\r')
            // the open terminals get the list as it is now
            const lists = publishedEvents.filter(
                (e) => e.channel === `session_terminal_shells:${sessionId}`
            )
            expect(JSON.parse(lists.at(-1)!.message).shells).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
                { id: 's2', name: 'server', pid: 101 },
            ])
        })

        it('a shell that ended in between is left out of the list', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            // the program of the second shell ended while no worker read it
            computer.vm.alive.delete(101)
            const second = nextWorker()

            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })

            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
            ])
            expect(second.pty.create).not.toHaveBeenCalled()
            expect(replaysTo('b')).toEqual([{ socketId: 'b', data: 'one $ ' }])
        })

        it('with every shell ended the terminal gets a new Shell 1', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            computer.vm.alive.clear()
            const second = nextWorker()

            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })

            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 102 },
            ])
            expect(second.pty.create).toHaveBeenCalledTimes(1)
            expect(replaysTo('b')).toEqual([])
            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)
        })

        it('the replay of a shell that was read again starts and ends at a clean place', async () => {
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'a' })
            const line = `\u001b[32m${'x'.repeat(90)}\u001b[0m\r\n`
            for (let index = 0; index < 1200; index += 1) computer.vm.output.get(100)?.(line)
            // a question to the terminal, then the stop comes in the middle of a colour change
            computer.vm.output.get(100)?.('\u001b[6n$ \u001b[3')
            await new Promise((resolve) => setTimeout(resolve, 0))
            await TerminalBridgeService.stop()

            const saved: string = savedList().shells[0].buffer
            expect(saved.length).toBeLessThanOrEqual(100_000)
            expect(saved.startsWith('\u001b[32m')).toBe(true)
            expect(saved.endsWith('$ ')).toBe(true)

            nextWorker()
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })
            // the output after the stop is not read as the rest of the cut sequence
            computer.vm.output.get(100)?.('1m bold?')
            await new Promise((resolve) => setTimeout(resolve, 0))
            publishedEvents = []
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'c' })

            const [replay] = replaysTo('c')
            const kept = TerminalBridgeService.getPtySession(sessionId)?.buffer ?? ''
            const lines = kept.split('\r\n').length - 1
            expect(lines).toBeGreaterThan(900)
            expect(replay.data).toBe(`${line.repeat(lines)}$ 1m bold?`)
        })

        it('a list of another computer is not used', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            // the session got a new computer in between
            const { prisma } = await import('@december/database')
            await prisma.session.update({ where: { id: sessionId }, data: { vmId: 'vm-new' } })
            const other = makeComputer('vm-new')
            const second = nextWorker(other.connectTo())

            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })

            expect(second.pty.connect).not.toHaveBeenCalled()
            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
            ])
            expect([...other.vm.alive]).toEqual([100])
            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)
        })

        it('a pause or a stop of the computer removes the list', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            nextWorker()

            await TerminalBridgeService.destroyPtySession({ sessionId, status: 'paused' })

            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)
        })

        it('a message that comes in while the worker stops claims nothing', async () => {
            await openTwoShells()
            await TerminalBridgeService.stop()
            first.pty.connect.mockClear()

            await TerminalBridgeService.handleTerminalInput({ sessionId, data: 'ls\r' })
            await TerminalBridgeService.handleTerminalAttach({ sessionId, socketId: 'b' })

            expect(first.pty.connect).not.toHaveBeenCalled()
            expect(store.has(`terminal_owner:${sessionId}`)).toBe(false)
            expect(savedList().shells).toHaveLength(2)
        })

        it('shells that cannot be saved end with the worker', async () => {
            await openTwoShells()
            // a Redis that cannot hold the list
            TerminalBridgeService.setMockRedisPublisher({
                publish: async () => 1,
                get: async (key: string) => store.get(key) ?? null,
                set: async () => {
                    throw new Error('redis is down')
                },
                del: async () => 0,
                expire: async () => 1,
                eval: async () => 1,
            })
            await TerminalBridgeService.stop()

            expect(first.pty.kill.mock.calls.map((call: any[]) => call[0])).toEqual([100, 101])
            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)
        })

        it('a worker that lost the terminal before it stops ends its shells', async () => {
            await openTwoShells()
            store.set(`terminal_owner:${sessionId}`, 'another-worker')
            await TerminalBridgeService.stop()

            expect(first.pty.kill.mock.calls.map((call: any[]) => call[0])).toEqual([100, 101])
            expect(store.has(`terminal_shells:${sessionId}`)).toBe(false)
            expect(store.get(`terminal_owner:${sessionId}`)).toBe('another-worker')
        })

        it('a run that connects to the same computer keeps the shells', async () => {
            await openTwoShells()
            publishedEvents = []
            // the run of a prompt made its own connection to the computer
            const ofRun = computer.connectTo()
            await TerminalBridgeService.onSandboxReady({ sessionId, sandbox: ofRun })

            // the shells and their connections stay as they are
            expect(ofRun.pty.create).not.toHaveBeenCalled()
            expect(ofRun.pty.connect).not.toHaveBeenCalled()
            expect(computer.vm.disconnects).toEqual([])
            expect(first.pty.kill).not.toHaveBeenCalled()
            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
                { id: 's2', name: 'server', pid: 101 },
            ])
            expect(TerminalBridgeService.getPtySession(sessionId, 's2')?.buffer).toBe(
                'ready on :3000\r\n'
            )
            // nothing started, so nothing said "starting": the bar hears that the terminal is ready
            const statuses = publishedEvents
                .filter((e) => e.channel === `session_terminal_status:${sessionId}`)
                .map((e) => JSON.parse(e.message).status)
            expect(statuses).toEqual(['ready'])
            // output still comes over the first connection, keys go through the new handle
            computer.vm.output.get(101)?.('GET / 200\r\n')
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(TerminalBridgeService.getPtySession(sessionId, 's2')?.buffer).toBe(
                'ready on :3000\r\nGET / 200\r\n'
            )
            await TerminalBridgeService.handleTerminalInput({ sessionId, shellId: 's2', data: 'q' })
            expect(ofRun.pty.sendInput.mock.calls.at(-1)[0]).toBe(101)
        })

        it('a new computer starts with new shells', async () => {
            await openTwoShells()
            const other = makeComputer('vm-new')
            const handle = other.connectTo()
            await TerminalBridgeService.onSandboxReady({ sessionId, sandbox: handle })

            expect(handle.pty.connect).not.toHaveBeenCalled()
            expect(first.pty.kill).not.toHaveBeenCalled()
            // the shells of the old computer are gone with it: the terminal gets Shell 1
            expect(handle.pty.create).toHaveBeenCalledTimes(1)
            expect(TerminalBridgeService.listShells(sessionId)).toEqual([
                { id: 's1', name: 'Shell 1', pid: 100 },
            ])
            expect([...other.vm.alive]).toEqual([100])
        })
    })
})
