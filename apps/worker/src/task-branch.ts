import { prisma } from '@december/database'
import { workspaceExcludeCommand } from '@december/shared'

import { markSessionStartCommand } from './git-diff'
import { shellQuote as sh } from './shell-quote'

/**
 * The task branch of a session in a new sandbox. A session keeps one branch for its whole
 * life (Session.prBranch) and each run pushes its work there. A sandbox that replaces an
 * older one (the old one was stopped, or E2B no longer has it) must start from that
 * branch: a fresh branch from the base hides the pushed work, and the next push is
 * rejected because the branch is behind the git host.
 */

type SandboxLike = {
    commands?: {
        run: (
            cmd: string,
            opts?: { cwd?: string; timeoutMs?: number; envs?: Record<string, string> }
        ) => Promise<{ exitCode?: number; stdout?: string; stderr?: string }>
    }
}

/**
 * restored: the git host had the branch and the sandbox is on it.
 * absent: the git host does not have the branch (nothing was pushed yet).
 * failed: the git host could not be read, or the checkout failed.
 */
export type TaskBranchRestore = 'restored' | 'absent' | 'failed'

const WORKSPACE = '/workspace'
const RESTORE_TIMEOUT_MS = 180_000
const RESTORE_TRIES = 3
const RESTORE_WAIT_MS = 2000

/**
 * Prints TASK_BRANCH_RESTORED, TASK_BRANCH_ABSENT or TASK_BRANCH_FAILED and always ends
 * with exit code 0. `git ls-remote --exit-code` ends with 2 when the remote has no such
 * branch; any other failure is a git host that could not be read.
 */
export const buildRestoreTaskBranchCommand = (branch: string): string =>
    [
        `B=${sh(branch)}`,
        'git ls-remote --exit-code --heads origin "$B" >/dev/null 2>&1',
        'S=$?',
        'if [ "$S" -eq 2 ]; then echo TASK_BRANCH_ABSENT',
        'elif [ "$S" -ne 0 ]; then echo TASK_BRANCH_FAILED',
        'elif git fetch -q origin "+refs/heads/$B:refs/remotes/origin/$B" && git checkout -q -B "$B" "refs/remotes/origin/$B"; then echo TASK_BRANCH_RESTORED',
        'else echo TASK_BRANCH_FAILED',
        'fi',
    ].join('\n')

const readOutcome = (stdout: string): TaskBranchRestore => {
    if (stdout.includes('TASK_BRANCH_RESTORED')) return 'restored'
    if (stdout.includes('TASK_BRANCH_ABSENT')) return 'absent'
    return 'failed'
}

/**
 * After the clone of a new sandbox: checks out the session's branch from the git host when
 * the host has it. A host that cannot be read is tried again. It never throws: the caller
 * goes on with a branch from the base, and the chat says so.
 */
export const restoreTaskBranch = async (data: {
    sandbox: SandboxLike | null | undefined
    branch: string
    /** envs of the git commands: the sign-in for a remote whose url holds no token */
    envs?: Record<string, string>
    tries?: number
    waitMs?: number
}): Promise<TaskBranchRestore> => {
    const { sandbox, branch, envs, tries = RESTORE_TRIES, waitMs = RESTORE_WAIT_MS } = data
    if (!sandbox?.commands?.run || !branch.trim()) return 'failed'
    const command = buildRestoreTaskBranchCommand(branch)
    for (let attempt = 1; attempt <= tries; attempt++) {
        const outcome = await sandbox.commands
            .run(command, {
                cwd: WORKSPACE,
                timeoutMs: RESTORE_TIMEOUT_MS,
                ...(envs ? { envs } : {}),
            })
            .then(
                (result) => readOutcome(String(result?.stdout ?? '')),
                (error: unknown) => {
                    console.warn(`[TASK BRANCH] could not restore ${branch}:`, error)
                    // e2b throws on a non-zero exit; the error carries the output
                    return readOutcome(String((error as { stdout?: string })?.stdout ?? ''))
                }
            )
        if (outcome !== 'failed') return outcome
        if (attempt < tries) await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
    return 'failed'
}

/** true when the session had another sandbox before this one */
export const isReplacement = (data: {
    previousSandboxId: string | null | undefined
    sandboxId: string
}): boolean => {
    const { previousSandboxId, sandboxId } = data
    if (!previousSandboxId || previousSandboxId.startsWith('mock-')) return false
    return previousSandboxId !== sandboxId
}

export interface SandboxNotice {
    /** the line the chat shows */
    text: string
    /** what the agent reads: the line, and what to do about it */
    content: string
}

const AGENT_ADVICE =
    'Tool results from before this point describe the old sandbox. Before you go on, run git status and git log to see which files are here, and make again what is missing. Installed packages, running processes and files that git ignores are gone too.'

/**
 * what a new sandbox has of the session's work: the outcome of the branch restore,
 * `no_repo` for a session without a repository, `unknown` when the branch step is not
 * this file's (a session the GitHub App started)
 */
export type SandboxWorkState = TaskBranchRestore | 'no_repo' | 'unknown'

/** The words for a session whose sandbox was replaced: what came back and what did not. */
export const sandboxReplacedNotice = (data: {
    work: SandboxWorkState
    branch: string
    baseBranch: string
}): SandboxNotice => {
    const { work, branch, baseBranch } = data
    const start = 'This session has a new sandbox.'
    const text =
        work === 'restored'
            ? `${start} The branch ${branch} is back. Work that was not pushed is gone.`
            : work === 'absent'
              ? `${start} No work was pushed, so the files start from ${baseBranch} again.`
              : work === 'failed'
                ? `${start} The branch ${branch} could not be read from the git host, so the files start from ${baseBranch}.`
                : work === 'no_repo'
                  ? `${start} It has no repository, so the earlier files are gone.`
                  : `${start} Work that was not pushed is gone.`
    return { text, content: `${text} ${AGENT_ADVICE}` }
}

/** the prompt of the first run in a sandbox that replaced another: the agent reads the note */
export const withSandboxNote = (prompt: string, note: string | null | undefined): string =>
    note?.trim() ? `${prompt}\n\n<new-sandbox>\n${note.trim()}\n</new-sandbox>` : prompt

/** the chat row of a notice, as the web takes it in a ChatNotice event */
export interface SandboxNoticeRow {
    id: string
    role: 'SYSTEM'
    content: string
    status: 'done'
    blocks: Array<Record<string, unknown>>
    sequence: number
    createdAt: string
    updatedAt: string
}

/**
 * Saves the notice as a chat row (role SYSTEM, one `notice` block) at the end of the chat.
 * `toldAgent`: the run that follows gives the words to the agent itself, so the history
 * of later runs leaves the row out (saved-conversation.ts).
 */
export const saveSandboxNotice = async (data: {
    sessionId: string
    notice: SandboxNotice
    toldAgent: boolean
}): Promise<SandboxNoticeRow> => {
    const { sessionId, notice, toldAgent } = data
    const block = {
        type: 'notice',
        kind: 'sandbox_replaced',
        text: notice.text,
        ...(toldAgent ? { toldAgent: true } : {}),
    }
    const row = await prisma.$transaction(async (tx) => {
        // one writer per session: two rows never get the same sequence
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        return tx.message.create({
            data: {
                sessionId,
                role: 'SYSTEM',
                content: notice.content,
                status: 'done',
                blocks: [block] as any,
                sequence: (last?.sequence ?? 0) + 1,
            },
            select: { id: true, content: true, sequence: true, createdAt: true, updatedAt: true },
        })
    })
    return {
        id: row.id,
        role: 'SYSTEM',
        content: row.content,
        status: 'done',
        blocks: [block],
        sequence: row.sequence,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The chat row and the ChatNotice event (for the open tabs) of a sandbox that replaced
 * another. It never throws, and returns the words for the agent of the run that follows
 * (they go to the agent also when the row could not be saved).
 */
export const announceReplacedSandbox = async (data: {
    sessionId: string
    work: SandboxWorkState
    branch: string
    baseBranch: string
    /** false for a start from the Computer tab: no run follows, the next run reads the row */
    runFollows: boolean
    publish: (event: Record<string, unknown>) => Promise<void>
    save?: typeof saveSandboxNotice
}): Promise<string> => {
    const {
        sessionId,
        work,
        branch,
        baseBranch,
        runFollows,
        publish,
        save = saveSandboxNotice,
    } = data
    const notice = sandboxReplacedNotice({ work, branch, baseBranch })
    try {
        const message = await save({ sessionId, notice, toldAgent: runFollows })
        await publish({ type: 'ChatNotice', sessionId, message })
    } catch (error) {
        console.warn(`[TASK BRANCH] could not save the new sandbox row of ${sessionId}:`, error)
    }
    return notice.content
}

/**
 * Marks the commit the sandbox starts from, so the changes tab keeps every turn's work after
 * the end-of-turn commits even when the base branch cannot be read. It never throws: a repo
 * with no commit yet cannot be marked.
 */
export const markSessionStart = async (sandbox: SandboxLike | null | undefined) => {
    if (!sandbox?.commands?.run) return
    try {
        // the venv, node_modules and caches the session makes are left out from the start
        await sandbox.commands.run(`${workspaceExcludeCommand()}; ${markSessionStartCommand()}`, {
            cwd: WORKSPACE,
        })
    } catch {
        // Intentionally swallowed: no commit to mark yet, the diff starts from the empty tree
    }
}

/**
 * The branch step of a new sandbox, after the clone (or the `git init` of a session with
 * no repository) and before the first `git checkout -B` of the task branch: that checkout
 * changes nothing once the branch is restored. Returns the words for the agent when this
 * sandbox replaced another, else null.
 */
export const settleTaskBranch = async (data: {
    sandbox: SandboxLike | null | undefined
    sessionId: string
    sandboxId: string
    /** the sandbox the session had before this one, null for its first */
    previousSandboxId: string | null | undefined
    /** false: the session has no repository, nothing can be restored */
    hasRepo: boolean
    /** true: a session the GitHub App started, github-run.ts did the branch step */
    branchStepDone?: boolean
    /** F2: the branch name was made in this start, so the git host cannot have it yet */
    branchIsNew?: boolean
    branch: string
    baseBranch: string
    runFollows: boolean
    publish: (event: Record<string, unknown>) => Promise<void>
    save?: typeof saveSandboxNotice
    /** envs of the git commands: the sign-in for a remote whose url holds no token */
    envs?: Record<string, string>
    tries?: number
    waitMs?: number
}): Promise<string | null> => {
    const { sandbox, sessionId, sandboxId, previousSandboxId, hasRepo, branchStepDone } = data
    const { branchIsNew, branch, baseBranch, runFollows, publish, save, envs, tries, waitMs } = data
    // before the restore: the start is the base the clone checked out, not the pushed work
    await markSessionStart(sandbox)
    const work: SandboxWorkState = branchStepDone
        ? 'unknown'
        : hasRepo
          ? branchIsNew
              ? 'absent'
              : await restoreTaskBranch({ sandbox, branch, envs, tries, waitMs })
          : 'no_repo'
    if (!isReplacement({ previousSandboxId, sandboxId })) return null
    return announceReplacedSandbox({
        sessionId,
        work,
        branch,
        baseBranch,
        runFollows,
        publish,
        save,
    })
}
