import { prisma } from '@december/database'
import {
    AGENT_GIT_EMAIL,
    createInstallationToken,
    createIssueComment,
    createPullRequest,
    createPullRequestReview,
    isGithubRun,
    toBranchName,
    toPullRequestSettings,
    workspaceExcludeCommand,
} from '@december/shared'

import { envInt } from './env-number'
import { saveSessionPullRequestRow } from './session-pull-request'
import { shellQuote as sh } from './shell-quote'
import { restoreTaskBranch } from './task-branch'

import type { GithubRun, ReviewLineComment, RunWaiting } from '@december/shared'

/**
 * The GitHub part of a session the December GitHub App started (Session.githubRun):
 * the workspace before the agent, and the push, pull request, review and reply after it.
 * The agent itself runs like any cloud session, so the wallet, model and session page are
 * the normal ones.
 */

type SandboxLike = {
    commands?: {
        run: (
            cmd: string,
            opts?: { cwd?: string; timeoutMs?: number }
        ) => Promise<{ exitCode?: number; stdout?: string; stderr?: string }>
    }
}

const WORKSPACE = '/workspace'
const REVIEW_FILE = '.december/review.json'
const MAX_REVIEW_COMMENTS = 10
// GITHUB_RUN_TEST_TIMEOUT_MS and SANDBOX_COMMAND_TIMEOUT_MS, 15 and 2 minutes when empty
const TEST_TIMEOUT_MS = envInt('GITHUB_RUN_TEST_TIMEOUT_MS', 15 * 60 * 1000)
const COMMAND_TIMEOUT_MS = envInt('SANDBOX_COMMAND_TIMEOUT_MS', 120_000)

const run = async (sandbox: SandboxLike, cmd: string, timeoutMs = COMMAND_TIMEOUT_MS) => {
    try {
        const res = await sandbox.commands!.run(cmd, { cwd: WORKSPACE, timeoutMs })
        return {
            exitCode: res?.exitCode ?? 0,
            stdout: res?.stdout || '',
            stderr: res?.stderr || '',
        }
    } catch (err: any) {
        // e2b throws on a non-zero exit; the error carries the result
        return {
            exitCode: typeof err?.exitCode === 'number' ? err.exitCode : 1,
            stdout: err?.stdout || '',
            stderr: err?.stderr || err?.message || String(err),
        }
    }
}

const appUrl = () => (process.env.APP_URL || 'https://app.trydecember.com').replace(/\/+$/, '')

export const sessionLink = (sessionId: string) => `${appUrl()}/session/${sessionId}`

/** a token for the run's installation; the worker needs GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY */
export const getGithubRunToken = async (run: GithubRun): Promise<string | null> => {
    const appId = process.env.GITHUB_APP_ID?.trim()
    const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.trim()
    if (!appId || !privateKey) {
        console.error(
            '[GITHUB RUN] GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are not set on the worker'
        )
        return null
    }
    try {
        const { token } = await createInstallationToken({
            appId,
            privateKey,
            installationId: run.installationId,
        })
        return token
    } catch (err) {
        console.error('[GITHUB RUN] could not create an installation token:', err)
        return null
    }
}

export const loadGithubRun = async (sessionId: string) => {
    const session = await prisma.session
        .findUnique({
            where: { id: sessionId },
            select: {
                id: true,
                userId: true,
                title: true,
                githubRun: true,
                prNumber: true,
                prUrl: true,
            },
        })
        .catch(() => null)
    if (!session || !isGithubRun(session.githubRun)) return null
    return { ...session, run: session.githubRun as GithubRun & { workBranch?: string } }
}

const authedRemote = (token: string, repoFullName: string) =>
    `https://x-access-token:${token}@github.com/${repoFullName}.git`
const plainRemote = (repoFullName: string) => `https://github.com/${repoFullName}.git`

/**
 * Runs once after the clone, before the agent: the branch for the mode, and a remote without
 * the token, so the agent never sees it. Returns the branch the work happens on.
 */
export const prepareGithubWorkspace = async (data: {
    sandbox: SandboxLike
    sessionId: string
    run: GithubRun
}): Promise<string> => {
    const { sandbox, sessionId, run: githubRun } = data
    const settings = toPullRequestSettings(
        await prisma.pullRequestSettings
            .findFirst({
                where: { user: { sessions: { some: { id: sessionId } } } },
            })
            .catch(() => null)
    )

    // the review file and other run files never go into a commit
    await run(sandbox, `mkdir -p .december && echo '.december/' >> .git/info/exclude`)
    await run(
        sandbox,
        `git config user.name "December" && git config user.email "${AGENT_GIT_EMAIL}"`
    )

    let workBranch: string
    if (githubRun.mode === 'review') {
        // works for forks too: the base repository has every pull request head
        workBranch = `december-review-${githubRun.number}`
        await run(
            sandbox,
            `git fetch origin ${sh(`pull/${githubRun.number}/head`)} && git checkout -B ${sh(workBranch)} FETCH_HEAD`,
            300_000
        )
    } else if (githubRun.mode === 'change') {
        workBranch = githubRun.headRef || ''
        await run(sandbox, `git checkout ${sh(workBranch)}`)
    } else {
        // a sandbox that replaced another of this session: the branch this session pushed
        // comes back from github. without it the work starts again from the base
        const savedBranch = (githubRun as GithubRun & { workBranch?: string }).workBranch
        const restored =
            Boolean(savedBranch) &&
            (await restoreTaskBranch({ sandbox, branch: savedBranch as string })) === 'restored'
        if (restored) {
            workBranch = savedBranch as string
        } else {
            workBranch = toBranchName(settings.branchPrefix, `issue-${githubRun.number}`)
            const exists = await run(
                sandbox,
                `git ls-remote --exit-code --heads origin ${sh(workBranch)}`
            )
            if (exists.exitCode === 0) {
                // an earlier run left this branch: never overwrite it
                workBranch = `${workBranch}-${sessionId.slice(0, 6)}`
            }
            await run(sandbox, `git checkout -B ${sh(workBranch)}`)
        }
    }

    await run(sandbox, `git remote set-url origin ${sh(plainRemote(githubRun.repoFullName))}`)

    await prisma.session
        .update({
            where: { id: sessionId },
            data: { githubRun: { ...githubRun, workBranch } as any, prBranch: workBranch },
        })
        .catch((err: unknown) => {
            console.error('[GITHUB RUN] could not save the work branch:', err)
        })

    return workBranch
}

export type TestPlan = { command: string; install?: string } | null

const NO_TEST_SCRIPT = /no test specified/i

/**
 * The repository's own test command from the files at its root. Package scripts win, then
 * go, cargo, pytest and a Makefile "test" target. null means the repository has no tests.
 */
export const pickTestCommand = (data: {
    files: string[]
    texts: Record<string, string>
}): TestPlan => {
    const { files, texts } = data
    const has = (name: string) => files.includes(name)

    if (has('package.json')) {
        let testScript: unknown
        try {
            testScript = JSON.parse(texts['package.json'] || '{}')?.scripts?.test
        } catch {
            // Intentionally swallowed: a broken package.json has no usable test script
            testScript = undefined
        }
        if (
            typeof testScript === 'string' &&
            testScript.trim() &&
            !NO_TEST_SCRIPT.test(testScript)
        ) {
            if (has('bun.lock') || has('bun.lockb')) {
                return { command: 'bun run test', install: 'bun install' }
            }
            if (has('pnpm-lock.yaml')) return { command: 'pnpm test', install: 'pnpm install' }
            if (has('yarn.lock')) return { command: 'yarn test', install: 'yarn install' }
            return { command: 'npm test', install: 'npm install' }
        }
    }
    if (has('go.mod')) return { command: 'go test ./...' }
    if (has('Cargo.toml')) return { command: 'cargo test' }
    if (
        has('pytest.ini') ||
        has('conftest.py') ||
        has('tox.ini') ||
        /pytest/.test(texts['pyproject.toml'] || '') ||
        /pytest/.test(texts['setup.cfg'] || '')
    ) {
        return { command: 'python -m pytest -q' }
    }
    if (/^test\s*:/m.test(texts['Makefile'] || '')) return { command: 'make test' }
    return null
}

export type TestResult =
    | { status: 'passed' | 'failed'; command: string; output: string }
    | { status: 'none' }
    | { status: 'unavailable'; command: string; output: string }

const tail = (text: string, max = 3000) => (text.length > max ? text.slice(-max) : text)

export const runRepositoryTests = async (sandbox: SandboxLike): Promise<TestResult> => {
    const listing = await run(sandbox, 'ls -a')
    const files = listing.stdout
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean)
    const texts: Record<string, string> = {}
    for (const name of ['package.json', 'pyproject.toml', 'setup.cfg', 'Makefile']) {
        if (files.includes(name)) texts[name] = (await run(sandbox, `cat ${sh(name)}`)).stdout
    }

    const plan = pickTestCommand({ files, texts })
    if (!plan) return { status: 'none' }

    if (plan.install && !files.includes('node_modules')) {
        await run(sandbox, plan.install, 10 * 60 * 1000)
    }
    const res = await run(sandbox, plan.command, TEST_TIMEOUT_MS)
    const output = tail(`${res.stdout}\n${res.stderr}`.trim())
    // 127: the tool itself is missing in the sandbox, which says nothing about the code
    if (res.exitCode === 127) return { status: 'unavailable', command: plan.command, output }
    return { status: res.exitCode === 0 ? 'passed' : 'failed', command: plan.command, output }
}

export const describeTests = (result: TestResult): string => {
    switch (result.status) {
        case 'passed':
            return `passed (\`${result.command}\`)`
        case 'failed':
            return `failed (\`${result.command}\`)`
        case 'unavailable':
            return `not run: \`${result.command}\` is not available in the sandbox`
        default:
            return 'no tests found'
    }
}

/** the review the agent wrote to .december/review.json, cleaned; null when there is none */
export const parseReviewFile = (
    text: string
): { summary: string; comments: ReviewLineComment[] } | null => {
    let json: any
    try {
        json = JSON.parse(text)
    } catch {
        // Intentionally swallowed: a broken file means the final message is the review
        return null
    }
    if (!json || typeof json !== 'object') return null
    const summary = typeof json.summary === 'string' ? json.summary.trim() : ''
    const comments: ReviewLineComment[] = (Array.isArray(json.comments) ? json.comments : [])
        .filter(
            (c: any) =>
                c &&
                typeof c.path === 'string' &&
                c.path.trim() &&
                Number.isInteger(c.line) &&
                c.line > 0 &&
                typeof c.body === 'string' &&
                c.body.trim()
        )
        .slice(0, MAX_REVIEW_COMMENTS)
        .map((c: any) => ({
            path: c.path.trim().replace(/^\.?\//, ''),
            line: c.line,
            body: c.body.trim(),
        }))
    if (!summary && comments.length === 0) return null
    return { summary, comments }
}

const footer = (data: { sessionId: string; run: GithubRun }) => {
    const { sessionId, run: githubRun } = data
    const asked =
        githubRun.requestedBy === 'december'
            ? githubRun.trigger === 'failed_checks'
                ? 'Started because checks failed.'
                : 'Started by your December pull request settings.'
            : `Asked by @${githubRun.requestedBy}.`
    return `---\n${asked} [Session](${sessionLink(sessionId)})`
}

const clip = (text: string, max = 6000) =>
    text.length > max ? `${text.slice(0, max)}\n\n[cut]` : text

const reply = async (data: { token: string; run: GithubRun; body: string }) => {
    const { token, run: githubRun, body } = data
    await createIssueComment({
        token,
        owner: githubRun.repoOwner,
        repo: githubRun.repoName,
        issueNumber: githubRun.number,
        body,
    }).catch((err: unknown) => {
        console.error('[GITHUB RUN] could not reply on GitHub:', err)
    })
}

/** the tests line of a reply or pull request: a failure shows the end of its output */
export const describeTestsForGithub = (tests: TestResult): string => {
    const line = `**Tests:** ${describeTests(tests)}`
    if (tests.status !== 'failed') return line
    return [
        line,
        '',
        '<details><summary>Test output</summary>',
        '',
        '```',
        tests.output.replace(/```/g, "'''"),
        '```',
        '',
        '</details>',
    ].join('\n')
}

/**
 * B6: puts the work on top of what is on the remote branch now. A person (or another run)
 * can push while December works; without this the push is refused. 'conflict' when the work
 * cannot go on top: the rebase is undone and nothing is pushed.
 */
export const syncWithRemoteBranch = async (data: {
    sandbox: SandboxLike
    branch: string
}): Promise<'new_branch' | 'up_to_date' | 'rebased' | 'conflict'> => {
    const { sandbox, branch } = data
    const fetched = await run(sandbox, `git fetch origin ${sh(branch)}`, 180_000)
    // the branch is not on the remote yet: the first push of an issue run
    if (fetched.exitCode !== 0) return 'new_branch'
    const contains = await run(sandbox, 'git merge-base --is-ancestor FETCH_HEAD HEAD')
    if (contains.exitCode === 0) return 'up_to_date'
    const rebased = await run(sandbox, 'git rebase FETCH_HEAD', 180_000)
    if (rebased.exitCode === 0) return 'rebased'
    await run(sandbox, 'git rebase --abort')
    return 'conflict'
}

const finishReview = async (data: {
    sandbox: SandboxLike
    token: string
    sessionId: string
    run: GithubRun
    summary: string
}) => {
    const { sandbox, token, sessionId, run: githubRun, summary } = data
    const file = await run(sandbox, `cat ${REVIEW_FILE}`)
    const review = file.exitCode === 0 ? parseReviewFile(file.stdout) : null
    const head = await run(sandbox, 'git rev-parse HEAD')
    const commitId = head.exitCode === 0 ? head.stdout.trim() : githubRun.headSha

    const body = [
        clip(review?.summary || summary.trim() || 'December found nothing to point at.'),
        '',
        footer({ sessionId, run: githubRun }),
    ].join('\n')

    try {
        await createPullRequestReview({
            token,
            owner: githubRun.repoOwner,
            repo: githubRun.repoName,
            pullNumber: githubRun.number,
            body,
            commitId,
            comments: review?.comments ?? [],
        })
    } catch (err) {
        console.error('[GITHUB RUN] could not post the review:', err)
        await reply({ token, run: githubRun, body })
    }
}

const finishWork = async (data: {
    sandbox: SandboxLike
    token: string
    sessionId: string
    run: GithubRun & { workBranch?: string }
    summary: string
    prNumber: number | null
}) => {
    const { sandbox, token, sessionId, run: githubRun, summary, prNumber } = data
    const branch =
        githubRun.workBranch ||
        (githubRun.mode === 'change' ? githubRun.headRef || '' : '') ||
        (await run(sandbox, 'git rev-parse --abbrev-ref HEAD')).stdout.trim()
    // new work is what is not on the remote yet: the pushed branch, or the base before the first push
    const startRef =
        githubRun.mode === 'change' || prNumber ? `origin/${branch}` : `origin/${githubRun.baseRef}`

    const status = await run(sandbox, 'git status --porcelain')
    const ahead = await run(sandbox, `git rev-list --count ${sh(startRef)}..HEAD`)
    const hasChanges = status.stdout.trim().length > 0 || Number(ahead.stdout.trim()) > 0

    // a question, or nothing to change: the answer is the reply
    if (!hasChanges) {
        await reply({
            token,
            run: githubRun,
            body: [
                clip(summary.trim() || 'December made no changes.'),
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })
        return
    }

    // B3: failing tests do not hold the work back. they can fail before the change too (a
    // database the computer does not have, a flaky test), so the work is pushed and the
    // failure is shown with it, and a new pull request opens as a draft
    const tests = await runRepositoryTests(sandbox)

    const subject =
        githubRun.mode === 'issue'
            ? `fix #${githubRun.number}: ${githubRun.title}`
            : `update #${githubRun.number}: ${githubRun.trigger === 'failed_checks' ? 'fix failed checks' : 'apply requested changes'}`
    await run(sandbox, `${workspaceExcludeCommand()}; git add -A`)
    if (status.stdout.trim()) {
        await run(sandbox, `git commit -m ${sh(subject.slice(0, 120))}`)
    }

    await run(
        sandbox,
        `git remote set-url origin ${sh(authedRemote(token, githubRun.repoFullName))}`
    )
    const synced = await syncWithRemoteBranch({ sandbox, branch })
    const push =
        synced === 'conflict'
            ? null
            : await run(sandbox, `git push origin ${sh(`HEAD:refs/heads/${branch}`)}`, 180_000)
    await run(sandbox, `git remote set-url origin ${sh(plainRemote(githubRun.repoFullName))}`)

    if (!push) {
        await reply({
            token,
            run: githubRun,
            body: [
                `Someone pushed to \`${branch}\` while December worked, and the changes conflict, so nothing was pushed. Open the session to continue.`,
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })
        return
    }

    if (push.exitCode !== 0) {
        await reply({
            token,
            run: githubRun,
            body: [
                `December could not push to \`${branch}\`. Open the session to see the changes.`,
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })
        return
    }

    const testsLine = describeTestsForGithub(tests)

    // a change on a pull request, or a later run on an issue that already has its pull request
    if (githubRun.mode === 'change' || prNumber) {
        await reply({
            token,
            run: githubRun,
            body: [
                clip(summary.trim() || `December pushed changes to \`${branch}\`.`),
                '',
                testsLine,
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })
        return
    }

    const settings = toPullRequestSettings(
        await prisma.pullRequestSettings
            .findFirst({ where: { user: { sessions: { some: { id: sessionId } } } } })
            .catch(() => null)
    )

    try {
        const pr = await createPullRequest({
            token,
            owner: githubRun.repoOwner,
            repo: githubRun.repoName,
            title: githubRun.title,
            head: branch,
            base: githubRun.baseRef,
            draft: settings.prDraft || tests.status === 'failed',
            body: [
                clip(summary.trim() || `Changes for #${githubRun.number}.`),
                '',
                `Closes #${githubRun.number}`,
                '',
                testsLine,
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })

        const savedFields = {
            prNumber: pr.number,
            // the webhook finds this pull request by the repository id
            ...(pr.base?.repo?.id != null ? { githubRepoId: String(pr.base.repo.id) } : {}),
            prUrl: pr.html_url ?? null,
            prState: pr.draft ? 'draft' : 'open',
            prTitle: pr.title ?? githubRun.title,
            prBranch: branch,
            prOpenedAt: pr.created_at ? new Date(pr.created_at) : new Date(),
            prUpdatedAt: pr.updated_at ? new Date(pr.updated_at) : new Date(),
        }
        await prisma.session
            .update({ where: { id: sessionId }, data: savedFields })
            .catch((err: unknown) => {
                console.error('[GITHUB RUN] could not save the pull request on the session:', err)
            })
        await saveSessionPullRequestRow({
            sessionId,
            gitProvider: 'GITHUB',
            fields: savedFields,
            baseRef: githubRun.baseRef,
        })

        await reply({
            token,
            run: githubRun,
            body: `December opened #${pr.number}. [Session](${sessionLink(sessionId)})`,
        })
    } catch (err) {
        console.error('[GITHUB RUN] could not open the pull request:', err)
        await reply({
            token,
            run: githubRun,
            body: [
                `December pushed \`${branch}\` but could not open a pull request.`,
                '',
                footer({ sessionId, run: githubRun }),
            ].join('\n'),
        })
    }
}

/**
 * G2: a github run that a person asked for stopped before its end (the stop button), or
 * waits for the user (a question, the step limit). GitHub hears it, so the "On it" reply is
 * not the last word there. Automatic runs stay quiet, like on a failure.
 */
export const noteGithubRunPaused = async (data: {
    sessionId: string
    reason: 'stopped' | RunWaiting
}): Promise<boolean> => {
    const { sessionId, reason } = data
    const session = await loadGithubRun(sessionId)
    if (!session) return false
    if (session.run.requestedBy === 'december') return true
    const token = await getGithubRunToken(session.run)
    if (!token) return true
    const link = sessionLink(sessionId)
    const body =
        reason === 'question'
            ? `December has a question before it goes on. Answer it in the session: ${link}`
            : reason === 'step_limit'
              ? `December reached its step limit. Continue it in the session: ${link}`
              : `December was stopped before it finished. Nothing was pushed. [Session](${link})`
    await reply({ token, run: session.run, body })
    return true
}

/**
 * The end of an agent run in a github session. Returns false when the session is not a
 * github run, so the caller does its normal end of run instead.
 */
export const finishGithubRun = async (data: {
    sessionId: string
    sandbox: SandboxLike | null | undefined
    hasError: boolean
    summary: string
}): Promise<boolean> => {
    const { sessionId, sandbox, hasError, summary } = data
    const session = await loadGithubRun(sessionId)
    if (!session) return false

    const githubRun = session.run
    const token = await getGithubRunToken(githubRun)
    if (!token) return true

    const askedByPerson = githubRun.requestedBy !== 'december'
    if (hasError || !sandbox?.commands?.run) {
        // automatic runs stay quiet on failure; the session shows what happened
        if (askedByPerson) {
            await reply({
                token,
                run: githubRun,
                body: `December could not finish this run. [Session](${sessionLink(sessionId)})`,
            })
        }
        return true
    }

    try {
        if (githubRun.mode === 'review') {
            await finishReview({ sandbox, token, sessionId, run: githubRun, summary })
        } else {
            await finishWork({
                sandbox,
                token,
                sessionId,
                run: githubRun,
                summary,
                prNumber: session.prNumber,
            })
        }
    } catch (err) {
        console.error(`[GITHUB RUN] the GitHub step failed for session ${sessionId}:`, err)
        if (askedByPerson) {
            await reply({
                token,
                run: githubRun,
                body: `December finished, but the GitHub step failed. [Session](${sessionLink(sessionId)})`,
            })
        }
    }
    return true
}
