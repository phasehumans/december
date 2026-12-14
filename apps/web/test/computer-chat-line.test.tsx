import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, renderHook, screen, cleanup, fireEvent, act } =
    await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { workspaceAPI } = await import('../src/features/preview/api/workspace')
const { screenAPI } = await import('../src/features/preview/api/screen')
const { ComputerChatLine } = await import('../src/features/chat/components/ComputerChatLine')
const { useMobileWorkspaceTabs } =
    await import('../src/features/preview/hooks/useMobileWorkspaceTabs')
const { applyActivityEvent, resetComputerActivity } =
    await import('../src/features/preview/lib/computerActivity')
const { resetComputerScreens, updateComputerScreen } =
    await import('../src/features/preview/lib/computerScreen')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const SESSION = 'sess-chat-line'

const computerStep = (stepId: string, label: string) => ({
    type: 'ComputerStep',
    sessionId: SESSION,
    stepId,
    action: 'left_click',
    label,
    hasPicture: true,
    at: Date.now(),
})

const emitAgentEvent = (event: unknown) => {
    const socket = getSharedSocket()
    act(() => {
        for (const listener of [...socket.listeners('agent_event')]) {
            ;(listener as any)(event)
        }
    })
}

const realMatchMedia = window.matchMedia

const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
}

const spies: Array<{ mockRestore: () => void }> = []

beforeEach(() => {
    resetComputerActivity()
    resetComputerScreens()
    clearWorkspaceTabRequest()
    window.sessionStorage.clear()
    useAppStore.setState({ messages: [], gitDiff: null })
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    socket.emit = (() => socket) as any
    spies.push(
        spyOn(workspaceAPI, 'getBrowserSteps').mockResolvedValue([]),
        spyOn(screenAPI, 'ticket').mockRejectedValue(new Error('no screen in tests'))
    )
})

afterEach(() => {
    cleanup()
    spies.splice(0).forEach((spy) => spy.mockRestore())
    window.matchMedia = realMatchMedia
})

describe('the Computer line above the phone prompt box (MB5-B)', () => {
    test('never on a desktop, also while the agent uses the screen', () => {
        setPhone(false)
        applyActivityEvent(SESSION, computerStep('s1', 'Clicked at 412, 300'))
        render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()
    })

    test('hidden on a phone while the agent is not on the screen', () => {
        setPhone(true)
        // a step from 25 s ago and a turn that runs with no live screen: not now
        applyActivityEvent(SESSION, computerStep('old', 'Opened /login'), Date.now() - 25_000)
        render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()
    })

    test('hidden with no session', () => {
        setPhone(true)
        render(<ComputerChatLine sessionId={null} isGenerating />)
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()
    })

    test('a phone shows the green dot, "Computer" and the newest step words', () => {
        setPhone(true)
        render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()

        emitAgentEvent(computerStep('s1', 'Opened localhost:3000/import'))
        const line = screen.getByTestId('computer-chat-line')
        expect(line.querySelector('[data-testid="computer-live-dot"]')).not.toBeNull()
        expect(screen.getByTestId('computer-chat-line-words').textContent).toBe(
            'Computer · Opened localhost:3000/import'
        )

        emitAgentEvent(computerStep('s2', 'Clicked at 412, 300'))
        expect(screen.getByTestId('computer-chat-line-words').textContent).toBe(
            'Computer · Clicked at 412, 300'
        )
        expect(screen.getAllByTestId('computer-chat-line')).toHaveLength(1)
    })

    test('a live screen with no step yet says "Computer" only, and goes when the user takes it', () => {
        setPhone(true)
        updateComputerScreen(SESSION, { status: 'live' })
        const { rerender } = render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        expect(screen.getByTestId('computer-chat-line-words').textContent).toBe('Computer')

        // the user has the screen: the agent does not use it
        act(() => updateComputerScreen(SESSION, { control: 'user' }))
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()

        // the agent has it again, then the turn ends
        act(() => updateComputerScreen(SESSION, { control: 'agent' }))
        expect(screen.getByTestId('computer-chat-line')).toBeDefined()
        rerender(<ComputerChatLine sessionId={SESSION} isGenerating={false} />)
        expect(screen.queryByTestId('computer-chat-line')).toBeNull()
    })

    test('View asks for the Computer tab and the phone tabs show it', () => {
        setPhone(true)
        const tabs = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        expect(tabs.result.current.activeTab).toBe('chat')
        tabs.unmount()

        applyActivityEvent(SESSION, computerStep('s1', 'Typed "hello"'))
        render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        const view = screen.getByTestId('computer-chat-line-view')
        expect(view.textContent).toBe('View')
        fireEvent.click(view)
        expect(peekWorkspaceTabRequest()).toBe('desktop')

        // the phone tabs take the request: the Computer tab shows
        const taken = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        expect(taken.result.current.activeTab).toBe('desktop')
        expect(peekWorkspaceTabRequest()).toBeNull()
    })

    test('View moves mounted phone tabs from the chat to Computer', () => {
        setPhone(true)
        const tabs = renderHook(() => useMobileWorkspaceTabs(0, SESSION))
        applyActivityEvent(SESSION, computerStep('s1', 'Scrolled down'))
        render(<ComputerChatLine sessionId={SESSION} isGenerating />)
        act(() => {
            fireEvent.click(screen.getByTestId('computer-chat-line-view'))
        })
        expect(tabs.result.current.activeTab).toBe('desktop')
    })
})
