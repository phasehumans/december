import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, setSystemTime, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { renderHook, act, cleanup } = await import('@testing-library/react')
const { warmComputerAPI } = await import('../src/features/home/api/warmComputer')
const { WARM_AGAIN_MS, WARM_WAIT_MS } = await import('../src/features/home/hooks/useWarmComputer')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { useModelSelection } = await import('../src/features/home/model-selection')

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
        {children}
    </QueryClientProvider>
)

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, WARM_WAIT_MS + 150))
    })

// each test has its own repository: the last warm of one is kept for the whole tab
let count = 0
const newRepo = () => {
    count += 1
    return {
        id: count,
        name: `warm-${count}`,
        fullName: `acme/warm-${count}`,
        htmlUrl: `https://github.com/acme/warm-${count}`,
        defaultBranch: 'main',
        owner: { login: 'acme' },
    }
}

const renderBox = (options: { isAuthenticated?: boolean; mode?: 'agent' | 'chat' } = {}) => {
    const { isAuthenticated = true, mode = 'agent' } = options
    return renderHook(
        () => usePromptInputController({ onSubmit: () => {}, isAuthenticated, mode }),
        { wrapper }
    ).result
}

describe('a computer made ready while a prompt is typed', () => {
    let warm: ReturnType<typeof spyOn<typeof warmComputerAPI, 'warm'>>

    beforeEach(() => {
        useModelSelection.getState().reset()
        warm = spyOn(warmComputerAPI, 'warm').mockImplementation(async () => ({ queued: true }))
    })
    afterEach(() => {
        setSystemTime()
        cleanup()
        mock.restore()
    })

    test('asks once for a repository and branch, after 10 characters', async () => {
        const box = renderBox()
        const repo = newRepo()
        act(() => box.current.handleSelectRepo(repo))
        act(() => box.current.handleInputChange('fix it'))
        await settle()
        expect(warm).not.toHaveBeenCalled()

        act(() => box.current.handleInputChange('fix the login page'))
        act(() => box.current.handleInputChange('fix the login page now'))
        await settle()
        expect(warm.mock.calls).toEqual([
            [
                {
                    repoUrl: repo.htmlUrl,
                    provider: 'GITHUB',
                    branch: 'main',
                    billingSource: 'CREDITS',
                },
            ],
        ])
        act(() => box.current.handleInputChange('fix the login page now please'))
        await settle()
        expect(warm).toHaveBeenCalledTimes(1)
    })

    test('a typed branch asks once, for the whole name', async () => {
        const box = renderBox()
        act(() => box.current.handleSelectRepo(newRepo()))
        act(() => box.current.handleInputChange('fix the login page'))
        for (const branch of ['d', 'de', 'dev']) {
            act(() => box.current.setSelectedBranch(branch))
        }
        await settle()
        expect(warm.mock.calls.map(([input]) => input.branch)).toEqual(['dev'])
    })

    test('asks again when the user types on after 4 minutes', async () => {
        const box = renderBox()
        act(() => box.current.handleSelectRepo(newRepo()))
        act(() => box.current.handleInputChange('fix the login page'))
        await settle()
        setSystemTime(new Date(Date.now() + WARM_AGAIN_MS + 1000))
        act(() => box.current.handleInputChange('fix the login page now'))
        await settle()
        expect(warm).toHaveBeenCalledTimes(2)
    })

    test('a failure is not shown and does not stop the box', async () => {
        warm.mockImplementation(async () => {
            throw new Error('down')
        })
        const box = renderBox()
        act(() => box.current.handleSelectRepo(newRepo()))
        act(() => box.current.handleInputChange('fix the login page'))
        await settle()
        expect(warm).toHaveBeenCalledTimes(1)
        expect(box.current.input).toBe('fix the login page')
    })

    test('nothing without a repository, signed out or in an open session', async () => {
        const plain = renderBox()
        act(() => plain.current.handleInputChange('fix the login page'))
        for (const options of [{ isAuthenticated: false }, { mode: 'chat' as const }]) {
            const box = renderBox(options)
            act(() => box.current.handleSelectRepo(newRepo()))
            act(() => box.current.handleInputChange('fix the login page'))
        }
        await settle()
        expect(warm).not.toHaveBeenCalled()
    })
})
