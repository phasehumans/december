import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { prismaSavedConversationStore } from '../../src/saved-conversation'
import { announceReplacedSandbox, sandboxReplacedNotice } from '../../src/task-branch'

/**
 * The chat row of a replaced sandbox in the real database: its place in the chat, what the
 * open tabs get, and which rows the agent of a later run reads.
 */
describe('the chat row of a replaced sandbox (database)', () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    let userId = ''
    let sessionId = ''

    beforeAll(async () => {
        const user = await prisma.user.create({
            data: { name: 'sandbox notice', email: `worker-sandbox-notice-${stamp}@example.com` },
        })
        userId = user.id
        const session = await prisma.session.create({ data: { userId, title: 'notice' } })
        sessionId = session.id
        await prisma.message.create({
            data: { sessionId, role: 'USER', content: 'fix the bug', sequence: 1, status: 'done' },
        })
    })

    afterAll(async () => {
        await prisma.session.deleteMany({ where: { userId } })
        await prisma.user.delete({ where: { id: userId } })
    })

    it('is saved after the last message, and the open tabs get the same row', async () => {
        const events: any[] = []
        const content = await announceReplacedSandbox({
            sessionId,
            work: 'restored',
            branch: 'december/notice',
            baseBranch: 'main',
            runFollows: true,
            publish: async (event) => {
                events.push(event)
            },
        })

        const rows = await prisma.message.findMany({
            where: { sessionId },
            orderBy: { sequence: 'asc' },
        })
        expect(rows.map((row) => [row.role, row.sequence])).toEqual([
            ['USER', 1],
            ['SYSTEM', 2],
        ])
        const words = sandboxReplacedNotice({
            work: 'restored',
            branch: 'december/notice',
            baseBranch: 'main',
        })
        expect(rows[1]?.content).toBe(words.content)
        expect(content).toBe(words.content)
        expect(rows[1]?.blocks).toEqual([
            { type: 'notice', kind: 'sandbox_replaced', text: words.text, toldAgent: true },
        ])

        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            type: 'ChatNotice',
            sessionId,
            message: { id: rows[1]?.id, role: 'SYSTEM', sequence: 2, status: 'done' },
        })
        expect(events[0].message.blocks[0].text).toBe(words.text)
    })

    it('a later run reads only the row no run told the agent', async () => {
        // a start from the Computer tab: no run follows, so the next run reads the row
        await announceReplacedSandbox({
            sessionId,
            work: 'no_repo',
            branch: 'december/notice',
            baseBranch: 'main',
            runFollows: false,
            publish: async () => {},
        })

        const notices = await prismaSavedConversationStore.findNotices!(sessionId, 1, 100)

        expect(notices).toHaveLength(1)
        expect(notices[0]).toContain('It has no repository')
        const last = await prisma.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
        })
        expect(last?.sequence).toBe(3)
    })

    it('two rows saved at the same time get two sequences', async () => {
        const save = () =>
            announceReplacedSandbox({
                sessionId,
                work: 'unknown',
                branch: 'december/notice',
                baseBranch: 'main',
                runFollows: true,
                publish: async () => {},
            })
        await Promise.all([save(), save()])

        const sequences = (
            await prisma.message.findMany({ where: { sessionId }, orderBy: { sequence: 'asc' } })
        ).map((row) => row.sequence)
        expect(sequences).toEqual([1, 2, 3, 4, 5])
    })

    it('a session that is gone saves nothing and does not throw', async () => {
        const events: any[] = []
        const content = await announceReplacedSandbox({
            sessionId: '00000000-0000-4000-8000-000000000000',
            work: 'restored',
            branch: 'december/notice',
            baseBranch: 'main',
            runFollows: true,
            publish: async (event) => {
                events.push(event)
            },
        })

        expect(events).toEqual([])
        expect(content).toContain('This session has a new sandbox.')
    })
})
