import { prisma } from '@december/database'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { E2BSandboxService, WAKE_FAILED_WORDS } from '../../src/e2b-sandbox.service'

/**
 * A session whose sandbox was replaced (stopped by an admin, or gone on E2B): the new
 * sandbox gets the pushed task branch back, the chat gets one line, and the agent of the
 * run is told. A resume that fails for a passing reason is tried again and never replaces
 * the sandbox.
 */

const SESSION = 'sess-replaced'
const BRANCH = 'december/sess-replaced'

describe('a new sandbox of a session', () => {
    const real = {
        sessionFindUnique: prisma.session.findUnique,
        sessionUpdate: prisma.session.update,
        prSettingsFindUnique: prisma.pullRequestSettings.findUnique,
        transaction: prisma.$transaction,
    }
    let noticeRows: any[]
    let commands: string[]
    let restoreOutput: string

    /** the session row: `vmId` is the sandbox it had before */
    const useSession = (row: Record<string, unknown>) => {
        prisma.session.findUnique = (async () => ({ id: SESSION, userId: null, ...row })) as any
    }

    const newSandbox = (sandboxId: string) => ({
        sandboxId,
        commands: {
            run: async (command: string) => {
                commands.push(command)
                const restores = command.includes('git ls-remote --exit-code --heads origin')
                return { exitCode: 0, stdout: restores ? restoreOutput : '', stderr: '' }
            },
        },
    })

    beforeEach(() => {
        noticeRows = []
        commands = []
        restoreOutput = 'TASK_BRANCH_RESTORED\n'
        E2BSandboxService.resetMockClient()
        prisma.session.update = (async () => ({})) as any
        prisma.pullRequestSettings.findUnique = (async () => ({ commitAuthor: 'december' })) as any
        // the chat row of the notice: the next sequence after the last message
        prisma.$transaction = (async (work: any) =>
            work({
                $executeRaw: async () => 1,
                message: {
                    findFirst: async () => ({ sequence: 6 }),
                    create: async (args: any) => {
                        noticeRows.push(args.data)
                        return {
                            id: 'notice-1',
                            content: args.data.content,
                            sequence: args.data.sequence,
                            createdAt: new Date('2026-12-14T00:00:00Z'),
                            updatedAt: new Date('2026-12-14T00:00:00Z'),
                        }
                    },
                },
            })) as any
    })

    afterEach(() => {
        E2BSandboxService.resetMockClient()
        prisma.session.findUnique = real.sessionFindUnique
        prisma.session.update = real.sessionUpdate
        prisma.pullRequestSettings.findUnique = real.prSettingsFindUnique
        prisma.$transaction = real.transaction
    })

    it('gets the pushed task branch back before the branch checkout, and says so', async () => {
        useSession({
            vmId: 'sb-old',
            repoUrl: 'https://github.com/acme/app.git',
            branch: 'main',
            prBranch: BRANCH,
        })
        E2BSandboxService.setMockClient({ create: async () => newSandbox('sb-new') })

        const result = await E2BSandboxService.provisionSandbox({
            sessionId: SESSION,
            backoffDelays: [1, 1, 1],
        })

        const clone = commands.findIndex((command) => command.includes('git clone'))
        const restore = commands.findIndex((command) =>
            command.includes('git ls-remote --exit-code --heads origin')
        )
        const checkout = commands.findIndex((command) =>
            command.includes(`git checkout -B '${BRANCH}'`)
        )
        expect(clone).toBeGreaterThanOrEqual(0)
        expect(restore).toBeGreaterThan(clone)
        expect(checkout).toBeGreaterThan(restore)
        expect(commands[restore]).toContain(`B='${BRANCH}'`)

        // the agent of the run reads it, and the chat has one SYSTEM row with the line
        expect(result.sandboxNote).toContain(`The branch ${BRANCH} is back`)
        expect(noticeRows).toHaveLength(1)
        expect(noticeRows[0]).toMatchObject({ sessionId: SESSION, role: 'SYSTEM', sequence: 7 })
        expect(noticeRows[0].blocks).toEqual([
            {
                type: 'notice',
                kind: 'sandbox_replaced',
                text: `This session has a new sandbox. The branch ${BRANCH} is back. Work that was not pushed is gone.`,
                toldAgent: true,
            },
        ])
    })

    it('the first sandbox of a session says nothing', async () => {
        restoreOutput = 'TASK_BRANCH_ABSENT\n'
        useSession({
            vmId: null,
            repoUrl: 'https://github.com/acme/app.git',
            branch: 'main',
            prBranch: BRANCH,
        })
        E2BSandboxService.setMockClient({ create: async () => newSandbox('sb-first') })

        const result = await E2BSandboxService.provisionSandbox({
            sessionId: SESSION,
            backoffDelays: [1, 1, 1],
        })

        expect(result.sandboxNote).toBeUndefined()
        expect(noticeRows).toEqual([])
        expect(commands.some((command) => command.includes(`git checkout -B '${BRANCH}'`))).toBe(
            true
        )
    })

    it('says the files start from the base when nothing was pushed', async () => {
        restoreOutput = 'TASK_BRANCH_ABSENT\n'
        useSession({
            vmId: 'sb-old',
            repoUrl: 'https://github.com/acme/app.git',
            branch: 'develop',
            prBranch: BRANCH,
        })
        E2BSandboxService.setMockClient({ create: async () => newSandbox('sb-new') })

        const result = await E2BSandboxService.provisionSandbox({
            sessionId: SESSION,
            backoffDelays: [1, 1, 1],
        })

        expect(result.sandboxNote).toContain(
            'No work was pushed, so the files start from develop again.'
        )
    })

    it('a session with no repository is told that its files are gone', async () => {
        useSession({ vmId: 'sb-old', prBranch: BRANCH })
        E2BSandboxService.setMockClient({ create: async () => newSandbox('sb-new') })

        const result = await E2BSandboxService.provisionSandbox({
            sessionId: SESSION,
            backoffDelays: [1, 1, 1],
        })

        expect(commands.some((command) => command.includes('git ls-remote'))).toBe(false)
        expect(result.sandboxNote).toContain('It has no repository, so the earlier files are gone.')
        expect(noticeRows).toHaveLength(1)
    })

    it('a start from the Computer tab leaves the row for the agent of the next run', async () => {
        useSession({
            vmId: 'sb-old',
            repoUrl: 'https://github.com/acme/app.git',
            branch: 'main',
            prBranch: BRANCH,
        })
        E2BSandboxService.setMockClient({ create: async () => newSandbox('sb-new') })

        await E2BSandboxService.provisionSandbox({
            sessionId: SESSION,
            backoffDelays: [1, 1, 1],
            withoutRun: true,
        })

        expect(noticeRows).toHaveLength(1)
        expect(noticeRows[0].blocks[0].toldAgent).toBeUndefined()
    })

    it('a resume that E2B answers with not found starts a new sandbox with the branch', async () => {
        useSession({
            vmId: 'sb-old',
            repoUrl: 'https://github.com/acme/app.git',
            branch: 'main',
            prBranch: BRANCH,
        })
        let resumes = 0
        E2BSandboxService.setMockClient({
            resume: async () => {
                resumes += 1
                throw Object.assign(new Error('Paused sandbox sb-old not found'), {
                    name: 'SandboxNotFoundError',
                })
            },
            create: async () => newSandbox('sb-new'),
        })

        const result = await E2BSandboxService.resumeSandbox({
            sessionId: SESSION,
            snapshotId: 'sb-old',
        })

        // gone is not tried again
        expect(resumes).toBe(1)
        expect(result.sandboxId).toBe('sb-new')
        expect(result.sandboxNote).toContain(`The branch ${BRANCH} is back`)
    })

    it('a resume that fails once for a passing reason is tried again, with no new sandbox', async () => {
        useSession({ vmId: 'sb-old' })
        let resumes = 0
        let created = 0
        E2BSandboxService.setMockClient({
            resume: async () => {
                resumes += 1
                if (resumes === 1) throw new Error('socket hang up')
                return { sandboxId: 'sb-old' }
            },
            create: async () => {
                created += 1
                return newSandbox('sb-new')
            },
        })

        const result = await E2BSandboxService.resumeSandbox({
            sessionId: SESSION,
            snapshotId: 'sb-old',
        })

        expect(resumes).toBe(2)
        expect(created).toBe(0)
        expect(result.sandboxId).toBe('sb-old')
        expect(result.sandboxNote).toBeUndefined()
        expect(noticeRows).toEqual([])
    })

    it('a resume that keeps failing ends the run with an error and keeps the sandbox', async () => {
        useSession({ vmId: 'sb-old' })
        let resumes = 0
        let created = 0
        E2BSandboxService.setMockClient({
            resume: async () => {
                resumes += 1
                throw new Error('request timed out')
            },
            create: async () => {
                created += 1
                return newSandbox('sb-new')
            },
        })

        await expect(
            E2BSandboxService.resumeSandbox({ sessionId: SESSION, snapshotId: 'sb-old' })
        ).rejects.toThrow(WAKE_FAILED_WORDS)
        expect(resumes).toBe(3)
        expect(created).toBe(0)
    })

    it('opens the sandbox of an admin stop for a backup, and gives null when it cannot', async () => {
        const sandbox = { sandboxId: 'sb-paused' }
        E2BSandboxService.setMockClient({ connectById: async () => sandbox })
        expect(
            await E2BSandboxService.openSandboxForBackup({
                sessionId: 'sess-other',
                sandboxId: 'sb-paused',
            })
        ).toBe(sandbox)

        E2BSandboxService.setMockClient({
            connectById: async () => {
                throw new Error('e2b is down')
            },
        })
        expect(
            await E2BSandboxService.openSandboxForBackup({
                sessionId: 'sess-other',
                sandboxId: 'sb-paused',
            })
        ).toBeNull()
        expect(
            await E2BSandboxService.openSandboxForBackup({
                sessionId: 'sess-other',
                sandboxId: 'mock-sandbox-sess-other',
            })
        ).toBeNull()
    })
})
