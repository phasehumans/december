import { prisma } from '@december/database'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { handleAutonomousTaskBranchAndPr } from '../../src/listener'
import { gitAccessLost, isAccessFailure } from '../../src/pr-opening'
import { retrySessionPush } from '../../src/push-retry'
import { givenUserAppToken, resetUserAppToken } from '../support/user-app-token'

/**
 * R6 and S8 of the repo and git review: a repo December cannot push to is said in the chat
 * with a card (Reconnect GitHub, Retry push), never left as a quiet "local" branch, and a
 * session with no repo says why nothing was pushed.
 */

const sessionId = 'sess-access-1'
const userId = 'user-access-1'

describe('gitAccessLost and isAccessFailure', () => {
    it('words the card for a lost token and for no token', () => {
        expect(
            gitAccessLost({ repoPath: 'acme/web', branch: 'december/x', hadToken: true })
        ).toEqual({
            type: 'AgentError',
            code: 'GIT_ACCESS_LOST',
            error: 'December lost access to acme/web. Your work is saved on december/x in this computer.',
            message:
                'December lost access to acme/web. Your work is saved on december/x in this computer.',
        })
        expect(
            gitAccessLost({ repoPath: 'acme/web', branch: 'december/x', hadToken: false }).error
        ).toBe(
            "December can't push to acme/web. Your work is saved on december/x in this computer."
        )
    })

    it('tells a refused push from other push failures', () => {
        expect(isAccessFailure('remote: Permission to acme/web.git denied to december[bot].')).toBe(
            true
        )
        expect(
            isAccessFailure("fatal: unable to access '...': The requested URL returned error: 403")
        ).toBe(true)
        expect(isAccessFailure('remote: Repository not found.')).toBe(true)
        expect(isAccessFailure('! [rejected] x -> x (non-fast-forward)')).toBe(false)
    })
})

describe('the end-of-run push when December cannot reach the repo', () => {
    const original = {
        fetch: globalThis.fetch,
        findSession: prisma.session.findUnique,
        findUser: prisma.user.findUnique,
        updateSession: prisma.session.update,
        findPrSettings: prisma.pullRequestSettings.findUnique,
        findSettings: prisma.sessionSettings.findUnique,
        upsertSettings: prisma.sessionSettings.upsert,
    }

    const setup = (data: { session?: Record<string, unknown>; pushError?: string } = {}) => {
        const { session = {}, pushError } = data
        const executed: string[] = []
        prisma.session.findUnique = mock(async () => ({
            id: sessionId,
            userId,
            title: 'Add search',
            githubRepoOwner: 'acme',
            githubRepoName: 'web',
            branch: 'main',
            prBranch: 'december/sess-access-1',
            settings: { config: {} },
            ...session,
        })) as any
        const sandbox = {
            commands: {
                run: mock(async (cmd: string) => {
                    executed.push(cmd)
                    if (cmd.includes('git status --porcelain')) {
                        return { stdout: ' M src/search.ts', exitCode: 0 }
                    }
                    if (pushError && cmd.startsWith('git push origin ')) {
                        throw Object.assign(new Error('exit status 128'), { stderr: pushError })
                    }
                    return { stdout: '', exitCode: 0 }
                }),
            },
        }
        const events: Array<Record<string, unknown>> = []
        const publish = async (_id: string, event: Record<string, unknown>) => {
            events.push(event)
        }
        return { sandbox, executed, events, publish }
    }

    beforeEach(() => {
        prisma.pullRequestSettings.findUnique = mock(async () => null) as any
        prisma.sessionSettings.findUnique = mock(async () => null) as any
        prisma.sessionSettings.upsert = mock(async () => ({})) as any
        prisma.user.findUnique = mock(async () => ({ id: userId })) as any
        prisma.session.update = mock(async () => ({})) as any
        // no GitHub App install answers: the app token is null
        globalThis.fetch = mock(async () => new Response('{}', { status: 404 })) as any
    })

    afterEach(() => {
        resetUserAppToken()
        globalThis.fetch = original.fetch
        prisma.session.findUnique = original.findSession
        prisma.user.findUnique = original.findUser
        prisma.session.update = original.updateSession
        prisma.pullRequestSettings.findUnique = original.findPrSettings
        prisma.sessionSettings.findUnique = original.findSettings
        prisma.sessionSettings.upsert = original.upsertSettings
    })

    it('says so when the session has a repo but no token, and keeps the commit', async () => {
        const { sandbox, executed, events, publish } = setup()

        const result = await handleAutonomousTaskBranchAndPr({ sessionId, sandbox, publish })

        expect(result?.state).toBe('local')
        expect(result?.reason).toBe('no_access')
        expect(events.map((e) => e.code)).toEqual(['GIT_ACCESS_LOST'])
        expect(String(events[0].error)).toStartWith("December can't push to acme/web.")
        expect(executed.some((c) => c.startsWith('git push'))).toBe(false)
        expect(executed.some((c) => c.includes('git commit'))).toBe(true)
    })

    it('marks a session with no repo as no_repo, with no card', async () => {
        const { sandbox, events, publish } = setup({
            session: { githubRepoOwner: null, githubRepoName: null },
        })

        const result = await handleAutonomousTaskBranchAndPr({ sessionId, sandbox, publish })

        expect(result?.state).toBe('local')
        expect(result?.reason).toBe('no_repo')
        expect(events).toEqual([])
    })

    it('shows the lost access card when the host refuses the push', async () => {
        givenUserAppToken('ghs_user')
        const { sandbox, events, publish } = setup({
            pushError:
                'remote: Permission to acme/web.git denied to someone.\nfatal: unable to access: The requested URL returned error: 403',
        })

        const result = await handleAutonomousTaskBranchAndPr({ sessionId, sandbox, publish })

        expect(result).toBeNull()
        expect(events.map((e) => e.code)).toEqual(['GIT_ACCESS_LOST'])
        expect(String(events[0].error)).toStartWith('December lost access to acme/web.')
    })

    it('keeps the general push card for other push failures', async () => {
        givenUserAppToken('ghs_user')
        const { sandbox, events, publish } = setup({
            pushError: '! [rejected] december/sess-access-1 (non-fast-forward)',
        })

        await handleAutonomousTaskBranchAndPr({ sessionId, sandbox, publish })

        expect(events.map((e) => e.code)).toEqual(['GIT_PUSH_FAILED'])
    })

    it('stays quiet on a backup', async () => {
        const { sandbox, events, publish } = setup()

        const result = await handleAutonomousTaskBranchAndPr({
            sessionId,
            sandbox,
            publish,
            backupOnly: true,
        })

        expect(result).toBeNull()
        expect(events).toEqual([])
    })
})

describe('retrySessionPush', () => {
    it('pushes again from the session sandbox', async () => {
        const opened: string[] = []
        const result = await retrySessionPush({
            sessionId,
            readSession: async () => ({ vmId: 'sbx-1', prBranch: 'december/x' }),
            openSandbox: async ({ sandboxId }) => {
                opened.push(sandboxId)
                return { commands: { run: async () => ({ exitCode: 0 }) } }
            },
            push: async () => ({
                title: 't',
                state: 'branch',
                headRef: 'december/x',
                baseRef: 'main',
                diffSummary: { changedFiles: 1 },
            }),
            publish: async () => {},
        })
        expect(opened).toEqual(['sbx-1'])
        expect(result.status).toBe('branch')
    })

    it('says the computer is gone when there is no sandbox', async () => {
        const events: Array<Record<string, unknown>> = []
        const result = await retrySessionPush({
            sessionId,
            readSession: async () => ({ vmId: 'sbx-gone', prBranch: 'december/x' }),
            openSandbox: async () => null,
            push: async () => {
                throw new Error('must not push')
            },
            publish: async (_id, event) => {
                events.push(event)
            },
        })
        expect(result.status).toBe('NO_SANDBOX')
        expect(events[0].code).toBe('GIT_PUSH_FAILED')
        expect(events[0].error).toBe(
            'Could not push december/x. The computer of this session is gone.'
        )
    })
})
