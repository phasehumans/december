import { prisma } from '@december/database'
import { setAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { setMockComputers } from '../../src/modules/platform/platform.utils'
import { sessionService } from '../../src/modules/session/session.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// E1-A, E2, E3 and the 7-day cleanup: which computers are deleted, and that sessions stay
describe('computer cleanup - integration', () => {
    const stamp = Date.now()
    const DAY = 24 * 60 * 60 * 1000
    let owner: { userId: string; token: string }
    let queued: Array<{ name: string; data: any; attempts?: number }> = []

    const as = (token: string) => ({
        post: (path: string) =>
            request(app)
                .post(`/api/v1${path}`)
                .set('Authorization', `Bearer ${token}`)
                .set('X-Forwarded-For', getRandomIP()),
        patch: (path: string) =>
            request(app)
                .patch(`/api/v1${path}`)
                .set('Authorization', `Bearer ${token}`)
                .set('X-Forwarded-For', getRandomIP()),
    })

    const seed = async (data: Record<string, unknown>, idleDays = 0) => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'cleanup', ...data },
        })
        if (idleDays > 0) {
            const at = new Date(Date.now() - idleDays * DAY)
            await prisma.$executeRaw`UPDATE "Session" SET "updatedAt" = ${at}, "vmLastActivityAt" = ${at} WHERE "id" = ${session.id}`
        }
        return session
    }

    const stops = () =>
        queued
            .filter((job) => job.name === 'sandbox_control' && job.data.action === 'stop')
            .map((job) => ({ sandboxId: job.data.sandboxId, backup: job.data.backup === true }))

    beforeAll(async () => {
        setAgentQueue({
            add: async (name: string, data: any, options?: { attempts?: number }) => {
                queued.push({ name, data, attempts: options?.attempts })
                return { id: `job-${queued.length}` }
            },
        } as any)
        owner = await createSignedInUser({ email: `computer-cleanup-${stamp}@example.com` })
    })

    beforeEach(async () => {
        queued = []
        setMockComputers(null)
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
    })

    afterAll(async () => {
        setAgentQueue(null)
        setMockComputers(null)
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await cleanupTestUser({ id: owner.userId })
    })

    describe('archive by hand (E1-A)', () => {
        it('deletes the paused computer after a backup and keeps the session', async () => {
            const session = await seed({ vmId: `vm-a-${stamp}`, sandboxStatus: 'PAUSED' })

            const res = await as(owner.token).patch(`/session/${session.id}/archive`)

            expect(res.status).toBe(200)
            expect(stops()).toEqual([{ sandboxId: `vm-a-${stamp}`, backup: true }])
            const kept = await prisma.session.findUnique({ where: { id: session.id } })
            expect(kept?.isArchived).toBe(true)
        })

        it('leaves a computer whose agent works', async () => {
            const session = await seed({
                vmId: `vm-w-${stamp}`,
                sandboxStatus: 'RUNNING',
                vmStatus: 'RUNNING',
            })

            await as(owner.token).patch(`/session/${session.id}/archive`)

            expect(stops()).toEqual([])
        })
    })

    describe('deleteIdleComputers (7 days)', () => {
        it('deletes paused computers with no activity for 7 days, archived, pinned or not', async () => {
            await seed({ vmId: `vm-old-${stamp}`, sandboxStatus: 'PAUSED' }, 8)
            await seed({ vmId: `vm-merged-${stamp}`, sandboxStatus: 'PAUSED', isArchived: true }, 9)
            await seed(
                { vmId: `vm-pin-${stamp}`, sandboxStatus: 'PAUSED', pinnedAt: new Date() },
                10
            )
            await seed({ vmId: `vm-new-${stamp}`, sandboxStatus: 'PAUSED' }, 3)
            await seed({ vmId: `vm-stopped-${stamp}`, sandboxStatus: 'STOPPED' }, 20)
            await seed({ vmId: `vm-run-${stamp}`, sandboxStatus: 'RUNNING' }, 20)

            const result = await sessionService.deleteIdleComputers({
                before: new Date(Date.now() - 7 * DAY),
            })

            expect(result.queued).toBe(3)
            // a stop that fails at E2B is tried again (#673)
            expect(queued.map((job) => job.attempts)).toEqual([3, 3, 3])
            expect(
                stops()
                    .map((stop) => stop.sandboxId)
                    .sort()
            ).toEqual([`vm-merged-${stamp}`, `vm-old-${stamp}`, `vm-pin-${stamp}`].sort())
            expect(stops().every((stop) => stop.backup)).toBe(true)
            // the sessions stay
            expect(await prisma.session.count({ where: { userId: owner.userId } })).toBe(6)
        })
    })

    describe('purgeExpiredSessions (E2, deleted 30 days after the archive)', () => {
        const archivedDaysAgo = (days: number) => ({
            isArchived: true,
            archivedAt: new Date(Date.now() - days * DAY),
        })
        const purge = () =>
            sessionService.purgeExpiredSessions({ before: new Date(Date.now() - 30 * DAY) })
        const exists = async (id: string) =>
            (await prisma.session.findUnique({ where: { id } })) !== null

        it('queues the computer delete before the session goes', async () => {
            const session = await seed(
                { vmId: `vm-purge-${stamp}`, sandboxStatus: 'PAUSED', ...archivedDaysAgo(31) },
                40
            )

            const result = await purge()

            expect(result.deleted).toBeGreaterThanOrEqual(1)
            expect(stops()).toContainEqual({ sandboxId: `vm-purge-${stamp}`, backup: false })
            expect(await exists(session.id)).toBe(false)
        })

        it('keeps sessions that are not archived, however old', async () => {
            const old = await seed({}, 90)

            await purge()

            expect(await exists(old.id)).toBe(true)
        })

        it('keeps sessions archived less than 30 days ago, even when changed long ago', async () => {
            const recent = await seed(archivedDaysAgo(29), 60)

            await purge()

            expect(await exists(recent.id)).toBe(true)
        })

        it('keeps an archived session whose pull request is open or draft', async () => {
            const open = await seed({ prNumber: 1, prState: 'open', ...archivedDaysAgo(40) }, 40)
            const draft = await seed({ prNumber: 2, prState: 'draft', ...archivedDaysAgo(40) }, 40)
            const merged = await seed(
                { prNumber: 3, prState: 'merged', ...archivedDaysAgo(40) },
                40
            )

            await purge()

            expect(await exists(open.id)).toBe(true)
            expect(await exists(draft.id)).toBe(true)
            expect(await exists(merged.id)).toBe(false)
        })

        it('keeps pinned sessions and sessions whose computer runs', async () => {
            const pinned = await seed({ pinnedAt: new Date(), ...archivedDaysAgo(40) }, 40)
            const running = await seed(
                { vmId: `vm-busy-${stamp}`, sandboxStatus: 'RUNNING', ...archivedDaysAgo(40) },
                40
            )

            await purge()

            expect(await exists(pinned.id)).toBe(true)
            expect(await exists(running.id)).toBe(true)
        })

        it('archive sets the date and unarchive clears it, so the session is kept', async () => {
            const session = await seed({}, 10)

            const archived = await as(owner.token).patch(`/session/${session.id}/archive`)
            expect(archived.status).toBe(200)
            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row?.archivedAt).toBeInstanceOf(Date)

            const back = await as(owner.token).patch(`/session/${session.id}/unarchive`)
            expect(back.status).toBe(200)
            const after = await prisma.session.findUnique({ where: { id: session.id } })
            expect(after?.isArchived).toBe(false)
            expect(after?.archivedAt).toBeNull()
        })
    })

    describe('sweepStrayComputers (E3)', () => {
        it('deletes old tagged computers no session holds, and nothing else', async () => {
            const held = await seed({ vmId: `vm-held-${stamp}`, sandboxStatus: 'PAUSED' })
            const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
            const killed: string[] = []
            setMockComputers(
                async () => [
                    {
                        sandboxId: `vm-held-${stamp}`,
                        state: 'paused',
                        startedAt: old,
                        metadata: { env: 'test' },
                    },
                    {
                        sandboxId: `vm-gone-${stamp}`,
                        state: 'paused',
                        startedAt: old,
                        metadata: { env: 'test' },
                    },
                    {
                        sandboxId: `vm-fresh-${stamp}`,
                        state: 'running',
                        startedAt: new Date(),
                        metadata: { env: 'test' },
                    },
                    {
                        sandboxId: `vm-dev-${stamp}`,
                        state: 'paused',
                        startedAt: old,
                        metadata: { env: 'dev' },
                    },
                ],
                async (sandboxId) => {
                    killed.push(sandboxId)
                }
            )

            const result = await sessionService.sweepStrayComputers({ tag: 'test' })

            expect(killed).toEqual([`vm-gone-${stamp}`])
            expect(result.deleted).toBe(1)
            expect(held.vmId).toBe(`vm-held-${stamp}`)
        })
    })
})
