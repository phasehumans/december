import { prisma } from '@december/database'
import { describe, it, expect, afterAll, beforeAll, beforeEach, spyOn } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { cliDispatcher } from '../../src/modules/cli/cli.dispatcher'
import { setMockSandboxRunner } from '../../src/modules/platform/platform.utils'
import { sessionService } from '../../src/modules/session/session.service'
import { toReviewBlock } from '../../src/modules/session/session.utils'
import { claimRun, releaseRun } from '../../src/shared/run-mark'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// issue 632 section 3: the session commands of the slash menu
describe('Session commands (#632)', () => {
    const stamp = Date.now()
    const ownerEmail = `cmd-owner-${stamp}@example.com`
    const otherEmail = `cmd-other-${stamp}@example.com`

    let ownerId: string
    let ownerToken: string
    let otherToken: string
    let resolveSpy: ReturnType<typeof spyOn>
    const modelPrompts: string[] = []
    let modelReply = 'a reply'
    const sandboxCommands: SandboxCommandOptions[] = []
    let sandboxStdout = ''

    const as = (token: string) => ({
        get: (path: string) =>
            request(app)
                .get(`/api/v1/session${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        post: (path: string, body?: object) =>
            request(app)
                .post(`/api/v1/session${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)
                .send(body ?? {}),
    })

    /** a session with alternating user and assistant messages */
    const makeSession = async (turns = 2, data: Record<string, unknown> = {}) => {
        const session = await prisma.session.create({
            data: { userId: ownerId, title: 'checkout flow', ...data },
        })
        let sequence = 0
        for (let turn = 1; turn <= turns; turn++) {
            sequence += 1
            await prisma.message.create({
                data: { sessionId: session.id, role: 'USER', content: `prompt ${turn}`, sequence },
            })
            sequence += 1
            await prisma.message.create({
                data: {
                    sessionId: session.id,
                    role: 'ASSISTANT',
                    content: `answer ${turn}`,
                    sequence,
                },
            })
        }
        return session
    }

    const machine = { vmId: 'sbx-live-1', sandboxStatus: 'RUNNING' as const }

    beforeAll(async () => {
        resolveSpy = spyOn(cliDispatcher, 'resolveServerProvider').mockReturnValue({
            provider: {
                id: 'gemini',
                name: 'Gemini',
                stream: async function* (messages: any[]) {
                    modelPrompts.push(messages[messages.length - 1]?.content || '')
                    yield { type: 'text', text: modelReply }
                    yield { type: 'usage', promptTokens: 300, completionTokens: 20 }
                },
            } as any,
            providerName: 'gemini',
            model: 'gemini-3.5-flash-lite',
        })
        setMockSandboxRunner(async (options) => {
            sandboxCommands.push(options)
            return { exitCode: 0, stdout: sandboxStdout, stderr: '' }
        })

        const owner = await prisma.user.create({
            data: {
                email: ownerEmail,
                name: 'Cmd Owner',
                emailVerified: true,
                creditBalance: 5000,
            },
        })
        ownerId = owner.id
        await prisma.user.create({
            data: { email: otherEmail, name: 'Cmd Other', emailVerified: true },
        })
        ownerToken = authCookieToken(await signInWithPassword(app, ownerEmail))
        otherToken = authCookieToken(await signInWithPassword(app, otherEmail))
    })

    beforeEach(() => {
        modelPrompts.length = 0
        sandboxCommands.length = 0
        sandboxStdout = ''
        modelReply = 'a reply'
    })

    afterAll(async () => {
        resolveSpy.mockRestore()
        setMockSandboxRunner(null)
        await cleanupTestUser({ email: ownerEmail })
        await cleanupTestUser({ email: otherEmail })
    })

    it('keeps every command to the owner of the session', async () => {
        const session = await makeSession()
        for (const path of ['context', 'turns', 'usage']) {
            const res = await as(otherToken).get(`/${session.id}/${path}`)
            expect(res.status).toBe(404)
        }
        const clear = await as(otherToken).post(`/${session.id}/clear`)
        expect(clear.status).toBe(404)
    })

    describe('/context, /clear and /compact', () => {
        it('/context counts the messages in context and reads the model limit', async () => {
            const session = await makeSession(2)
            await prisma.sessionSettings.create({
                data: {
                    sessionId: session.id,
                    config: { model: 'gemini-2.5-pro', provider: 'gemini' },
                },
            })
            const res = await as(ownerToken).get(`/${session.id}/context`)
            expect(res.status).toBe(200)
            expect(res.body.data.messages).toBe(4)
            expect(res.body.data.usedTokens).toBeGreaterThan(0)
            expect(res.body.data.model).toBe('gemini-2.5-pro')
            expect(res.body.data.limitTokens).toBeGreaterThan(100_000)
            expect(typeof res.body.data.modelLabel).toBe('string')
        })

        it('/context finds the limit of a known model with no provider saved', async () => {
            const session = await makeSession(1)
            await prisma.sessionSettings.create({
                data: { sessionId: session.id, config: { model: 'gemini-2.5-pro' } },
            })
            const res = await as(ownerToken).get(`/${session.id}/context`)
            expect(res.status).toBe(200)
            expect(res.body.data.limitTokens).toBeGreaterThan(100_000)
        })

        it('/clear moves the context start past the last message', async () => {
            const session = await makeSession(2)
            const res = await as(ownerToken).post(`/${session.id}/clear`)
            expect(res.status).toBe(200)
            expect(res.body.data.contextStartSequence).toBe(5)

            const context = await as(ownerToken).get(`/${session.id}/context`)
            expect(context.body.data).toMatchObject({ messages: 0, usedTokens: 0 })
            // the messages stay for the chat on the screen
            expect(await prisma.message.count({ where: { sessionId: session.id } })).toBe(4)
        })

        it('/compact saves a summary as the start of the context', async () => {
            const session = await makeSession(2)
            modelReply = 'Goal: a checkout flow.'
            const res = await as(ownerToken).post(`/${session.id}/compact`, { focus: 'payments' })
            expect(res.status).toBe(200)
            expect(res.body.data.summary).toBe('Goal: a checkout flow.')
            expect(res.body.data.sequence).toBe(5)
            expect(res.body.data.context.messages).toBe(1)
            expect(modelPrompts[0]).toContain('Keep this in focus: payments')
            expect(modelPrompts[0]).toContain('User: prompt 1')

            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row?.contextStartSequence).toBe(5)
            const summary = await prisma.message.findFirst({
                where: { sessionId: session.id, sequence: 5 },
            })
            expect(summary).toMatchObject({ role: 'ASSISTANT', status: 'summary' })
        })

        it('waits while the agent works, and needs something to compact', async () => {
            const running = await makeSession(1, { vmStatus: 'RUNNING' })
            expect((await as(ownerToken).post(`/${running.id}/compact`)).status).toBe(409)
            expect((await as(ownerToken).post(`/${running.id}/clear`)).status).toBe(409)

            const empty = await makeSession(0)
            expect((await as(ownerToken).post(`/${empty.id}/compact`)).status).toBe(400)
        })
    })

    describe('/rewind', () => {
        // #670: a stopped run shows as stopped while it still commits and pushes the files
        it('waits while a stopped run still holds the session', async () => {
            const session = await makeSession(2, machine)
            const runId = await claimRun(session.id)
            const commandsBefore = sandboxCommands.length
            const res = await as(ownerToken).post(`/${session.id}/rewind`, { sequence: 3 })
            expect(res.status).toBe(409)
            expect(sandboxCommands).toHaveLength(commandsBefore)
            expect(await prisma.message.count({ where: { sessionId: session.id } })).toBe(4)

            await releaseRun(session.id, runId!)
            const after = await as(ownerToken).post(`/${session.id}/rewind`, { sequence: 3 })
            expect(after.status).toBe(200)
        })

        it('lists the prompts and goes back to one, files and chat', async () => {
            const session = await makeSession(3, machine)
            const turns = await as(ownerToken).get(`/${session.id}/turns`)
            expect(turns.body.data.turns.map((t: { sequence: number }) => t.sequence)).toEqual([
                5, 3, 1,
            ])

            sandboxStdout = 'RESTORED\n'
            const res = await as(ownerToken).post(`/${session.id}/rewind`, { sequence: 3 })
            expect(res.status).toBe(200)
            expect(res.body.data).toMatchObject({ prompt: 'prompt 2', filesRestored: true })
            expect(sandboxCommands[0]?.command).toContain('refs/december/turns/3')
            expect(sandboxCommands[0]?.sandboxId).toBe('sbx-live-1')

            const left = await prisma.message.findMany({
                where: { sessionId: session.id },
                orderBy: { sequence: 'asc' },
            })
            expect(left.map((message) => message.sequence)).toEqual([1, 2])
        })

        it('rewinds only the chat when there is no machine or no snapshot', async () => {
            const noMachine = await makeSession(2)
            const res = await as(ownerToken).post(`/${noMachine.id}/rewind`, { sequence: 3 })
            expect(res.body.data.filesRestored).toBe(false)
            expect(res.body.data.filesNote).toContain('machine is gone')
            expect(sandboxCommands).toHaveLength(0)

            const noSnapshot = await makeSession(2, machine)
            sandboxStdout = 'NO_CHECKPOINT\n'
            const second = await as(ownerToken).post(`/${noSnapshot.id}/rewind`, { sequence: 1 })
            expect(second.body.data.filesRestored).toBe(false)
            expect(second.body.data.filesNote).toContain('No file snapshot')
        })

        it('only goes back to a prompt in the context', async () => {
            const session = await makeSession(2, { contextStartSequence: 3 })
            expect(
                (await as(ownerToken).post(`/${session.id}/rewind`, { sequence: 1 })).status
            ).toBe(400)
            expect(
                (await as(ownerToken).post(`/${session.id}/rewind`, { sequence: 2 })).status
            ).toBe(400)
        })
    })

    describe('/fork', () => {
        it('copies the conversation and settings to a new session on the pushed branch', async () => {
            const source = await makeSession(2, {
                githubRepoOwner: 'acme',
                githubRepoName: 'shop',
                repoUrl: 'https://github.com/acme/shop',
                branch: 'main',
                prBranch: 'december/k3f9',
                contextStartSequence: 3,
            })
            await prisma.sessionSettings.create({
                data: {
                    sessionId: source.id,
                    config: { planFirst: true, effort: 'fast', pushedBranch: 'december/k3f9' },
                },
            })

            const res = await as(ownerToken).post(`/${source.id}/fork`)
            expect(res.status).toBe(201)
            const fork = res.body.data.session
            expect(fork.id).not.toBe(source.id)
            expect(fork.title).toBe('checkout flow (fork)')
            // the worker does not name a fork again: it keeps "(fork)"
            expect(fork.titleSource).toBe('AUTO')
            // the base stays the parent's base; the clone starts from the pushed task branch
            expect(fork.branch).toBe('main')
            expect(fork.gitRef).toBe('december/k3f9')
            expect(fork.contextStartSequence).toBe(3)
            expect(await prisma.message.count({ where: { sessionId: fork.id } })).toBe(4)
            const settings = await prisma.sessionSettings.findUnique({
                where: { sessionId: fork.id },
            })
            expect(settings?.config).toEqual({
                planFirst: true,
                effort: 'fast',
                pushedBranch: 'december/k3f9',
            })
        })

        it("starts from the parent's start point when no task branch was pushed", async () => {
            const source = await makeSession(1, {
                githubRepoOwner: 'acme',
                githubRepoName: 'shop',
                repoUrl: 'https://github.com/acme/shop',
                branch: 'develop',
                gitRef: 'abc123',
                prBranch: 'december/k3f9',
            })
            // a pushed branch that is not this session's task branch does not count
            await prisma.sessionSettings.create({
                data: { sessionId: source.id, config: { pushedBranch: 'someone/else' } },
            })

            const res = await as(ownerToken).post(`/${source.id}/fork`)
            expect(res.status).toBe(201)
            expect(res.body.data.session.branch).toBe('develop')
            expect(res.body.data.session.gitRef).toBe('abc123')
        })
    })

    describe('/btw and /rename', () => {
        it('/btw answers from the conversation and saves nothing', async () => {
            const session = await makeSession(1)
            modelReply = 'It uses stripe.'
            const res = await as(ownerToken).post(`/${session.id}/btw`, {
                question: 'which payment provider?',
            })
            expect(res.status).toBe(200)
            expect(res.body.data.answer).toBe('It uses stripe.')
            expect(modelPrompts[0]).toContain('which payment provider?')
            expect(await prisma.message.count({ where: { sessionId: session.id } })).toBe(2)
        })

        it('/rename with no title writes one', async () => {
            const session = await makeSession(1)
            modelReply = '"Build the checkout flow."'
            const res = await as(ownerToken).post(`/${session.id}/title`)
            expect(res.status).toBe(200)
            expect(res.body.data.title).toBe('Build the checkout flow')
            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row?.title).toBe('Build the checkout flow')
        })
    })

    describe('/codesearch and /tasks', () => {
        it('/codesearch runs a fixed-text search in the machine', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = './src/cart.ts:12:  const total = sum(items)\nsrc/api.ts:3:total\n'
            const res = await as(ownerToken).get(`/${session.id}/code-search`).query({
                q: "it's total",
            })
            expect(res.status).toBe(200)
            expect(res.body.data.matches).toEqual([
                { path: 'src/cart.ts', line: 12, preview: 'const total = sum(items)' },
                { path: 'src/api.ts', line: 3, preview: 'total' },
            ])
            // the text is one quoted argument
            expect(sandboxCommands[0]?.command).toContain(`'it'\\''s total'`)
        })

        it('/tasks lists what the agent started, not the machine', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = [
                '    1     900 /sbin/init',
                '   12     890 /usr/bin/envd',
                '  340     120 node server.js',
                '  351       0 ps -eo pid=,etimes=,args= --sort=start_time',
            ].join('\n')
            const res = await as(ownerToken).get(`/${session.id}/tasks`)
            expect(res.body.data.tasks).toEqual([
                { pid: 340, elapsedSeconds: 120, command: 'node server.js', ports: [] },
            ])
        })

        it('/tasks gives the ports each process listens on', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = [
                '  340     120 npm run dev',
                '  341     119 node vite.js',
                '__DECEMBER_PORTS__',
                'LISTEN 0 511 *:5173 *:* users:(("node",pid=341,fd=19))',
            ].join('\n')
            const res = await as(ownerToken).get(`/${session.id}/tasks`)
            expect(res.body.data.tasks).toEqual([
                { pid: 340, elapsedSeconds: 120, command: 'npm run dev', ports: [] },
                { pid: 341, elapsedSeconds: 119, command: 'node vite.js', ports: [5173] },
            ])
            expect(res.body.data.listening).toEqual([5173])
        })

        it('the polled reads have their own limit, apart from files and stop (#664)', async () => {
            const session = await makeSession(1, { vmId: 'sbx-limits', sandboxStatus: 'PAUSED' })
            const limitOf = (res: { headers: Record<string, string> }) => ({
                limit: Number(res.headers['ratelimit-limit']),
                left: Number(res.headers['ratelimit-remaining']),
            })
            const files = limitOf(await as(ownerToken).get(`/${session.id}/files`))
            const tasks = limitOf(await as(ownerToken).get(`/${session.id}/tasks`))
            const log = limitOf(await as(ownerToken).get(`/${session.id}/tasks/340/log`))
            const filesAfter = limitOf(await as(ownerToken).get(`/${session.id}/files`))
            const stop = limitOf(await as(ownerToken).post(`/${session.id}/tasks/340/stop`))

            expect(tasks.limit).toBe(env.RATE_LIMIT_MACHINE_POLL)
            expect(log).toEqual({ limit: tasks.limit, left: tasks.left - 1 })
            // the two reads between took nothing from the limit of files and stop
            expect(files.limit).toBe(env.RATE_LIMIT_MACHINE_COMMAND)
            expect(filesAfter).toEqual({ limit: files.limit, left: files.left - 1 })
            expect(stop).toEqual({ limit: files.limit, left: files.left - 2 })
        })

        it('does not wake a paused machine to list its processes', async () => {
            const session = await makeSession(1, { vmId: 'sbx-paused', sandboxStatus: 'PAUSED' })
            const res = await as(ownerToken).get(`/${session.id}/tasks`)
            expect(res.status).toBe(409)
            expect(sandboxCommands).toHaveLength(0)
        })
    })

    describe('Processes tab: stop', () => {
        it('stops a process of the list, and its children', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = '  340     120 node server.js'
            const res = await as(ownerToken).post(`/${session.id}/tasks/340/stop`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ stopped: true })
            expect(sandboxCommands).toHaveLength(2)
            expect(sandboxCommands[1]?.command).toContain('kill -TERM 340')
        })

        it('refuses a process that is not in the list, like the machine itself', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = '    1     900 /sbin/init\n  340     120 node server.js'
            const res = await as(ownerToken).post(`/${session.id}/tasks/12/stop`)
            expect(res.status).toBe(404)
            expect(sandboxCommands).toHaveLength(1)
            const bad = await as(ownerToken).post(`/${session.id}/tasks/1/stop`)
            expect(bad.status).toBe(400)
            const word = await as(ownerToken).post(`/${session.id}/tasks/abc/stop`)
            expect(word.status).toBe(400)
        })

        it("refuses December's own processes: screen, browser, recordings, hands daemon (W9)", async () => {
            const session = await makeSession(1, machine)
            const own = [
                'Xvnc :0 -geometry 1280x800 -depth 24',
                'websockify --heartbeat=30 --token-plugin TokenFile 6080',
                'xfwm4 --compositor=off',
                'xfce4-panel',
                '/usr/bin/python3 /usr/local/bin/december-desktop',
                'node /tmp/december-browser-daemon.mjs',
                'node /tmp/december-screencast.mjs',
                '/opt/ms-playwright/chromium-1200/chrome-linux/chrome --headless',
                'node /tmp/hands-daemon.mjs run op-1',
                'ffmpeg -nostdin -loglevel error -y -f x11grab -framerate 10 -i :0 out.mp4',
                'Xvfb :99',
                'x11vnc -display :0',
            ]
            sandboxStdout = own
                .map((command, index) => `  ${500 + index}     60 ${command}`)
                .join('\n')
            for (let index = 0; index < own.length; index += 1) {
                const res = await as(ownerToken).post(`/${session.id}/tasks/${500 + index}/stop`)
                expect(res.status).toBe(403)
            }
            // only the process list ran, never a kill
            expect(sandboxCommands.every((item) => !item.command.includes('kill -TERM'))).toBe(true)
        })

        it("the user's own ffmpeg and the terminal's shell can be stopped (W9)", async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = '  340     120 ffmpeg -i in.mov out.mp4\n  341     100 /bin/bash -i -l'
            expect((await as(ownerToken).post(`/${session.id}/tasks/340/stop`)).status).toBe(200)
            expect((await as(ownerToken).post(`/${session.id}/tasks/341/stop`)).status).toBe(200)
        })

        it('keeps the stop to the owner', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = '  340     120 node server.js'
            const res = await as(otherToken).post(`/${session.id}/tasks/340/stop`)
            expect(res.status).toBe(404)
            expect(sandboxCommands).toHaveLength(0)
        })
    })

    describe('Terminal: process log (TM3-B)', () => {
        it('reads the log of a process from an offset', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout =
                '  340     120 node server.js\n__DECEMBER_LOG__ 1 120 160\n  Local: http://localhost:3000/\n'
            const res = await as(ownerToken).get(`/${session.id}/tasks/340/log`).query({
                offset: 120,
            })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                available: true,
                running: true,
                start: 120,
                offset: 160,
                data: '  Local: http://localhost:3000/\n',
            })
            // the process list first (W9), then the log
            expect(sandboxCommands[1]?.command).toContain('p=340;')
            expect(sandboxCommands[1]?.command).toContain('o=120')
        })

        it('says when the output goes to no file', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = '  340     120 node server.js\n__DECEMBER_LOG__ 1 none\n'
            const res = await as(ownerToken).get(`/${session.id}/tasks/340/log`)
            expect(res.body.data).toEqual({
                available: false,
                running: true,
                start: 0,
                offset: 0,
                data: '',
            })
            expect(sandboxCommands[1]?.command).toContain('o=-1')
        })

        it('reads only a running process of the list, never one of December (W9)', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = [
                '  340     120 node server.js',
                '  341     110 node /tmp/hands-daemon.mjs run op-1',
                '  342     100 Xvnc :0 -geometry 1280x800',
            ].join('\n')
            expect((await as(ownerToken).get(`/${session.id}/tasks/999/log`)).status).toBe(404)
            expect((await as(ownerToken).get(`/${session.id}/tasks/341/log`)).status).toBe(403)
            expect((await as(ownerToken).get(`/${session.id}/tasks/342/log`)).status).toBe(403)
            // only the process lists ran, never the log read
            expect(sandboxCommands).toHaveLength(3)
            expect(
                sandboxCommands.every((item) => !item.command.includes('__DECEMBER_LOG__'))
            ).toBe(true)
        })

        it('keeps it to the owner, a whole pid and a running machine', async () => {
            const session = await makeSession(1, machine)
            expect((await as(otherToken).get(`/${session.id}/tasks/340/log`)).status).toBe(404)
            expect((await as(ownerToken).get(`/${session.id}/tasks/1/log`)).status).toBe(400)
            expect(
                (await as(ownerToken).get(`/${session.id}/tasks/340/log`).query({ offset: -1 }))
                    .status
            ).toBe(400)
            const paused = await makeSession(1, { vmId: 'sbx-paused', sandboxStatus: 'PAUSED' })
            expect((await as(ownerToken).get(`/${paused.id}/tasks/340/log`)).status).toBe(409)
            expect(sandboxCommands).toHaveLength(0)
        })
    })

    describe('Editor Search view', () => {
        it('searches the files of the machine, grouped data per line', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = 'src/a.ts:3:  const hello = 1\nREADME.md:1:# Hello\n'
            const res = await as(ownerToken)
                .get(`/${session.id}/files/search`)
                .query({ q: 'hello' })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                matches: [
                    {
                        path: 'src/a.ts',
                        line: 3,
                        preview: 'const hello = 1',
                        matchStart: 6,
                        matchLength: 5,
                    },
                    {
                        path: 'README.md',
                        line: 1,
                        preview: '# Hello',
                        matchStart: 2,
                        matchLength: 5,
                    },
                ],
                truncated: false,
            })
            const command = sandboxCommands[0]?.command ?? ''
            expect(command).toContain(
                'git -c core.quotepath=off grep --untracked -n -I --no-color -F -i'
            )
            expect(command).toContain("-e 'hello'")
            // outside git, fixed text goes through the node match script (FL5 review)
            expect(command).toContain('node --input-type=module -e "$SCRIPT"')
            expect(sandboxCommands[0]?.envs?.MODE).toBe('search')
        })

        it('match case leaves out -i; the text is quoted', async () => {
            const session = await makeSession(1, machine)
            const res = await as(ownerToken)
                .get(`/${session.id}/files/search`)
                .query({ q: "it's $(x)", case: '1' })
            expect(res.status).toBe(200)
            const command = sandboxCommands[0]?.command ?? ''
            expect(command).not.toContain(' -i ')
            expect(command).toContain(`-e 'it'\\''s $(x)'`)
        })

        it('says when there were more than 300 lines', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = Array.from({ length: 301 }, (_, i) => `a.ts:${i + 1}:x`).join('\n')
            const res = await as(ownerToken).get(`/${session.id}/files/search`).query({ q: 'x' })
            expect(res.body.data.matches).toHaveLength(300)
            expect(res.body.data.truncated).toBe(true)
        })

        it('refuses a missing, long or two-line q (400)', async () => {
            const session = await makeSession(1, machine)
            for (const query of [
                {},
                { q: '' },
                { q: 'x'.repeat(201) },
                { q: 'a\nb' },
                { q: 'a', case: '2' },
            ]) {
                const res = await as(ownerToken).get(`/${session.id}/files/search`).query(query)
                expect(res.status).toBe(400)
            }
            expect(sandboxCommands).toHaveLength(0)
        })

        it('needs the owner and a running machine', async () => {
            const session = await makeSession(1, machine)
            expect(
                (await as(otherToken).get(`/${session.id}/files/search`).query({ q: 'x' })).status
            ).toBe(404)
            const none = await makeSession(1)
            expect(
                (await as(ownerToken).get(`/${none.id}/files/search`).query({ q: 'x' })).status
            ).toBe(409)
            const paused = await makeSession(1, { vmId: 'sbx-paused', sandboxStatus: 'PAUSED' })
            expect(
                (await as(ownerToken).get(`/${paused.id}/files/search`).query({ q: 'x' })).status
            ).toBe(409)
            expect(sandboxCommands).toHaveLength(0)
        })
    })

    describe('Files tab', () => {
        it('lists the files of the machine, sorted', async () => {
            const session = await makeSession(1, machine)
            sandboxStdout = 'src/b.ts\nREADME.md\nsrc/a.ts\n'
            const res = await as(ownerToken).get(`/${session.id}/files`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({
                files: ['README.md', 'src/a.ts', 'src/b.ts'],
                truncated: false,
                branch: null,
            })
            expect(sandboxCommands[0]?.command).toContain('git -c core.quotepath=off ls-files')
        })

        it('needs a running machine and the owner', async () => {
            const none = await makeSession(1)
            expect((await as(ownerToken).get(`/${none.id}/files`)).status).toBe(409)
            const session = await makeSession(1, machine)
            expect((await as(otherToken).get(`/${session.id}/files`)).status).toBe(404)
            expect(sandboxCommands).toHaveLength(0)
        })

        it('needs a machine', async () => {
            const session = await makeSession(1)
            const res = await as(ownerToken).get(`/${session.id}/tasks`)
            expect(res.status).toBe(409)
        })
    })

    describe('/usage, /check and /review', () => {
        it('/usage adds up the session, own-key runs cost no credits', async () => {
            const session = await makeSession(1)
            const period = { periodStart: new Date(), periodEnd: new Date() }
            await prisma.usageEvent.createMany({
                data: [
                    {
                        userId: ownerId,
                        sessionId: session.id,
                        model: 'gemini-2.5-pro',
                        inputTokens: 1000,
                        outputTokens: 200,
                        totalTokens: 1200,
                        costInCents: 2.5,
                        ...period,
                    },
                    {
                        userId: ownerId,
                        sessionId: session.id,
                        model: 'claude-sonnet-4-5',
                        billingSource: 'OWN_KEY',
                        inputTokens: 500,
                        outputTokens: 100,
                        totalTokens: 600,
                        costInCents: 9,
                        ...period,
                    },
                ],
            })
            const res = await as(ownerToken).get(`/${session.id}/usage`)
            expect(res.body.data).toMatchObject({
                inputTokens: 1500,
                outputTokens: 300,
                totalTokens: 1800,
                costInCents: 2.5,
            })
            expect(res.body.data.byModel).toHaveLength(2)
            for (const row of res.body.data.byModel) expect(row).toHaveProperty('modelLabel')
        })

        it('/check reports the account and the machine', async () => {
            const session = await makeSession(1, machine)
            const res = await as(ownerToken).get('/check').query({ sessionId: session.id })
            expect(res.status).toBe(200)
            expect(res.body.data).toMatchObject({
                github: { connected: false },
                gitlab: { connected: false },
                // earlier commands in this file spent a little of the 5000
                credits: { enoughToStart: true },
                keys: [],
                machine: { sandboxStatus: 'RUNNING' },
            })
            expect(res.body.data.credits.balanceInCents).toBeGreaterThan(4900)
        })

        it("/check lists the user's saved mcp servers with what the last run found", async () => {
            const other = await prisma.user.findUniqueOrThrow({ where: { email: otherEmail } })
            await prisma.userMcpServer.createMany({
                data: [
                    {
                        userId: ownerId,
                        name: 'linear',
                        url: 'https://mcp.linear.app/mcp',
                        status: 'connected',
                        tools: ['list_issues', 'create_issue', 'delete_issue'],
                        disabledTools: ['delete_issue'],
                        checkedAt: new Date('2026-11-25T08:30:00.000Z'),
                    },
                    {
                        userId: ownerId,
                        name: 'sentry',
                        url: 'https://mcp.sentry.dev/mcp',
                        auth: 'header',
                        encryptedHeaders: 'not-shown',
                        headerKeys: ['Authorization'],
                        status: 'error',
                        lastError: 'HTTP 401',
                        checkedAt: new Date('2026-11-25T08:31:00.000Z'),
                    },
                    {
                        userId: ownerId,
                        name: 'figma',
                        url: 'https://mcp.figma.com/mcp',
                        enabled: false,
                    },
                    { userId: other.id, name: 'private', url: 'https://mcp.example.com/mcp' },
                ],
            })

            const res = await as(ownerToken).get('/check')
            expect(res.status).toBe(200)
            expect(res.body.data.mcpServers).toEqual([
                {
                    name: 'figma',
                    enabled: false,
                    status: 'unknown',
                    lastError: null,
                    toolCount: 0,
                    checkedAt: null,
                },
                {
                    name: 'linear',
                    enabled: true,
                    status: 'connected',
                    lastError: null,
                    toolCount: 3,
                    checkedAt: '2026-11-25T08:30:00.000Z',
                },
                {
                    name: 'sentry',
                    enabled: true,
                    status: 'error',
                    lastError: 'HTTP 401',
                    toolCount: 0,
                    checkedAt: '2026-11-25T08:31:00.000Z',
                },
            ])

            // a user with no saved server has an empty list, never another user's rows
            await prisma.userMcpServer.deleteMany({ where: { userId: other.id } })
            const empty = await as(otherToken).get('/check')
            expect(empty.body.data.mcpServers).toEqual([])
            await prisma.userMcpServer.deleteMany({ where: { userId: ownerId } })
        })

        it('/review starts a session that checks out the pull request and opens none', async () => {
            const res = await as(ownerToken).post('/review', {
                url: 'https://github.com/acme/shop/pull/42',
            })
            expect(res.status).toBe(201)
            expect(res.body.data.prompt).toContain('git fetch origin pull/42/head:review-42')
            expect(res.body.data.session).toMatchObject({
                title: 'Review acme/shop#42',
                githubRepoOwner: 'acme',
                githubRepoName: 'shop',
            })
            expect(res.body.data.session.config.openPullRequest).toBe(false)

            const bad = await as(ownerToken).post('/review', { url: 'https://example.com/x' })
            expect(bad.status).toBe(400)
        })
    })

    describe('prompts sent to a running session', () => {
        it('are saved once, and the first prompt of a new session is not saved twice', async () => {
            const created = await as(ownerToken).post('', { prompt: 'first' })
            const sessionId = created.body.data.session.id

            const first = await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'first',
            })
            expect(first).toBe(1)
            await prisma.message.create({
                data: { sessionId, role: 'ASSISTANT', content: 'done', sequence: 2 },
            })
            const second = await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'second',
            })
            expect(second).toBe(3)

            const notMine = await sessionService.recordUserPrompt({
                userId: 'someone-else',
                sessionId,
                prompt: 'x',
            })
            expect(notMine).toBeNull()
            expect(await prisma.message.count({ where: { sessionId } })).toBe(3)
        })

        it('name a session made with no prompt from its first prompt, once', async () => {
            const created = await as(ownerToken).post('', {})
            const sessionId = created.body.data.session.id
            expect(created.body.data.session.title).toBe('New Session')

            await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'Fix the flaky login test in the auth module',
            })
            let row = await prisma.session.findUnique({ where: { id: sessionId } })
            expect(row?.title).toBe('Fix the flaky login test in the auth module')
            // the worker turns a PROMPT title into a short one when the run starts
            expect(row?.titleSource).toBe('PROMPT')

            await prisma.message.create({
                data: { sessionId, role: 'ASSISTANT', content: 'done', sequence: 2 },
            })
            await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'now the signup test',
            })
            row = await prisma.session.findUnique({ where: { id: sessionId } })
            expect(row?.title).toBe('Fix the flaky login test in the auth module')
        })

        it('never names a renamed session from a later prompt', async () => {
            const created = await as(ownerToken).post('', {})
            const sessionId = created.body.data.session.id
            await prisma.session.update({
                where: { id: sessionId },
                data: { title: 'New Session', titleSource: 'MANUAL' },
            })
            await sessionService.recordUserPrompt({ userId: ownerId, sessionId, prompt: 'hello' })
            const row = await prisma.session.findUnique({ where: { id: sessionId } })
            expect(row?.title).toBe('New Session')
            expect(row?.titleSource).toBe('MANUAL')
        })

        it('keep a review from the Changes tab as a block, and the messages route gives it back', async () => {
            const created = await as(ownerToken).post('', { prompt: 'first' })
            const sessionId = created.body.data.session.id
            await prisma.message.create({
                data: { sessionId, role: 'ASSISTANT', content: 'done', sequence: 2 },
            })
            const review = toReviewBlock({
                comments: [
                    {
                        path: 'src/a.ts',
                        startLine: 4,
                        side: 'new',
                        quote: 'const a = 1',
                        text: 'Rename a',
                    },
                    { path: 'src/b.ts', text: 'Split this file', html: '<b>dropped</b>' },
                ],
                note: 'Run the tests',
            })
            const sequence = await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'Review of your changes (2 comments)',
                review,
            })
            expect(sequence).toBe(3)
            const saved = await prisma.message.findFirst({ where: { sessionId, sequence: 3 } })
            expect(saved?.blocks).toEqual([
                {
                    type: 'review',
                    comments: [
                        {
                            path: 'src/a.ts',
                            startLine: 4,
                            side: 'new',
                            quote: 'const a = 1',
                            text: 'Rename a',
                        },
                        { path: 'src/b.ts', text: 'Split this file' },
                    ],
                    note: 'Run the tests',
                },
            ])

            const read = await as(ownerToken).get(`/${sessionId}/messages`)
            expect(read.status).toBe(200)
            const reviewed = read.body.data.messages.find(
                (message: { sequence: number }) => message.sequence === 3
            )
            expect(reviewed.blocks[0].type).toBe('review')
            expect(reviewed.blocks[0].comments).toHaveLength(2)

            // a prompt with no review keeps no blocks
            await prisma.message.create({
                data: { sessionId, role: 'ASSISTANT', content: 'fixed', sequence: 4 },
            })
            await sessionService.recordUserPrompt({
                userId: ownerId,
                sessionId,
                prompt: 'thanks',
                review: toReviewBlock({ comments: [] }),
            })
            const plain = await prisma.message.findFirst({ where: { sessionId, sequence: 5 } })
            expect(plain?.blocks).toBeNull()
        })
    })
})
