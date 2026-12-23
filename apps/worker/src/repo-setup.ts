import { createHash } from 'node:crypto'

import { prisma } from '@december/database'

import { SETUP_SCRIPT } from './repo-clone'
import { runKillableCommand } from './run-stop'

import type { GitProviderName } from '@december/shared/git'

/**
 * How a computer gets a repository ready (#661): the commands the user saved for it in
 * Settings > Repositories, or the `.december/setup.sh` of the repository (#692), or the
 * install its lockfile asks for: the first of them that is there. They run after the clone
 * and before the agent starts. A failed command never ends the run: the agent is told.
 */

const WORKSPACE = '/workspace'
/** all the commands of one setup together */
export const SETUP_TIMEOUT_MS = 10 * 60_000
const OUTPUT_TAIL_CHARS = 1500
// a new number here retires every kept snapshot, for example after a rebuild of the template
const SNAPSHOT_REVISION = 2

export interface RepoRef {
    userId: string
    gitProvider: GitProviderName
    /** owner/name */
    repoPath: string
}

export interface RepoSetup {
    commands: string[]
    testCommand: string | null
    lintCommand: string | null
    typecheckCommand: string | null
    devCommand: string | null
    snapshotId: string | null
    snapshotKey: string | null
    snapshotAt: Date | null
}

type SetupSandbox = {
    commands: { run: (cmd: string, opts?: any) => Promise<any> }
}

export const repoSetupWhere = (ref: RepoRef) => ({
    userId_gitProvider_repoFullName: {
        userId: ref.userId,
        gitProvider: ref.gitProvider,
        repoFullName: ref.repoPath.toLowerCase(),
    },
})

/** the saved setup, or null when there is none or the database does not answer */
export const loadRepoSetup = async (ref: RepoRef): Promise<RepoSetup | null> => {
    try {
        return await prisma.repositorySetup.findUnique({
            where: repoSetupWhere(ref),
            select: {
                commands: true,
                testCommand: true,
                lintCommand: true,
                typecheckCommand: true,
                devCommand: true,
                snapshotId: true,
                snapshotKey: true,
                snapshotAt: true,
            },
        })
    } catch (error) {
        console.warn('[REPO SETUP] could not read the setup:', (error as Error)?.message)
        return null
    }
}

/** what a snapshot was made from: another template or other commands need a new one */
export const setupKey = (data: { template: string; commands: string[] }): string =>
    createHash('sha256')
        .update(JSON.stringify([SNAPSHOT_REVISION, data.template, data.commands]))
        .digest('hex')
        .slice(0, 32)

/** prints how to run the repo's setup script, or the install of its lockfile, or nothing */
export const DETECT_INSTALL_COMMAND = [
    `if [ -s ${SETUP_SCRIPT} ]; then echo "bash ${SETUP_SCRIPT}"`,
    'elif [ -f bun.lock ] || [ -f bun.lockb ]; then echo "bun install --frozen-lockfile"',
    'elif [ -f pnpm-lock.yaml ]; then echo "pnpm install --frozen-lockfile"',
    'elif [ -f yarn.lock ]; then echo "yarn install --frozen-lockfile"',
    'elif [ -f package-lock.json ]; then echo "npm ci"',
    'elif [ -f uv.lock ]; then echo "uv sync --frozen"',
    'fi',
].join('\n')

/** the saved commands, or the setup script, or the install of the lockfile, or none */
export const installCommandsFor = async (data: {
    sandbox: SetupSandbox
    saved: string[]
}): Promise<string[]> => {
    const { sandbox, saved } = data
    if (saved.length > 0) return saved
    try {
        const result = await sandbox.commands.run(DETECT_INSTALL_COMMAND, { cwd: WORKSPACE })
        const command = String(result?.stdout ?? '').trim()
        return command ? [command] : []
    } catch (error) {
        console.warn('[REPO SETUP] could not look for a setup:', (error as Error)?.message)
        return []
    }
}

export interface SetupResult {
    ok: boolean
    /** the command that failed and the end of its output */
    failed?: { command: string; output: string }
}

/** runs the commands in order and stops at the first that fails. never throws */
export const runSetupCommands = async (data: {
    sandbox: SetupSandbox
    commands: string[]
    envs?: Record<string, string>
    signal?: AbortSignal
    timeoutMs?: number
    now?: () => number
}): Promise<SetupResult> => {
    const { sandbox, commands, envs, signal, timeoutMs = SETUP_TIMEOUT_MS, now = Date.now } = data
    const end = now() + timeoutMs
    for (const command of commands) {
        const left = end - now()
        if (signal?.aborted) return { ok: false, failed: { command, output: 'stopped' } }
        if (left <= 0) return { ok: false, failed: { command, output: 'no time left to run it' } }
        try {
            const options = { cwd: WORKSPACE, timeoutMs: left, ...(envs ? { envs } : {}) }
            const result = await runKillableCommand({
                start: () => sandbox.commands.run(command, { ...options, background: true }),
                signal: signal ?? new AbortController().signal,
                timeoutMs: left,
            })
            if (result?.exitCode) throw result
        } catch (error: any) {
            const text = [error?.stdout, error?.stderr].filter(Boolean).join('\n').trim()
            return {
                ok: false,
                failed: {
                    command,
                    output: (text || error?.message || 'it failed').slice(-OUTPUT_TAIL_CHARS),
                },
            }
        }
    }
    return { ok: true }
}

/** the words for the agent after a setup that failed */
export const setupFailedNote = (failed: { command: string; output: string }): string =>
    `The setup command \`${failed.command}\` failed before you started, so packages may be missing. The end of its output:\n${failed.output}`

/** the saved commands as the environment block of the prompt shows them */
export const projectCommandsOf = (setup: RepoSetup | null): Record<string, string> | undefined => {
    if (!setup) return undefined
    const found: Record<string, string> = {}
    if (setup.commands.length > 0) found.setup = setup.commands.join(' && ')
    if (setup.testCommand) found.test = setup.testCommand
    if (setup.lintCommand) found.lint = setup.lintCommand
    if (setup.typecheckCommand) found['type check'] = setup.typecheckCommand
    if (setup.devCommand) found['dev server'] = setup.devCommand
    return Object.keys(found).length > 0 ? found : undefined
}
