import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { ErrorCard } = await import('../src/features/chat/components/ErrorCard')
const { profileAPI } = await import('../src/features/profile/api/profile')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { renderHook, act } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { usePromptInputController } =
    await import('../src/features/home/hooks/usePromptInputController')
const { PromptInput } = await import('../src/features/home/components/PromptInput')
const { requestHomePrefill } = await import('../src/features/home/prefill')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { ApiError } = await import('../src/shared/api/client')

const SESSION_ID = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f'

const originalRemoveRepo = sessionAPI.removeRepo
const originalRetryPush = sessionAPI.retryPush
const originalCreateSession = sessionAPI.createSession

afterEach(() => {
    cleanup()
    sessionAPI.removeRepo = originalRemoveRepo
    sessionAPI.retryPush = originalRetryPush
    sessionAPI.createSession = originalCreateSession
    useAppStore.setState({ activeProjectId: null })
})

describe('error cards of the repo flow (S3, R6)', () => {
    beforeEach(() => {
        useAppStore.setState({ activeProjectId: SESSION_ID })
    })

    test('a failed clone: Start without repo takes the repo off, then retries', async () => {
        const calls: string[] = []
        sessionAPI.removeRepo = mock(async (id: string) => {
            calls.push(`remove ${id}`)
            return { ok: true }
        })
        const onRetry = mock(() => calls.push('retry'))
        render(
            <ErrorCard
                error='Could not clone acme/web. Branch "release-2" does not exist.'
                facts={{ code: 'REPO_CLONE_FAILED' }}
                onRetry={onRetry}
            />
        )
        expect(screen.getByText('Could not clone acme/web')).toBeTruthy()
        expect(screen.getByText('Branch "release-2" does not exist.')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Start without repository' }))
        await waitFor(() => expect(calls).toEqual([`remove ${SESSION_ID}`, 'retry']))
    })

    test('a refused Start without repo says why and does not retry', async () => {
        sessionAPI.removeRepo = mock(async () => {
            throw new Error('This session already has a pull request.')
        })
        const onRetry = mock(() => {})
        render(
            <ErrorCard
                error="Could not clone acme/web. December can't see this repository."
                facts={{ code: 'REPO_CLONE_FAILED' }}
                onRetry={onRetry}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Start without repository' }))
        await waitFor(() =>
            expect(screen.getByText('This session already has a pull request.')).toBeTruthy()
        )
        expect(onRetry).not.toHaveBeenCalled()
    })

    test('lost access: Retry push asks the server to push again', async () => {
        sessionAPI.retryPush = mock(async () => ({ ok: true }))
        render(
            <ErrorCard
                error="December lost access to acme/web. Your work is saved on december/k3f9 in this computer."
                facts={{ code: 'GIT_ACCESS_LOST' }}
            />
        )
        const buttons = Array.from(document.querySelectorAll('[data-error-card] button')).map(
            (button) => button.textContent?.trim()
        )
        expect(buttons.slice(0, 2)).toEqual(['Reconnect GitHub', 'Push again'])
        fireEvent.click(screen.getByRole('button', { name: 'Push again' }))
        await waitFor(() => expect(sessionAPI.retryPush).toHaveBeenCalledWith(SESSION_ID))
        await waitFor(() => expect(screen.getByText('Pushing again…')).toBeTruthy())
    })

    test('Reconnect GitHub opens the GitHub App install page', () => {
        const assign = mock((_url: string) => {})
        const original = window.location.assign
        Object.defineProperty(window.location, 'assign', { value: assign, configurable: true })
        try {
            render(
                <ErrorCard
                    error="December lost access to acme/web. Your work is saved on december/k3f9 in this computer."
                    facts={{ code: 'GIT_ACCESS_LOST' }}
                />
            )
            fireEvent.click(screen.getByRole('button', { name: 'Reconnect GitHub' }))
            expect(assign).toHaveBeenCalledWith(profileAPI.getGithubConnectUrl())
        } finally {
            Object.defineProperty(window.location, 'assign', {
                value: original,
                configurable: true,
            })
        }
    })
})

const ACME_WEB = {
    id: 1,
    name: 'web',
    fullName: 'acme/web',
    htmlUrl: 'https://github.com/acme/web',
    defaultBranch: 'master',
    owner: { login: 'acme' },
}
const ACME_API = {
    id: 2,
    name: 'api',
    fullName: 'acme/api',
    htmlUrl: 'https://github.com/acme/api',
    defaultBranch: 'develop',
    owner: { login: 'acme' },
}

const newClient = () => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    // the cache answers the saved-keys and connections requests, so nothing goes to the network
    client.setQueryData(['byok'], { providers: [], credentials: [] })
    client.setQueryData(['connections', 'prompt-box'], { skills: [], plugins: [], mcps: [] })
    return client
}

const renderController = () => {
    const onSubmit = mock((_prompt: string, _options?: any) => {})
    const client = newClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const hook = renderHook(
        () => usePromptInputController({ onSubmit, isAuthenticated: true, mode: 'agent' }),
        { wrapper }
    )
    return { ...hook, onSubmit }
}

const createdSession = (id = 's-1') => ({
    id,
    title: null,
    type: 'WEB' as const,
    createdAt: '2026-12-14T09:00:00.000Z',
    updatedAt: '2026-12-14T09:00:00.000Z',
    lastMessage: null,
})

describe('the repo and branch chips (S4, S5, S6)', () => {
    beforeEach(() => {
        useModelSelection.getState().reset()
    })

    test('S5: a second repo replaces the first, on its own default branch', () => {
        const { result } = renderController()
        act(() => result.current.handleSelectRepo(ACME_WEB))
        act(() => result.current.setSelectedBranch('fix/login'))
        act(() => result.current.handleSelectRepo(ACME_API))
        expect(result.current.selectedRepos.map((repo: any) => repo.fullName)).toEqual(['acme/api'])
        expect(result.current.selectedBranch).toBe('develop')
    })

    test('S4: the branch starts on the default branch, empty when it is not known', () => {
        const { result } = renderController()
        act(() => result.current.handleSelectRepo(ACME_WEB))
        expect(result.current.selectedBranch).toBe('master')
        act(() => result.current.handleSelectRepo({ ...ACME_API, defaultBranch: undefined }))
        expect(result.current.selectedBranch).toBe('')
    })

    test('S4: an empty branch is not sent; the server picks the default branch', async () => {
        const created: any[] = []
        sessionAPI.createSession = mock(async (data: any) => {
            created.push(data)
            return createdSession()
        })
        const { result, onSubmit } = renderController()
        act(() => result.current.handleSelectRepo({ ...ACME_WEB, defaultBranch: undefined }))
        act(() => result.current.handleInputChange('fix the flaky login test'))
        act(() => result.current.handleSubmit())
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
        expect(created).toHaveLength(1)
        expect(created[0].repoUrl).toBe('https://github.com/acme/web')
        expect('branch' in created[0] && created[0].branch !== undefined).toBe(false)
        const [, options] = onSubmit.mock.calls[0]!
        expect(options.branch).toBeUndefined()
        expect(options.session).toMatchObject({ id: 's-1' })
    })

    test('S6: @branch: and an issue link are read; #N and -b are not', async () => {
        const created: any[] = []
        sessionAPI.createSession = mock(async (data: any) => {
            created.push(data)
            return createdSession()
        })
        const { result, onSubmit } = renderController()
        act(() => result.current.handleSelectRepo(ACME_WEB))
        act(() =>
            result.current.handleInputChange(
                'fix https://github.com/acme/web/issues/42 on @branch:release-2, use -b and #7'
            )
        )
        expect(result.current.issueChip).toEqual({
            label: 'Issue #42',
            url: 'https://github.com/acme/web/issues/42',
            number: 42,
        })
        act(() => result.current.handleSubmit())
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
        expect(created[0]).toMatchObject({ branch: 'release-2', issueNumber: 42 })
    })

    test('S6: the x on the issue chip stops the issue from being sent', async () => {
        sessionAPI.createSession = mock(async () => createdSession())
        const { result, onSubmit } = renderController()
        act(() => result.current.handleInputChange('fix https://github.com/acme/web/issues/42'))
        expect(result.current.issueChip?.label).toBe('Issue #42')
        act(() => result.current.dismissIssue())
        expect(result.current.issueChip).toBeNull()
        act(() => result.current.handleSubmit())
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
        expect(onSubmit.mock.calls[0]![1].issueNumber).toBeUndefined()
    })
})

/** the Home box with a repo already picked, the way the search modal hands one over */
const renderHomeBox = (prompt: string, repo: any = ACME_WEB) => {
    const onSubmit = mock((_prompt: string, _options?: any) => {})
    requestHomePrefill({ prompt, repo })
    const Box: React.FC = () => {
        const [value, setValue] = React.useState('')
        return (
            <PromptInput
                value={value}
                onChange={setValue}
                onSubmit={onSubmit}
                isLoading={false}
                isAuthenticated
                mode="agent"
                acceptPrefill
            />
        )
    }
    const view = render(
        <QueryClientProvider client={newClient()}>
            <MemoryRouter>
                <Box />
            </MemoryRouter>
        </QueryClientProvider>
    )
    return { ...view, onSubmit }
}

const textarea = () => document.querySelector('textarea') as HTMLTextAreaElement

describe('the line under the Home box (S2, S7)', () => {
    beforeEach(() => {
        useModelSelection.getState().reset()
    })

    test('S2: a repo December cannot see keeps the prompt and links to GitHub', async () => {
        sessionAPI.createSession = mock(async () => {
            throw new ApiError("December can't see acme/web.", 409, { code: 'repo_not_visible' })
        })
        const { onSubmit } = renderHomeBox('Fix the flaky login test')
        await waitFor(() => expect(textarea().value).toBe('Fix the flaky login test'))
        fireEvent.click(screen.getByRole('button', { name: 'Send' }))
        const link = await screen.findByRole('link', { name: 'Add it in GitHub' })
        expect(link.getAttribute('href')).toBe(profileAPI.getGithubConnectUrl())
        expect(link.parentElement?.textContent).toBe(
            "December can't see acme/web. Add it in GitHub"
        )
        expect(onSubmit).not.toHaveBeenCalled()
        expect(textarea().value).toBe('Fix the flaky login test')
        expect(screen.getByTitle('acme/web')).toBeTruthy()
    })

    test('S2: a branch that does not exist shows the message as the line', async () => {
        sessionAPI.createSession = mock(async () => {
            throw new ApiError('Branch "release-9" does not exist in acme/web.', 409, {
                code: 'branch_not_found',
            })
        })
        renderHomeBox('Fix it @branch:release-9')
        await waitFor(() => expect(textarea().value).toBe('Fix it @branch:release-9'))
        fireEvent.click(screen.getByRole('button', { name: 'Send' }))
        expect(
            await screen.findByText('Branch "release-9" does not exist in acme/web.')
        ).toBeTruthy()
        expect(textarea().value).toBe('Fix it @branch:release-9')
    })

    test('S7: a gitlab.com link says GitLab works from the CLI', async () => {
        renderHomeBox('fix https://gitlab.com/acme/api please', undefined)
        expect(await screen.findByText('GitLab repos work from the CLI.')).toBeTruthy()
    })

    test('S4: the branch chip says "default branch" when it is empty', async () => {
        renderHomeBox('x', { ...ACME_WEB, defaultBranch: undefined })
        const branch = (await screen.findByLabelText('Target branch')) as HTMLInputElement
        expect(branch.value).toBe('')
        expect(branch.getAttribute('placeholder')).toBe('default branch')
    })
})

describe('the repo list ends with "Add a repository on GitHub" (Q3)', () => {
    test('the + menu list: last row, grey, opens the install page', async () => {
        const { RepoSideList } = await import('../src/features/home/components/PromptMenus')
        const client = newClient()
        client.setQueryData(['profile'], { githubAppInstall: { id: 1 } })
        client.setQueryData(['quickinfo'], { githubConnected: true })
        client.setQueryData(['github-repos'], { repos: [ACME_WEB, ACME_API] })
        const { container } = render(
            <QueryClientProvider client={client}>
                <RepoSideList onPick={() => {}} />
            </QueryClientProvider>
        )
        const link = await screen.findByRole('link', { name: 'Add a repository on GitHub' })
        expect(link.getAttribute('href')).toBe(profileAPI.getGithubConnectUrl())
        const rows = Array.from(container.querySelectorAll('button, a'))
        expect(rows.map((row) => row.textContent)).toEqual([
            'webacme',
            'apiacme',
            'Add a repository on GitHub',
        ])
    })
})

describe('setup steps in the chat (S3)', () => {
    const STEPS = [
        { step: 'computer', state: 'done', label: 'Started computer', ms: 6200 },
        { step: 'clone', state: 'done', label: 'Cloned acme/web on main', ms: 4100 },
        { step: 'branch', state: 'running', label: 'Making branch december/k3f9' },
    ] as const

    test('the stream reads a SetupStep event', async () => {
        const { normalizeAgentStreamEvent } =
            await import('../src/features/generation/api/generation')
        expect(
            normalizeAgentStreamEvent({
                type: 'SetupStep',
                sessionId: 's-1',
                step: 'clone',
                state: 'done',
                label: 'Cloned acme/web on main',
                ms: 4100,
            })
        ).toEqual({
            type: 'SetupStep',
            data: { step: 'clone', state: 'done', label: 'Cloned acme/web on main', ms: 4100 },
        })
    })

    test('a later event of the same step replaces it', async () => {
        const { upsertSetupStep } = await import('../src/features/chat/lib/setupSteps')
        const first = upsertSetupStep([], {
            step: 'computer',
            state: 'running',
            label: 'Starting computer',
        })
        const next = upsertSetupStep(first, {
            step: 'computer',
            state: 'done',
            label: 'Started computer',
            ms: 6000,
        })
        expect(next).toEqual([
            { step: 'computer', state: 'done', label: 'Started computer', ms: 6000 },
        ])
    })

    test('the folded row names the repo and the task branch', async () => {
        const { setupFoldLabel, formatStepMs } = await import('../src/features/chat/lib/setupSteps')
        expect(
            setupFoldLabel([
                ...STEPS.slice(0, 2),
                { step: 'branch', state: 'done', label: 'On branch december/k3f9' },
            ])
        ).toBe('Set up acme/web on december/k3f9')
        expect(
            setupFoldLabel([
                { step: 'computer', state: 'done', label: 'Started computer' },
                { step: 'branch', state: 'done', label: 'On branch december/x1' },
            ])
        ).toBe('Set up computer')
        expect(formatStepMs(4100)).toBe('4 s')
        expect(formatStepMs(400)).toBe('1 s')
    })

    const renderTurn = async (blocks: any[]) => {
        const { AssistantTurn } = await import('../src/features/chat/components/AssistantTurn')
        return render(
            <QueryClientProvider client={newClient()}>
                <MemoryRouter>
                    <AssistantTurn
                        messages={[
                            {
                                id: 'a-1',
                                role: 'assistant',
                                content: '',
                                blocks,
                                setupSteps: [...STEPS],
                            },
                        ]}
                        live
                        planOpenBefore={false}
                        finishesPlan={false}
                        sessionId="s-1"
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )
    }

    test('while the computer starts: one row per step, with its time', async () => {
        await renderTurn([])
        expect(screen.getByText('Started computer')).toBeTruthy()
        expect(screen.getByText('Cloned acme/web on main')).toBeTruthy()
        expect(screen.getByText('Making branch december/k3f9')).toBeTruthy()
        expect(screen.getByText('6 s')).toBeTruthy()
        expect(screen.getByText('4 s')).toBeTruthy()
        expect(document.querySelectorAll('[data-setup-step]')).toHaveLength(3)
    })

    test('once December writes, the steps fold into one row', async () => {
        await renderTurn([{ type: 'text', content: 'Looking at the login test.' }])
        expect(screen.getByText('Set up acme/web on december/k3f9')).toBeTruthy()
        expect(screen.queryByText('Started computer')).toBeNull()
    })
})

describe('no repo at the end of a run (S8)', () => {
    test('a local result for a session with no repo is one grey line', async () => {
        const { notPushedLineOf } = await import('../src/features/preview/lib/pullRequestState')
        expect(notPushedLineOf({ state: 'local', reason: 'no_repo' })).toBe(
            'Not pushed: this session has no repository.'
        )
        // lost access comes with its own error card
        expect(notPushedLineOf({ state: 'local', reason: 'no_access' })).toBeNull()
        expect(notPushedLineOf({ state: 'branch', headRef: 'december/k3f9' })).toBeNull()
        expect(notPushedLineOf(null)).toBeNull()
    })

    test('the chat shows it where the pull request card goes', async () => {
        const { NotPushedLine } = await import('../src/features/chat/components/PullRequestCard')
        useAppStore.setState({ pullRequest: { state: 'local', reason: 'no_repo' } })
        render(<NotPushedLine />)
        expect(screen.getByText('Not pushed: this session has no repository.')).toBeTruthy()
        useAppStore.setState({ pullRequest: null })
    })
})

describe('the repo line on top of the Changes tab (R1)', () => {
    const SESSION = {
        githubRepoOwner: 'acme',
        githubRepoName: 'web',
        githubRepoUrl: 'https://github.com/acme/web',
        gitProvider: 'GITHUB',
        branch: 'main',
        prBranch: 'december/k3f9',
    }

    test('repo, task branch and base; the branch links to GitHub once pushed', async () => {
        const { repoBranchLineOf } = await import('../src/features/preview/lib/repoLine')
        expect(repoBranchLineOf(SESSION, null)).toEqual({
            repo: 'acme/web',
            taskBranch: 'december/k3f9',
            base: 'main',
            taskBranchUrl: null,
        })
        expect(repoBranchLineOf({ ...SESSION, pushedBranch: 'december/k3f9' }, null)).toEqual({
            repo: 'acme/web',
            taskBranch: 'december/k3f9',
            base: 'main',
            taskBranchUrl: 'https://github.com/acme/web/tree/december/k3f9',
        })
        // the push the worker just told this tab about
        expect(
            repoBranchLineOf(SESSION, { state: 'branch', headRef: 'december/k3f9' })?.taskBranchUrl
        ).toBe('https://github.com/acme/web/tree/december/k3f9')
        expect(
            repoBranchLineOf({ ...SESSION, config: { pushedBranch: 'december/k3f9' } }, null)
                ?.taskBranchUrl
        ).toBe('https://github.com/acme/web/tree/december/k3f9')
    })

    test('no repo: no line', async () => {
        const { repoBranchLineOf } = await import('../src/features/preview/lib/repoLine')
        expect(repoBranchLineOf({ branch: 'main', prBranch: 'december/k3f9' }, null)).toBeNull()
        expect(repoBranchLineOf(null, null)).toBeNull()
    })

    test('the line reads "acme/web · december/k3f9 → main"', async () => {
        const { RepoBranchLine } =
            await import('../src/features/preview/components/changes/RepoBranchLine')
        const { container } = render(
            <RepoBranchLine session={{ ...SESSION, pushedBranch: 'december/k3f9' }} />
        )
        expect(container.textContent).toBe('acme/web · december/k3f9 → main')
        expect(screen.getByRole('link', { name: 'december/k3f9' }).getAttribute('href')).toBe(
            'https://github.com/acme/web/tree/december/k3f9'
        )
    })
})
