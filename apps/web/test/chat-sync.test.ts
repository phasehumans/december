import { NO_REPO_PR_RESULT, noAccessPrResult } from '@december/shared/pull-request-notice'
import { describe, expect, test } from 'bun:test'

import { ActivityTracker } from '../src/features/chat/lib/activity'
import { latestPlan } from '../src/features/chat/lib/agentPlan'
import { lastStreamSeq } from '../src/features/chat/lib/runReplay'
import { buildTurnItems, layoutFinishedTurn } from '../src/features/chat/lib/turnItems'

import type { Message, MessageBlock } from '../src/features/chat/types'

// the chat that keeps up with the agent (review J2pTME27uV1bPqFvB3KdBc)

const cmd = (
    id: string,
    toolName: string,
    toolInput: unknown,
    output = '',
    status: 'running' | 'success' | 'error' = 'success'
): Extract<MessageBlock, { type: 'command' }> => ({
    type: 'command',
    toolCallId: id,
    toolName,
    toolInput: toolInput as Record<string, unknown>,
    status,
    output,
})

const plan = (id: string, statuses: Array<'pending' | 'in_progress' | 'done'>, output = '') =>
    cmd(
        id,
        'update_plan',
        { items: statuses.map((status, index) => ({ text: `step ${index + 1}`, status })) },
        output || 'Plan updated.'
    )

const assistant = (id: string, blocks: MessageBlock[], extra: Partial<Message> = {}): Message => ({
    id,
    role: 'assistant',
    content: '',
    blocks,
    status: 'done',
    ...extra,
})

describe('S2-A: where a followed run starts', () => {
    test('the newest number the saved replies hold, or 0', () => {
        expect(lastStreamSeq([])).toBe(0)
        expect(
            lastStreamSeq([
                { id: 'u', role: 'user', content: 'go' },
                assistant('a', [], { streamSeq: 1_700_000_000_000_042 }),
                assistant('b', [], { streamSeq: 1_700_000_000_000_007 }),
                assistant('c', []),
            ])
        ).toBe(1_700_000_000_000_042)
    })
})

describe('S4-A: the live line names the file the model writes', () => {
    test('a file status with a path says which file', () => {
        const view = new ActivityTracker().view(
            { blocks: [], statusMessage: 'Writing... src/pages/SettingsPage.tsx' },
            { now: 2000, turnStartedAt: 0, lastActivityAt: 1900, firstTokenAt: 100 }
        )
        expect(view.sentence).toBe('Editing src/pages/SettingsPage.tsx')
    })

    test('the old status with no path still reads as editing', () => {
        const view = new ActivityTracker().view(
            { blocks: [], statusMessage: 'Writing...' },
            { now: 2000, turnStartedAt: 0, lastActivityAt: 1900, firstTokenAt: 100 }
        )
        expect(view.sentence).toBe('Editing files')
    })
})

describe('P1-C, P2-A: the plan a turn ends with', () => {
    test('only the last plan of a turn is marked as the one it ended with', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    plan('p1', ['in_progress', 'pending']),
                    plan('p2', ['done', 'in_progress']),
                ]),
            ],
            false
        )
        const plans = items.filter((item) => item.kind === 'plan')
        expect(plans).toHaveLength(2)
        expect(plans.map((item) => item.kind === 'plan' && item.last === true)).toEqual([
            false,
            true,
        ])
    })

    test('a plan the tool refused is neither the plan nor a step', () => {
        const refused = plan(
            'p2',
            ['in_progress', 'in_progress'],
            'Error: only one plan item can be in_progress at a time.'
        )
        const messages = [assistant('a', [plan('p1', ['in_progress', 'pending']), refused])]
        expect(latestPlan(messages)?.map((item) => item.status)).toEqual(['in_progress', 'pending'])
        const items = buildTurnItems(messages, false)
        expect(items.filter((item) => item.kind === 'plan')).toHaveLength(1)
        expect(items.some((item) => item.kind === 'tool')).toBe(false)
    })
})

describe('G1-A, G2-C: the pull request cards', () => {
    test('a PR step with no repo is a card after the reply, not a step', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd(
                        'pr',
                        'open_pull_request',
                        { user_request: 'open a PR' },
                        NO_REPO_PR_RESULT
                    ),
                    { type: 'text', content: 'This session has no repo.' },
                ]),
            ],
            false
        )
        const layout = layoutFinishedTurn(items)
        expect(layout.steps).toHaveLength(0)
        expect(layout.reply.map((item) => item.kind)).toEqual(['text'])
        expect(layout.tail).toEqual([
            expect.objectContaining({ kind: 'pr_notice', notice: { kind: 'no_repo' } }),
        ])
    })

    test('the Connect card replaces the push error of the same turn', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd(
                        'pr',
                        'open_pull_request',
                        { user_request: 'open a PR' },
                        noAccessPrResult('GitHub')
                    ),
                    { type: 'text', content: 'Connect GitHub and I will open it.' },
                ]),
                assistant('b', [
                    {
                        type: 'error',
                        error: "December can't push to acme/web.",
                        code: 'GIT_ACCESS_LOST',
                    } as MessageBlock,
                ]),
            ],
            false
        )
        expect(items.some((item) => item.kind === 'error')).toBe(false)
        expect(items.find((item) => item.kind === 'pr_notice')).toEqual(
            expect.objectContaining({ notice: { kind: 'no_access', host: 'GitHub' } })
        )
    })

    test('a PR step that worked, or still runs, stays a step', () => {
        const items = buildTurnItems(
            [
                assistant('a', [
                    cmd(
                        'pr',
                        'open_pull_request',
                        { user_request: 'open a PR' },
                        'December opens the pull request when this run ends.'
                    ),
                    cmd('pr2', 'open_pull_request', {}, '', 'running'),
                ]),
            ],
            false
        )
        expect(items.some((item) => item.kind === 'pr_notice')).toBe(false)
    })
})
