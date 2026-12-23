import { prisma } from '@december/database'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import {
    backUpRunWork,
    handleAutonomousTaskBranchAndPr,
    processGrpcStream,
} from '../../src/listener'
import { givenUserAppToken, resetUserAppToken } from '../support/user-app-token'

/**
 * The work of a run that was stopped or failed was only in the sandbox. It is committed
 * and pushed to the task branch now, with no pull request.
 */

const SESSION = 'sess-backup'
const USER = 'user-backup'

describe('the backup of a run that did not end well', () => {
    const real = {
        fetch: globalThis.fetch,
        sessionFindUnique: prisma.session.findUnique,
        sessionUpdate: prisma.session.update,
        userFindUnique: prisma.user.findUnique,
        prSettingsFindUnique: prisma.pullRequestSettings.findUnique,
        settingsFindUnique: prisma.sessionSettings.findUnique,
        settingsUpsert: prisma.sessionSettings.upsert,
        messageFindFirst: prisma.message.findFirst,
        messageCreate: prisma.message.create,
    }
    let commands: string[]
    let configWrites: any[]
    let fetched: string[]
    let events: any[]
    let pushExitCode: number
    let statusOutput: string

    const sandbox = {
        commands: {
            run: async (command: string) => {
                commands.push(command)
                if (command.startsWith('git status')) return { exitCode: 0, stdout: statusOutput }
                if (command.startsWith('git push')) return { exitCode: pushExitCode, stdout: '' }
                return { exitCode: 0, stdout: '' }
            },
        },
    }
    const publish = async (_sessionId: string, event: Record<string, unknown>) => {
        events.push(event)
    }

    /** a session with a repository, a token, and a user who asked for a pull request */
    const useSession = (row: Record<string, unknown> = {}) => {
        prisma.session.findUnique = (async () => ({
            id: SESSION,
            userId: USER,
            title: 'Add a health route',
            githubRepoOwner: 'acme',
            githubRepoName: 'app',
            branch: 'main',
            githubRun: null,
            settings: { config: { openPullRequest: true } },
            ...row,
        })) as any
    }

    beforeEach(() => {
        commands = []
        configWrites = []
        fetched = []
        events = []
        pushExitCode = 0
        statusOutput = ' M src/app.ts'
        useSession()
        prisma.session.update = (async () => ({})) as any
        givenUserAppToken('ghs_user')
        prisma.user.findUnique = (async () => ({ id: USER })) as any
        prisma.pullRequestSettings.findUnique = (async () => ({
            commitAuthor: 'december',
            prAuthor: 'user',
        })) as any
        prisma.sessionSettings.findUnique = (async () => null) as any
        prisma.sessionSettings.upsert = (async (args: any) => {
            configWrites.push(args.update.config)
            return {}
        }) as any
        prisma.message.findFirst = (async () => null) as any
        prisma.message.create = (async () => ({})) as any
        globalThis.fetch = mock(async (url: string | URL | Request) => {
            fetched.push(url.toString())
            return new Response('{}', { status: 200 })
        }) as any
    })

    afterEach(() => {
        globalThis.fetch = real.fetch
        resetUserAppToken()
        prisma.session.findUnique = real.sessionFindUnique
        prisma.session.update = real.sessionUpdate
        prisma.user.findUnique = real.userFindUnique
        prisma.pullRequestSettings.findUnique = real.prSettingsFindUnique
        prisma.sessionSettings.findUnique = real.settingsFindUnique
        prisma.sessionSettings.upsert = real.settingsUpsert
        prisma.message.findFirst = real.messageFindFirst
        prisma.message.create = real.messageCreate
    })

    const pullRequestCalls = () => fetched.filter((url) => url.includes('/pulls'))

    it('commits the work as wip and pushes the task branch, with no pull request', async () => {
        const result = await handleAutonomousTaskBranchAndPr({
            sessionId: SESSION,
            sandbox,
            publish,
            backupOnly: true,
        })

        const commit = commands.find((command) => command.includes('git commit'))
        expect(commit).toContain('wip: add a health route')
        expect(commit).not.toContain('feat:')
        expect(commands.some((command) => command.startsWith('git push origin '))).toBe(true)
        // the user asked for a pull request, but this run did not end well: none is opened
        expect(pullRequestCalls()).toEqual([])
        expect(result?.state).toBe('branch')
        // "Create pull request" can open the pushed branch later
        expect(configWrites.some((config) => typeof config?.pushedBranch === 'string')).toBe(true)
    })

    it('a run that ends well still commits as feat and opens the pull request it was asked for', async () => {
        await handleAutonomousTaskBranchAndPr({ sessionId: SESSION, sandbox, publish })

        expect(commands.find((command) => command.includes('git commit'))).toContain(
            'feat: add a health route'
        )
        expect(pullRequestCalls().length).toBeGreaterThan(0)
    })

    it('a backup push that fails shows no error card and leaves the work in the sandbox', async () => {
        pushExitCode = 1

        const result = await handleAutonomousTaskBranchAndPr({
            sessionId: SESSION,
            sandbox,
            publish,
            backupOnly: true,
        })

        expect(result).toBeNull()
        expect(events).toEqual([])
        expect(configWrites).toEqual([])
        // the same failure at the end of a good run is shown (review E2)
        commands = []
        await handleAutonomousTaskBranchAndPr({ sessionId: SESSION, sandbox, publish })
        expect(events.some((event) => event.code === 'GIT_PUSH_FAILED')).toBe(true)
    })

    it('a backup with nothing to save runs no commit and opens no pull request', async () => {
        statusOutput = ''

        const result = await handleAutonomousTaskBranchAndPr({
            sessionId: SESSION,
            sandbox,
            publish,
            backupOnly: true,
        })

        expect(result).toBeNull()
        expect(commands.some((command) => command.includes('git commit'))).toBe(false)
        expect(pullRequestCalls()).toEqual([])
    })

    it('a session with no repository keeps the commit in the sandbox and pushes nothing', async () => {
        useSession({ githubRepoOwner: null, githubRepoName: null })

        const result = await handleAutonomousTaskBranchAndPr({
            sessionId: SESSION,
            sandbox,
            publish,
            backupOnly: true,
        })

        expect(result).toBeNull()
        expect(commands.some((command) => command.includes('git commit'))).toBe(true)
        expect(commands.some((command) => command.startsWith('git push'))).toBe(false)
        expect(events).toEqual([])
    })

    describe('backUpRunWork', () => {
        it('says true when the branch was pushed', async () => {
            expect(await backUpRunWork({ sessionId: SESSION, sandbox })).toBe(true)
        })

        it('leaves a session of the GitHub App alone', async () => {
            let pushed = false
            const done = await backUpRunWork({
                sessionId: SESSION,
                sandbox,
                isGithubRunSession: async () => true,
                push: async () => {
                    pushed = true
                    return null
                },
            })

            expect(done).toBe(false)
            expect(pushed).toBe(false)
        })

        it('never throws, and does nothing without a sandbox', async () => {
            expect(await backUpRunWork({ sessionId: SESSION, sandbox: null })).toBe(false)
            expect(
                await backUpRunWork({
                    sessionId: SESSION,
                    sandbox,
                    isGithubRunSession: async () => false,
                    push: async () => {
                        throw new Error('sandbox is gone')
                    },
                })
            ).toBe(false)
        })
    })

    describe('at the end of a run', () => {
        const run = async (events: Array<Record<string, unknown>>) => {
            const stream = (async function* () {
                for (const event of events) yield { data: JSON.stringify(event) }
            })()
            await processGrpcStream(SESSION, stream, sandbox)
        }

        it('a stopped run backs up its work and opens no pull request', async () => {
            await run([
                { type: 'AgentStart' },
                { type: 'StreamChunk', content: 'I will add the route.' },
                { type: 'AgentInterrupt' },
                { type: 'AgentEnd', stopped: true, reason: 'user' },
            ])

            expect(commands.find((command) => command.includes('git commit'))).toContain('wip:')
            expect(commands.filter((command) => command.startsWith('git push'))).toHaveLength(1)
            expect(pullRequestCalls()).toEqual([])
        })

        it('a run that failed backs up its work and opens no pull request', async () => {
            await run([
                { type: 'AgentStart' },
                { type: 'StreamChunk', content: 'I will add the route.' },
                { type: 'AgentError', error: 'The model did not answer' },
                { type: 'AgentEnd' },
            ])

            expect(commands.find((command) => command.includes('git commit'))).toContain('wip:')
            expect(commands.filter((command) => command.startsWith('git push'))).toHaveLength(1)
            expect(pullRequestCalls()).toEqual([])
        })

        it('ST1-B: a run at its step limit backs up its work, opens no pull request and saves the line', async () => {
            const saved: any[] = []
            prisma.message.create = (async (args: any) => {
                saved.push(args.data)
                return {}
            }) as any
            await run([
                { type: 'AgentStart' },
                { type: 'StreamChunk', content: 'Clicked the button.' },
                { type: 'TurnEnd' },
                { type: 'TurnLimitReached', limit: 400 },
                { type: 'AgentEnd' },
            ])

            expect(commands.find((command) => command.includes('git commit'))).toContain('wip:')
            expect(pullRequestCalls()).toEqual([])
            expect(saved.flatMap((row) => row.blocks ?? [])).toContainEqual({
                type: 'step_limit',
                limit: 400,
            })
        })

        it('ST6-B: a parked question keeps its card open and opens no pull request', async () => {
            const saved: any[] = []
            prisma.message.create = (async (args: any) => {
                saved.push(args.data)
                return {}
            }) as any
            await run([
                { type: 'AgentStart' },
                {
                    type: 'ToolCallStart',
                    toolCall: { id: 'q1', name: 'ask_question', input: { questions: [] } },
                },
                {
                    type: 'ToolCallResult',
                    result: { toolCallId: 'q1', result: 'No answer yet.' },
                },
                { type: 'QuestionParked', questionId: 'q1' },
                { type: 'TurnEnd' },
                { type: 'AgentEnd' },
            ])

            const block = saved
                .flatMap((row) => row.blocks ?? [])
                .find((b) => b.toolCallId === 'q1')
            expect(block).toMatchObject({ parked: true, output: 'No answer yet.' })
            expect(pullRequestCalls()).toEqual([])
        })

        it('ST5-B: a run handed to another worker queues the run that goes on and touches no git', async () => {
            let queued = 0
            const stream = (async function* () {
                yield { data: JSON.stringify({ type: 'AgentStart' }) }
                yield { data: JSON.stringify({ type: 'AgentInterrupt' }) }
                yield { data: JSON.stringify({ type: 'AgentEnd' }) }
            })()
            await processGrpcStream(SESSION, stream, sandbox, {
                handOff: {
                    requested: () => true,
                    queueContinue: async () => {
                        queued++
                    },
                },
            })

            expect(queued).toBe(1)
            expect(commands.filter((command) => command.startsWith('git '))).toEqual([])
            expect(pullRequestCalls()).toEqual([])
        })

        it('a run that ends well commits as feat, once', async () => {
            await run([
                { type: 'AgentStart' },
                { type: 'StreamChunk', content: 'Done.' },
                { type: 'TurnEnd' },
                { type: 'AgentEnd' },
            ])

            const commits = commands.filter((command) => command.includes('git commit'))
            expect(commits).toHaveLength(1)
            expect(commits[0]).toContain('feat:')
        })
    })
})
