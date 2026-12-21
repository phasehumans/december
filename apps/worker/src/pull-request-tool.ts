/**
 * The open_pull_request tool of a cloud run. December pushes the work of each run to the
 * session branch, and opens a pull request only when the user asks for one. The agent calls
 * this tool then: it saves `openPullRequest: true` on the session, so the end of this run
 * (and of later runs) opens or updates the pull request. The tool runs in the worker, never
 * in the sandbox, and the CLI does not have it (a local user runs git).
 */
import { prisma } from '@december/database'
import {
    isGithubRun,
    NO_REPO_PR_RESULT,
    noAccessPrResult,
    readSessionRunConfig,
} from '@december/shared'

import { resolveGitToken } from './git-remote'

import type { Prisma } from '@december/database'
import type { Tool } from '@december/shared'
import type { GitProviderName } from '@december/shared/git'

export const OPEN_PULL_REQUEST_TOOL_NAME = 'open_pull_request'

export interface PullRequestToolSession {
    prNumber: number | null
    prUrl: string | null
    prState: string | null
    hasRepository: boolean
    /** the git host of the repository (the github* columns hold a repo on any host) */
    gitProvider: GitProviderName
    config: unknown
}

export interface PullRequestToolStore {
    findSession: (sessionId: string) => Promise<PullRequestToolSession | null>
    /** saves `openPullRequest: true` in the run config, keeping the other saved keys */
    askForPullRequest: (sessionId: string) => Promise<void>
    /** G1-A: December can push to the session's repository now (a token for it) */
    canPush: (sessionId: string) => Promise<boolean>
}

/**
 * Merges keys into the saved run config of a session (`SessionSettings.config`), keeping
 * the other keys. The config is read again just before the write, so a value saved during
 * the run is kept.
 */
export const mergeSessionConfig = async (
    sessionId: string,
    patch: Record<string, string | boolean>
): Promise<void> => {
    const row = await prisma.sessionSettings.findUnique({
        where: { sessionId },
        select: { config: true },
    })
    const saved =
        row?.config && typeof row.config === 'object' && !Array.isArray(row.config)
            ? (row.config as Record<string, unknown>)
            : {}
    const config = { ...saved, ...patch } as Prisma.InputJsonObject
    await prisma.sessionSettings.upsert({
        where: { sessionId },
        create: { sessionId, config },
        update: { config },
    })
}

const prismaPullRequestToolStore: PullRequestToolStore = {
    findSession: async (sessionId) => {
        const row = await prisma.session.findUnique({
            where: { id: sessionId },
            select: {
                prNumber: true,
                prUrl: true,
                prState: true,
                githubRepoOwner: true,
                githubRepoName: true,
                gitProvider: true,
                settings: { select: { config: true } },
            },
        })
        if (!row) return null
        return {
            prNumber: row.prNumber,
            prUrl: row.prUrl,
            prState: row.prState,
            hasRepository: Boolean(row.githubRepoOwner && row.githubRepoName),
            gitProvider: row.gitProvider ?? 'GITHUB',
            config: row.settings?.config ?? null,
        }
    },
    askForPullRequest: (sessionId) => mergeSessionConfig(sessionId, { openPullRequest: true }),
    canPush: async (sessionId) => {
        const row = await prisma.session.findUnique({
            where: { id: sessionId },
            select: {
                userId: true,
                gitProvider: true,
                githubRepoOwner: true,
                githubRepoName: true,
            },
        })
        if (!row?.githubRepoOwner || !row.githubRepoName) return false
        const token = await resolveGitToken({
            userId: row.userId,
            provider: row.gitProvider ?? 'GITHUB',
            repoPath: `${row.githubRepoOwner}/${row.githubRepoName}`,
        })
        return Boolean(token)
    },
}

const OPEN_PULL_REQUEST_SCHEMA = {
    type: 'object',
    properties: {
        user_request: {
            type: 'string',
            description:
                'The words of the user that ask for a pull request or merge request, quoted.',
        },
    },
    required: ['user_request'],
}

type OpenPullRequestInput = { user_request?: string }

/** a pull request that is still open (or a draft): new pushes update it */
const isLivePullRequest = (state: string | null) => state !== 'merged' && state !== 'closed'

export const createOpenPullRequestTool = (data: {
    sessionId: string
    store?: PullRequestToolStore
}): Tool<OpenPullRequestInput> => {
    const { sessionId, store = prismaPullRequestToolStore } = data

    return {
        name: OPEN_PULL_REQUEST_TOOL_NAME,
        description:
            'Ask December to open a pull request (a merge request on GitLab) for the work of this session. ' +
            'Call it only when the user asks for a pull request, PR or merge request, at the start or later in the session. ' +
            'Never call it on your own. December pushes the branch and opens the pull request when this run ends: do not run git push or open a pull request yourself.',
        inputSchema: OPEN_PULL_REQUEST_SCHEMA,
        executionMode: 'sequential',
        execute: async (input) => {
            if (!input?.user_request?.trim()) {
                return 'Error: quote the words of the user that ask for a pull request in "user_request". Do not open a pull request the user did not ask for.'
            }
            const session = await store.findSession(sessionId)
            if (!session) return 'Error: December could not find this session.'
            // G2-C: the chat shows a "This session has no repo" card for these words
            if (!session.hasRepository) return NO_REPO_PR_RESULT

            if (!readSessionRunConfig(session.config).openPullRequest) {
                await store.askForPullRequest(sessionId)
            }

            // G1-A: no access to push: the chat shows a Connect card for these words. The ask
            // is saved first, so the pull request opens once the user connects
            const canPush = await store.canPush(sessionId).catch(() => true)
            if (!canPush) {
                return noAccessPrResult(session.gitProvider === 'GITLAB' ? 'GitLab' : 'GitHub')
            }

            if (session.prNumber && isLivePullRequest(session.prState)) {
                const link = session.prUrl ? ` (${session.prUrl})` : ''
                return `This session already has pull request #${session.prNumber}${link}. December pushes the new changes to it when this run ends.`
            }
            return 'December opens the pull request when this run ends. When the branch has no changes, no pull request is opened.'
        },
    }
}

/**
 * The tool for the run of a session, or null for a run the GitHub App started: that run
 * opens its pull request (or answers on GitHub) on its own (github-run.ts).
 */
export const loadOpenPullRequestTool = async (
    sessionId: string | undefined
): Promise<Tool<OpenPullRequestInput> | null> => {
    if (!sessionId) return null
    // a database error gives the tool: it reads the session again when it is called
    const row = await prisma.session
        .findUnique({ where: { id: sessionId }, select: { githubRun: true } })
        .catch(() => null)
    if (isGithubRun(row?.githubRun)) return null
    return createOpenPullRequestTool({ sessionId })
}
