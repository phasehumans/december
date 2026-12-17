import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { renderHook, act, cleanup } = await import('@testing-library/react')

import { useWorkspaceScreenController } from '../src/features/preview/hooks/useWorkspaceScreenController'

const startWidth = window.innerWidth
const resizeTo = (width: number) =>
    act(() => {
        Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
        window.dispatchEvent(new Event('resize'))
    })

describe('workspace chat column and the window width', () => {
    afterEach(() => {
        cleanup()
        resizeTo(startWidth)
    })

    const open = () =>
        renderHook(() =>
            useWorkspaceScreenController({ isGenerating: false, onPromptSubmit: () => {} })
        )

    test('the chat is still open after desktop to phone width and back', () => {
        resizeTo(1280)
        const { result } = open()
        resizeTo(390)
        resizeTo(1280)
        expect(result.current.isChatSidebarCollapsed).toBe(false)
    })

    test('a session opened at phone width shows the chat when the window gets wide', () => {
        resizeTo(390)
        const { result } = open()
        resizeTo(1280)
        expect(result.current.isChatSidebarCollapsed).toBe(false)
    })
})
