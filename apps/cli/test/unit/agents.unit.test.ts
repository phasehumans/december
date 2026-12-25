import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'bun:test'

import { cloudRow, liveRow } from '../../src/agents/agents-source'
import { convertCloudMessages, cloudEventStep } from '../../src/agents/cloud-messages'
import {
    applyCloudStatus,
    cloudWorkedMs,
    keepCloudSession,
    toCloudWaiting,
    type CloudSessionItem,
} from '../../src/agents/cloud-sessions'
import { saveSessionChanges, startLiveStatus } from '../../src/agents/live-status'
import {
    readLiveStatuses,
    readSavedChanges,
    requestLiveSession,
} from '../../src/agents/local-sessions'
import {
    findPullRequest,
    findPullRequestLink,
    lastTurnFailed,
    parseUnifiedDiff,
    sumChanges,
    sumWorkedMs,
    trimForTransfer,
} from '../../src/agents/session-facts'
import { SessionUsage } from '../../src/agents/session-usage'
import { findSession } from '../../src/commands/agents'

import type { LiveSessionHost, LiveStatus } from '../../src/agents/types'
import type { AgentWaiting, MessageItem } from '@december/tui'

describe('session facts', () => {
    it('adds up the lines of the end-of-turn summaries', () => {
        const messages: MessageItem[] = [
            {
                role: 'turn_summary',
                summary: { durationMs: 1, files: [{ path: 'a.ts', added: 10, removed: 2 }] },
            },
            {
                role: 'turn_summary',
                summary: {
                    durationMs: 1,
                    files: [
                        { path: 'b.ts', added: 4, removed: 0 },
                        { path: 'c.ts', added: 0, removed: 9 },
                    ],
                },
            },
        ]
        expect(sumChanges(messages)).toEqual({ added: 14, removed: 11 })
    })

    it('finds the newest pull request link', () => {
        const messages: MessageItem[] = [
            { role: 'assistant', content: 'opened https://github.com/a/b/pull/12' },
            {
                role: 'tool',
                toolCall: {
                    id: '1',
                    name: 'bash',
                    status: 'success',
                    output: 'https://github.com/phasehumans/december/pull/671\n',
                },
            },
        ]
        expect(findPullRequest(messages)).toBe(671)
        expect(findPullRequest([{ role: 'user', content: 'see /pull/3' }])).toBeUndefined()
    })

    it('keeps the PR link and adds up the time in turns (O7-A)', () => {
        const messages: MessageItem[] = [
            { role: 'assistant', content: 'see https://github.com/a/b/pull/12 now' },
            { role: 'turn_summary', summary: { durationMs: 60_000, files: [] } },
            { role: 'turn_summary', summary: { durationMs: 30_000, files: [] } },
        ]
        expect(findPullRequestLink(messages)).toEqual({
            number: 12,
            url: 'https://github.com/a/b/pull/12',
        })
        expect(sumWorkedMs(messages)).toBe(90_000)
    })

    it('reads a git diff as files with their own diffs (O1-A, cloud Changes tab)', () => {
        const diff = [
            'diff --git a/src/a.ts b/src/a.ts',
            'index 1..2 100644',
            '--- a/src/a.ts',
            '+++ b/src/a.ts',
            '@@ -1,2 +1,2 @@',
            '-old',
            '+new',
            '+more',
            'diff --git a/b.md b/b.md',
            'new file mode 100644',
            '--- /dev/null',
            '+++ b/b.md',
            '@@ -0,0 +1 @@',
            '+hello',
        ].join('\n')
        const files = parseUnifiedDiff(diff)
        expect(files.map(({ diff: _d, ...f }) => f)).toEqual([
            { path: 'src/a.ts', status: 'modified', added: 2, removed: 1 },
            { path: 'b.md', status: 'added', added: 1, removed: 0 },
        ])
        expect(files[0]!.diff).toContain('+more')
        expect(parseUnifiedDiff('')).toEqual([])
    })

    it('counts tokens per session, and cost only at a published price (Q5-a)', () => {
        const usage = new SessionUsage()
        usage.add('s1', { model: 'claude-opus-5-5', promptTokens: 1_000, completionTokens: 500 })
        const priced = usage.get('s1', true)!
        expect(priced.tokens).toBe(1_500)
        expect(priced.costCents).toBeGreaterThan(0)
        expect(usage.get('s1', false)!.costCents).toBeUndefined()
        usage.add('s1', { model: 'some-unknown-model', promptTokens: 10, completionTokens: 10 })
        expect(usage.get('s1', true)).toEqual({ tokens: 1_520 })
        expect(usage.get('s2', true)).toBeUndefined()
    })

    it('knows a turn that ended on an error', () => {
        expect(lastTurnFailed([{ role: 'user' }, { role: 'error', content: 'boom' }])).toBe(true)
        expect(lastTurnFailed([{ role: 'error' }, { role: 'user' }])).toBe(false)
    })

    it('cuts long text and output before sending a chat over the socket', () => {
        const big = 'x'.repeat(20_000)
        const [msg] = trimForTransfer([
            {
                role: 'tool',
                content: big,
                toolCall: {
                    id: '1',
                    name: 'write',
                    status: 'success',
                    output: big,
                    input: { c: big + big },
                },
            },
        ])
        expect(msg!.content!.length).toBeLessThan(7_000)
        expect(msg!.toolCall!.output!.length).toBeLessThan(5_000)
        expect(msg!.toolCall!.input).toBeUndefined()
        expect(trimForTransfer(new Array(100).fill({ role: 'user' }), 60)).toHaveLength(60)
    })
})

describe('cloud sessions', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')

    it('keeps running, waiting and recent sessions, never archived ones (C7-b)', () => {
        const base = { id: 'a', title: 't', updatedAt: '2026-12-18T00:00:00Z', needsAnswer: false }
        expect(keepCloudSession({ ...base, vmStatus: 'RUNNING' }, now)).toBe(true)
        expect(keepCloudSession({ ...base, vmStatus: 'STOPPED', needsAnswer: true }, now)).toBe(
            true
        )
        expect(keepCloudSession({ ...base, vmStatus: 'STOPPED' }, now)).toBe(false)
        expect(
            keepCloudSession(
                { ...base, vmStatus: 'STOPPED', updatedAt: '2026-12-20T09:00:00Z' },
                now
            )
        ).toBe(true)
        expect(keepCloudSession({ ...base, vmStatus: 'RUNNING', isArchived: true }, now)).toBe(
            false
        )
    })

    it('turns a pending question into a prompt, and a plan question into a plan', () => {
        const waiting = toCloudWaiting({
            questionId: 'q9',
            questions: [{ question: 'Keep refunds manual?', options: ['Yes', 'No'] }],
        })!
        expect(waiting).toEqual({
            key: 'q9',
            kind: 'question',
            title: 'Keep refunds manual?',
            options: ['Yes', 'No'],
            allowText: true,
        })
        expect(
            toCloudWaiting({
                questionId: 'p',
                questions: [{ question: 'Approve this plan?', options: ['Approve'] }],
            })!.kind
        ).toBe('plan')
        expect(toCloudWaiting(null)).toBeUndefined()
    })

    it('draws cloud chat blocks as the chat’s own messages', () => {
        const items = convertCloudMessages([
            { role: 'USER', content: 'add a refund button' },
            {
                role: 'ASSISTANT',
                content: '',
                blocks: [
                    { type: 'thinking', content: 'looking at admin' },
                    {
                        type: 'command',
                        toolCallId: 't1',
                        toolName: 'bash',
                        toolInput: { command: 'bun test' },
                        status: 'running',
                    },
                    { type: 'text', content: 'Done.' },
                    { type: 'file_change', filePath: 'a.ts', action: 'modified' },
                ],
            },
            { role: 'SYSTEM', content: 'You restarted Chrome' },
        ])
        expect(items.map((m) => m.role)).toEqual(['user', 'thinking', 'tool', 'assistant'])
        expect(items[2]!.toolCall!.status).toBe('running')
        expect(items[2]!.toolCall!.name).toBe('bash')
    })

    it('reads the step of a live cloud agent from its events', () => {
        const step = cloudEventStep({
            type: 'ToolCallStart',
            toolCall: { id: 'x', name: 'bash', input: { command: 'bun test' } },
        })
        expect(step?.toolCall?.status).toBe('running')
        expect(cloudEventStep({ type: 'AgentUsage' })).toBeNull()
    })

    it('maps a cloud session to a row', () => {
        const item = {
            id: 'c1',
            title: 'Refund page',
            updatedAt: '2026-12-20T11:00:00Z',
            needsAnswer: false,
            vmStatus: 'STOPPED' as const,
            githubRepoName: 'december',
            branch: 'feat/refunds',
            prNumber: 671,
        }
        const fresh = cloudRow(
            {
                item: {
                    ...item,
                    prState: 'open',
                    prUrl: 'https://github.com/x/december/pull/671',
                    prAdditions: 120,
                    prDeletions: 8,
                },
            },
            undefined
        )
        expect(fresh).toMatchObject({
            place: 'cloud',
            state: 'done',
            pr: 671,
            prState: 'open',
            prUrl: 'https://github.com/x/december/pull/671',
            added: 120,
            removed: 8,
            repo: 'december',
        })
        expect(cloudRow({ item: { ...item, prState: 'weird' } }, undefined).prState).toBeUndefined()
        // the credits used, for the preview header; an older server sends none
        expect(cloudRow({ item: { ...item, costInCents: 82 } }, undefined).costCents).toBe(82)
        expect(fresh.costCents).toBeUndefined()
        expect(cloudRow({ item }, Date.parse('2026-12-20T11:30:00Z')).state).toBe('idle')
        expect(cloudRow({ item: { ...item, vmStatus: 'RUNNING' } }, undefined).state).toBe(
            'working'
        )
        const waiting = cloudRow({ item: { ...item, needsAnswer: true } }, undefined)
        expect(waiting.state).toBe('waiting')
        expect(waiting.waiting?.title).toBe('Waiting for your answer')
        // the checks of the pull request, for its colour; an older server sends none
        for (const prChecks of ['pending', 'passing', 'failing'] as const) {
            expect(cloudRow({ item: { ...item, prChecks } }, undefined).prChecks).toBe(prChecks)
        }
        expect(fresh.prChecks).toBeUndefined()
        expect(cloudRow({ item: { ...item, prChecks: null } }, undefined).prChecks).toBeUndefined()
        expect(
            cloudRow({ item: { ...item, prChecks: 'weird' } }, undefined).prChecks
        ).toBeUndefined()
    })

    it('a cloud row shows the time worked, and counts a run that goes on up to now', () => {
        const item: CloudSessionItem = {
            id: 'c1',
            title: 'Refund page',
            updatedAt: '2026-12-20T11:00:00Z',
            needsAnswer: false,
            vmStatus: 'STOPPED',
        }
        const MIN = 60_000
        const now = Date.parse('2026-12-20T11:10:30Z')
        // an older server sends no time, and a session that never ran has none
        expect(cloudRow({ item }, undefined, now).workedMs).toBeUndefined()
        expect(
            cloudRow({ item: { ...item, workedMs: 0 } }, undefined, now).workedMs
        ).toBeUndefined()
        // the runs that ended
        expect(
            cloudRow({ item: { ...item, workedMs: 14 * MIN, runStartedAt: null } }, undefined, now)
                .workedMs
        ).toBe(14 * MIN)

        // a run that started 6.5 minutes ago, after 2 minutes of older runs: whole minutes
        const running: CloudSessionItem = {
            ...item,
            vmStatus: 'RUNNING',
            workedMs: 2 * MIN,
            runStartedAt: '2026-12-20T11:04:00Z',
        }
        expect(cloudRow({ item: running }, undefined, now).workedMs).toBe(8 * MIN)
        expect(cloudRow({ item: running }, undefined, now + 20_000).workedMs).toBe(8 * MIN)
        expect(cloudRow({ item: running }, undefined, now + 30_000).workedMs).toBe(9 * MIN)
        // a first run under a minute shows no time yet
        expect(
            cloudRow({ item: { ...running, workedMs: 0 } }, undefined, now - 6 * MIN).workedMs
        ).toBeUndefined()

        // the run ended (the status event came before the list): the count stops
        expect(cloudWorkedMs({ ...running, vmStatus: 'STOPPED' }, now)).toBe(2 * MIN)
        // a computer clock that is behind the server adds no negative time
        expect(cloudWorkedMs(running, Date.parse('2026-12-20T11:00:00Z'))).toBe(2 * MIN)
        expect(cloudWorkedMs({ ...running, runStartedAt: 'not a date' }, now)).toBe(2 * MIN)
    })

    it('a session_status event of the checks alone keeps the date of the row', () => {
        const updatedAt = '2026-12-20T11:00:00.000Z'
        const now = Date.parse('2026-12-20T12:00:00Z')
        const item = (): CloudSessionItem => ({
            id: 'c1',
            title: 'Refund page',
            updatedAt,
            needsAnswer: false,
            vmStatus: 'STOPPED',
            prNumber: 671,
            prChecks: 'pending',
        })
        const event = { sessionId: 'c1', vmStatus: 'STOPPED', needsAnswer: false }

        // the checks passed: the colour changes, the row does not come back as Done
        const checks = item()
        applyCloudStatus(checks, { ...event, prChecks: 'passing' }, now)
        expect(checks).toMatchObject({ prChecks: 'passing', updatedAt })
        // a new head commit clears them
        applyCloudStatus(checks, { ...event, prChecks: null }, now)
        expect(checks).toMatchObject({ prChecks: null, updatedAt })

        // a change of the run state is news, with or without checks
        const run = item()
        applyCloudStatus(run, { ...event, vmStatus: 'RUNNING', prChecks: 'failing' }, now)
        expect(run).toMatchObject({
            vmStatus: 'RUNNING',
            prChecks: 'failing',
            updatedAt: '2026-12-20T12:00:00.000Z',
        })

        // an older server sends no checks: the row keeps what the list gave, and its old ways
        const old = item()
        applyCloudStatus(old, event, now)
        expect(old).toMatchObject({ prChecks: 'pending', updatedAt: '2026-12-20T12:00:00.000Z' })
        applyCloudStatus(old, { ...event, needsAnswer: true }, now + 1000)
        expect(old.needsAnswer).toBe(true)
    })
})

describe('live local sessions', () => {
    const status = (partial: Partial<LiveStatus>): LiveStatus => ({
        version: 1,
        pid: 999_999,
        socket: '/tmp/x.sock',
        sessionId: 's1',
        cwd: '/tmp',
        state: 'done',
        hasMessages: true,
        since: 1_000,
        ...partial,
    })

    it('moves a finished session to Recent once seen, and never marks this terminal done', () => {
        expect(liveRow(status({}), undefined).state).toBe('done')
        expect(liveRow(status({}), 2_000).state).toBe('idle')
        expect(liveRow(status({ pid: process.pid }), undefined).state).toBe('idle')
        expect(liveRow(status({ state: 'working' }), 2_000).state).toBe('working')
    })

    let stop: (() => void) | null = null
    let dir = ''
    afterEach(() => {
        stop?.()
        stop = null
        if (dir) fs.rmSync(dir, { recursive: true, force: true })
    })

    it('publishes this session and answers another terminal over its socket (first answer wins)', async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dec-agents-'))
        let waiting: AgentWaiting | null = {
            key: '3',
            kind: 'approval',
            title: 'Run this command?',
            detail: 'bun test',
            options: ['Yes', 'No'],
        }
        const answers: string[] = []
        const replies: string[] = []
        const messages: MessageItem[] = [{ role: 'user', content: 'fix the tests' }]
        const host: LiveSessionHost = {
            sessionId: () => 'session-1',
            title: () => 'Fix the tests',
            messages: () => messages,
            isStreaming: () => true,
            pendingPrompt: () => waiting,
            answer: (key, answer) => {
                if (!waiting || key !== waiting.key) return 'That prompt was already answered.'
                answers.push(JSON.stringify(answer))
                waiting = null
            },
            interrupt: () => {},
            reply: (text) => {
                replies.push(text)
            },
            model: () => 'Opus 5.5',
            usage: () => ({ tokens: 1_200, costCents: 4 }),
            changes: async () => [{ path: 'a.ts', added: 3, removed: 1, diff: '+x' }],
        }
        stop = startLiveStatus({ host, cwd: process.cwd(), dir })

        const [live] = readLiveStatuses(dir)
        expect(live).toMatchObject({
            pid: process.pid,
            sessionId: 'session-1',
            title: 'Fix the tests',
            state: 'waiting',
            hasMessages: true,
        })
        expect(live!.waiting?.options).toEqual(['Yes', 'No'])
        expect(live).toMatchObject({ model: 'Opus 5.5', tokens: 1_200, costCents: 4 })
        expect(await requestLiveSession(live!.socket, { op: 'changes' })).toEqual({
            ok: true,
            changes: [{ path: 'a.ts', added: 3, removed: 1, diff: '+x' }],
        })

        const chat = await requestLiveSession(live!.socket, { op: 'chat' })
        expect(chat).toEqual({ ok: true, messages: [{ role: 'user', content: 'fix the tests' }] })

        const first = await requestLiveSession(live!.socket, {
            op: 'answer',
            key: '3',
            answer: { index: 0 },
        })
        const second = await requestLiveSession(live!.socket, {
            op: 'answer',
            key: '3',
            answer: { index: 1 },
        })
        expect(first).toEqual({ ok: true })
        expect(second).toEqual({ ok: false, error: 'That prompt was already answered.' })
        expect(answers).toEqual(['{"index":0}'])
        // the status file follows at once
        expect(readLiveStatuses(dir)[0]!.state).toBe('working')

        expect(await requestLiveSession(live!.socket, { op: 'reply', text: 'also lint' })).toEqual({
            ok: true,
        })
        expect(replies).toEqual(['also lint'])

        stop()
        stop = null
        expect(readLiveStatuses(dir)).toEqual([])
    })

    it('keeps the changes of a session for after its terminal closes', async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dec-agents-'))
        fs.mkdirSync(path.join(dir, 'sessions'))
        const configDir = process.env.DECEMBER_CONFIG_DIR
        process.env.DECEMBER_CONFIG_DIR = dir
        try {
            let current = 's1'
            const host = (diff: string, onRead?: () => void) =>
                ({
                    sessionId: () => current,
                    changes: async () => {
                        onRead?.()
                        return [{ path: 'a.ts', added: 1, removed: 0, diff }]
                    },
                }) as unknown as LiveSessionHost

            expect(readSavedChanges('s1')).toBeNull()
            await saveSessionChanges(host('+x'))
            expect(readSavedChanges('s1')).toEqual([
                { path: 'a.ts', added: 1, removed: 0, diff: '+x' },
            ])
            // a very big diff keeps the file list only
            await saveSessionChanges(host('+'.repeat(2 * 1024 * 1024)))
            expect(readSavedChanges('s1')).toEqual([{ path: 'a.ts', added: 1, removed: 0 }])
            // the user opened another session while the diff was read: nothing is saved
            await saveSessionChanges(host('+y', () => (current = 's2')))
            expect(readSavedChanges('s1')).toEqual([{ path: 'a.ts', added: 1, removed: 0 }])
            expect(readSavedChanges('s2')).toBeNull()
        } finally {
            if (configDir === undefined) delete process.env.DECEMBER_CONFIG_DIR
            else process.env.DECEMBER_CONFIG_DIR = configDir
        }
    })

    it('removes the files of a process that is gone', () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dec-agents-'))
        // pid 2^22+ is above the default pid_max, so no process has it
        const gone = 4_194_399
        fs.writeFileSync(path.join(dir, `${gone}.json`), JSON.stringify(status({ pid: gone })))
        expect(readLiveStatuses(dir)).toEqual([])
        expect(fs.existsSync(path.join(dir, `${gone}.json`))).toBe(false)
    })

    it('reports a terminal that does not answer', async () => {
        const res = await requestLiveSession(path.join(os.tmpdir(), 'no-such-december.sock'), {
            op: 'chat',
        })
        expect(res.ok).toBe(false)
    })
})

describe('december agents send / read (O8-A)', () => {
    const f = (sessionId: string, title: string) => ({
        row: {
            id: `local:${sessionId}`,
            sessionId,
            place: 'local' as const,
            title,
            state: 'idle' as const,
            live: true,
            updatedAt: 0,
        },
    })
    const found = [
        f('0a1b2c3d-1111', 'Fix compaction on long sessions'),
        f('0a1b9999-2222', 'Fix the installer'),
        f('77aa0000-3333', 'Evals harness'),
    ]

    it('finds a session by id, id start, or title words', () => {
        expect((findSession(found, '77aa0000-3333') as any).row.title).toBe('Evals harness')
        expect((findSession(found, '0a1b2c') as any).row.title).toBe(
            'Fix compaction on long sessions'
        )
        expect((findSession(found, 'evals') as any).row.sessionId).toBe('77aa0000-3333')
    })

    it('asks for an id when words match more than one session', () => {
        const res = findSession(found, 'fix')
        expect(typeof res).toBe('string')
        expect(res as string).toContain('matches 2 sessions')
        expect(findSession(found, 'nothing here') as string).toContain('No session matches')
        // three characters are too few for an id start
        expect(typeof findSession(found, '0a1')).toBe('string')
    })
})
