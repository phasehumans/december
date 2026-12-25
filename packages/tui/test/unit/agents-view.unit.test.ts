import { PassThrough } from 'node:stream'

import { describe, expect, it } from 'bun:test'

import {
    AgentsController,
    type AgentAnswer,
    type AgentsSource,
} from '../../src/renderer/agents-controller'
import { DifferentialApp } from '../../src/renderer/app'
import { attentionMessage } from '../../src/renderer/attention-notifier'
import { ScreenBuffer } from '../../src/renderer/buffer'
import { TerminalController } from '../../src/renderer/terminal'
import {
    agentGroup,
    agentRowMeta,
    agentsFooterItems,
    agentTabs,
    changesLines,
    filterAgentRows,
    formatAgentAge,
    orderAgentRows,
    outcomeLine,
    previewHeaderMeta,
    prLines,
    type AgentRow,
} from '../../src/renderer/views/agents-view'
import { THEME } from '../../src/theme'

const NOW = 1_800_000_000_000

function row(partial: Partial<AgentRow> & { id: string }): AgentRow {
    return {
        sessionId: partial.id,
        place: 'local',
        title: partial.id,
        state: 'idle',
        live: true,
        updatedAt: NOW,
        ...partial,
    }
}

const waitingRow = row({
    id: 'fix',
    title: 'Fix compaction on long sessions',
    state: 'waiting',
    repo: 'december',
    branch: 'main',
    waiting: {
        key: '7',
        kind: 'approval',
        title: 'Run this command?',
        detail: 'bun test',
        options: ['Yes', 'Yes, always allow this exact command in this project', 'No'],
    },
    updatedAt: NOW - 120_000,
})
const cloudQuestion = row({
    id: 'refund',
    title: 'Razorpay refund page',
    place: 'cloud',
    state: 'waiting',
    waiting: {
        key: 'q1',
        kind: 'question',
        title: 'Keep refunds manual?',
        options: ['Keep manual', 'Add a button'],
        allowText: true,
    },
    updatedAt: NOW - 60_000,
})
const working = row({
    id: 'models',
    title: 'Model list from models.dev',
    state: 'working',
    activity: 'Running bun test apps/cli',
    updatedAt: NOW - 240_000,
})
const done = row({ id: 'installer', state: 'done', added: 54, removed: 12, pr: 671 })
const closed = row({ id: 'old', state: 'idle', live: false, updatedAt: NOW - 3_600_000 })

describe('agents view helpers', () => {
    it('groups as Needs you, Working, Done, Recent; the longest wait first, else newest', () => {
        const ordered = orderAgentRows([closed, done, working, waitingRow, cloudQuestion])
        // L5-A: fix has waited 2 minutes, refund 1 minute
        expect(ordered.map((r) => r.id)).toEqual(['fix', 'refund', 'models', 'installer', 'old'])
        expect(ordered.map(agentGroup)).toEqual([
            'Needs you',
            'Needs you',
            'Working',
            'Done',
            'Recent',
        ])
    })

    it('puts a finished session whose terminal closed under Recent', () => {
        expect(agentGroup(row({ id: 'x', state: 'done', live: false }))).toBe('Recent')
        expect(agentGroup(row({ id: 'x', state: 'done', live: false, place: 'cloud' }))).toBe(
            'Done'
        )
    })

    it('says what a row is doing: prompt kind, activity, outcome or failed', () => {
        expect(agentRowMeta(waitingRow).map((p) => p.text)).toEqual(['approval'])
        expect(agentRowMeta(working).map((p) => p.text)).toEqual(['Running bun test apps/cli'])
        expect(
            agentRowMeta(done)
                .map((p) => p.text)
                .join('')
        ).toBe('+54 -12 · #671')
        expect(agentRowMeta(row({ id: 'f', state: 'failed' }))[0]!.text).toBe('failed')
        expect(agentRowMeta(row({ id: 'd', state: 'done' }))[0]!.text).toBe('done')
    })

    it('filters by words, state and place', () => {
        const rows = [waitingRow, cloudQuestion, working, done]
        expect(filterAgentRows(rows, 'refund').map((r) => r.id)).toEqual(['refund'])
        expect(filterAgentRows(rows, 's:needs').map((r) => r.id)).toEqual(['fix', 'refund'])
        expect(filterAgentRows(rows, 's:cloud').map((r) => r.id)).toEqual(['refund'])
        expect(filterAgentRows(rows, 'r:december').map((r) => r.id)).toEqual(['fix'])
        expect(filterAgentRows(rows, 'bun test').map((r) => r.id)).toEqual(['models'])
    })

    it('formats ages short', () => {
        expect(formatAgentAge(3_000)).toBe('now')
        expect(formatAgentAge(45_000)).toBe('45s')
        expect(formatAgentAge(12 * 60_000)).toBe('12m')
        expect(formatAgentAge(3 * 3_600_000)).toBe('3h')
        expect(formatAgentAge(2 * 86_400_000)).toBe('2d')
    })

    it('lists every key that works for the row in the footer', () => {
        const keys = agentsFooterItems({ mode: 'list', row: waitingRow }).map((i) => i.key)
        expect(keys).toEqual(['↑/↓', '1-3', 'enter', 'space', 'r', 'd', '/', 'esc'])
        const cloudKeys = agentsFooterItems({ mode: 'list', row: cloudQuestion }).map((i) => i.key)
        expect(cloudKeys).not.toContain('o')
        expect(
            agentsFooterItems({ mode: 'follow', row: cloudQuestion }).map((i) => i.key)
        ).toContain('o')
        expect(cloudKeys).toContain('1-3')
        expect(
            agentsFooterItems({
                mode: 'list',
                row: done,
                confirm: { action: 'stop', count: 1 },
            }).map((i) => i.key)
        ).toEqual(['y', 'n/esc'])
        expect(
            agentsFooterItems({ mode: 'list', row: done, marked: 2 }).map((i) => i.label)
        ).toEqual(['navigate', 'mark', 'message 2', 'stop 2', 'archive 2', 'clear marks'])
    })

    it('O2-A colours the PR number by its state', () => {
        const meta = (prState?: AgentRow['prState']) => agentRowMeta({ ...done, prState }).at(-1)!
        expect(meta('open')).toEqual({ text: '#671', color: THEME.colors.success })
        expect(meta('draft').color).toBe(THEME.colors.dim)
        expect(meta('merged').text).toBe('merged')
        expect(meta(undefined)).toEqual({ text: '#671', color: THEME.colors.muted })
    })

    it('colours the PR number by its checks: yellow while they run or fail, green when they pass', () => {
        const meta = (prState: AgentRow['prState'], prChecks: AgentRow['prChecks']) =>
            agentRowMeta({ ...done, prState, prChecks }).at(-1)!
        expect(meta('open', 'pending')).toEqual({ text: '#671', color: THEME.colors.warning })
        expect(meta('open', 'failing')).toEqual({ text: '#671', color: THEME.colors.warning })
        expect(meta('open', 'passing')).toEqual({ text: '#671', color: THEME.colors.success })
        expect(meta('draft', 'pending').color).toBe(THEME.colors.warning)
        expect(meta('draft', 'passing').color).toBe(THEME.colors.success)
        expect(meta(undefined, 'failing').color).toBe(THEME.colors.warning)
        expect(meta(undefined, 'passing').color).toBe(THEME.colors.success)
        // no checks known: the colour of the state, as before
        expect(meta('open', undefined).color).toBe(THEME.colors.success)
        expect(meta('draft', undefined).color).toBe(THEME.colors.dim)
        // merged and closed keep their own colour
        expect(meta('merged', 'failing')).toEqual({ text: 'merged', color: THEME.colors.muted })
        expect(meta('closed', 'failing')).toEqual({ text: '#671', color: THEME.colors.dim })
        expect(meta('closed', 'passing').color).toBe(THEME.colors.dim)
    })

    it('the PR tab colours the number of a merged pull request as before, whatever its checks', () => {
        const number = (prChecks: AgentRow['prChecks']) =>
            prLines({ ...done, prState: 'merged', prChecks }, 80)[0]![0]
        expect(number('failing')).toEqual(number(undefined))
        expect(prLines({ ...done, prState: 'open', prChecks: 'failing' }, 80)[0]![0]).toEqual({
            text: '#671',
            style: { fg: THEME.colors.warning },
        })
    })

    it('O5-A groups by repo, the repo with a waiting session first', () => {
        const a = row({ id: 'a', repo: 'spacetime', state: 'working', updatedAt: NOW })
        const b = row({ id: 'b', repo: 'december', state: 'done', updatedAt: NOW - 10 })
        const c = row({ id: 'c', repo: 'december', state: 'waiting', updatedAt: NOW - 20 })
        const d = row({ id: 'd', state: 'idle', live: false, updatedAt: NOW - 30 })
        expect(orderAgentRows([a, b, c, d], 'repo').map((r) => r.id)).toEqual(['c', 'b', 'a', 'd'])
    })

    it('the peek has Changes for every session, PR for sessions with one', () => {
        expect(agentTabs(waitingRow)).toEqual(['changes'])
        expect(agentTabs(done)).toEqual(['changes', 'pr'])
        expect(agentTabs(closed)).toEqual(['changes'])
        const lines = changesLines(
            {
                files: [
                    {
                        path: 'a.ts',
                        added: 1,
                        removed: 1,
                        diff: 'diff --git a/a.ts b/a.ts\nindex 1..2\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new',
                    },
                ],
            },
            80
        ).map((l) => l.map((s) => s.text).join(''))
        expect(lines).toEqual(['a.ts +1 -1', '', 'a.ts', '@@ -1 +1 @@', '-old', '+new'])
    })

    it('O7-A puts model, time, cost and place in the preview header', () => {
        expect(
            previewHeaderMeta({
                ...waitingRow,
                model: 'Opus 5.5',
                workedMs: 14 * 60_000,
                costCents: 82,
                tokens: 120_000,
            })
        ).toBe('Opus 5.5 · 14m · $0.82 · other terminal · december · main')
        expect(previewHeaderMeta({ ...working, tokens: 1_200_000 })).toBe(
            '1.2M tokens · other terminal'
        )
    })

    it('a cloud row shows its time worked in the preview header, as a local row does', () => {
        const cloud = { ...cloudQuestion, model: 'Sonnet 5.5', costCents: 31 }
        expect(previewHeaderMeta({ ...cloud, workedMs: 14 * 60_000 })).toBe(
            `Sonnet 5.5 · 14m · $0.31 · ${previewHeaderMeta({ ...cloudQuestion })}`
        )
        expect(previewHeaderMeta({ ...cloud, workedMs: 3 * 3_600_000 })).toContain(' · 3h · ')
        // under a minute, and a row with no time, show no time
        const none = `Sonnet 5.5 · $0.31 · ${previewHeaderMeta({ ...cloudQuestion })}`
        expect(previewHeaderMeta({ ...cloud, workedMs: 40_000 })).toBe(none)
        expect(previewHeaderMeta(cloud)).toBe(none)
    })
})

function fakeSource(initial: AgentRow[]) {
    const calls: string[] = []
    let push: ((rows: AgentRow[]) => void) | null = null
    const source: AgentsSource = {
        open(onRows) {
            push = onRows
            onRows(initial)
        },
        close() {
            calls.push('close')
        },
        watchChat(r, onChat) {
            calls.push(`watch ${r.id}`)
            onChat([{ role: 'user', content: `hello ${r.id}` }])
            return () => calls.push(`unwatch ${r.id}`)
        },
        async answer(r, key, answer: AgentAnswer) {
            calls.push(`answer ${r.id} ${key} ${JSON.stringify(answer)}`)
        },
        async interrupt(r) {
            calls.push(`interrupt ${r.id}`)
        },
        async reply(r, text) {
            calls.push(`reply ${r.id} ${text}`)
        },
        async resume(r) {
            calls.push(`resume ${r.id}`)
        },
        openWeb(r) {
            calls.push(`web ${r.id}`)
        },
        openPullRequest(r) {
            calls.push(`pr ${r.id}`)
        },
        async loadChanges(r) {
            calls.push(`changes ${r.id}`)
            return [{ path: 'src/refund.ts', added: 12, removed: 3 }]
        },
        async archive(r) {
            calls.push(`archive ${r.id}`)
        },
        markSeen(r) {
            calls.push(`seen ${r.id}`)
        },
    }
    return { source, calls, push: (rows: AgentRow[]) => push?.(rows) }
}

function makeController(rows: AgentRow[]) {
    const fake = fakeSource(rows)
    const toasts: string[] = []
    let closed = 0
    const controller = new AgentsController(fake.source, {
        render: () => {},
        toast: (m) => toasts.push(m),
        close: () => {
            closed += 1
        },
    })
    return { controller, ...fake, toasts, closed: () => closed }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function screenText(controller: AgentsController, width = 100, height = 30): string {
    const buffer = new ScreenBuffer(width, height)
    controller.render(buffer, width, height)
    const lines: string[] = []
    for (let y = 0; y < height; y++) lines.push(buffer.getLine(y).trimEnd())
    return lines.join('\n')
}

describe('AgentsController', () => {
    it('draws groups and rows, with the waiting prompt open under the selected row', async () => {
        const { controller, calls } = makeController([waitingRow, working, done, closed])
        controller.open()
        const text = screenText(controller)
        // no peek until Space: the list has the screen
        expect(text).not.toContain('─────')
        expect(text).not.toContain('hello fix')
        expect(calls.some((c) => c.startsWith('watch'))).toBe(false)
        const lines = text.split('\n')
        const at = lines.findIndex((l) => l.includes('❭ ● Fix compaction'))
        expect(lines[at + 1]).toContain('Run this command?')
        controller.handleKey(' ')
        await flush()
        const peek = screenText(controller)
        // the peek shows the changes, never the chat
        expect(peek).toContain('src/refund.ts +12 -3')
        expect(peek).not.toContain('hello fix')
        expect(calls.some((c) => c.startsWith('watch'))).toBe(false)
        controller.close()
        expect(peek).toContain('Run this command?')
        expect(text).toContain('Agents')
        expect(text).toContain('1 need you')
        expect(text).toContain('Needs you')
        expect(text).toContain('❭ ● Fix compaction on long sessions')
        expect(text).toContain('Running bun test apps/cli')
        expect(text).toContain('+54 -12 · #671')
        expect(text).toContain('1. Yes')
        expect(text).toContain('3. No')
    })

    it('drops the repo column on narrow terminals and keeps the state word', () => {
        const { controller } = makeController([waitingRow])
        controller.open()
        const wide = screenText(controller, 120)
        const narrow = screenText(controller, 70)
        controller.close()
        const rowLine = (text: string) => text.split('\n').find((l) => l.includes('❭ ●'))!
        expect(rowLine(wide)).toContain('december · main')
        expect(rowLine(narrow)).not.toContain('december')
        expect(rowLine(narrow)).toContain('approval')
    })

    it('answers the selected prompt with a number, with the prompt key', async () => {
        const { controller, calls, toasts } = makeController([waitingRow, working])
        controller.open()
        controller.handleKey('2')
        await flush()
        expect(calls).toContain('answer fix 7 {"index":1}')
        expect(toasts[0]).toContain('Answered')
        controller.close()
    })

    it('takes a typed answer for a question after its last option', async () => {
        const { controller, calls } = makeController([cloudQuestion])
        controller.open()
        controller.handleKey('3')
        for (const ch of 'later') controller.handleKey(ch)
        controller.handleKey('\r')
        await flush()
        expect(calls).toContain('answer refund q1 {"text":"later"}')
        controller.close()
    })

    it('asks before stopping and stops on y', async () => {
        const { controller, calls } = makeController([working])
        controller.open()
        controller.handleKey('d')
        expect(screenText(controller)).toContain('[Stop? y/n]')
        controller.handleKey('y')
        await flush()
        expect(calls).toContain('interrupt models')
        controller.close()
    })

    it('replies from the list and stays in it', async () => {
        const { controller, calls, closed } = makeController([working])
        controller.open()
        controller.handleKey('r')
        controller.handlePaste('run the')
        for (const ch of ' tests') controller.handleKey(ch)
        controller.handleKey('\r')
        await flush()
        expect(calls).toContain('reply models run the tests')
        expect(closed()).toBe(0)
        controller.close()
    })

    it('tab jumps to the next session waiting on the user', () => {
        const { controller } = makeController([working, waitingRow, done])
        controller.open()
        const selected = () =>
            screenText(controller)
                .split('\n')
                .find((l) => l.includes('❭'))
        expect(selected()).toContain('Fix compaction')
        controller.handleKey('j')
        expect(selected()).not.toContain('Fix compaction')
        controller.handleKey('\t')
        expect(selected()).toContain('Fix compaction')
        controller.close()
    })

    it('enter resumes a closed session here, follows a live one, and esc goes back', async () => {
        const { controller, calls, closed: closedCount } = makeController([working, closed])
        controller.open()
        controller.handleKey('\r')
        expect(screenText(controller)).toContain('Reply to Model list from models.dev')
        controller.handleKey('\x1b')
        controller.handleKey('j')
        controller.handleKey('\r')
        await flush()
        expect(calls).toContain('resume old')
        expect(closedCount()).toBe(1)
        controller.close()
    })

    it('marks a finished session seen when the selection leaves it', () => {
        const { controller, calls } = makeController([done, closed])
        controller.open()
        controller.handleKey('j')
        expect(calls).toContain('seen installer')
        controller.close()
    })

    it('o opens only cloud sessions on the web', () => {
        const { controller, calls, toasts } = makeController([working, cloudQuestion])
        controller.open()
        // cloudQuestion waits, so it is first
        controller.handleKey('o')
        expect(calls).toContain('web refund')
        controller.handleKey('j')
        controller.handleKey('o')
        expect(toasts.at(-1)).toBe('Only cloud sessions open on the web.')
        controller.close()
    })

    it('O3-A moves to the next waiting session after an answer, then says all caught up', async () => {
        const { controller, calls, push } = makeController([waitingRow, cloudQuestion, working])
        controller.open()
        // waitingRow has waited longest, so it is first (L5-A)
        controller.handleKey('1')
        await flush()
        expect(calls).toContain('answer fix 7 {"index":0}')
        expect(
            screenText(controller)
                .split('\n')
                .find((l) => l.includes('❭'))
        ).toContain('Razorpay refund page')
        push([{ ...waitingRow, state: 'working', waiting: undefined }, cloudQuestion, working])
        controller.handleKey('1')
        await flush()
        expect(calls).toContain('answer refund q1 {"index":0}')
        push([
            { ...cloudQuestion, state: 'idle', waiting: undefined },
            { ...waitingRow, state: 'working', waiting: undefined },
            working,
        ])
        expect(screenText(controller)).toContain('All caught up')
        controller.close()
    })

    it('O4-A marks rows with x, then stops them all after one confirm', async () => {
        const other = row({ id: 'evals', title: 'Evals harness', state: 'working' })
        const { controller, calls } = makeController([working, other, done])
        controller.open()
        controller.handleKey('x')
        controller.handleKey('x')
        const text = screenText(controller)
        // the working dot blinks, so look at the tick and the title
        expect(text).toMatch(/✓ {3}Model list from models\.dev|✓ ● Model list from models\.dev/)
        controller.handleKey('d')
        expect(screenText(controller)).toContain('[Stop 2? y/n]')
        controller.handleKey('y')
        await flush()
        expect(calls).toContain('interrupt models')
        expect(calls).toContain('interrupt evals')
        expect(calls).not.toContain('interrupt installer')
        expect(screenText(controller)).not.toContain('✓')
        controller.close()
    })

    it('O4-A sends one message to every marked session', async () => {
        const other = row({ id: 'evals', title: 'Evals harness', state: 'working' })
        const { controller, calls, toasts } = makeController([working, other])
        controller.open()
        controller.handleKey('x')
        controller.handleKey('x')
        controller.handleKey('r')
        expect(screenText(controller)).toContain('Message 2 sessions')
        controller.handlePaste('rebase on main')
        controller.handleKey('\r')
        await flush()
        expect(calls).toContain('reply models rebase on main')
        expect(calls).toContain('reply evals rebase on main')
        expect(toasts.at(-1)).toBe('Sent to 2 sessions.')
        controller.close()
    })

    it('O5-A g groups by repo with a count per repo', () => {
        const a = row({ id: 'a', title: 'Evals', repo: 'spacetime', state: 'working' })
        const { controller } = makeController([waitingRow, a])
        controller.open()
        controller.handleKey('g')
        const text = screenText(controller, 120)
        expect(text).toContain('december')
        expect(text).toContain('1 session')
        expect(text).not.toContain('Needs you')
        controller.handleKey('g')
        expect(screenText(controller, 120)).toContain('Needs you')
        controller.close()
    })

    it('space shows the changes, c the PR, and a row without a PR its changes', async () => {
        const pr = { ...done, prState: 'open' as const, prUrl: 'https://github.com/a/b/pull/671' }
        const { controller, calls } = makeController([pr, closed])
        controller.open()
        controller.handleKey(' ')
        await flush()
        expect(calls).toContain('changes installer')
        expect(screenText(controller)).toContain('Changes 1   PR')
        expect(screenText(controller)).toContain('src/refund.ts +12 -3')
        controller.handleKey('c')
        const prText = screenText(controller)
        expect(prText).toContain('#671 installer')
        expect(prText).toContain('Open')
        controller.handleKey('p')
        expect(calls).toContain('pr installer')
        controller.handleKey('\x1b[B')
        await flush()
        expect(calls).toContain('changes old')
        expect(screenText(controller)).toContain('src/refund.ts +12 -3')
        controller.close()
    })

    it('O9 a archives a finished session after a confirm, never a running one', async () => {
        const { controller, calls, toasts } = makeController([working, closed])
        controller.open()
        controller.handleKey('a')
        expect(toasts.at(-1)).toBe('This session is open in a terminal.')
        controller.handleKey('j')
        controller.handleKey('a')
        expect(screenText(controller)).toContain('[Archive? y/n]')
        controller.handleKey('y')
        await flush()
        expect(calls).toContain('archive old')
        controller.close()
    })

    it('A1-A shows every Recent session at any age, and scrolls with the arrow keys', () => {
        const old = Array.from({ length: 30 }, (_, i) =>
            row({
                id: `old${i}`,
                title: `Old session ${i}`,
                live: false,
                updatedAt: Date.now() - (i + 5) * 24 * 3_600_000,
            })
        )
        const { controller } = makeController([working, ...old])
        controller.open()
        const text = screenText(controller, 100, 20)
        expect(text).toContain('Old session 5')
        expect(text).not.toContain('Old session 29')
        expect(text).not.toContain('more')
        for (let i = 0; i < 30; i++) controller.handleKey('j')
        const end = screenText(controller, 100, 20)
        expect(end.split('\n').find((l) => l.includes('❭'))).toContain('Old session 29')
        controller.close()
    })

    it('L4 says "here" on the session of this terminal', () => {
        const { controller } = makeController([{ ...working, here: true }])
        controller.open()
        const line = screenText(controller)
            .split('\n')
            .find((l) => l.includes('Model list'))!
        expect(line.trimEnd().endsWith('here')).toBe(true)
        controller.close()
    })

    it('L7-A opens the reply line under the row, not at the bottom', () => {
        const { controller } = makeController([working, done])
        controller.open()
        controller.handleKey('r')
        controller.handlePaste('also lint')
        const lines = screenText(controller).split('\n')
        const at = lines.findIndex((l) => l.includes('Model list') && l.includes('❭'))
        expect(lines[at + 1]).toContain('❭ also lint')
        controller.close()
    })

    it('L8-A shows how the selected finished session ended, in one line', () => {
        const fake = fakeSource([done])
        fake.source.watchChat = (_r, onChat) => {
            onChat([
                { role: 'user', content: 'fix the installer' },
                {
                    role: 'assistant',
                    content: '## Done\n\nThe installer test now **waits** for the server.',
                },
            ])
            return () => {}
        }
        const controller = new AgentsController(fake.source, {
            render: () => {},
            toast: () => {},
            close: () => {},
        })
        controller.open()
        const lines = screenText(controller).split('\n')
        const at = lines.findIndex((l) => l.includes('❭ ● installer'))
        expect(lines[at + 1]?.trim()).toBe('The installer test now waits for the server.')
        controller.close()
        expect(outcomeLine([{ role: 'assistant', content: 'a' }, { role: 'user' }])).toBeNull()
        expect(outcomeLine([{ role: 'error', content: 'fetch failed\nmore' }])).toEqual({
            text: 'fetch failed',
            failed: true,
        })
    })

    it('/ filters the list', () => {
        const { controller } = makeController([waitingRow, working, done])
        controller.open()
        controller.handleKey('/')
        for (const ch of 's:working') controller.handleKey(ch)
        controller.handleKey('\r')
        const text = screenText(controller)
        expect(text).toContain('Model list from models.dev')
        expect(text).not.toContain('Fix compaction')
        controller.close()
    })
})

describe('notifications name the session (B2)', () => {
    it('puts the title in the message, and keeps the old words without one', () => {
        expect(attentionMessage('tool_permission')).toBe(
            'December needs your approval to run a tool'
        )
        expect(attentionMessage('ask_question', 'Razorpay refund page')).toBe(
            'Razorpay refund page has a question for you'
        )
        expect(attentionMessage('turn_finished', 'Fix compaction')).toBe('Fix compaction finished')
    })
})

describe('DifferentialApp prompts answered from /agents', () => {
    function makeApp(source?: AgentsSource) {
        const terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: new PassThrough() as any,
            handleSignals: false,
        })
        return new DifferentialApp({
            terminal,
            width: 100,
            height: 30,
            cliVersion: '0.4.25',
            agentsSource: source,
        })
    }

    it('describes a waiting command approval and takes an answer once', async () => {
        const app = makeApp()
        const decision = app.requestToolPermission({
            toolName: 'bash',
            commandOrTarget: 'bun test',
        })
        const pending = app.getPendingPrompt()!
        expect(pending.kind).toBe('approval')
        expect(pending.title).toBe('Run this command?')
        expect(pending.options).toHaveLength(3)
        expect(app.answerPendingPrompt('wrong', { index: 0 })).toBe(
            'That prompt was already answered.'
        )
        expect(app.answerPendingPrompt(pending.key, { index: 1 })).toBeUndefined()
        expect(await decision).toBe('always')
        // a second terminal answering the same prompt is told it is gone
        expect(app.answerPendingPrompt(pending.key, { index: 0 })).toBe(
            'That prompt was already answered.'
        )
        expect(app.getPendingPrompt()).toBeNull()
    })

    it('answers a question with an option or typed text', async () => {
        const app = makeApp()
        const answers = app.askQuestion([{ question: 'Which?', options: ['A', 'B'] }])
        const pending = app.getPendingPrompt()!
        expect(pending.kind).toBe('question')
        expect(pending.allowText).toBe(true)
        expect(app.answerPendingPrompt(pending.key, { text: 'neither' })).toBeUndefined()
        expect(await answers).toEqual({ 'Which?': 'neither' })
    })

    it('keeps the agents list open when a prompt of this session arrives, and shows it on close', () => {
        const { source } = fakeSource([])
        const app = makeApp(source)
        app.openAgentsView()
        expect(app.state.activeOverlay).toBe('agents')
        void app.requestToolPermission({ toolName: 'bash', commandOrTarget: 'ls' })
        expect(app.state.activeOverlay).toBe('agents')
        app.closeAgentsView()
        expect(app.state.activeOverlay).toBe('tool_permission')
    })

    it('queues a prompt from another terminal during a turn and keeps the draft', () => {
        const submitted: string[] = []
        const app = makeApp()
        ;(app as any).onSubmitCallback = (text: string) => submitted.push(text)
        app.state.input = 'my draft'
        expect(app.sendPromptFromElsewhere('hello')).toBeUndefined()
        expect(submitted).toEqual(['hello'])
        app.state.isStreaming = true
        app.sendPromptFromElsewhere('later')
        expect(app.state.promptQueue).toEqual(['later'])
        expect(app.state.input).toBe('my draft')
        expect(app.sendPromptFromElsewhere('/clear')).toBe(
            'Commands run only in their own terminal.'
        )
    })

    it('shows how many other sessions need the user in the status row', () => {
        const app = makeApp()
        app.start()
        app.setAgentsWaiting(2)
        let found = false
        for (let y = 0; y < 30; y++) {
            if (app.screen.backBuffer.getLine(y).includes('2 need you')) found = true
        }
        app.stop()
        expect(found).toBe(true)
    })

    it('L9-A ctrl+o opens the agents list at the first waiting session', () => {
        const { source } = fakeSource([working, waitingRow])
        const app = makeApp(source)
        app.handleKey('\x0f')
        expect(app.state.activeOverlay).toBe('agents')
        app.closeAgentsView()
    })

    it('O6-A puts the count in the terminal tab title, once per change', () => {
        const app = makeApp()
        const titles: string[] = []
        ;(app as any).terminal.setWindowTitle = (t: string) => titles.push(t)
        app.setSessionTitle('Fix compaction')
        app.setAgentsWaiting(2)
        app.setAgentsWaiting(2)
        app.setAgentsWaiting(0)
        expect(titles).toEqual([
            'december · Fix compaction',
            '2 need you · december · Fix compaction',
            'december · Fix compaction',
        ])
    })
})
