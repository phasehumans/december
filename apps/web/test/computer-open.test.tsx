import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { screenAPI } = await import('../src/features/preview/api/screen')
const { ApiError } = await import('../src/shared/api/client')
const { openOnComputer, openWhenScreenLive } =
    await import('../src/features/preview/lib/computerOpen')
const { resetComputerStartRequest, takeComputerStartRequest } =
    await import('../src/features/preview/lib/computerStartRequest')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')
const prompts = await import('../src/features/chat/lib/promptRequest')
const { TestTheAppButton } = await import('../src/features/chat/components/AssistantTurn')

const SESSION = 'sess-open'
const realOpenPort = screenAPI.openPort
const realState = screenAPI.state

const notLive = () => new ApiError('The screen is not on. Start it first.', 409)

beforeEach(() => {
    clearWorkspaceTabRequest()
    resetComputerStartRequest()
    useAppStore.setState({ previewPorts: null })
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
    resetComputerStartRequest()
    screenAPI.openPort = realOpenPort
    screenAPI.state = realState
})

describe('opening on the computer (ONE1-B, DV1-B)', () => {
    test('a live screen: opens at once, then shows the Computer tab and asks it to start', async () => {
        const open = mock(async () => ({ ok: true }))
        await openOnComputer({ sessionId: SESSION, open })
        expect(open).toHaveBeenCalledTimes(1)
        expect(peekWorkspaceTabRequest()).toBe('desktop')
        expect(takeComputerStartRequest([SESSION])).toBe(true)
    })

    test('screen not live: shows the tab at once, waits for live, opens once more', async () => {
        let calls = 0
        const open = mock(async () => {
            calls += 1
            if (calls === 1) throw notLive()
            return { ok: true }
        })
        let reads = 0
        screenAPI.state = mock(async () => {
            reads += 1
            if (reads === 1) throw notLive()
            return { status: reads < 3 ? 'starting' : 'live', mode: 'agent' }
        }) as any
        const done = openOnComputer({ sessionId: SESSION, open, pollMs: 1, waitMs: 2_000 })
        // the tab shows before the screen is live
        await waitFor(() => expect(peekWorkspaceTabRequest()).toBe('desktop'))
        await done
        expect(reads).toBe(3)
        expect(open).toHaveBeenCalledTimes(2)
    })

    test('the screen never comes: no second open', async () => {
        const open = mock(async () => {
            throw notLive()
        })
        screenAPI.state = mock(async () => ({ status: 'starting', mode: 'agent' })) as any
        expect(await openWhenScreenLive({ sessionId: SESSION, open, pollMs: 1, waitMs: 20 })).toBe(
            false
        )
        expect(open).toHaveBeenCalledTimes(1)
    })

    test('another refusal throws and the tab does not change', async () => {
        const open = mock(async () => {
            throw new ApiError('Only HTML files open on the computer.', 400)
        })
        await expect(openOnComputer({ sessionId: SESSION, open })).rejects.toThrow(
            'Only HTML files open on the computer.'
        )
        expect(peekWorkspaceTabRequest()).toBe(null)
        expect(takeComputerStartRequest([SESSION])).toBe(false)
    })
})

describe('Test the app (DV1-B)', () => {
    test('the prompt asks for Chromium on the desktop and a recording', () => {
        expect(prompts.TEST_APP_PROMPT).toContain('Chromium on the desktop')
        expect(prompts.TEST_APP_PROMPT).toContain('recording')
    })

    test('shows the Computer tab, opens the app port, sends the prompt', async () => {
        useAppStore.setState({
            previewPorts: { sessionId: SESSION, port: 3000, ports: [3000], previewUrl: null },
        })
        const ports: number[] = []
        screenAPI.openPort = mock(async (_session: string, port: number) => {
            ports.push(port)
            return { ok: true as const }
        })
        const sent: string[] = []
        const stop = prompts.onPromptSendRequest(SESSION, (text) => sent.push(text))
        try {
            render(<TestTheAppButton sessionId={SESSION} />)
            fireEvent.click(screen.getByRole('button', { name: 'Test the app' }))
            expect(peekWorkspaceTabRequest()).toBe('desktop')
            expect(takeComputerStartRequest([SESSION])).toBe(true)
            expect(sent).toEqual([prompts.TEST_APP_PROMPT])
            await waitFor(() => expect(ports).toEqual([3000]))
        } finally {
            stop()
        }
    })

    test('no known port: no open, the prompt still goes', () => {
        useAppStore.setState({
            previewPorts: { sessionId: 'other', port: 5173, ports: [5173], previewUrl: null },
        })
        screenAPI.openPort = mock(async () => ({ ok: true as const }))
        const sent: string[] = []
        const stop = prompts.onPromptSendRequest(SESSION, (text) => sent.push(text))
        try {
            render(<TestTheAppButton sessionId={SESSION} />)
            fireEvent.click(screen.getByRole('button', { name: 'Test the app' }))
            expect(screenAPI.openPort).not.toHaveBeenCalled()
            expect(sent).toEqual([prompts.TEST_APP_PROMPT])
            expect(peekWorkspaceTabRequest()).toBe('desktop')
        } finally {
            stop()
        }
    })
})
