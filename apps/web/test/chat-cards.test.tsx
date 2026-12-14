import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'
import type { BackendMessage } from '../src/features/sessions/api/session'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, screen, cleanup, fireEvent, act, waitFor } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { ChatThread } = await import('../src/features/chat/components/ChatThread')
const { ReviewCard } = await import('../src/features/chat/components/ReviewCard')
const { AssistantTurn, TestTheAppButton, pullRequestFailureLine } =
    await import('../src/features/chat/components/AssistantTurn')
const { PullRequestCard, chatPullRequestOf } =
    await import('../src/features/chat/components/PullRequestCard')
const { groupChatRows, isHiddenNotice, noticeTextOf, pullRequestAnchorKey } =
    await import('../src/features/chat/lib/turnItems')
const { appendChatNotice } = await import('../src/features/chat/lib/chatNotices')
const { mapBackendMessageToUIMessage } = await import('../src/features/chat/utils')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const SESSION = 'sess-cards'

const user = (id: string, createdAt: string, content = 'go'): Message => ({
    id,
    role: 'user',
    content,
    createdAt,
})

const assistant = (id: string, text: string, createdAt?: string): Message => ({
    id,
    role: 'assistant',
    content: text,
    status: 'done',
    ...(createdAt ? { createdAt, updatedAt: createdAt } : {}),
    blocks: [{ type: 'text', content: text }],
})

const planTurn = (id: string, createdAt: string): Message => ({
    id,
    role: 'assistant',
    content: 'done',
    status: 'done',
    createdAt,
    updatedAt: createdAt,
    blocks: [
        {
            type: 'command',
            toolCallId: `plan-${id}`,
            toolName: 'update_plan',
            toolInput: { items: [{ text: 'step', status: 'done' }] },
            status: 'success',
        },
        { type: 'text', content: 'done' },
    ],
})

const notice = (id: string, text: string, kind: string): BackendMessage => ({
    id,
    role: 'SYSTEM',
    content: text,
    blocks: [{ type: 'notice', kind, text }],
    status: 'done',
    sequence: 9,
    createdAt: '2026-12-14T10:05:00.000Z',
    updatedAt: '2026-12-14T10:05:00.000Z',
})

const withClient = (client = new QueryClient()) => {
    const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
        <QueryClientProvider client={client}>
            <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
    )
    return Wrapper
}

const Thread: React.FC<{ isGenerating?: boolean }> = ({ isGenerating = false }) => {
    const messages = useAppStore((state) => state.messages)
    return (
        <ChatThread
            mode="mobile"
            messages={messages}
            onPromptSubmit={() => {}}
            onBack={() => {}}
            isGenerating={isGenerating}
            executionTime={0}
            editPrompt=""
            setEditPrompt={() => {}}
            handleApplyEdit={() => {}}
            isApplyingEdit={false}
            isCollapsed={false}
            projectId={SESSION}
        />
    )
}

/** the test ids of the chat's rows in order: turns, notices and the pull request card */
const chatOrder = (container: HTMLElement) =>
    Array.from(
        container.querySelectorAll(
            '[data-turn], [data-testid="pull-request-card"], [data-testid="chat-notice"]'
        )
    ).map((node) =>
        node.getAttribute('data-testid') === 'pull-request-card'
            ? 'pr'
            : node.getAttribute('data-testid') === 'chat-notice'
              ? 'notice'
              : node.textContent?.includes('second')
                ? 'turn:second'
                : 'turn'
    )

beforeEach(() => {
    useAppStore.setState({
        messages: [],
        activeProjectId: SESSION,
        isProjectOpening: false,
        pullRequest: null,
    })
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    socket.emit = (() => socket) as any
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
})

describe('review card (RV-B)', () => {
    const review = {
        note: 'Also trim the value',
        comments: [
            {
                path: 'src/secrets.service.ts',
                startLine: 47,
                side: 'new' as const,
                quote: 'one\ntwo\nthree\nfour',
                text: 'Trim first',
            },
            { path: 'src/SecretsPage.tsx', text: 'Show the error under the field' },
        ],
    }

    test('the card box, rows split by a line, the quote in a code box of 3 lines', () => {
        render(<ReviewCard review={review} />)
        const card = screen.getByTestId('review-card')
        expect(card.className).toContain('bg-[#181818]')
        expect(card.className).toContain('border-[#2A2928]')
        expect(card.className).toContain('rounded-[10px]')
        expect(card.className).not.toContain('bg-[#1B1B1B]')
        expect(screen.getByText('Review · 2 comments')).not.toBeNull()
        const rows = screen.getAllByTestId('review-comment')
        expect(rows).toHaveLength(2)
        for (const row of rows) {
            expect(row.className).toContain('border-t')
            expect(row.className).not.toContain('border-l')
        }
        const quote = screen.getByTestId('review-quote')
        expect(quote.textContent).toBe('one\ntwo\nthree\n…')
        expect(quote.className).toContain('bg-[#101010]')
        // the place is still a button that opens Changes
        fireEvent.click(screen.getByRole('button', { name: 'secrets.service.ts:47' }))
        expect(peekWorkspaceTabRequest()).toBe('changes')
        expect(screen.getByText('SecretsPage.tsx · Whole file')).not.toBeNull()
    })

    test('more than 3 comments start folded', () => {
        const many = {
            comments: [1, 2, 3, 4].map((n) => ({ path: `f${n}.ts`, text: `c${n}` })),
        }
        render(<ReviewCard review={many} />)
        expect(screen.queryAllByTestId('review-comment')).toHaveLength(0)
        fireEvent.click(screen.getByRole('button', { name: /Review · 4 comments/ }))
        expect(screen.getAllByTestId('review-comment')).toHaveLength(4)
    })
})

describe('pull request offer failures (PR1-B)', () => {
    test('the failure line words', () => {
        expect(pullRequestFailureLine('Branch has no commits yet.')).toBe(
            'Could not open the pull request: branch has no commits yet.'
        )
        expect(pullRequestFailureLine('GitHub refused the request')).toBe(
            'Could not open the pull request: GitHub refused the request.'
        )
        expect(pullRequestFailureLine('Could not create the pull request.')).toBe(
            'Could not open the pull request.'
        )
    })

    test('Create pull request: Creating… with a spinner, then a grey line and Try again', async () => {
        let fail: (error: Error) => void = () => {}
        const original = sessionAPI.createSessionPullRequest
        sessionAPI.createSessionPullRequest = mock(
            () => new Promise<never>((_, reject) => (fail = reject))
        )
        try {
            const turn = planTurn('a1', '2026-12-14T10:01:00.000Z')
            useAppStore.setState({
                messages: [user('u1', '2026-12-14T10:00:00.000Z'), turn],
                pullRequest: { state: 'branch', headRef: 'december/fix', title: '' },
            })
            const Wrapper = withClient()
            render(
                <Wrapper>
                    <AssistantTurn
                        messages={[turn]}
                        live={false}
                        planOpenBefore
                        finishesPlan
                        sessionId="sess-offer-fail"
                    />
                </Wrapper>
            )
            const button = screen.getByRole('button', { name: 'Create pull request' })
            expect(button.getAttribute('title')).toBeNull()
            fireEvent.click(button)
            expect(screen.getByRole('button', { name: 'Creating…' })).not.toBeNull()
            await act(async () => fail(new Error('Branch has no commits yet.')))
            await waitFor(() =>
                expect(screen.getByTestId('overview-failure').textContent).toBe(
                    'Could not open the pull request: branch has no commits yet.'
                )
            )
            const retry = screen.getByRole('button', { name: 'Try again' })
            expect(retry.className).not.toContain('F87171')
        } finally {
            sessionAPI.createSessionPullRequest = original
        }
    })

    test('Test the app: no chat took the prompt -> grey line through the row, Try again', () => {
        const changes: boolean[] = []
        render(<TestTheAppButton sessionId="nobody" onFailedChange={(v) => changes.push(v)} />)
        const button = screen.getByRole('button', { name: 'Test the app' })
        expect(button.getAttribute('title')).toBeNull()
        fireEvent.click(button)
        expect(screen.getByRole('button', { name: 'Try again' })).not.toBeNull()
        expect(changes).toEqual([true])
    })
})

describe('pull request card (PR2-C, PR3-A)', () => {
    test('title, number, state tag, branches and changes; GitLab names its host', () => {
        const { rerender } = render(
            <PullRequestCard
                pullRequest={{
                    number: 128,
                    title: 'Fix empty secret values',
                    state: 'open',
                    headRef: 'fix/empty-secrets',
                    baseRef: 'main',
                    files: 2,
                    additions: 38,
                    deletions: 3,
                    url: 'https://github.com/o/r/pull/128',
                    host: 'GITHUB',
                    openedAt: null,
                }}
            />
        )
        expect(screen.getByText('Fix empty secret values')).not.toBeNull()
        expect(screen.getByText('#128')).not.toBeNull()
        expect(screen.getByTestId('pull-request-card-state').textContent).toBe('Open')
        expect(screen.getByTestId('pull-request-card-facts').textContent).toBe(
            'fix/empty-secrets → main · 2 files +38 -3'
        )
        const view = screen.getByRole('link', { name: 'View on GitHub' })
        expect(view.getAttribute('href')).toBe('https://github.com/o/r/pull/128')
        expect(view.getAttribute('target')).toBe('_blank')
        fireEvent.click(screen.getByRole('button', { name: 'Open tab' }))
        expect(peekWorkspaceTabRequest()).toBe('pull_requests')

        rerender(
            <PullRequestCard
                pullRequest={{
                    number: 7,
                    title: null,
                    state: 'merged',
                    headRef: 'feature',
                    baseRef: null,
                    url: 'https://gitlab.com/o/r/-/merge_requests/7',
                    host: 'GITLAB',
                    openedAt: null,
                }}
            />
        )
        expect(screen.getByTestId('pull-request-card-state').textContent).toBe('Merged')
        expect(screen.getByTestId('pull-request-card-facts').textContent).toBe('feature')
        expect(screen.getByRole('link', { name: 'View on GitLab' })).not.toBeNull()
    })

    test('the facts come from the store and the saved session, and outlive a cleared store', () => {
        const stored = {
            prNumber: 5,
            title: 'Add limit',
            state: 'open',
            headRef: 'december/limit',
            url: 'https://github.com/o/r/pull/5',
            gitProvider: 'GITHUB',
            diffSummary: { additions: 10, deletions: 2, changedFiles: 3 },
            createdAt: '2026-12-14T10:03:00.000Z',
        }
        const session = { prNumber: 5, prState: 'merged' as const, branch: 'main' }
        expect(chatPullRequestOf('s-facts', stored, session)).toMatchObject({
            number: 5,
            title: 'Add limit',
            state: 'open',
            headRef: 'december/limit',
            baseRef: 'main',
            files: 3,
            additions: 10,
            deletions: 2,
            openedAt: '2026-12-14T10:03:00.000Z',
        })
        // a new prompt empties the store: the saved session has the state, the rest is kept
        expect(chatPullRequestOf('s-facts', null, session)).toMatchObject({
            number: 5,
            state: 'merged',
            files: 3,
            openedAt: '2026-12-14T10:03:00.000Z',
        })
        expect(chatPullRequestOf('s-facts', null, null)).toBeNull()
        expect(
            chatPullRequestOf('s-facts', { state: 'branch', headRef: 'x', title: '' }, null)
        ).toBeNull()
    })

    test('placement: the turn running or last done when it opened; else the plan finisher; else the end', () => {
        const messages: Message[] = [
            user('u1', '2026-12-14T10:00:00.000Z'),
            assistant('a1', 'first', '2026-12-14T10:01:00.000Z'),
            user('u2', '2026-12-14T10:10:00.000Z'),
            planTurn('a2', '2026-12-14T10:12:00.000Z'),
            user('u3', '2026-12-14T10:20:00.000Z'),
            assistant('a3', 'third', '2026-12-14T10:21:00.000Z'),
        ]
        const rows = groupChatRows(messages)
        // after the first turn ended, before the second prompt
        expect(pullRequestAnchorKey(rows, '2026-12-14T10:05:00.000Z', null)).toBe('a1')
        // while the second turn ran
        expect(pullRequestAnchorKey(rows, '2026-12-14T10:11:00.000Z', null)).toBe('a2')
        expect(pullRequestAnchorKey(rows, '2026-12-14T10:30:00.000Z', null)).toBe('a3')
        // before any turn: the end
        expect(pullRequestAnchorKey(rows, '2026-12-14T09:00:00.000Z', null)).toBeNull()
        // no time: the last plan finisher, else the end
        expect(pullRequestAnchorKey(rows, null, 'a2')).toBe('a2')
        expect(pullRequestAnchorKey(rows, undefined, null)).toBeNull()
    })

    test('the chat shows the card after its turn, its state follows the data, no offer once open', () => {
        useAppStore.setState({
            messages: [
                user('u1', '2026-12-14T10:00:00.000Z'),
                planTurn('a1', '2026-12-14T10:01:00.000Z'),
                user('u2', '2026-12-14T10:10:00.000Z'),
                assistant('a2', 'second', '2026-12-14T10:11:00.000Z'),
            ],
            pullRequest: {
                prNumber: 12,
                title: 'Fix it',
                state: 'open',
                headRef: 'december/fix',
                url: 'https://github.com/o/r/pull/12',
                createdAt: '2026-12-14T10:05:00.000Z',
            },
        })
        const Wrapper = withClient()
        const { container } = render(
            <Wrapper>
                <Thread />
            </Wrapper>
        )
        expect(chatOrder(container)).toEqual(['turn', 'pr', 'turn:second'])
        expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Test the app' })).toBeNull()
        expect(screen.getByTestId('pull-request-card-state').textContent).toBe('Open')

        act(() => {
            useAppStore.setState({
                pullRequest: { ...useAppStore.getState().pullRequest, state: 'closed' },
            })
        })
        expect(screen.getByTestId('pull-request-card-state').textContent).toBe('Closed')
        expect(screen.getAllByTestId('pull-request-card')).toHaveLength(1)
    })

    test('no pull request, no card', () => {
        useAppStore.setState({
            messages: [user('u1', '2026-12-14T10:00:00.000Z'), assistant('a1', 'hi')],
            pullRequest: { state: 'branch', headRef: 'december/fix', title: '' },
        })
        const Wrapper = withClient()
        render(
            <Wrapper>
                <Thread />
            </Wrapper>
        )
        expect(screen.queryByTestId('pull-request-card')).toBeNull()
    })

    test('opened during the live turn: the card waits at the end of the chat', () => {
        useAppStore.setState({
            messages: [
                user('u1', new Date(Date.now() - 60_000).toISOString()),
                assistant('a1', 'working'),
            ],
            pullRequest: {
                prNumber: 3,
                title: 'Live',
                state: 'open',
                headRef: 'x',
                createdAt: new Date().toISOString(),
            },
        })
        const Wrapper = withClient()
        const { container } = render(
            <Wrapper>
                <Thread isGenerating />
            </Wrapper>
        )
        const list = container.querySelector('[data-turn]')!.parentElement!
        const children = Array.from(list.children)
        const card = screen.getByTestId('pull-request-card')
        expect(children.indexOf(card)).toBe(children.length - 1)
    })
})

describe('"You used the computer" is left out (CU-A, CU2-A)', () => {
    test('saved: no row and no part of a turn; other notices stay', () => {
        const hidden = mapBackendMessageToUIMessage(
            notice('n1', 'You used the computer · 4 min', 'screen_control')
        )
        const kept = mapBackendMessageToUIMessage(
            notice('n2', 'You restarted Chromium', 'screen_restart')
        )
        expect(isHiddenNotice(hidden)).toBe(true)
        expect(noticeTextOf(hidden)).toBeNull()
        const rows = groupChatRows([
            user('u1', '2026-12-14T10:00:00.000Z'),
            assistant('a1', 'first'),
            hidden,
            kept,
        ])
        expect(rows.map((row) => row.type)).toEqual(['user', 'turn', 'notice'])
        const turn = rows[1]!
        expect(turn.type === 'turn' && turn.messages.map((m) => m.id)).toEqual(['a1'])
    })

    test('live: a ChatNotice of this kind is not added', () => {
        expect(
            appendChatNotice(
                SESSION,
                notice('n3', 'You used the computer · 2 min', 'screen_control')
            )
        ).toBe(false)
        expect(
            appendChatNotice(
                SESSION,
                notice('n4', 'You put notes.pdf on the Desktop', 'screen_file')
            )
        ).toBe(true)
        expect(useAppStore.getState().messages.map((m) => m.id)).toEqual(['n4'])
    })

    test('the chat draws only the kept notice', () => {
        useAppStore.setState({
            messages: [
                user('u1', '2026-12-14T10:00:00.000Z'),
                assistant('a1', 'Started the app.'),
                mapBackendMessageToUIMessage(
                    notice('n5', 'You used the computer · 4 min', 'screen_control')
                ),
                mapBackendMessageToUIMessage(
                    notice('n6', 'You restarted Chromium', 'screen_restart')
                ),
            ],
        })
        const Wrapper = withClient()
        render(
            <Wrapper>
                <Thread />
            </Wrapper>
        )
        expect(screen.getAllByTestId('chat-notice').map((row) => row.textContent)).toEqual([
            'You restarted Chromium',
        ])
        expect(screen.queryByText(/You used the computer/)).toBeNull()
    })
})
