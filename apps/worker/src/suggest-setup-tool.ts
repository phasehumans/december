/**
 * The suggest_setup tool of a cloud run (#692): on the first run of a repository the agent
 * suggests its install, test, lint, type check and dev server commands. The tool saves
 * nothing and does not wait. The chat shows the commands on a card, and the server saves
 * them only when the user selects Save (repositorysetup module).
 */
import { prisma } from '@december/database'
import { isGithubRun } from '@december/shared'
import {
    readSuggestedSetup,
    SETUP_SUGGESTED_RESULT,
    SUGGEST_SETUP_TOOL_NAME,
} from '@december/shared/repository-setup'
import { toSessionRepoFullName, toStoredRepo } from '@december/shared/secret-scope'

import type { Tool } from '@december/shared'

export const SUGGEST_SETUP_PROMPT_LINE =
    'December has no setup commands for this repository yet. When the work of the user is done, and before your last message, call suggest_setup one time in this session with the commands of this project. Take them from package.json, the lockfile, the makefile and the CI file, and prefer commands you ran with success. Do not run extra commands only for this. Do not call it when the repository has no such commands.'

const command = (description: string) => ({ type: 'string', description })

const SUGGEST_SETUP_SCHEMA = {
    type: 'object',
    properties: {
        commands: {
            type: 'array',
            items: { type: 'string' },
            description:
                'The commands that get a new computer ready after the clone, in order, for example "bun install". One line each, run in /workspace. No dev server.',
        },
        testCommand: command('Runs the tests.'),
        lintCommand: command('Runs the linter.'),
        typecheckCommand: command('Runs the type check.'),
        devCommand: command('Starts the dev server.'),
    },
    required: ['commands'],
}

/** true when the user saved a setup or answered a suggestion for the repository */
type IsAnswered = () => Promise<boolean>

export const createSuggestSetupTool = (data: { isAnswered: IsAnswered }): Tool<unknown> => {
    const { isAnswered } = data
    let suggested = false
    return {
        name: SUGGEST_SETUP_TOOL_NAME,
        description:
            'Suggest the setup, test, lint, type check and dev server commands of this repository to the user. ' +
            'The user sees them on a card and decides if December saves them for later sessions. Never put a secret value in a command.',
        inputSchema: SUGGEST_SETUP_SCHEMA,
        executionMode: 'sequential',
        execute: async (input) => {
            const read = readSuggestedSetup(input)
            if ('error' in read) return `Error: ${read.error}`
            if (suggested) return 'You already suggested the commands. Do not suggest them again.'
            if (await isAnswered()) {
                return 'The user already decided about the commands of this repository. Do not suggest them again.'
            }
            suggested = true
            return SETUP_SUGGESTED_RESULT
        },
    }
}

/**
 * The tool for a session, or null: a session with no repository, a run of the GitHub App
 * (nobody sees the card), or a repository whose user decided before this session began. A
 * decision made during the session keeps the tool, so the prompt stays the same for the
 * provider's cache; the tool itself then refuses.
 */
export const loadSuggestSetupTool = async (
    sessionId: string | undefined
): Promise<Tool<unknown> | null> => {
    if (!sessionId) return null
    try {
        const session = await prisma.session.findUnique({
            where: { id: sessionId },
            select: {
                userId: true,
                createdAt: true,
                githubRun: true,
                gitProvider: true,
                githubRepoOwner: true,
                githubRepoName: true,
                repoUrl: true,
                githubRepoUrl: true,
            },
        })
        const repo = toSessionRepoFullName(session)
        if (!session?.userId || !repo || isGithubRun(session.githubRun)) return null
        const answeredAt = async () => {
            const row = await prisma.repositorySetup.findUnique({
                where: {
                    userId_gitProvider_repoFullName: {
                        userId: session.userId,
                        gitProvider: session.gitProvider ?? 'GITHUB',
                        repoFullName: toStoredRepo(repo),
                    },
                },
                select: { suggestionAnsweredAt: true },
            })
            return row?.suggestionAnsweredAt ?? null
        }
        const answered = await answeredAt()
        if (answered && answered <= session.createdAt) return null
        return createSuggestSetupTool({ isAnswered: async () => Boolean(await answeredAt()) })
    } catch (error) {
        // the run goes on without the suggestion; a later session offers it
        console.warn('[REPO SETUP] could not load the suggestion:', (error as Error)?.message)
        return null
    }
}
