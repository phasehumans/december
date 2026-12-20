import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { workspaceExcludeCommand } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { markSessionStartCommand } from '../../src/git-diff'
import { isNoticeRow } from '../../src/saved-conversation'
import {
    announceReplacedSandbox,
    buildRestoreTaskBranchCommand,
    isReplacement,
    restoreTaskBranch,
    sandboxReplacedNotice,
    settleTaskBranch,
    withSandboxNote,
} from '../../src/task-branch'

/**
 * A session that got a new sandbox started from the base branch: the work its earlier
 * runs pushed was not there, and the next push was rejected. These tests run the real
 * git commands of the fix against a real remote on disk.
 */

const BRANCH = 'december/sess-1'
const GIT_ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'December',
    GIT_AUTHOR_EMAIL: 'agent@example.com',
    GIT_COMMITTER_NAME: 'December',
    GIT_COMMITTER_EMAIL: 'agent@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
}

const sh = (cwd: string, command: string) => {
    const result = spawnSync('bash', ['-c', command], { cwd, env: GIT_ENV, encoding: 'utf8' })
    return { exitCode: result.status ?? 1, stdout: result.stdout, stderr: result.stderr }
}

/** a sandbox whose /workspace is a folder on this machine */
const sandboxAt = (workspace: string) => {
    const commands: string[] = []
    return {
        commands,
        sandbox: {
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    return sh(workspace, command)
                },
            },
        },
    }
}

// the exclude list, then the start mark (one command)
const startCommand = `${workspaceExcludeCommand()}; ${markSessionStartCommand()}`

describe('the task branch of a new sandbox', () => {
    let root: string
    let remote: string

    /** what provisionSandbox does first: the clone of the base branch */
    const cloneBase = (name: string) => {
        const dir = join(root, name)
        expect(sh(root, `git clone -q -b main -- ${remote} ${dir}`).exitCode).toBe(0)
        return dir
    }

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'december-task-branch-'))
        remote = join(root, 'remote.git')
        sh(root, `git init -q --bare -b main ${remote}`)
        const seed = join(root, 'seed')
        sh(root, `git clone -q ${remote} ${seed}`)
        sh(
            seed,
            'git checkout -q -b main && echo base > base.txt && git add -A && git commit -q -m base && git push -q origin main'
        )
    })

    afterEach(() => {
        rmSync(root, { recursive: true, force: true })
    })

    /** the first sandbox of the session: its run pushed one commit to the task branch */
    const pushWorkFromFirstSandbox = () => {
        const first = cloneBase('first')
        const pushed = sh(
            first,
            `git checkout -q -B ${BRANCH} && echo work > work.txt && git add -A && git commit -q -m "feat: work" && git push -q origin ${BRANCH}`
        )
        expect(pushed.exitCode).toBe(0)
    }

    it('without the restore, a replaced sandbox has none of the pushed work (the bug)', () => {
        pushWorkFromFirstSandbox()
        const second = cloneBase('second')
        sh(second, `git checkout -q -B ${BRANCH}`)

        expect(sh(second, 'ls').stdout).not.toContain('work.txt')
        sh(second, 'echo more > more.txt && git add -A && git commit -q -m "feat: more"')
        expect(sh(second, `git push origin ${BRANCH}`).exitCode).not.toBe(0)
    })

    it('restores the pushed branch, and the next push goes through', async () => {
        pushWorkFromFirstSandbox()
        const second = cloneBase('second')
        const { sandbox } = sandboxAt(second)

        expect(await restoreTaskBranch({ sandbox, branch: BRANCH })).toBe('restored')
        expect(sh(second, 'ls').stdout).toContain('work.txt')
        expect(sh(second, 'git rev-parse --abbrev-ref HEAD').stdout.trim()).toBe(BRANCH)

        // the checkout provisionSandbox runs next changes nothing on a restored branch
        expect(sh(second, `git checkout -B ${BRANCH}`).exitCode).toBe(0)
        expect(sh(second, 'git log --format=%s -1').stdout.trim()).toBe('feat: work')

        sh(second, 'echo more > more.txt && git add -A && git commit -q -m "feat: more"')
        expect(sh(second, `git push origin ${BRANCH}`).exitCode).toBe(0)
    })

    it('says absent when nothing was pushed, and leaves the base branch as it is', async () => {
        const first = cloneBase('first')
        const { sandbox } = sandboxAt(first)

        expect(await restoreTaskBranch({ sandbox, branch: BRANCH })).toBe('absent')
        expect(sh(first, 'git rev-parse --abbrev-ref HEAD').stdout.trim()).toBe('main')
    })

    it('says failed, after more than one try, when the git host cannot be read', async () => {
        const second = cloneBase('second')
        sh(second, `git remote set-url origin ${join(root, 'no-such-remote.git')}`)
        const { sandbox, commands } = sandboxAt(second)

        expect(await restoreTaskBranch({ sandbox, branch: BRANCH, tries: 3, waitMs: 0 })).toBe(
            'failed'
        )
        expect(commands).toHaveLength(3)
    })

    it('a branch name with shell characters is one argument, never a command', async () => {
        const second = cloneBase('second')
        const { sandbox } = sandboxAt(second)
        const evil = `x'; touch ${join(root, 'pwned')}; echo '`

        expect(await restoreTaskBranch({ sandbox, branch: evil, tries: 1 })).toBe('absent')
        expect(sh(root, 'ls').stdout).not.toContain('pwned')
        expect(buildRestoreTaskBranchCommand(evil)).toContain(`B='x'\\''; touch`)
    })

    it('a second try restores the branch when the first could not read the git host', async () => {
        pushWorkFromFirstSandbox()
        const second = cloneBase('second')
        let calls = 0
        const sandbox = {
            commands: {
                run: async (command: string) => {
                    calls += 1
                    if (calls === 1) return { exitCode: 0, stdout: 'TASK_BRANCH_FAILED\n' }
                    return sh(second, command)
                },
            },
        }

        expect(await restoreTaskBranch({ sandbox, branch: BRANCH, waitMs: 0 })).toBe('restored')
        expect(calls).toBe(2)
    })

    it('passes the sign-in envs to the git commands', async () => {
        const seen: any[] = []
        const sandbox = {
            commands: {
                run: async (_command: string, opts?: any) => {
                    seen.push(opts)
                    return { exitCode: 0, stdout: 'TASK_BRANCH_ABSENT\n' }
                },
            },
        }
        const envs = { GIT_CONFIG_COUNT: '1' }

        await restoreTaskBranch({ sandbox, branch: BRANCH, envs })
        await restoreTaskBranch({ sandbox, branch: BRANCH })

        expect(seen[0].envs).toEqual(envs)
        expect('envs' in seen[1]).toBe(false)
    })

    it('never throws: no sandbox, an empty branch name, a command that throws', async () => {
        expect(await restoreTaskBranch({ sandbox: null, branch: BRANCH })).toBe('failed')
        expect(await restoreTaskBranch({ sandbox: sandboxAt(root).sandbox, branch: ' ' })).toBe(
            'failed'
        )
        const broken = {
            commands: {
                run: async () => {
                    throw new Error('sandbox is gone')
                },
            },
        }
        expect(await restoreTaskBranch({ sandbox: broken, branch: BRANCH, waitMs: 0 })).toBe(
            'failed'
        )
    })
})

describe('the chat line of a replaced sandbox', () => {
    it('is a replacement only when the session had another real sandbox', () => {
        expect(isReplacement({ previousSandboxId: 'sb-old', sandboxId: 'sb-new' })).toBe(true)
        expect(isReplacement({ previousSandboxId: null, sandboxId: 'sb-new' })).toBe(false)
        expect(isReplacement({ previousSandboxId: undefined, sandboxId: 'sb-new' })).toBe(false)
        expect(isReplacement({ previousSandboxId: 'sb-new', sandboxId: 'sb-new' })).toBe(false)
        // dev mode without an E2B key gives the same mock id on each start
        expect(isReplacement({ previousSandboxId: 'mock-sandbox-s1', sandboxId: 'sb-new' })).toBe(
            false
        )
    })

    it('says what came back and what did not, for each outcome', () => {
        const words = (work: Parameters<typeof sandboxReplacedNotice>[0]['work']) =>
            sandboxReplacedNotice({ work, branch: BRANCH, baseBranch: 'main' })

        expect(words('restored').text).toBe(
            `This session has a new sandbox. The branch ${BRANCH} is back. Work that was not pushed is gone.`
        )
        expect(words('absent').text).toBe(
            'This session has a new sandbox. No work was pushed, so the files start from main again.'
        )
        expect(words('failed').text).toBe(
            `This session has a new sandbox. The branch ${BRANCH} could not be read from the git host, so the files start from main.`
        )
        expect(words('no_repo').text).toBe(
            'This session has a new sandbox. It has no repository, so the earlier files are gone.'
        )
        expect(words('unknown').text).toBe(
            'This session has a new sandbox. Work that was not pushed is gone.'
        )
        for (const work of ['restored', 'absent', 'failed', 'no_repo', 'unknown'] as const) {
            const notice = words(work)
            // the agent reads the line and what to do about it
            expect(notice.content.startsWith(notice.text)).toBe(true)
            expect(notice.content).toContain('git status')
            // the repository rule: no em dash in any text
            expect(notice.content).not.toContain(String.fromCharCode(0x2014))
        }
    })

    it('adds the note to the prompt of the run, and nothing when there is no note', () => {
        expect(withSandboxNote('fix the bug', null)).toBe('fix the bug')
        expect(withSandboxNote('fix the bug', '  ')).toBe('fix the bug')
        expect(withSandboxNote('fix the bug', 'New sandbox.')).toBe(
            'fix the bug\n\n<new-sandbox>\nNew sandbox.\n</new-sandbox>'
        )
    })

    it('saves the row, tells the open tabs, and gives the words for the agent', async () => {
        const saved: any[] = []
        const events: any[] = []
        const content = await announceReplacedSandbox({
            sessionId: 'sess-1',
            work: 'restored',
            branch: BRANCH,
            baseBranch: 'main',
            runFollows: true,
            publish: async (event) => {
                events.push(event)
            },
            save: async (data) => {
                saved.push(data)
                return { id: 'm1', sequence: 7 } as any
            },
        })

        expect(saved).toHaveLength(1)
        expect(saved[0].toldAgent).toBe(true)
        expect(saved[0].notice.text).toContain(`The branch ${BRANCH} is back`)
        expect(events).toEqual([
            { type: 'ChatNotice', sessionId: 'sess-1', message: { id: 'm1', sequence: 7 } },
        ])
        expect(content).toBe(saved[0].notice.content)
    })

    it('still gives the words for the agent when the row cannot be saved', async () => {
        const events: any[] = []
        const content = await announceReplacedSandbox({
            sessionId: 'sess-1',
            work: 'no_repo',
            branch: BRANCH,
            baseBranch: 'main',
            runFollows: true,
            publish: async (event) => {
                events.push(event)
            },
            save: async () => {
                throw new Error('database is down')
            },
        })

        expect(events).toEqual([])
        expect(content).toContain('It has no repository')
    })

    it('a row the run told the agent is not read again by a later run', () => {
        const row = (extra: Record<string, unknown>) => [
            { type: 'notice', kind: 'sandbox_replaced', text: 'x', ...extra },
        ]
        expect(isNoticeRow(row({ toldAgent: true }))).toBe(false)
        // a start from the Computer tab: no run told the agent, the next run reads the row
        expect(isNoticeRow(row({}))).toBe(true)
        expect(isNoticeRow([{ type: 'notice', kind: 'screen_restart', text: 'y' }])).toBe(true)
        expect(isNoticeRow([{ type: 'text', content: 'z' }])).toBe(false)
        expect(isNoticeRow(null)).toBe(false)
    })
})

describe('settleTaskBranch', () => {
    const base = {
        sessionId: 'sess-1',
        sandboxId: 'sb-new',
        branch: BRANCH,
        baseBranch: 'main',
        waitMs: 0,
    }
    const restoringSandbox = (stdout: string) => {
        const commands: string[] = []
        return {
            commands,
            sandbox: {
                commands: {
                    run: async (command: string) => {
                        commands.push(command)
                        return { exitCode: 0, stdout }
                    },
                },
            },
        }
    }

    it('the first sandbox of a session: the branch is looked for, nothing is said', async () => {
        const { sandbox, commands } = restoringSandbox('TASK_BRANCH_ABSENT\n')
        const saved: any[] = []
        const note = await settleTaskBranch({
            ...base,
            sandbox,
            previousSandboxId: null,
            hasRepo: true,
            runFollows: true,
            publish: async () => {},
            save: async (data) => {
                saved.push(data)
                return {} as any
            },
        })

        expect(note).toBeNull()
        expect(saved).toEqual([])
        // the start of the session is marked before the branch is looked for
        expect(commands).toHaveLength(2)
        expect(commands[0]).toBe(startCommand)
        expect(commands[1]).toContain('git ls-remote --exit-code --heads origin')
    })

    it('a sandbox that replaced another: the branch comes back and the chat says so', async () => {
        const { sandbox } = restoringSandbox('TASK_BRANCH_RESTORED\n')
        const saved: any[] = []
        const note = await settleTaskBranch({
            ...base,
            sandbox,
            previousSandboxId: 'sb-old',
            hasRepo: true,
            runFollows: true,
            publish: async () => {},
            save: async (data) => {
                saved.push(data)
                return {} as any
            },
        })

        expect(note).toContain(`The branch ${BRANCH} is back`)
        expect(saved).toHaveLength(1)
        expect(saved[0].toldAgent).toBe(true)
    })

    it('a start from the Computer tab leaves the row for the agent of the next run', async () => {
        const { sandbox } = restoringSandbox('TASK_BRANCH_RESTORED\n')
        const saved: any[] = []
        await settleTaskBranch({
            ...base,
            sandbox,
            previousSandboxId: 'sb-old',
            hasRepo: true,
            runFollows: false,
            publish: async () => {},
            save: async (data) => {
                saved.push(data)
                return {} as any
            },
        })

        expect(saved[0].toldAgent).toBe(false)
    })

    it('a session with no repository runs no git host command and says the files are gone', async () => {
        const { sandbox, commands } = restoringSandbox('')
        const note = await settleTaskBranch({
            ...base,
            sandbox,
            previousSandboxId: 'sb-old',
            hasRepo: false,
            runFollows: true,
            publish: async () => {},
            save: async () => ({}) as any,
        })

        // only the local start mark, no git host command
        expect(commands).toEqual([startCommand])
        expect(note).toContain('It has no repository')
    })

    it('a GitHub App session keeps its own branch step', async () => {
        const { sandbox, commands } = restoringSandbox('')
        const note = await settleTaskBranch({
            ...base,
            sandbox,
            previousSandboxId: 'sb-old',
            hasRepo: true,
            branchStepDone: true,
            runFollows: true,
            publish: async () => {},
            save: async () => ({}) as any,
        })

        expect(commands).toEqual([startCommand])
        expect(note).toContain('Work that was not pushed is gone.')
    })
})
