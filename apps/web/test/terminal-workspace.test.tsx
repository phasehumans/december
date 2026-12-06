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

const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { TerminalWorkspace, shownTerminalStatus } =
    await import('../src/features/preview/components/TerminalWorkspace')

beforeEach(() => {
    useAppStore.setState({ messages: [] })
})

afterEach(() => {
    cleanup()
})

const dot = () => screen.getByTestId('sub-bar-dot').getAttribute('data-status')

describe('Terminal tab (TM-B)', () => {
    it('TM1-B: with no shell the Terminal opens on Agent; Shell shows the drawing, no bar word', () => {
        render(<TerminalWorkspace previewSessionId={null} />)

        expect(screen.getByRole('button', { name: 'Agent' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.getByText('No commands yet')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Shell' }))
        expect(screen.getByRole('button', { name: 'Shell' }).getAttribute('aria-pressed')).toBe(
            'true'
        )
        expect(screen.queryByText('Off')).toBeNull()
        expect(screen.queryByTestId('sub-bar-dot')).toBeNull()
        expect(screen.getByText('No sandbox running')).toBeDefined()
        expect(screen.queryByText('december-workspace')).toBeNull()
        expect(screen.queryByText('~/project $')).toBeNull()
    })

    it('a session with no computer shows the same, not "Connecting"', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="none" />)
        expect(screen.getByText('No sandbox running')).toBeDefined()
        expect(screen.queryByText('Connecting')).toBeNull()
    })

    it('a running computer waits for the shell: Connecting, never "Connected" (B2)', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        expect(screen.getByText('Connecting')).toBeDefined()
        expect(dot()).toBe('waiting')
        expect(screen.queryByText('Connected')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    })

    it('TM2: starting', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="starting" />)
        fireEvent.click(screen.getByRole('button', { name: 'Shell' }))
        expect(screen.queryByText('Starting')).toBeNull()
        expect(screen.getByText('Starting the computer…')).toBeDefined()
    })

    it('TM5: paused shows the drawing and Resume', () => {
        const onResume = mock(() => {})
        render(
            <TerminalWorkspace previewSessionId="s1" machineStatus="paused" onResume={onResume} />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Shell' }))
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

    it('TM4: the Agent view lists the commands the agent ran; a row opens its output', () => {
        useAppStore.setState({
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        {
                            type: 'command',
                            toolCallId: 'c1',
                            toolName: 'bash',
                            toolInput: { command: 'npm install' },
                            status: 'success',
                            output: 'added 12 packages',
                        },
                        {
                            type: 'command',
                            toolCallId: 'c2',
                            toolName: 'read_file',
                            toolInput: { path: 'a.ts' },
                            status: 'success',
                        },
                        {
                            type: 'command',
                            toolCallId: 'c3',
                            toolName: 'bash',
                            toolInput: { command: 'npm test -- auth' },
                            status: 'error',
                            output: 'expected "/settings", got "/"',
                        },
                    ],
                },
            ],
        })
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)

        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        expect(screen.getByText('2 commands')).toBeDefined()
        expect(screen.getByText('npm install')).toBeDefined()
        expect(screen.queryByText('a.ts')).toBeNull()
        const dots = screen
            .getAllByTestId('agent-command-dot')
            .map((d) => d.getAttribute('data-status'))
        expect(dots).toEqual(['success', 'error'])

        expect(screen.queryByText('expected "/settings", got "/"')).toBeNull()
        fireEvent.click(screen.getByText('npm test -- auth'))
        expect(screen.getByText('expected "/settings", got "/"')).toBeDefined()
    })

    it('TM4: no commands yet', () => {
        render(<TerminalWorkspace previewSessionId="s1" machineStatus="ready" />)
        fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
        expect(screen.getByText('No commands yet')).toBeDefined()
    })
})
