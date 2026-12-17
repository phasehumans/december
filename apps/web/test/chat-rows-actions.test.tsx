import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists
const { render, screen, fireEvent, cleanup, waitFor, within, act } =
    await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { AppRunningRow, appLinkOf, runningAppPorts } =
    await import('../src/features/chat/components/AppRunningRow')
const { AssistantTurn, workedLabel } = await import('../src/features/chat/components/AssistantTurn')
const { actionsRowClass, clockTime, CopyButton, fullTime } =
    await import('../src/features/chat/components/ChatActions')
const { ChatThread } = await import('../src/features/chat/components/ChatThread')
const { InteractiveQuestionCard } =
    await import('../src/features/chat/components/InteractiveQuestionCard')
const { PullRequestCard } = await import('../src/features/chat/components/PullRequestCard')
const { ReplyMarkdown } = await import('../src/features/chat/components/ReplyMarkdown')
const { NoticeRow, repeatNote } = await import('../src/features/chat/components/StepRows')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { clearWorkspaceTabRequest, peekWorkspaceTabRequest } =
    await import('../src/features/preview/lib/workspaceTabRequest')

import type { Message, MessageBlock } from '../src/features/chat/types'

const cmd = (
    id: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    status: 'running' | 'success' | 'error' = 'success',
    output = ''
): MessageBlock => ({ type: 'command', toolCallId: id, toolName, toolInput, status, output })

const PROMPT_AT = '2026-12-05T10:00:00.000Z'
const DONE_AT = '2026-12-05T10:01:12.000Z'
const user = (id: string, content: string): Message => ({
    id,
    role: 'user',
    content,
    createdAt: PROMPT_AT,
})
const assistant = (id: string, blocks: MessageBlock[], extra: Partial<Message> = {}): Message => ({
    id,
    role: 'assistant',
    content: '',
    status: 'done',
    updatedAt: DONE_AT,
    blocks,
    ...extra,
})

const turnProps = {
    live: false,
    planOpenBefore: false,
    promptCreatedAt: PROMPT_AT,
    finishesPlan: false,
    sessionId: 's1',
}
const renderTurn = (
    messages: Message[],
    props: Partial<React.ComponentProps<typeof AssistantTurn>> = {}
) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <AssistantTurn messages={messages} {...turnProps} {...props} />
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
                    executionTime={0}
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

const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
/** what the page copied; `refuse`: the browser says no; `none`: the page has no clipboard */
const setClipboard = (mode: 'works' | 'refuse' | 'none' = 'works') => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value:
            mode === 'none'
                ? undefined
                : {
                      writeText: async (text: string) => {
                          if (mode === 'refuse') throw new Error('NotAllowedError')
                          copied.push(text)
                      },
                  },
    })
    return copied
}

const spies: Array<{ mockRestore: () => void }> = []
let warnings: unknown[][] = []
/** the ports the server answers with, for GET /session/:id/preview-port */
let portRead: { port: number | null; ports: number[]; previewUrl: string | null; apps?: unknown }

beforeEach(() => {
    useAppStore.setState({
        messages: [],
        pullRequest: null,
        isProjectOpening: false,
        isAuthenticated: false,
        previewPorts: null,
        previewSession: null,
    })
    clearWorkspaceTabRequest()
    portRead = { port: null, ports: [], previewUrl: null }
    warnings = []
    spies.push(
        spyOn(sessionAPI, 'getSessionPreviewPort').mockImplementation(async () => portRead),
        spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
            warnings.push(args)
        })
    )
})

afterEach(() => {
    cleanup()
    spies.splice(0).forEach((spy) => spy.mockRestore())
    clearWorkspaceTabRequest()
    useAppStore.setState({ previewPorts: null })
    if (realClipboard) Object.defineProperty(navigator, 'clipboard', realClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
})

const wait = (ms: number) =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms))
    })

describe('the Worked row (CP1-B, LN1-D)', () => {
    test('workedLabel: "Worked for" or "Stopped after" the time, and bare words with no time', () => {
        expect(workedLabel(134_000, false)).toBe('Worked for 2m 14s')
        expect(workedLabel(72_000, true)).toBe('Stopped after 1m 12s')
        expect(workedLabel(null, false)).toBe('Worked')
        expect(workedLabel(null, true)).toBe('Stopped')
        expect(workedLabel(0, true)).toMatch(/^Stopped after /)
    })

    test('a stopped turn with steps: the Worked row says it, and there is no row "Stopped"', () => {
        renderTurn([
            assistant('a1', [
                cmd('b1', 'bash', { command: 'bun test' }),
                { type: 'text', content: 'I added the export route.' },
                { type: 'interrupt' },
            ]),
        ])
        expect(screen.getByTestId('worked-row').textContent).toBe(
            'Stopped after 1m 12s · ran 1 command›'
        )
        expect(screen.queryByText('Stopped')).toBeNull()
        expect(document.querySelector('[data-notice-row]')).toBeNull()
        // the part of the reply that was written stays
        expect(screen.getByText('I added the export route.')).not.toBeNull()
    })

    test('a stop with no steps is one grey row "Stopped", and no Worked row', () => {
        renderTurn([assistant('a1', [{ type: 'text', content: 'I will' }, { type: 'interrupt' }])])
        expect(screen.queryByTestId('worked-row')).toBeNull()
        const row = document.querySelector('[data-notice-row]')!
        expect(row.textContent).toBe('Stopped')
        expect(row.querySelector('button')).toBeNull()
    })
})

describe('notice rows (LN1 to LN4)', () => {
    test('with a detail the row folds open on it; without one it is plain words', () => {
        const { rerender } = render(<NoticeRow label="Screen restarted" />)
        const plain = document.querySelector('[data-notice-row]')!
        expect(plain.textContent).toBe('Screen restarted')
        expect(screen.queryByRole('button')).toBeNull()
        // the look of the step rows, and no rule across the chat
        expect(plain.className).toContain('text-[#8E8D8C]')
        expect(document.querySelector('.h-px')).toBeNull()

        rerender(<NoticeRow label="Compacted the context" detail={'  Done: the route.\n'} />)
        expect(document.querySelector('[data-notice-row]')).toBeNull()
        const fold = screen.getByRole('button')
        expect(fold.textContent).toBe('Compacted the context›')
        expect(fold.getAttribute('aria-expanded')).toBe('false')
        expect(screen.queryByText('Done: the route.')).toBeNull()
        fireEvent.click(fold)
        expect(fold.getAttribute('aria-expanded')).toBe('true')
        expect(screen.getByText('Done: the route.')).not.toBeNull()
        fireEvent.click(fold)
        expect(fold.getAttribute('aria-expanded')).toBe('false')
    })

    test('a detail of spaces only is no detail', () => {
        render(<NoticeRow label="Compacted the context" detail={'  \n '} />)
        expect(screen.queryByRole('button')).toBeNull()
        expect(document.querySelector('[data-notice-row]')?.textContent).toBe(
            'Compacted the context'
        )
    })
})

describe('the step limit card (LN3-B)', () => {
    const limited = assistant('a1', [
        cmd('b1', 'bash', { command: 'ls' }),
        { type: 'step_limit', limit: 400 },
    ])

    test('Continue sends "Continue" once per click, after the reply', () => {
        const sent: string[] = []
        renderTurn([limited], { onSend: (prompt) => sent.push(prompt), last: true })
        const card = screen.getByTestId('step-limit-row')
        expect(within(card).getByText('Step limit reached')).not.toBeNull()
        fireEvent.click(within(card).getByRole('button', { name: 'Continue' }))
        expect(sent).toEqual(['Continue'])
        // the card comes after the Worked row
        const worked = screen.getByTestId('worked-row')
        expect(worked.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    test('with nothing to send to (an older turn, a run at work) the card has no button', () => {
        renderTurn([limited])
        expect(screen.getByTestId('step-limit-row')).not.toBeNull()
        // the grey line names the number of steps the run had
        expect(screen.getByTestId('step-limit-row').textContent).toBe(
            'Step limit reached' +
                'December used all 400 steps of this run. The work so far is kept.'
        )
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    })

    test('a saved step limit with no number says "all the steps"', () => {
        renderTurn([assistant('a1', [{ type: 'step_limit' }])])
        expect(screen.getByTestId('step-limit-row').textContent).toBe(
            'Step limit reached' +
                'December used all the steps of this run. The work so far is kept.'
        )
    })
})

describe('runs of the same command in the chat (CP2-B)', () => {
    test('repeatNote counts the runs and the failed ones', () => {
        expect(repeatNote(['done', 'done'])).toBe('2 times')
        expect(repeatNote(['failed', 'done', 'failed'])).toBe('3 times, 2 failed')
        expect(repeatNote(['done', 'live'])).toBe('2 times')
    })

    test('one row with a count; the dot is the last run; a click opens each run with its own dot', () => {
        renderTurn([
            assistant('a1', [
                cmd('b1', 'bash', { command: 'bun test reports' }, 'success', 'exit code 1'),
                cmd('b2', 'bash', { command: 'bun test reports' }, 'error', 'boom'),
                cmd('b3', 'bash', { command: 'bun test reports' }, 'success', '3 pass'),
                { type: 'text', content: 'Green now.' },
            ]),
        ])
        expect(screen.getByTestId('worked-row').textContent).toContain('ran 3 commands')
        fireEvent.click(screen.getByTestId('worked-row'))
        const row = screen.getByTestId('repeat-step-row')
        const head = within(row).getAllByRole('button')[0]!
        expect(head.textContent).toBe('Ranbun test reports3 times, 1 failed›')
        expect(head.querySelector('[data-step-state]')?.getAttribute('data-step-state')).toBe(
            'done'
        )
        expect(head.getAttribute('aria-expanded')).toBe('false')
        // closed: one row for the three runs
        expect(within(row).getAllByText('bun test reports')).toHaveLength(1)

        fireEvent.click(head)
        expect(within(row).getAllByText('bun test reports')).toHaveLength(4)
        const runs = within(row).getAllByRole('button').slice(1)
        expect(
            runs.map((run) =>
                run.querySelector('[data-step-state]')?.getAttribute('data-step-state')
            )
        ).toEqual(['done', 'failed', 'done'])
        // a run opens its own output
        expect(screen.queryByText('boom')).toBeNull()
        fireEvent.click(runs[1]!)
        expect(screen.getByText('boom')).not.toBeNull()
    })

    test('MO1: a run at work has the ring on its dot; a done one has none', () => {
        renderTurn(
            [
                assistant('a1', [
                    cmd('b1', 'bash', { command: 'bun test' }),
                    cmd('b2', 'bash', { command: 'bun test' }, 'running'),
                ]),
            ],
            { live: true }
        )
        const dot = screen.getByTestId('repeat-step-row').querySelector('[data-step-state]')!
        expect(dot.getAttribute('data-step-state')).toBe('live')
        expect(dot.className).toContain('step-dot-live')
        expect(screen.getByTestId('repeat-step-row').textContent).toContain('Running')
    })
})

describe('the copy button (MO4)', () => {
    test('clockTime and fullTime: the clock of a message, or nothing for a bad time', () => {
        const at = new Date(2026, 11, 5, 14, 2).toISOString()
        expect(clockTime(at)).toBe(
            new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        )
        expect(fullTime(at)).toBe(new Date(at).toLocaleString())
        for (const bad of [undefined, null, '', 'not a date']) {
            expect(clockTime(bad)).toBe('')
            expect(fullTime(bad)).toBeUndefined()
        }
    })

    test('a click copies the text as it is at the click; the mark is a white check for 1.2 s', async () => {
        const copied = setClipboard()
        let text = 'first'
        render(<CopyButton getText={() => text} label="Copy reply" />)
        const button = screen.getByRole('button', { name: 'Copy reply' })
        expect(button.getAttribute('data-copied')).toBeNull()
        text = 'second'
        fireEvent.click(button)
        await waitFor(() => expect(button.getAttribute('data-copied')).toBe('true'))
        expect(copied).toEqual(['second'])
        expect(button.getAttribute('aria-label')).toBe('Copied')
        // your change: white, not green
        expect(button.className).toContain('text-white')
        expect(button.className).not.toMatch(/4ADE80|green/)
        // no toast
        expect(document.body.textContent).toBe('')

        await wait(700)
        expect(button.getAttribute('data-copied')).toBe('true')
        // a second click starts the 1.2 s again
        fireEvent.click(button)
        await wait(700)
        expect(button.getAttribute('data-copied')).toBe('true')
        await wait(650)
        expect(button.getAttribute('data-copied')).toBeNull()
        expect(button.getAttribute('aria-label')).toBe('Copy reply')
        expect(copied).toEqual(['second', 'second'])
    })

    test('a browser that refuses the copy: no check, no crash, one warning', async () => {
        setClipboard('refuse')
        render(<CopyButton getText={() => 'x'} />)
        const button = screen.getByRole('button', { name: 'Copy' })
        fireEvent.click(button)
        await wait(20)
        expect(button.getAttribute('data-copied')).toBeNull()
        expect(button.getAttribute('aria-label')).toBe('Copy')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]![0]).toBe('[chat] could not copy')
    })

    test('a page with no clipboard at all (not a secure page): the same', async () => {
        setClipboard('none')
        render(<CopyButton getText={() => 'x'} />)
        const button = screen.getByRole('button', { name: 'Copy' })
        fireEvent.click(button)
        await wait(20)
        expect(button.getAttribute('data-copied')).toBeNull()
        expect(warnings).toHaveLength(1)
    })

    test('a button that leaves the page while it shows the check leaves no timer behind', async () => {
        setClipboard()
        const { unmount } = render(<CopyButton getText={() => 'x'} />)
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).not.toBeNull())
        unmount()
        await wait(1300)
        expect(warnings).toEqual([])
    })
})

describe('the actions under a reply (HV1-B)', () => {
    const reply = assistant('a1', [
        cmd('b1', 'bash', { command: 'ls' }),
        { type: 'text', content: 'Checking first.' },
        cmd('b2', 'bash', { command: 'bun test' }),
        { type: 'text', content: 'The export works.\n' },
        { type: 'text', content: 'I tested it with 2,000 rows.' },
    ])

    test('Copy takes the reply only: the text after the last step, not the words between steps', async () => {
        const copied = setClipboard()
        renderTurn([reply])
        fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }))
        await waitFor(() => expect(copied).toHaveLength(1))
        expect(copied[0]).toBe('The export works.\n\nI tested it with 2,000 rows.')
    })

    test('no reply text, no row: a turn of steps only, and a live turn', () => {
        const stepsOnly = renderTurn([assistant('a1', [cmd('b1', 'bash', { command: 'ls' })])])
        expect(screen.getByTestId('worked-row')).not.toBeNull()
        expect(screen.queryByTestId('reply-actions')).toBeNull()
        stepsOnly.unmount()

        const errorOnly = renderTurn([
            assistant('a1', [{ type: 'error', error: 'The provider stopped the request.' }]),
        ])
        expect(screen.queryByTestId('reply-actions')).toBeNull()
        errorOnly.unmount()

        renderTurn([reply], { live: true })
        expect(screen.getByText('The export works.')).not.toBeNull()
        expect(screen.queryByTestId('reply-actions')).toBeNull()
    })

    test('the last reply keeps its row in the flow and shows it on a phone; older ones hang it under the turn', () => {
        const last = renderTurn([reply], { last: true })
        let row = screen.getByTestId('reply-actions')
        expect(row.className).not.toContain('absolute')
        expect(row.className).toContain('[@media(hover:none)]:opacity-100')
        expect(row.className).not.toContain('pointer-events-none')
        last.unmount()

        renderTurn([reply])
        row = screen.getByTestId('reply-actions')
        // out of the flow, so the chat does not grow; hidden on a phone
        expect(row.className).toContain('absolute')
        expect(row.className).toContain('top-full')
        expect(row.className).toContain('[@media(hover:none)]:hidden')
        // hidden, it takes no clicks from the row under it; shown, it does
        expect(row.className).toContain('pointer-events-none')
        expect(row.className).toContain('group-hover/msg:pointer-events-auto')
        expect(row.className).toContain('focus-within:pointer-events-auto')
        // the turn is what the mouse has to be on
        expect(row.closest('.group\\/msg')?.getAttribute('data-turn')).toBe('done')
    })

    test('the row is hidden until the mouse or a key is on the message, with no motion when asked', () => {
        for (const always of [true, false]) {
            const classes = actionsRowClass(always)
            expect(classes).toContain('opacity-0')
            expect(classes).toContain('group-hover/msg:opacity-100')
            expect(classes).toContain('focus-within:opacity-100')
            expect(classes).toContain('motion-reduce:transition-none')
            // a fixed height: nothing moves when it shows
            expect(classes).toContain('h-6')
        }
    })

    test('in the thread only the last turn is "last"', () => {
        renderThread({
            messages: [
                user('u1', 'one'),
                assistant('a1', [{ type: 'text', content: 'First answer.' }]),
                user('u2', 'two'),
                assistant('a2', [{ type: 'text', content: 'Second answer.' }]),
            ],
        })
        const rows = screen.getAllByTestId('reply-actions')
        expect(rows).toHaveLength(2)
        expect(rows[0]!.className).toContain('absolute')
        expect(rows[1]!.className).not.toContain('absolute')
        // each of the user's messages has its own row, at the right
        const mine = screen.getAllByTestId('message-actions')
        expect(mine).toHaveLength(2)
        expect(mine[0]!.className).toContain('right-0')
    })
})

describe('code in a reply (CP4-B) and the fade of a reply (MO7)', () => {
    const content =
        'Call it like this:\n\n```sh\nGET /reports/export?format=csv\n```\n\nThen `open` it.'

    test('Copy takes the code of its own box, without the fence or a last new line', async () => {
        const copied = setClipboard()
        render(<ReplyMarkdown content={`${content}\n\n\`\`\`\nsecond box\n  indented\n\`\`\``} />)
        const boxes = Array.from(document.querySelectorAll('[data-code-box]')) as HTMLElement[]
        expect(boxes).toHaveLength(2)
        fireEvent.click(within(boxes[1]!).getByRole('button', { name: 'Copy code' }))
        await waitFor(() => expect(copied).toEqual(['second box\n  indented']))
        fireEvent.click(within(boxes[0]!).getByRole('button', { name: 'Copy code' }))
        await waitFor(() => expect(copied).toHaveLength(2))
        expect(copied[1]).toBe('GET /reports/export?format=csv')
        // each box shows its own check
        expect(within(boxes[0]!).getByRole('button').getAttribute('data-copied')).toBe('true')
        expect(within(boxes[1]!).getByRole('button').getAttribute('data-copied')).toBe('true')
        // inline code has no box and no button
        expect(screen.getByText('open').closest('[data-code-box]')).toBeNull()
        expect(screen.getAllByRole('button')).toHaveLength(2)
    })

    test('the button shows on hover, on key focus, and always where there is no hover', () => {
        render(<ReplyMarkdown content={content} />)
        const button = screen.getByRole('button', { name: 'Copy code' })
        expect(button.className).toContain('opacity-0')
        expect(button.className).toContain('group-hover/code:opacity-100')
        expect(button.className).toContain('focus-visible:opacity-100')
        expect(button.className).toContain('[@media(hover:none)]:opacity-100')
        expect(button.closest('.group\\/code')).not.toBeNull()
        // the code keeps room for the button, so long lines do not run under it
        expect(document.querySelector('[data-code-box] pre')?.className).toContain('pr-9')
    })

    test('a reply that is still written is marked to fade; a finished one is not', () => {
        const { rerender } = render(<ReplyMarkdown content="The export wor" streaming />)
        expect(document.querySelector('[data-reply]')?.getAttribute('data-streaming')).toBe('true')
        rerender(<ReplyMarkdown content="The export works." />)
        expect(document.querySelector('[data-reply]')?.getAttribute('data-streaming')).toBeNull()
    })
})

describe('buttons give under a press (MO5)', () => {
    const pressed = (element: Element) => {
        expect(element.className).toContain('btn-press')
        // btn-press has its own transition: the two would fight
        expect(element.className).not.toContain('transition-colors')
    }

    test('the question card: each choice', () => {
        render(
            <InteractiveQuestionCard
                sessionId="s1"
                questionId="q1"
                questions={[
                    {
                        question: 'Which runner?',
                        options: ['Vitest', 'Bun'],
                        is_multi_select: false,
                    },
                ]}
            />
        )
        pressed(screen.getByText('Vitest').closest('button')!)
        pressed(screen.getByText('Bun').closest('button')!)
    })

    test('the question card: Submit of a many-choice question', () => {
        render(
            <InteractiveQuestionCard
                sessionId="s1"
                questionId="q2"
                questions={[
                    {
                        question: 'Which checks?',
                        options: ['Lint', 'Types'],
                        is_multi_select: true,
                    },
                ]}
            />
        )
        expect(screen.getByRole('button', { name: 'Submit' }).className).toContain('btn-press')
        pressed(screen.getByText('Lint').closest('button')!)
    })

    test('the pull request card: its link and Open tab, which still opens the tab', () => {
        render(
            <PullRequestCard
                pullRequest={{
                    number: 12,
                    title: 'Add a CSV export',
                    state: 'open',
                    headRef: 'december/csv',
                    baseRef: 'main',
                    url: 'https://github.com/acme/web/pull/12',
                    host: 'GITHUB',
                    openedAt: null,
                }}
            />
        )
        pressed(screen.getByText('View on GitHub'))
        const openTab = screen.getByRole('button', { name: 'Open tab' })
        pressed(openTab)
        fireEvent.click(openTab)
        expect(peekWorkspaceTabRequest()).toBe('pull_requests')
    })

    test('the buttons of a turn: Review and the worked numbers card', () => {
        renderTurn([
            assistant('a1', [
                cmd('w1', 'write_file', { path: 'a.ts', content: 'one\ntwo' }),
                { type: 'text', content: 'Done.' },
            ]),
        ])
        expect(screen.getByRole('button', { name: 'Review' }).className).toContain('btn-press')
        // MO2: a turn that was already done when the page opened does not rise or count up
        expect(screen.getByTestId('turn-overview').className).not.toContain('animate-card-rise')
        expect(screen.getByText('+2')).not.toBeNull()
    })
})

describe('the numbers of a turn that just ended (MO2, MO3)', () => {
    const blocks: MessageBlock[] = [
        cmd('w1', 'write_file', { path: 'a.ts', content: 'one\ntwo\nthree\nfour' }),
        { type: 'text', content: 'Done.' },
    ]

    test('the card rises, the numbers count up to the real ones, and the steps fold shut', async () => {
        const turn = (live: boolean, more: MessageBlock[] = []) => (
            <QueryClientProvider client={new QueryClient()}>
                <AssistantTurn
                    messages={[assistant('a1', [...blocks, ...more])]}
                    {...turnProps}
                    live={live}
                />
            </QueryClientProvider>
        )
        const { rerender } = render(turn(true))
        expect(screen.queryByTestId('turn-overview')).toBeNull()
        rerender(turn(false))
        const card = screen.getByTestId('turn-overview')
        expect(card.className).toContain('animate-card-rise')
        // it starts open and folds shut
        await waitFor(() =>
            expect(screen.getByTestId('worked-row').getAttribute('aria-expanded')).toBe('false')
        )
        await waitFor(() => expect(screen.getByText('+4')).not.toBeNull())
        expect(screen.getByText('-0')).not.toBeNull()
        // a plain end is not a stop: the row does not fade in over the live line
        expect(screen.getByTestId('worked-row').className).not.toContain('animate-chat-row-in')
    })

    test('MO3: after a stop the Worked row fades in where the live line was', () => {
        const turn = (live: boolean) => (
            <QueryClientProvider client={new QueryClient()}>
                <AssistantTurn
                    messages={[assistant('a1', live ? blocks : [...blocks, { type: 'interrupt' }])]}
                    {...turnProps}
                    live={live}
                />
            </QueryClientProvider>
        )
        const { rerender } = render(turn(true))
        rerender(turn(false))
        const worked = screen.getByTestId('worked-row')
        expect(worked.textContent).toContain('Stopped after 1m 12s')
        expect(worked.className).toContain('animate-chat-row-in')
    })
})

describe('the row of a running app (LH1-E)', () => {
    const messages = [
        user('u1', 'start the app'),
        assistant('a1', [
            cmd('b1', 'bash', { command: 'bun dev' }),
            { type: 'text', content: 'The app runs.' },
        ]),
    ]

    test('runningAppPorts: the ports that listen now, and none that stopped', () => {
        expect(runningAppPorts([], null)).toEqual([])
        expect(runningAppPorts([], { port: null, ports: [] })).toEqual([])
        expect(runningAppPorts([], { port: 3000, ports: [3000, 5173] })).toEqual([3000, 5173])
        expect(
            runningAppPorts(
                [
                    { port: 3000, running: false },
                    { port: 8080, running: true },
                ],
                { port: null, ports: [] }
            )
        ).toEqual([8080])
        // a port the page knows to listen runs, whatever the older read said
        expect(
            runningAppPorts([{ port: 3000, running: false }], { port: 3000, ports: [] })
        ).toEqual([3000])
        expect(runningAppPorts('nonsense', { port: 0, ports: [-1] })).toEqual([])
    })

    test('appLinkOf: the port in the link the server gave, else the preview path of the API', () => {
        expect(appLinkOf('s1', 'https://3000-abc.e2b.dev/', 5173)).toBe('https://5173-abc.e2b.dev/')
        expect(appLinkOf('s1', null, 3000)).toContain('/api/v1/sessions/s1/preview/3000')
    })

    test('no row when nothing runs', async () => {
        renderThread({ messages })
        await waitFor(() => expect(sessionAPI.getSessionPreviewPort).toHaveBeenCalledWith('s1'))
        await wait(20)
        expect(screen.queryByTestId('app-running-row')).toBeNull()
        expect(document.body.textContent).not.toContain('App running')
    })

    test('one row after the last turn: a green dot, the port in mono, and Open in a new tab', async () => {
        portRead = { port: 3000, ports: [3000], previewUrl: 'https://3000-abc.e2b.dev/' }
        renderThread({ messages })
        const row = await screen.findByTestId('app-running-row')
        expect(screen.getAllByTestId('app-running-row')).toHaveLength(1)
        expect(row.textContent).toBe('App running on :3000 · Open ↗')
        expect(row.querySelector('[aria-hidden="true"]')?.className).toContain('bg-[#4ADE80]')
        expect(screen.getByText(':3000').className).toContain('font-mono')
        const open = screen.getByRole('link', { name: 'Open ↗' })
        expect(open.getAttribute('href')).toBe('https://3000-abc.e2b.dev/')
        expect(open.getAttribute('target')).toBe('_blank')
        expect(open.getAttribute('rel')).toBe('noopener noreferrer')
        // after the reply of the last turn
        const reply = screen.getByText('The app runs.')
        expect(reply.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    test('the row comes with the live event and goes when the app stops', async () => {
        renderThread({ messages })
        await wait(20)
        expect(screen.queryByTestId('app-running-row')).toBeNull()
        act(() =>
            useAppStore.getState().setPreviewPorts({
                sessionId: 's1',
                port: 5173,
                ports: [5173],
                previewUrl: null,
            })
        )
        expect(screen.getByTestId('app-running-row').textContent).toBe(
            'App running on :5173 · Open ↗'
        )
        expect(screen.getByRole('link', { name: 'Open ↗' }).getAttribute('href')).toContain(
            '/sessions/s1/preview/5173'
        )
        act(() =>
            useAppStore
                .getState()
                .setPreviewPorts({ sessionId: 's1', port: null, ports: [], previewUrl: null })
        )
        expect(screen.queryByTestId('app-running-row')).toBeNull()
    })

    test("the ports of another session are not this chat's", async () => {
        renderThread({ messages })
        await wait(20)
        act(() =>
            useAppStore.getState().setPreviewPorts({
                sessionId: 'other',
                port: 3000,
                ports: [3000],
                previewUrl: null,
            })
        )
        expect(screen.queryByTestId('app-running-row')).toBeNull()
    })

    test('a port the read says has stopped has no row; two apps are two rows', async () => {
        portRead = {
            port: null,
            ports: [],
            previewUrl: null,
            apps: [{ port: 3000, running: false }],
        }
        const stopped = renderThread({ messages })
        await wait(20)
        expect(screen.queryByTestId('app-running-row')).toBeNull()
        stopped.unmount()

        portRead = { port: 3000, ports: [3000, 5173], previewUrl: null }
        renderThread({ messages })
        await waitFor(() => expect(screen.getAllByTestId('app-running-row')).toHaveLength(2))
        expect(screen.getAllByTestId('app-running-row').map((row) => row.textContent)).toEqual([
            'App running on :3000 · Open ↗',
            'App running on :5173 · Open ↗',
        ])
    })

    test('while December works the row sits over the live line; a chat with no turn has none', async () => {
        portRead = { port: 3000, ports: [3000], previewUrl: null }
        const working = renderThread({
            messages: [
                ...messages,
                user('u2', 'now test it'),
                assistant('a2', [cmd('b2', 'bash', { command: 'bun test' }, 'running')], {
                    status: 'streaming' as Message['status'],
                    local: true,
                }),
            ],
            isGenerating: true,
        })
        const row = await screen.findByTestId('app-running-row')
        expect(screen.getAllByTestId('app-running-row')).toHaveLength(1)
        const liveTurn = document.querySelector('[data-turn="live"]')!
        expect(
            liveTurn.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
        // nothing of the chat's list comes after it but the live line
        expect(row.nextElementSibling).not.toBeNull()
        expect(row.nextElementSibling?.getAttribute('data-testid')).not.toBe('app-running-row')
        working.unmount()

        renderThread({ messages: [user('u1', 'hello')] })
        await wait(20)
        expect(screen.queryByTestId('app-running-row')).toBeNull()
    })

    test('the row alone: no session, no row and no read', async () => {
        render(<AppRunningRow sessionId={null} />)
        await wait(20)
        expect(screen.queryByTestId('app-running-row')).toBeNull()
        expect(sessionAPI.getSessionPreviewPort).not.toHaveBeenCalled()
    })
})
