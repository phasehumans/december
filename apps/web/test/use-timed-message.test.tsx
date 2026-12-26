import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// loaded after the fake DOM is in place
const { renderHook, act, cleanup } = await import('@testing-library/react')
const { useTimedMessage, ACTION_ERROR_MS } = await import('../src/shared/lib/useTimedMessage')

afterEach(() => {
    cleanup()
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('useTimedMessage (review M6)', () => {
    test('the line of a failed action stays 5 seconds by default', () => {
        expect(ACTION_ERROR_MS).toBe(5000)
    })

    test('a message goes away by itself after the time', async () => {
        const { result } = renderHook(() => useTimedMessage(40))
        act(() => result.current[1]('Could not rename the session'))
        expect(result.current[0]).toBe('Could not rename the session')
        await act(() => sleep(80))
        expect(result.current[0]).toBeNull()
    })

    test('a new message starts the time again, and null clears at once', async () => {
        const { result } = renderHook(() => useTimedMessage(60))
        act(() => result.current[1]('first'))
        await act(() => sleep(40))
        act(() => result.current[1]('second'))
        await act(() => sleep(40))
        // 80 ms after the first message, 40 ms after the second: still on screen
        expect(result.current[0]).toBe('second')
        act(() => result.current[1](null))
        expect(result.current[0]).toBeNull()
    })
})
