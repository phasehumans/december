import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, mock, beforeEach } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { renderHook, act, waitFor } = await import('@testing-library/react')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { useModelSelection } = await import('../src/features/home/model-selection')

describe('usePromptInputController - repository and branch onboarding', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        // the picked model is shared across tests in one bun process
        useModelSelection.getState().reset()
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    it('should select repository and default branch, and submit options', async () => {
        const onSubmit = mock((prompt: string, options?: any) => {})
        // a new session with a repo is made by the box first, so a refused repo keeps the box (S2)
        const originalCreate = sessionAPI.createSession
        sessionAPI.createSession = mock(async () => ({
            id: 's-1',
            title: null,
            type: 'WEB' as const,
            createdAt: '2026-12-14T09:00:00.000Z',
            updatedAt: '2026-12-14T09:00:00.000Z',
            lastMessage: null,
        }))

        const { result } = renderHook(
            () =>
                usePromptInputController({
                    onSubmit,
                    isAuthenticated: true,
                    mode: 'agent',
                }),
            { wrapper }
        )

        // Select a repository
        act(() => {
            result.current.handleSelectRepo({
                id: 123,
                name: 'december',
                fullName: 'phasehumans/december',
                htmlUrl: 'https://github.com/phasehumans/december',
                cloneUrl: 'https://github.com/phasehumans/december.git',
                defaultBranch: 'main',
                owner: { login: 'phasehumans' },
            })
        })

        expect(result.current.selectedRepos.length).toBe(1)
        expect(result.current.selectedRepos[0].name).toBe('december')
        expect(result.current.selectedBranch).toBe('main')

        // Change branch
        act(() => {
            result.current.setSelectedBranch('feature/auth-v2')
        })
        expect(result.current.selectedBranch).toBe('feature/auth-v2')

        // Submit with prompt
        act(() => {
            result.current.handleInputChange('Implement repository onboarding #583')
        })

        act(() => {
            result.current.handleSubmit()
        })

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
        sessionAPI.createSession = originalCreate
        const [submittedPrompt, submittedOptions] = onSubmit.mock.calls[0]
        expect(submittedPrompt).toContain('https://github.com/phasehumans/december')
        expect(submittedPrompt).toContain('Implement repository onboarding #583')
        expect(submittedOptions).toEqual({
            repoUrl: 'https://github.com/phasehumans/december',
            branch: 'feature/auth-v2',
            // a stray "#583" is not an issue: only a full issue link is (S6)
            issueNumber: undefined,
            // on December credits the server picks the model, so the browser names none
            model: 'claude-opus-5-5',
            provider: 'anthropic',
            billingSource: 'CREDITS',
            // the session configuration goes with the prompt (#632)
            runConfig: { planFirst: false, effort: 'medium' },
            session: expect.objectContaining({ id: 's-1' }),
        })
    })

    it('should handle removing repository and resetting branch', () => {
        const onSubmit = mock(() => {})

        const { result } = renderHook(
            () =>
                usePromptInputController({
                    onSubmit,
                    isAuthenticated: true,
                    mode: 'agent',
                }),
            { wrapper }
        )

        act(() => {
            result.current.handleSelectRepo({
                id: 1,
                name: 'repo-one',
                htmlUrl: 'https://github.com/org/repo-one',
                defaultBranch: 'develop',
                owner: { login: 'org' },
            })
        })

        expect(result.current.selectedRepos.length).toBe(1)
        expect(result.current.selectedBranch).toBe('develop')

        act(() => {
            result.current.handleRemoveRepo(0)
        })

        expect(result.current.selectedRepos.length).toBe(0)
        expect(result.current.selectedBranch).toBe('')
    })
})
