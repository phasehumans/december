import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists
const { render, screen, fireEvent, cleanup, waitFor, within } =
    await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { AssistantTurn } = await import('../src/features/chat/components/AssistantTurn')
const { ChatThread } = await import('../src/features/chat/components/ChatThread')
const { sentParts } = await import('../src/features/chat/lib/sentWith')
const { mapBackendMessageToUIMessage } = await import('../src/features/chat/utils')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { clearWorkspaceTabRequest, peekWorkspaceChangesPath, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')

import type { Message, MessageBlock } from '../src/features/chat/types'

const cmd = (
    id: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    status: 'running' | 'success' | 'error' = 'success',
    output = ''
): MessageBlock => ({ type: 'command', toolCallId: id, toolName, toolInput, status, output })

const plan = (statuses: string[]) => ({
    items: statuses.map((status, i) => ({ text: `Step ${i + 1}`, status })),
})

const PROMPT_AT = '2026-12-05T10:00:00.000Z'
const user = (id: string, content: string, createdAt = PROMPT_AT): Message => ({
    id,
    role: 'user',
    content,
    createdAt,
})

const finishedTurn: Message = {
    id: 'a1',
    role: 'assistant',
    content: 'Added the limit.',
    status: 'done',
    updatedAt: '2026-12-05T10:02:14.000Z',
    blocks: [
        { type: 'thinking', content: 'Look at the routes first.', durationMs: 6000 },
        cmd('r1', 'read_file', { path: 'src/auth.ts' }),
        cmd('r2', 'grep_search', { query: 'rateLimit' }),
        cmd('e1', 'edit_file', {
            path: '/workspace/apps/server/src/auth.routes.ts',
            oldText: 'a',
            newText: 'b\nc',
        }),
        cmd(
            'b1',
            'bash',
            { command: 'bun run typecheck' },
            'success',
            'Command failed with exit code 2:\nauth.routes.ts(16,5): TS2345'
        ),
        cmd('w1', 'write_file', { path: 'test/auth.test.ts', content: 'one\ntwo\nthree' }),
        {
            type: 'text',
            content:
                'Added the limit:\n\n1. first\n2. second\n\n```ts\nif (a) {\n    run()\n}\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |',
        },
    ],
}

const renderTurn = (props: Partial<React.ComponentProps<typeof AssistantTurn>> = {}) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <AssistantTurn
                messages={[finishedTurn]}
                live={false}
                planOpenBefore={false}
                promptCreatedAt={PROMPT_AT}
                finishesPlan={false}
                sessionId="s1"
                {...props}
            />
        </QueryClientProvider>
    )

const renderThread = (props: Partial<React.ComponentProps<typeof ChatThread>> = {}) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['byok'], { providers: [], credentials: [] })
    client.setQueryData(['connections', 'prompt-box'], { skills: [], plugins: [], mcps: [] })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <ChatThread
                    mode="mobile"
                    messages={[]}
                    onPromptSubmit={() => {}}
                    onBack={() => {}}
                    isGenerating={false}
                    editPrompt=""
                    setEditPrompt={() => {}}
                    handleApplyEdit={() => {}}
                    isApplyingEdit={false}
                    isCollapsed={false}
                    projectId="s1"
                    {...props}
                />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

beforeEach(() => {
    useAppStore.setState({ pullRequest: null, isProjectOpening: false, isAuthenticated: false })
    clearWorkspaceTabRequest()
})

afterEach(() => {
    cleanup()
    mock.restore()
    clearWorkspaceTabRequest()
})

describe('a finished turn', () => {
    test('its steps fold into one closed "Worked for" row; the reply and the overview stay', () => {
        renderTurn()
        // CP1-B: the row says what kind of work it was, not a count of steps
        expect(screen.getByTestId('worked-row').textContent).toBe(
            'Worked for 2m 14s · edited 2 files, ran 1 command, read 1 file›'
        )
        expect(screen.getByTestId('worked-row').getAttribute('aria-expanded')).toBe('false')
        // closed: no step rows
        expect(screen.queryByText('Ran')).toBeNull()
        // the reply
        expect(screen.getByText('Added the limit:')).not.toBeNull()
        // the overview row: 2 files, the failed command changed none
        expect(screen.getByText('2 files changed')).not.toBeNull()
        expect(screen.getByText('+5')).not.toBeNull()
        expect(screen.getByText('-1')).not.toBeNull()
        expect(document.body.textContent).not.toContain('└')
    })

    test('opening it shows quiet rows: dots, verbs, file names, counts, no result lines', () => {
        renderTurn()
        fireEvent.click(screen.getByText(/Worked for/))
        expect(screen.getByText('Thought for 6s')).not.toBeNull()
        expect(screen.getByText('Explored')).not.toBeNull()
        expect(screen.getByText('1 file, 1 search')).not.toBeNull()
        const edited = screen.getByText('auth.routes.ts')
        expect(edited.closest('button')?.getAttribute('title')).toBe(
            'apps/server/src/auth.routes.ts'
        )
        expect(screen.getByText('Created')).not.toBeNull()
        expect(screen.getByText('+3')).not.toBeNull()
        // the failed command: a red dot, no output until clicked
        const ran = screen.getByText('bun run typecheck').closest('button')!
        expect(ran.querySelector('[data-step-state]')?.getAttribute('data-step-state')).toBe(
            'failed'
        )
        expect(screen.queryByText(/TS2345/)).toBeNull()
        fireEvent.click(ran)
        expect(screen.getByText(/TS2345/)).not.toBeNull()
        expect(document.body.textContent).not.toContain('└')
        expect(document.body.textContent).not.toContain('Bash(')
    })

    test('a file row opens Changes at its diff; Review opens Changes at the top', () => {
        renderTurn()
        fireEvent.click(screen.getByText(/Worked for/))
        fireEvent.click(screen.getByText('auth.routes.ts'))
        expect(peekWorkspaceTabRequest()).toBe('changes')
        expect(peekWorkspaceChangesPath()).toBe('apps/server/src/auth.routes.ts')
        fireEvent.click(screen.getByText('Review'))
        expect(peekWorkspaceTabRequest()).toBe('changes')
        expect(peekWorkspaceChangesPath()).toBeNull()
    })

    test('the reply is markdown: numbered lists, tables, and code in a quiet box with Copy', () => {
        renderTurn()
        expect(document.querySelector('[data-reply] ol')).not.toBeNull()
        expect(document.querySelector('[data-reply] table')).not.toBeNull()
        const pre = document.querySelector('[data-reply] pre')!
        expect(pre.textContent).toBe('if (a) {\n    run()\n}')
        // CP4-B: a box with one Copy button beside the code; no header, no colours
        const box = pre.closest('[data-code-box]') as HTMLElement
        expect(within(box).getAllByRole('button')).toHaveLength(1)
        expect(within(box).getByRole('button', { name: 'Copy code' })).not.toBeNull()
        expect(box.textContent).toBe('if (a) {\n    run()\n}')
        expect(pre.querySelector('code')).toBeNull()
        // a finished reply does not fade in
        expect(document.querySelector('[data-reply]')?.getAttribute('data-streaming')).toBeNull()
    })

    test('the reply has no Copy, no time and no Retry under it', () => {
        renderTurn()
        expect(screen.queryByTestId('reply-actions')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Copy reply' })).toBeNull()
        expect(screen.queryByRole('button', { name: /retry|try again/i })).toBeNull()
    })

    test('without message times the row says "Worked" and the kind of work', () => {
        renderTurn({ promptCreatedAt: undefined })
        expect(screen.getByText(/^Worked/).textContent).toBe(
            'Worked · edited 2 files, ran 1 command, read 1 file'
        )
    })

    test('steps of no named kind are counted: "Worked · 2 steps"', () => {
        const turn: Message = {
            id: 'a5',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [
                cmd('p1', 'update_plan', plan(['in_progress', 'pending'])),
                cmd('p2', 'update_plan', plan(['done', 'in_progress'])),
                { type: 'text', content: 'Planned it.' },
            ],
        }
        renderTurn({ messages: [turn] })
        expect(screen.getByText(/^Worked/).textContent).toBe('Worked · 2 steps')
    })

    test('Create pull request shows only on the turn that finished the plan, with a pushed branch', async () => {
        const create = spyOn(sessionAPI, 'createSessionPullRequest').mockImplementation(
            async () => ({ pullRequest: { prNumber: 7, state: 'open' } }) as never
        )
        const turn: Message = {
            ...finishedTurn,
            blocks: [...finishedTurn.blocks!, cmd('p1', 'update_plan', plan(['done', 'done']))],
        }
        // no pushed branch: no button
        const first = renderTurn({ messages: [turn], finishesPlan: true })
        expect(screen.queryByText('Create pull request')).toBeNull()
        first.unmount()

        // the offer is on the session's last turn that finished the plan
        useAppStore.setState({
            messages: [turn],
            pullRequest: { state: 'branch', headRef: 'december/limit' },
        })
        const second = renderTurn({ messages: [turn], finishesPlan: false })
        expect(screen.queryByText('Create pull request')).toBeNull()
        second.unmount()

        renderTurn({ messages: [turn], finishesPlan: true })
        fireEvent.click(screen.getByText('Create pull request'))
        await waitFor(() => expect(create).toHaveBeenCalledWith('s1'))
        // the pull request exists: nothing on the row
        await waitFor(() => expect(screen.queryByText('Create pull request')).toBeNull())
    })

    test('update_plan rows open their steps in the chat; compaction is a fold row, a stop joins the Worked row', () => {
        const turn: Message = {
            id: 'a2',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [
                cmd('p1', 'update_plan', plan(['in_progress', 'pending', 'pending'])),
                { type: 'compaction', summary: 'Earlier work on the limiter.' },
                cmd('p2', 'update_plan', plan(['done', 'in_progress', 'pending'])),
                { type: 'interrupt' },
            ],
        }
        renderTurn({ messages: [turn] })
        // LN1-D: the Worked row says the turn was stopped; there is no row "Stopped"
        const worked = screen.getByTestId('worked-row')
        expect(worked.textContent).toBe('Stopped · 2 steps›')
        expect(screen.queryByText('Stopped')).toBeNull()
        expect(document.querySelector('[data-notice-row]')).toBeNull()
        fireEvent.click(worked)
        expect(screen.getByText('Planned')).not.toBeNull()
        expect(screen.getByText('· 3 steps')).not.toBeNull()
        expect(screen.getByText('Updated plan')).not.toBeNull()
        // P1-C: the run ended with this plan, so its open steps were left
        expect(screen.getByText('· 1 of 3 · 2 not done')).not.toBeNull()
        expect(document.querySelector('[data-plan-checklist]')).toBeNull()
        fireEvent.click(screen.getByText('Updated plan'))
        const steps = document.querySelector('[data-plan-checklist]')!
        expect(
            Array.from(steps.querySelectorAll('li')).map((li) => li.getAttribute('data-state'))
        ).toEqual(['done', 'left', 'left'])
        expect(peekWorkspaceTabRequest()).toBeNull()
        // LN2-B: a fold row like a thought, with no rule across the chat
        expect(screen.queryByText('Earlier work on the limiter.')).toBeNull()
        expect(screen.queryByText('Context compacted')).toBeNull()
        const compacted = screen.getByText('Compacted the context').closest('button')!
        expect(compacted.getAttribute('aria-expanded')).toBe('false')
        fireEvent.click(compacted)
        expect(compacted.getAttribute('aria-expanded')).toBe('true')
        expect(screen.getByText('Earlier work on the limiter.')).not.toBeNull()
        expect(document.body.textContent).not.toContain('{"items"')
    })

    test('an earlier plan row says the step it moved to; only the last one says what was left', () => {
        const turn: Message = {
            id: 'a2',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [
                cmd('p1', 'update_plan', plan(['in_progress', 'pending', 'pending'])),
                cmd('p2', 'update_plan', plan(['done', 'in_progress', 'pending'])),
                cmd('p3', 'update_plan', plan(['done', 'done', 'in_progress'])),
            ],
        }
        renderTurn({ messages: [turn] })
        fireEvent.click(screen.getByTestId('worked-row'))
        // PU5-B: the step it moved to after the count
        const moved = screen.getByText('· 1 of 3 · Step 2')
        expect(screen.getByText('· 2 of 3 · 1 not done')).not.toBeNull()
        fireEvent.click(moved)
        expect(
            Array.from(document.querySelectorAll('[data-plan-checklist] li')).map((li) =>
                li.getAttribute('data-state')
            )
        ).toEqual(['done', 'current', 'pending'])
    })

    test('a subagent is one "Agent <role>" row', () => {
        const turn: Message = {
            id: 'a3',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [cmd('s1', 'invoke_subagent', { role: 'reviewer', task: 'review' })],
        }
        renderTurn({ messages: [turn] })
        fireEvent.click(screen.getByText(/Worked/))
        expect(screen.getByText('Agent')).not.toBeNull()
        expect(screen.getByText('reviewer')).not.toBeNull()
        expect(document.body.textContent).not.toContain('SubAgent')
    })
})

describe('the chat while December works', () => {
    const liveMessages = (): Message[] => [
        user('u1', 'add a rate limit'),
        {
            id: 'a1',
            role: 'assistant',
            content: '',
            status: 'building',
            local: true,
            createdAt: new Date(Date.now() - 48_000).toISOString(),
            blocks: [
                cmd('p1', 'update_plan', plan(['done', 'in_progress', 'pending'])),
                cmd('r1', 'read_file', { path: 'src/a.ts' }),
                cmd('r2', 'read_file', { path: 'src/b.ts' }, 'running'),
            ],
        },
    ]

    test('steps stream open, the live line is at the end, the plan strip sits on the box', () => {
        renderThread({ messages: liveMessages(), isGenerating: true })
        // the explore row is the newest step: open
        expect(screen.getByText('Exploring')).not.toBeNull()
        expect(screen.getByText('a.ts')).not.toBeNull()
        const live = document.querySelector('[data-live-line]')!
        expect(live.textContent).toContain('Looking through src/b.ts…')
        expect(live.textContent).toContain('48s')
        // the live line is the last thing in the stream
        const turn = document.querySelector('[data-turn="live"]')!
        expect(turn.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        const strip = document.querySelector('[data-plan-strip]')!
        expect(strip.textContent).toContain('Plan 1 of 3')
        expect(strip.textContent).toContain('Step 2')
        // a click opens the steps in the strip, no workspace tab
        fireEvent.click(within(strip as HTMLElement).getByRole('button'))
        expect(strip.querySelectorAll('[data-plan-checklist] li').length).toBe(3)
        // review C8: the list fades in over 200 ms, as an opened step row. It does not fold
        const list = strip.querySelector('[data-plan-checklist]')!
        expect(list.className).toContain('animate-[chatRowIn_200ms_ease-out_both]')
        expect(list.className).not.toContain('grid-rows')
        expect(peekWorkspaceTabRequest()).toBeNull()
        // no braille spinner
        expect(document.body.textContent).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/)
    })

    test('the strip and the live line go when the turn ends', () => {
        const messages = liveMessages()
        const { rerender } = renderThread({ messages, isGenerating: true })
        expect(document.querySelector('[data-plan-strip]')).not.toBeNull()
        rerender(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <ChatThread
                        mode="mobile"
                        messages={messages}
                        onPromptSubmit={() => {}}
                        onBack={() => {}}
                        isGenerating={false}
                        editPrompt=""
                        setEditPrompt={() => {}}
                        handleApplyEdit={() => {}}
                        isApplyingEdit={false}
                        isCollapsed={false}
                        projectId="s1"
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )
        expect(document.querySelector('[data-plan-strip]')).toBeNull()
        expect(document.querySelector('[data-live-line]')).toBeNull()
        expect(screen.getByText(/Worked/)).not.toBeNull()
    })

    test('a live thought is the live line, whole, and not a row (T1-B)', () => {
        const messages: Message[] = [
            user('u1', 'check the types'),
            {
                id: 'a1',
                role: 'assistant',
                content: '',
                status: 'thinking',
                local: true,
                createdAt: new Date().toISOString(),
                blocks: [
                    {
                        type: 'thinking',
                        content: '**The env value**\nwindowMs comes from env.ts as a string. So',
                        isStreaming: true,
                        startedAt: Date.now(),
                    },
                ],
            },
        ]
        renderThread({ messages, isGenerating: true })
        const live = document.querySelector('[data-live-line]')!
        expect(live.textContent).toContain('windowMs comes from env.ts as a string…')
        expect(live.textContent).not.toContain('Thinking')
        // three lines at most, not one cut line
        const line = within(live as HTMLElement).getByText(/^windowMs/)
        expect(line.className).toContain('line-clamp-3')
        expect(line.className).not.toContain('truncate')
        expect(screen.queryByText(/^Thought/)).toBeNull()
    })

    test('an open question makes the live line wait for the user', () => {
        const messages: Message[] = [
            user('u1', 'migrate'),
            {
                id: 'a1',
                role: 'assistant',
                content: '',
                status: 'building',
                local: true,
                createdAt: new Date().toISOString(),
                blocks: [
                    cmd(
                        'q1',
                        'ask_question',
                        {
                            questions: [
                                { question: 'Which database?', options: ['Postgres', 'SQLite'] },
                            ],
                        },
                        'running'
                    ),
                ],
            },
        ]
        renderThread({ messages, isGenerating: true })
        expect(screen.getByText('Which database?')).not.toBeNull()
        expect(document.querySelector('[data-live-line]')!.textContent).toContain('Waiting for you')
    })
})

describe('chat details', () => {
    test('Try again sends the files, attached sessions and skills of the message too (#716)', () => {
        const failed: Message = {
            id: 'a1',
            role: 'assistant',
            content: '',
            status: 'error',
            blocks: [{ type: 'error', error: 'The model provider stopped the request.' }],
        }
        const options = {
            attachments: [{ id: 'f1', name: 'notes.txt' }],
            runConfig: { sessionMentions: ['s2'], skills: ['deploy'] },
        }
        const text = 'do the same\n\n@session:login fix'
        // sent from this tab, and read from the server after a reload
        const sentNow: Message = {
            id: 'u1',
            role: 'user',
            content: text,
            ...sentParts({ ...options, runConfig: { ...options.runConfig, planFirst: true } }),
        }
        const afterReload = mapBackendMessageToUIMessage({
            id: 'u1',
            role: 'USER',
            content: text,
            sequence: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            blocks: [{ type: 'sent_with', sessions: ['s2'], skills: ['deploy'] }],
            attachments: [{ id: 'f1', name: 'notes.txt', contentType: 'text/plain', sizeBytes: 5 }],
        } as unknown as Parameters<typeof mapBackendMessageToUIMessage>[0])
        expect(afterReload.blocks).toBeUndefined()

        for (const [message, expected] of [
            [sentNow, { ...options, runConfig: { ...options.runConfig, planFirst: true } }],
            [afterReload, options],
        ] as const) {
            const onPromptSubmit = mock((_prompt: string, _options?: unknown) => {})
            renderThread({ messages: [message, failed], onPromptSubmit })
            fireEvent.click(screen.getByText('Try again'))
            expect(onPromptSubmit.mock.calls).toEqual([[text, expected]])
            cleanup()
        }
    })

    test('Retry on an error sends the last message of the user again', () => {
        const sent: string[] = []
        renderThread({
            messages: [
                user('u1', 'add a rate limit'),
                {
                    id: 'a1',
                    role: 'assistant',
                    content: '',
                    status: 'error',
                    blocks: [{ type: 'error', error: 'The model provider stopped the request.' }],
                },
            ],
            onPromptSubmit: (prompt) => sent.push(prompt),
        })
        // an error with no code: a short title, the raw text under Details
        expect(screen.getByText('Something went wrong')).not.toBeNull()
        expect(screen.queryByText('The model provider stopped the request.')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /Details/ }))
        expect(screen.getByText('The model provider stopped the request.')).not.toBeNull()
        fireEvent.click(screen.getByText('Try again'))
        expect(sent).toEqual(['add a rate limit'])
        // the button says it works on it, and a second click sends nothing
        expect(screen.getByText('Trying again…')).not.toBeNull()
        fireEvent.click(screen.getByText('Trying again…'))
        expect(sent).toEqual(['add a rate limit'])
    })

    test('ST1-B: a run at its step limit says so, and Continue sends "Continue"', () => {
        const sent: string[] = []
        const turn: Message = {
            id: 'a1',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [cmd('b1', 'bash', { command: 'ls' }), { type: 'step_limit', limit: 400 }],
        }
        renderThread({
            messages: [user('u1', 'test the app'), turn],
            onPromptSubmit: (prompt) => sent.push(prompt),
        })
        // LN3-B: a card with a title, one grey line and the button
        const card = screen.getByTestId('step-limit-row')
        expect(card.textContent).toBe(
            'Step limit reached' +
                'December used all 400 steps of this run. The work so far is kept.' +
                'Continue'
        )
        expect(card.className).toContain('rounded-[10px]')
        expect(card.className).toContain('border')
        const button = within(card).getByRole('button', { name: 'Continue' })
        // MO5: the button gives under a press
        expect(button.className).toContain('btn-press')
        fireEvent.click(button)
        expect(sent).toEqual(['Continue'])
    })

    test('ST1-B: an older step limit, or one while December works, has no Continue', () => {
        const turn: Message = {
            id: 'a1',
            role: 'assistant',
            content: '',
            status: 'done',
            blocks: [{ type: 'step_limit', limit: 400 }],
        }
        renderThread({
            messages: [
                user('u1', 'test the app'),
                turn,
                user('u2', 'Continue'),
                { id: 'a2', role: 'assistant', content: 'Done.', status: 'done' },
            ],
        })
        expect(screen.getByTestId('step-limit-row')).not.toBeNull()
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    })

    test('ST6-B: a parked question stays open, and its answer goes out as a message', () => {
        const sent: string[] = []
        const question = {
            ...cmd(
                'q1',
                'ask_question',
                { questions: [{ question: 'Approve this plan?', options: ['Approve', 'Change'] }] },
                'success',
                'No answer yet.'
            ),
            parked: true,
        } as MessageBlock
        renderThread({
            messages: [
                user('u1', 'plan it'),
                { id: 'a1', role: 'assistant', content: '', status: 'done', blocks: [question] },
            ],
            onPromptSubmit: (prompt) => sent.push(prompt),
        })
        expect(screen.queryByText('No answer yet.')).toBeNull()
        fireEvent.click(screen.getByText('Approve'))
        expect(sent).toEqual(['Approve'])
    })

    test('an error with a code gets its own words and buttons', () => {
        renderThread({
            messages: [
                user('u1', 'go'),
                {
                    id: 'a1',
                    role: 'assistant',
                    content: '',
                    status: 'error',
                    blocks: [
                        {
                            type: 'error',
                            error: 'Insufficient wallet credits',
                            code: 'INSUFFICIENT_CREDITS',
                        },
                    ],
                },
            ],
        })
        expect(screen.getByText('Out of credits')).not.toBeNull()
        expect(useAppStore.getState().showOutOfCreditsModal).toBeFalsy()
        fireEvent.click(screen.getByRole('button', { name: 'Add credits' }))
        expect(useAppStore.getState().showOutOfCreditsModal).toBe(true)
        useAppStore.setState({ showOutOfCreditsModal: false })
    })

    test('an own-key error keeps the switch to credits', () => {
        renderThread({
            messages: [
                user('u1', 'go'),
                {
                    id: 'a1',
                    role: 'assistant',
                    content: '',
                    status: 'error',
                    blocks: [{ type: 'error', error: 'Invalid key', action: 'switch_to_credits' }],
                },
            ],
        })
        expect(screen.getByText('Switch to December credits')).not.toBeNull()
    })

    test('grey rows show while the messages of a session load', () => {
        useAppStore.setState({ isProjectOpening: true })
        renderThread({ messages: [user('u1', 'old session message')] })
        expect(document.querySelector('[data-chat-skeleton]')).not.toBeNull()
        expect(screen.queryByText('old session message')).toBeNull()
    })

    test('HV2-B: a user message has its time and Copy under it, and no Edit', () => {
        renderThread({ messages: [user('u1', 'hello there')] })
        expect(screen.getByText('hello there')).not.toBeNull()
        const actions = screen.getByTestId('message-actions')
        expect(within(actions).getByRole('button', { name: 'Copy message' })).not.toBeNull()
        expect(within(actions).getAllByRole('button')).toHaveLength(1)
        expect(actions.textContent).toBe(
            new Date(PROMPT_AT).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
        )
        // the row hangs under the message: hidden, it takes no clicks from the row below
        expect(actions.className).toContain('absolute')
        expect(actions.className).toContain('pointer-events-none')
    })
})

describe('the line over the prompt box (CY2-B)', () => {
    test('a notice shows above the prompt box, not as a toast over the header', () => {
        renderThread({ notice: <div data-testid="low-credits-line">Less than $0.10 left</div> })
        const line = screen.getByTestId('low-credits-line')
        expect(line.textContent).toBe('Less than $0.10 left')
        expect(screen.queryByText(/Low Credits!/)).toBeNull()
    })
})
