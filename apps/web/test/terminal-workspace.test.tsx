import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, it, expect, afterEach, beforeEach, mock } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// Mock ResizeObserver for jsdom/happy-dom environment
if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
    } as any
}

/** a socket.io socket the test drives: it records what the Terminal sends */
class FakeSocket {
    connected = false
    active = true
    handlers = new Map<string, Array<(payload?: any) => void>>()
    emitted: Array<[string, any]> = []
    io = { on: () => {}, off: () => {} }
    on(event: string, handler: (payload?: any) => void) {
        this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
        return this
    }
    off(event: string, handler?: (payload?: any) => void) {
        const rest = handler ? (this.handlers.get(event) ?? []).filter((h) => h !== handler) : []
        this.handlers.set(event, rest)
        return this
    }
    emit(event: string, payload?: any) {
        this.emitted.push([event, payload])
        return this
    }
    connect() {
        return this
    }
    disconnect() {
        this.connected = false
    }
    fire(event: string, payload?: any) {
        if (event === 'connect') this.connected = true
        if (event === 'disconnect') this.connected = false
        for (const handler of [...(this.handlers.get(event) ?? [])]) handler(payload)
    }
    sent(event: string) {
        return this.emitted.filter(([name]) => name === event).map(([, payload]) => payload)
    }
}
// the Terminal uses the socket of the page: each test closes it, so the next one opens its own
const sockets: FakeSocket[] = []
mock.module('socket.io-client', () => ({
    io: () => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
    },
}))

const { render, screen, cleanup, fireEvent, waitFor, act } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { TerminalWorkspace, shownTerminalStatus } =
    await import('../src/features/preview/components/TerminalWorkspace')
const { clearWorkspaceTabRequest } = await import('../src/features/preview/lib/workspaceTabRequest')
const { readTerminalData, readFirstShellId } =
    await import('../src/features/preview/hooks/useTerminalSocket')
const helpers = await import('../src/features/preview/lib/terminalHelpers')
const { closePageSocket } = await import('../src/shared/lib/pageSocket')

/** a matchMedia with the old listener calls xterm uses; other test files swap their own in */
const mediaList = (matches: (query: string) => boolean) =>
    ((query: string) => ({
        matches: matches(query),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
    })) as any
const pageMatchMedia = window.matchMedia

beforeEach(() => {
    window.matchMedia = mediaList(() => false)
    useAppStore.setState({ messages: [], isGenerating: false })
    closePageSocket()
    sockets.length = 0
})

afterEach(() => {
    cleanup()
    window.matchMedia = pageMatchMedia
    clearWorkspaceTabRequest()
})

const dot = () => screen.getByTestId('sub-bar-dot').getAttribute('data-status')

const showYou = () => fireEvent.click(screen.getByRole('button', { name: 'You' }))
const isPressed = (name: string | RegExp) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true'

/** the Terminal of session s1 on You, with its socket up and the shell ready */
const openReadyTerminal = async () => {
    render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
    await waitFor(() => expect(sockets.length).toBe(1))
    const socket = sockets[0]!
    act(() => {
        socket.fire('connect')
        socket.fire('TERMINAL_STATUS', { sessionId: 's1', status: 'ready' })
    })
    showYou()
    return socket
}

const command = (id: string, text: string, status: string, output = '') => ({
    type: 'command',
    toolCallId: id,
    toolName: 'bash',
    toolInput: { command: text },
    status,
    output,
})

describe('Terminal tab', () => {
    it('with no computer: You shows the drawing, no bar word', () => {
        render(<TerminalWorkspace previewSessionId={null} />)

        expect(screen.getByRole('button', { name: 'Agent' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.getByText('No commands yet')).toBeDefined()
        showYou()
        expect(isPressed('You')).toBe(true)
        expect(screen.queryByText('Off')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.getByText('No computer yet')).toBeDefined()
    })

    it('a session with no computer shows the same, not "Connecting"', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)
        showYou()
        expect(screen.getByText('No computer yet')).toBeDefined()
        expect(screen.queryByText('Connecting')).toBeNull()
    })

    it('a running computer waits for the shell: Connecting, never "Connected" (B2)', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        // the link is the shell's: Agent says nothing of it
        expect(screen.queryByText('Connecting')).toBeNull()
        showYou()
        expect(screen.getByText('Connecting')).toBeDefined()
        expect(dot()).toBe('waiting')
        expect(screen.queryByText('Connected')).toBeNull()
    })

    it('starting', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="starting" />)
        showYou()
        expect(screen.queryByText('Starting')).toBeNull()
        expect(screen.getByText('Starting the computer…')).toBeDefined()
    })

    it('paused shows the drawing and Resume', () => {
        const onResume = mock(() => {})
        render(
            <TerminalWorkspace previewSessionId="s1" machineStatus="paused" onResume={onResume} />
        )
        showYou()
        expect(screen.queryByText('Paused')).toBeNull()
        expect(screen.getByText('The computer is paused')).toBeDefined()
        expect(document.querySelector('svg[data-art="paused"]')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
        expect(onResume).toHaveBeenCalledTimes(1)
    })

    it('the bar: a lost socket first, then the shell, then the saved session', () => {
        expect(shownTerminalStatus('lost', 'ready', 'ready')).toBe('lost')
        expect(shownTerminalStatus('connected', 'paused', 'ready')).toBe('paused')
        expect(shownTerminalStatus('connected', null, 'ready')).toBe('ready')
        expect(shownTerminalStatus('connecting', null, 'ready')).toBe('connecting')
        expect(shownTerminalStatus('connecting', null, 'paused')).toBe('paused')
    })
})

describe('TM1-B: the Agent view is one live transcript', () => {
    it('shows each command with its output; older runs fade; only commands count', () => {
        useAppStore.setState({
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [command('c1', 'npm install', 'success', 'added 12 packages')],
                },
                {
                    id: 'm2',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        {
                            type: 'command',
                            toolCallId: 'c2',
                            toolName: 'read_file',
                            toolInput: { path: 'a.ts' },
                            status: 'success',
                        },
                        command('c3', 'npm test -- auth', 'error', 'expected "/settings", got "/"'),
                        command('c4', 'git status --short', 'running', ' M src/a.ts'),
                    ],
                },
            ] as any,
        })
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)

        const runs = screen.getAllByTestId('agent-command')
        expect(runs.map((run) => run.getAttribute('data-status'))).toEqual([
            'success',
            'error',
            'running',
        ])
        expect(screen.getByText('npm install')).toBeDefined()
        expect(screen.getByText('added 12 packages')).toBeDefined()
        expect(screen.getByText('expected "/settings", got "/"')).toBeDefined()
        expect(screen.queryByText('a.ts')).toBeNull()
        // the run before the newest fades
        expect(runs[0]!.className).toContain('opacity-50')
        expect(runs[1]!.className).not.toContain('opacity-50')
        expect(runs[2]!.className).not.toContain('opacity-50')
    })

    it('folds a long output after 40 lines; Show N more lines opens it', () => {
        const lines = Array.from({ length: 100 }, (_, index) => `line ${index + 1}`).join('\n')
        useAppStore.setState({
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [command('c1', 'bun test', 'success', lines)],
                },
            ] as any,
        })
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)
        const output = () => screen.getByTestId('agent-command').querySelector('pre')!.textContent
        expect(output()).toContain('line 40')
        expect(output()).not.toContain('line 41')
        fireEvent.click(screen.getByRole('button', { name: 'Show 60 more lines' }))
        expect(output()).toContain('line 100')
    })

    it('a running command shows its newest 40 lines', () => {
        expect(
            helpers.foldOutput(
                Array.from({ length: 50 }, (_, i) => `l${i + 1}`).join('\n'),
                true,
                false
            )
        ).toEqual({
            text: Array.from({ length: 40 }, (_, i) => `l${i + 11}`).join('\n'),
            hidden: 10,
        })
    })

    it('no commands yet', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        expect(screen.getByText('No commands yet')).toBeDefined()
    })
})

describe('T1-A: the agent and your shell', () => {
    it('joins the terminal and opens on Agent, also with a shell that runs', async () => {
        const view = render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        await waitFor(() => expect(sockets.length).toBe(1))
        const socket = sockets[0]!
        act(() => {
            socket.fire('connect')
            socket.fire('TERMINAL_STATUS', { sessionId: 's1', status: 'ready' })
        })
        expect(socket.sent('join_session_terminal')).toEqual([{ sessionId: 's1' }])
        expect(isPressed('Agent')).toBe(true)
        showYou()
        expect(isPressed('You')).toBe(true)
        // another session opens on its agent
        view.rerender(<TerminalWorkspace previewSessionId="s2" machineStatus="ready" />)
        expect(isPressed('Agent')).toBe(true)
    })

    it('has Agent and You, and nothing to add, name, clear or close a shell', async () => {
        const socket = await openReadyTerminal()
        // a session of before can have more shells: the first one is yours
        act(() => {
            socket.fire('TERMINAL_SHELLS', {
                sessionId: 's1',
                shells: [
                    { id: 's2', name: 'server' },
                    { id: 's3', name: 'Shell 3' },
                ],
            })
        })
        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Agent',
            'You',
        ])
        const panes = screen.getAllByTestId('shell-pane')
        expect(panes.map((pane) => pane.getAttribute('data-shell'))).toEqual(['s2'])
        // the shell ended: the next key starts a new one
        act(() => socket.fire('TERMINAL_SHELLS', { sessionId: 's1', shells: [] }))
        expect(screen.getByTestId('shell-pane').getAttribute('data-shell')).toBe('s1')
    })

    it('is the same on a phone', async () => {
        window.matchMedia = mediaList((query) => query.includes('max-width'))
        await openReadyTerminal()
        const views = screen.getByTestId('terminal-view-switch').querySelectorAll('button')
        expect([...views].map((button) => button.textContent)).toEqual(['Agent', 'You'])
    })

    it('reads output and shell lists from the socket, and drops what is not for it', () => {
        expect(readTerminalData('plain', 's1')).toEqual({
            shellId: 's1',
            data: 'plain',
            replay: false,
        })
        expect(
            readTerminalData({ sessionId: 's1', shellId: 's2', data: 'x', replay: true }, 's1')
        ).toEqual({ shellId: 's2', data: 'x', replay: true })
        expect(readTerminalData({ sessionId: 'other', data: 'x' }, 's1')).toBeNull()
        expect(readTerminalData({ sessionId: 's1', shellId: 's9', data: 'x' }, 's1')).toBeNull()
        expect(readFirstShellId({ shells: [{ id: 'zz' }, { id: 's2' }, { id: 's3' }] })).toBe('s2')
        expect(readFirstShellId({ shells: [] })).toBeNull()
        expect(readFirstShellId(null)).toBeNull()
    })
})

describe('TM4 + TM5-A: shell basics', () => {
    it('a localhost link opens its port in Computer; other links are not ports', () => {
        expect(helpers.localhostPort('http://localhost:3000/login')).toBe(3000)
        expect(helpers.localhostPort('http://127.0.0.1:5173')).toBe(5173)
        expect(helpers.localhostPort('http://0.0.0.0:8080/')).toBe(8080)
        expect(helpers.localhostPort('http://localhost/')).toBe(80)
        expect(helpers.localhostPort('https://example.com:3000/')).toBeNull()
        expect(helpers.localhostPort('not a link')).toBeNull()
    })

    it('Add to chat puts the picked text in as a code block', () => {
        expect(helpers.selectionForChat('\n$ bun test\n3 pass  \n\n')).toBe(
            '```\n$ bun test\n3 pass\n```\n'
        )
        expect(helpers.selectionForChat('   ')).toBe('')
    })

    it('the phone Ctrl key makes control keys', () => {
        expect(helpers.withCtrl('c')).toBe('\x03')
        expect(helpers.withCtrl('D')).toBe('\x04')
        expect(helpers.withCtrl('[')).toBe('\x1b')
        expect(helpers.withCtrl('ab')).toBe('ab')
        expect(helpers.PHONE_KEYS.map((key) => key.label)).toEqual([
            'Esc',
            'Tab',
            'Ctrl',
            '↑',
            '↓',
            '←',
            '→',
        ])
    })

    it('the phone key row sends its keys to the shown shell', async () => {
        window.matchMedia = mediaList((query) => query.includes('max-width'))
        const socket = await openReadyTerminal()
        expect(screen.getByTestId('terminal-key-row')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Escape' }))
        fireEvent.click(screen.getByRole('button', { name: 'Up' }))
        expect(socket.sent('TERMINAL_INPUT')).toEqual([
            { sessionId: 's1', shellId: 's1', data: '\x1b' },
            { sessionId: 's1', shellId: 's1', data: '\x1b[A' },
        ])
        fireEvent.click(screen.getByRole('button', { name: 'Control' }))
        expect(screen.getByRole('button', { name: 'Control' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
    })
})

describe('terminal review: a tab that looks alive', () => {
    it('U4-B + K4-B: a failed command says exit 1 beside it; a running one has a blinking block', () => {
        useAppStore.setState({
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        command(
                            'c1',
                            'bun run lint',
                            'error',
                            'error: script "lint" not found\nCommand failed with exit code 1'
                        ),
                        command('c2', 'bunx vitest run', 'running', ' RUN  v3.2.4'),
                    ],
                },
            ] as any,
        })
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)

        expect(screen.getByTestId('agent-command-exit').textContent).toBe('exit 1')
        expect(screen.getByText('error: script "lint" not found')).toBeDefined()
        expect(screen.queryByText(/Command failed with exit code/)).toBeNull()
        expect(screen.getAllByTestId('agent-command-exit')).toHaveLength(1)
        expect(screen.getByTestId('agent-command-cursor').className).not.toContain('animate')
    })

    it('K5-B: a dot on Agent while the agent runs a command and a shell is shown', async () => {
        useAppStore.setState({
            isGenerating: true,
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [command('c1', 'bun install', 'running')],
                },
            ] as any,
        })
        await openReadyTerminal()
        expect(screen.getByTestId('agent-busy-dot')).toBeDefined()

        // the Agent view shows the command itself: no dot
        fireEvent.click(screen.getByRole('button', { name: /^Agent/ }))
        expect(screen.queryByTestId('agent-busy-dot')).toBeNull()

        // a run that ended with the command still marked running leaves no dot
        showYou()
        act(() => useAppStore.setState({ isGenerating: false }))
        expect(screen.queryByTestId('agent-busy-dot')).toBeNull()
    })

    it('K3-B: a grey cursor blinks until the shell prints its prompt', async () => {
        const socket = await openReadyTerminal()
        expect(screen.getByTestId('terminal-waiting-cursor')).toBeDefined()
        act(() => socket.fire('TERMINAL_DATA', { sessionId: 's1', shellId: 's1', data: '$ ' }))
        expect(screen.queryByTestId('terminal-waiting-cursor')).toBeNull()
    })

    it('U3-B: 12px text on a phone, 13px elsewhere', () => {
        expect(helpers.terminalFontSize(true)).toBe(12)
        expect(helpers.terminalFontSize(false)).toBe(13)
    })
})

describe('terminal review round 2', () => {
    const key = (over: Partial<Record<'key' | 'ctrl' | 'meta' | 'shift' | 'alt', any>>) => ({
        key: over.key ?? 'f',
        ctrlKey: Boolean(over.ctrl),
        metaKey: Boolean(over.meta),
        shiftKey: Boolean(over.shift),
        altKey: Boolean(over.alt),
    })

    it('V2-B: Find is ctrl+shift+f or cmd+f; plain ctrl+f stays the shell’s', () => {
        expect(helpers.isFindKey(key({ ctrl: true }))).toBe(false)
        expect(helpers.isFindKey(key({ ctrl: true, shift: true }))).toBe(true)
        expect(helpers.isFindKey(key({ key: 'F', ctrl: true, shift: true }))).toBe(true)
        expect(helpers.isFindKey(key({ meta: true }))).toBe(true)
        expect(helpers.isFindKey(key({ meta: true, shift: true }))).toBe(false)
        expect(helpers.isFindKey(key({ ctrl: true, shift: true, alt: true }))).toBe(false)
        expect(helpers.isFindKey(key({ key: 'g', ctrl: true, shift: true }))).toBe(false)
    })

    it('V3-B: ctrl+c copies only while text is picked; ctrl+shift+c always copies', () => {
        expect(helpers.isCopyKey(key({ key: 'c', ctrl: true }), false)).toBe(false)
        expect(helpers.isCopyKey(key({ key: 'c', ctrl: true }), true)).toBe(true)
        expect(helpers.isCopyKey(key({ key: 'c', ctrl: true, shift: true }), false)).toBe(true)
        expect(helpers.isCopyKey(key({ key: 'c', meta: true }), true)).toBe(false)
        expect(helpers.isCopyKey(key({ key: 'v', ctrl: true }), true)).toBe(false)
    })

    it('V1-B: the find count says "2 of 14", "No results" or nothing', () => {
        expect(helpers.findCountText('', { index: 0, count: 3 })).toBe('')
        expect(helpers.findCountText('x', null)).toBe('')
        expect(helpers.findCountText('x', { index: 1, count: 14 })).toBe('2 of 14')
        expect(helpers.findCountText('x', { index: -1, count: 0 })).toBe('No results')
        expect(helpers.findCountText('x', { index: -1, count: 1000 })).toBe('1000+')
        expect(helpers.findCountText('x', { index: 4, count: 1000 })).toBe('5 of 1000+')
    })

    it('F3: after 15 s of retries the bar says Connection lost with Reconnect', async () => {
        const realSetTimeout = window.setTimeout
        const timers: Array<{ fn: () => void; ms: number }> = []
        window.setTimeout = ((fn: () => void, ms: number) => {
            if (ms === 15_000) {
                timers.push({ fn, ms })
                return 999 as any
            }
            return realSetTimeout(fn, ms)
        }) as any
        try {
            render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
            await waitFor(() => expect(sockets.length).toBe(1))
            const socket = sockets[0]! as any
            socket.active = true
            act(() => {
                socket.fire('connect')
                socket.fire('TERMINAL_STATUS', { sessionId: 's1', status: 'ready' })
                // socket.io clears connected before it says disconnect
                socket.connected = false
                socket.fire('disconnect', 'transport close')
                socket.fire('connect_error')
            })
            showYou()
            expect(screen.queryByText('Connection lost')).toBeNull()
            const lost = timers.at(-1)!
            act(() => lost.fn())
            expect(screen.getByText('Connection lost')).toBeDefined()
            expect(screen.getByRole('button', { name: /Reconnect/ })).toBeDefined()
            // the retry got through: the bar is quiet again
            act(() => {
                socket.fire('connect')
            })
            expect(screen.queryByText('Connection lost')).toBeNull()
        } finally {
            window.setTimeout = realSetTimeout
        }
    })
})
