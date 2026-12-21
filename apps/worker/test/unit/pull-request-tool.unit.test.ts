import { prisma } from '@december/database'
import { NO_REPO_PR_RESULT, pullRequestNoticeOf } from '@december/shared'
import { afterEach, describe, expect, it, mock } from 'bun:test'

import {
    createOpenPullRequestTool,
    loadOpenPullRequestTool,
    mergeSessionConfig,
    OPEN_PULL_REQUEST_TOOL_NAME,
} from '../../src/pull-request-tool'

import type { PullRequestToolSession, PullRequestToolStore } from '../../src/pull-request-tool'

/** a store in memory: the session row and the asks the tool saved */
const fakeStore = (session: Partial<PullRequestToolSession> | null, canPush = true) => {
    const asked: string[] = []
    const store: PullRequestToolStore = {
        findSession: async () =>
            session
                ? {
                      prNumber: null,
                      prUrl: null,
                      prState: null,
                      hasRepository: true,
                      gitProvider: 'GITHUB' as const,
                      config: { planFirst: false, effort: 'fast', openPullRequest: false },
                      ...session,
                  }
                : null,
        askForPullRequest: async (sessionId) => {
            asked.push(sessionId)
        },
        canPush: async () => canPush,
    }
    return { store, asked }
}

const run = (store: PullRequestToolStore, input: Record<string, unknown>) =>
    createOpenPullRequestTool({ sessionId: 'sess-tool', store }).execute(input as any, {} as any)

// the open_pull_request tool: December opens a pull request only when the user asks
describe('open_pull_request tool', () => {
    const original = {
        findSession: prisma.session.findUnique,
        findSettings: prisma.sessionSettings.findUnique,
        upsertSettings: prisma.sessionSettings.upsert,
    }

    afterEach(() => {
        prisma.session.findUnique = original.findSession
        prisma.sessionSettings.findUnique = original.findSettings
        prisma.sessionSettings.upsert = original.upsertSettings
    })

    it('saves the ask on the session and says the pull request opens when the run ends', async () => {
        const { store, asked } = fakeStore({})
        const result = await run(store, { user_request: 'open a PR when you are done' })
        expect(asked).toEqual(['sess-tool'])
        expect(result).toBe(
            'December opens the pull request when this run ends. When the branch has no changes, no pull request is opened.'
        )
    })

    it('says so when the session already has an open pull request', async () => {
        const { store } = fakeStore({
            prNumber: 31,
            prUrl: 'https://github.com/acme/shop/pull/31',
            prState: 'open',
            config: { openPullRequest: true },
        })
        const result = await run(store, { user_request: 'now open a PR' })
        expect(result).toBe(
            'This session already has pull request #31 (https://github.com/acme/shop/pull/31). December pushes the new changes to it when this run ends.'
        )
    })

    it('does not save the ask again when the session already has it', async () => {
        const { store, asked } = fakeStore({ config: { openPullRequest: true } })
        await run(store, { user_request: 'make a pull request' })
        expect(asked).toEqual([])
    })

    it('a merged pull request does not count: a new one opens', async () => {
        const { store, asked } = fakeStore({ prNumber: 4, prState: 'merged' })
        const result = await run(store, { user_request: 'open another PR' })
        expect(asked).toEqual(['sess-tool'])
        expect(result).toStartWith('December opens the pull request when this run ends.')
    })

    it('refuses with no words of the user, and saves nothing', async () => {
        const { store, asked } = fakeStore({})
        expect(await run(store, {})).toStartWith('Error: quote the words of the user')
        expect(await run(store, { user_request: '   ' })).toStartWith('Error:')
        expect(asked).toEqual([])
    })

    it('a session with no repository gets the no-repo words the chat shows as a card', async () => {
        const { store, asked } = fakeStore({ hasRepository: false })
        const result = await run(store, { user_request: 'open a PR' })
        expect(result).toBe(NO_REPO_PR_RESULT)
        expect(pullRequestNoticeOf(OPEN_PULL_REQUEST_TOOL_NAME, result)).toEqual({
            kind: 'no_repo',
        })
        expect(asked).toEqual([])
    })

    it('with no access to push, saves the ask and gives the Connect card words (G1-A)', async () => {
        const { store, asked } = fakeStore({}, false)
        const result = await run(store, { user_request: 'open a PR' })
        expect(asked).toEqual(['sess-tool'])
        expect(pullRequestNoticeOf(OPEN_PULL_REQUEST_TOOL_NAME, result)).toEqual({
            kind: 'no_access',
            host: 'GitHub',
        })

        const gitlab = fakeStore({ gitProvider: 'GITLAB' }, false)
        const gitlabResult = await run(gitlab.store, { user_request: 'open an MR' })
        expect(pullRequestNoticeOf(OPEN_PULL_REQUEST_TOOL_NAME, gitlabResult)).toEqual({
            kind: 'no_access',
            host: 'GitLab',
        })
    })

    it('says so when the session is gone', async () => {
        const { store } = fakeStore(null)
        expect(await run(store, { user_request: 'open a PR' })).toBe(
            'Error: December could not find this session.'
        )
    })

    it('a run of the GitHub App does not get the tool; other sessions do', async () => {
        prisma.session.findUnique = mock(async () => ({
            githubRun: {
                mode: 'issue',
                installationId: '1',
                repoFullName: 'acme/shop',
                number: 3,
            },
        })) as any
        expect(await loadOpenPullRequestTool('sess-github')).toBeNull()

        prisma.session.findUnique = mock(async () => ({ githubRun: null })) as any
        const tool = await loadOpenPullRequestTool('sess-web')
        expect(tool?.name).toBe(OPEN_PULL_REQUEST_TOOL_NAME)
        expect(await loadOpenPullRequestTool(undefined)).toBeNull()
    })

    it('the merge keeps the other saved keys of the run config', async () => {
        let written: unknown = null
        prisma.sessionSettings.findUnique = mock(async () => ({
            config: { planFirst: true, effort: 'deep', model: 'gemini-2.5-pro' },
        })) as any
        prisma.sessionSettings.upsert = mock(async (args: any) => {
            written = args.update.config
            return {}
        }) as any

        await mergeSessionConfig('sess-tool', { openPullRequest: true })

        expect(written).toEqual({
            planFirst: true,
            effort: 'deep',
            model: 'gemini-2.5-pro',
            openPullRequest: true,
        })
    })
})
