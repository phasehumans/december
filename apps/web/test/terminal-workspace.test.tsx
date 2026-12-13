import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, it, expect, afterEach, beforeEach, mock, spyOn } from 'bun:test'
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
    handlers = new Map<string, (payload?: any) => void>()
    emitted: Array<[string, any]> = []
    on(event: string, handler: (payload?: any) => void) {
        this.handlers.set(event, handler)
        return this
    }
    emit(event: string, payload?: any) {
        this.emitted.push([event, payload])
        return this
    }
    disconnect() {
        this.connected = false
    }
    fire(event: string, payload?: any) {
        if (event === 'connect') this.connected = true
        this.handlers.get(event)?.(payload)
    }
    sent(event: string) {
        return this.emitted.filter(([name]) => name === event).map(([, payload]) => payload)
    }
}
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
const { terminalAPI } = await import('../src/features/preview/api/terminal')
const { takeComputerPortRequest } = await import('../src/features/preview/lib/computerPortRequest')
const { peekWorkspaceTabRequest, clearWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')
const { readTerminalData, readTerminalShells } =
    await import('../src/features/preview/hooks/useTerminalSocket')
const helpers = await import('../src/features/preview/lib/terminalHelpers')

let processesSpy: ReturnType<typeof spyOn>
let logSpy: ReturnType<typeof spyOn>
let stopSpy: ReturnType<typeof spyOn>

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
    sockets.length = 0
    processesSpy = spyOn(terminalAPI, 'getProcesses').mockResolvedValue([])
    logSpy = spyOn(terminalAPI, 'readProcessLog').mockResolvedValue({
        available: false,
        running: true,
        start: 0,
        offset: 0,
        data: '',
    })
    stopSpy = spyOn(terminalAPI, 'stopProcess').mockResolvedValue({ stopped: true })
})

afterEach(() => {
    cleanup()
    window.matchMedia = pageMatchMedia
    processesSpy.mockRestore()
    logSpy.mockRestore()
    stopSpy.mockRestore()
    clearWorkspaceTabRequest()
})

const dot = () => screen.getByTestId('sub-bar-dot').getAttribute('data-status')

/** the Terminal of session s1 with its socket up and the shell ready */
const openReadyTerminal = async () => {
    render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
    await waitFor(() => expect(sockets.length).toBe(1))
    const socket = sockets[0]!
    act(() => {
        socket.fire('connect')
        socket.fire('TERMINAL_STATUS', { sessionId: 's1', status: 'ready' })
    })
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
    it('TM1-B: with no shell the Terminal opens on Agent; Shell 1 shows the drawing, no bar word', () => {
        render(<TerminalWorkspace previewSessionId={null} />)

        expect(screen.getByRole('button', { name: 'Agent' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.getByText('No commands yet')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Shell 1' }))
        expect(screen.getByRole('button', { name: 'Shell 1' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.queryByText('Off')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.getByText('No sandbox running')).toBeDefined()
        // no shell to add to
        expect(screen.queryByRole('button', { name: 'New shell' })).toBeNull()
    })

    it('a session with no computer shows the same, not "Connecting"', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)
        fireEvent.click(screen.getByRole('button', { name: 'Shell 1' }))
        expect(screen.getByText('No sandbox running')).toBeDefined()
        expect(screen.queryByText('Connecting')).toBeNull()
    })

    it('a running computer waits for the shell: Connecting, never "Connected" (B2)', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        expect(screen.getByText('Connecting')).toBeDefined()
        expect(dot()).toBe('waiting')
        expect(screen.queryByText('Connected')).toBeNull()
    })

    it('starting', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="starting" />)
        fireEvent.click(screen.getByRole('button', { name: 'Shell 1' }))
        expect(screen.queryByText('Starting')).toBeNull()
        expect(screen.getByText('Starting the computer…')).toBeDefined()
    })

    it('paused shows the drawing and Resume', () => {
        const onResume = mock(() => {})
        render(
            <TerminalWorkspace previewSessionId="s1" machineStatus="paused" onResume={onResume} />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Shell 1' }))
        expect(screen.queryByText('Paused')).toBeNull()
        expect(screen.getByText('The computer is paused')).toBeDefined()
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
        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        expect(screen.getByText('No commands yet')).toBeDefined()
    })
})

describe('TM2-B: your shells', () => {
    it('joins the terminal, shows the shells the worker lists, and + asks for a new one', async () => {
        const socket = await openReadyTerminal()
        expect(socket.sent('join_session_terminal')).toEqual([{ sessionId: 's1' }])

        act(() => {
            socket.fire('TERMINAL_SHELLS', {
                sessionId: 's1',
                shells: [
                    { id: 's1', name: 'Shell 1' },
                    { id: 's2', name: 'server' },
                ],
            })
        })
        expect(screen.getAllByTestId('shell-pane')).toHaveLength(2)
        fireEvent.click(screen.getByRole('button', { name: 'server' }))
        expect(screen.getByRole('button', { name: 'server' }).getAttribute('aria-pressed')).toBe(
            'true'
        )

        fireEvent.click(screen.getByRole('button', { name: 'New shell' }))
        expect(socket.sent('TERMINAL_SHELL')).toEqual([{ sessionId: 's1', action: 'create' }])
        // the new shell shows once the worker lists it
        act(() => {
            socket.fire('TERMINAL_SHELLS', {
                sessionId: 's1',
                shells: [
                    { id: 's1', name: 'Shell 1' },
                    { id: 's2', name: 'server' },
                    { id: 's3', name: 'Shell 3' },
                ],
            })
        })
        expect(screen.getByRole('button', { name: 'Shell 3' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        act(() => {
            socket.fire('TERMINAL_SHELLS', {
                sessionId: 's1',
                shells: ['s1', 's2', 's3', 's4'].map((id) => ({ id, name: id })),
            })
        })
        // four is the most
        expect(screen.queryByRole('button', { name: 'New shell' })).toBeNull()
    })

    it('a shell menu renames, clears and closes; the last shell has no Close', async () => {
        const socket = await openReadyTerminal()
        fireEvent.click(screen.getByRole('button', { name: 'More for Shell 1' }))
        expect(screen.queryByRole('menuitem', { name: 'Close' })).toBeNull()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Clear' }))
        expect(socket.sent('TERMINAL_SHELL')).toEqual([
            { sessionId: 's1', action: 'clear', shellId: 's1' },
        ])

        act(() => {
            socket.fire('TERMINAL_SHELLS', {
                sessionId: 's1',
                shells: [
                    { id: 's1', name: 'Shell 1' },
                    { id: 's2', name: 'Shell 2' },
                ],
            })
        })
        fireEvent.click(screen.getByRole('button', { name: 'Shell 2' }))
        fireEvent.click(screen.getByRole('button', { name: 'More for Shell 2' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
        const field = screen.getByRole('textbox', { name: 'Shell name' })
        fireEvent.change(field, { target: { value: 'logs' } })
        fireEvent.keyDown(field, { key: 'Enter' })
        expect(socket.sent('TERMINAL_SHELL').at(-1)).toEqual({
            sessionId: 's1',
            action: 'rename',
            shellId: 's2',
            name: 'logs',
        })

        fireEvent.click(screen.getByRole('button', { name: 'More for Shell 2' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }))
        expect(socket.sent('TERMINAL_SHELL').at(-1)).toEqual({
            sessionId: 's1',
            action: 'close',
            shellId: 's2',
        })
        expect(screen.getByRole('button', { name: 'Shell 1' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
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
        expect(
            readTerminalShells({
                shells: [
                    { id: 's1', name: 'a' },
                    { id: 'zz', name: 'b' },
                ],
            })
        ).toEqual([{ id: 's1', name: 'a' }])
    })
})

describe('TM3-B: background processes', () => {
    it('a chip per dev server; it opens its log with Open in Computer and Stop', async () => {
        processesSpy.mockResolvedValue([
            { pid: 200, elapsedSeconds: 50, command: '/bin/bash', ports: [] },
            { pid: 340, elapsedSeconds: 40, command: 'bun run dev', ports: [], parentPid: 200 },
            {
                pid: 341,
                elapsedSeconds: 39,
                command: 'node /workspace/node_modules/.bin/vite',
                ports: [3000],
                parentPid: 340,
            },
            { pid: 400, elapsedSeconds: 30, command: 'Xvfb :0', ports: [6000] },
            { pid: 401, elapsedSeconds: 30, command: 'websockify 6080', ports: [6080] },
        ])
        await openReadyTerminal()
        await waitFor(() => expect(screen.getAllByTestId('process-chip')).toHaveLength(1))
        const chip = screen.getByTestId('process-chip')
        expect(chip.textContent).toBe('bun run dev :3000')
        expect(chip.getAttribute('title')).toBe('bun run dev')

        fireEvent.click(chip)
        await waitFor(() => expect(logSpy).toHaveBeenCalledWith('s1', 340, undefined))
        expect(screen.getByText('No log to show')).toBeDefined()

        fireEvent.click(screen.getByRole('button', { name: 'Open in Computer' }))
        expect(takeComputerPortRequest()).toBe(3000)
        expect(peekWorkspaceTabRequest()).toBe('desktop')

        fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
        await waitFor(() => expect(stopSpy).toHaveBeenCalledWith('s1', 340))
    })

    it('reads nothing while the computer is paused or the tab is hidden', async () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="paused" />)
        render(<TerminalWorkspace previewSessionId="s2" machineStatus="ready" isVisible={false} />)
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(processesSpy).not.toHaveBeenCalled()
    })

    it('groups a dev server with its children and leaves out December’s own processes', () => {
        expect(
            helpers.processChips([
                { pid: 10, elapsedSeconds: 9, command: 'bash', ports: [] },
                { pid: 11, elapsedSeconds: 8, command: 'npm run dev', ports: [], parentPid: 10 },
                {
                    pid: 12,
                    elapsedSeconds: 8,
                    command: '/usr/bin/node /workspace/node_modules/.bin/next dev',
                    ports: [3001, 3000],
                    parentPid: 11,
                },
                {
                    pid: 13,
                    elapsedSeconds: 7,
                    command: 'python3 -m http.server 8000',
                    ports: [8000],
                },
                {
                    pid: 14,
                    elapsedSeconds: 7,
                    command: 'node /tmp/december-browser-daemon.mjs',
                    ports: [9222],
                },
            ])
        ).toEqual([
            { pid: 11, label: 'npm run dev :3000', command: 'npm run dev', ports: [3000, 3001] },
            {
                pid: 13,
                label: 'http.server :8000',
                command: 'python3 -m http.server 8000',
                ports: [8000],
            },
        ])
    })
})

describe('review U1-B: chip names', () => {
    it('drops the interpreter and keeps package runners', () => {
        expect(helpers.chipName('python3 -m http.server 8000')).toBe('http.server')
        expect(helpers.chipName('/usr/bin/node /workspace/node_modules/.bin/vite')).toBe('vite')
        expect(helpers.chipName('node --inspect server.js')).toBe('server.js')
        expect(helpers.chipName('bun run dev')).toBe('bun run dev')
        expect(helpers.chipName('uvicorn app.main:app --reload --port 8000')).toBe(
            'uvicorn app.main:app --…'
        )
        expect(helpers.chipName('python3')).toBe('python3')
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
        fireEvent.click(screen.getByRole('button', { name: 'Shell 1' }))
        act(() => useAppStore.setState({ isGenerating: false }))
        expect(screen.queryByTestId('agent-busy-dot')).toBeNull()
    })

    it('K3-B: a grey cursor blinks until the shell prints its prompt', async () => {
        const socket = await openReadyTerminal()
        expect(screen.getByTestId('terminal-waiting-cursor')).toBeDefined()
        act(() => socket.fire('TERMINAL_DATA', { sessionId: 's1', shellId: 's1', data: '$ ' }))
        expect(screen.queryByTestId('terminal-waiting-cursor')).toBeNull()
    })

    it('B5: a running process with no output says so, and the text replaces it', async () => {
        processesSpy.mockResolvedValue([
            { pid: 50, elapsedSeconds: 5, command: 'python3 -m http.server 3000', ports: [3000] },
        ])
        logSpy.mockResolvedValueOnce({
            available: true,
            running: true,
            start: 0,
            offset: 0,
            data: '',
        })
        await openReadyTerminal()
        await waitFor(() => expect(screen.getByTestId('process-chip')).toBeDefined())
        expect(screen.getByTestId('process-chip').textContent).toBe('http.server :3000')
        fireEvent.click(screen.getByTestId('process-chip'))
        await waitFor(() => expect(screen.getByText('No output yet')).toBeDefined())
        expect(screen.getAllByTestId('terminal-waiting-cursor').length).toBeGreaterThan(0)
    })

    it('U3-B: 12px text on a phone, 13px elsewhere', () => {
        expect(helpers.terminalFontSize(true)).toBe(12)
        expect(helpers.terminalFontSize(false)).toBe(13)
    })
})
