import { prisma } from '@december/database'
import { afterEach, describe, it, expect } from 'bun:test'

import {
    createMemoryTool,
    loadAccountContext,
    memoryHandle,
    prismaMemoryStore,
    withAccountContext,
    type MemoryStore,
} from '../../src/account-context'

import type { ToolExecuteContext } from '@december/shared'

// the memory of a cloud run: what reaches the system prompt, and what the memory tool may
// read and write

const ctx = {} as ToolExecuteContext

/** an in-memory store with the rows of two users */
const fakeStore = (enabled = true) => {
    const rows = new Map<string, { userId: string; content: string; sessionId: string | null }>()
    let next = 0
    const state = { enabled }
    const store: MemoryStore = {
        isEnabled: async () => state.enabled,
        count: async (userId) => [...rows.values()].filter((row) => row.userId === userId).length,
        create: async (row) => {
            const id = `id-${++next}`
            rows.set(id, { userId: row.userId, content: row.content, sessionId: row.sessionId })
            return { id, content: row.content }
        },
        update: async (userId, id, content) => {
            const row = rows.get(id)
            if (!row || row.userId !== userId) return false
            row.content = content
            return true
        },
        remove: async (userId, id) => {
            const row = rows.get(id)
            if (!row || row.userId !== userId) return false
            rows.delete(id)
            return true
        },
    }
    return { store, rows, state }
}

describe('withAccountContext', () => {
    it('puts one Memory section first: the user memories, then the notes, then the user rules', () => {
        const text = withAccountContext({
            context: {
                userMemories: ['no em dashes'],
                memoryEnabled: true,
                memories: [
                    { id: 'a', content: 'prefers bun' },
                    { id: 'b', content: 'works on acme/web' },
                ],
            },
            userRules: '## Skills\nwrite-tests',
        })
        const memory = text.indexOf('# Memory')
        const fromUser = text.indexOf('## From the user')
        const notes = text.indexOf('## Your notes')
        const skills = text.indexOf('## Skills')
        expect(memory).toBe(0)
        expect(fromUser).toBeGreaterThan(memory)
        expect(notes).toBeGreaterThan(fromUser)
        expect(skills).toBeGreaterThan(notes)
        expect(text.match(/^# Memory$/gm)).toHaveLength(1)
        expect(text).toContain('- no em dashes')
        expect(text).toContain('- [m1] prefers bun')
        expect(text).toContain('- [m2] works on acme/web')
        expect(text).not.toContain('Account rules')
    })

    it("keeps the user's memories and leaves December's notes out while saving is off", () => {
        const text = withAccountContext({
            context: {
                userMemories: ['use bun'],
                memoryEnabled: false,
                memories: [{ id: 'a', content: 'prefers bun' }],
            },
            userRules: undefined,
        })
        expect(text).toContain('- use bun')
        expect(text).not.toContain('prefers bun')
        expect(text).not.toContain('[m1]')
        expect(text).not.toContain('memory tool')
    })

    it('is empty with nothing to read', () => {
        const text = withAccountContext({
            context: { userMemories: [], memoryEnabled: false, memories: [] },
            userRules: undefined,
        })
        expect(text).toBe('')
    })
})

describe('createMemoryTool', () => {
    const make = (store: MemoryStore, memories = [{ id: 'old-1', content: 'old fact' }]) =>
        createMemoryTool({
            userId: 'u1',
            sessionId: 's1',
            sessionTitle: 'fix build',
            memories,
            secretValues: ['sk-live-123456', 'abc'],
            store,
        })

    it('saves a memory with the session it came from, and gives it the next handle', async () => {
        const { store, rows } = fakeStore()
        const tool = make(store)
        expect(await tool.execute({ action: 'save', content: '  prefers  bun ' }, ctx)).toBe(
            'Saved as m2.'
        )
        const saved = [...rows.values()][0]
        expect(saved).toEqual({ userId: 'u1', content: 'prefers bun', sessionId: 's1' })
    })

    it('updates and deletes by handle, and never reuses a handle', async () => {
        const { store, rows } = fakeStore()
        const tool = make(store, [])
        await tool.execute({ action: 'save', content: 'one' }, ctx)
        await tool.execute({ action: 'save', content: 'two' }, ctx)
        expect(await tool.execute({ action: 'delete', id: 'm1' }, ctx)).toBe('Deleted m1.')
        expect(await tool.execute({ action: 'save', content: 'three' }, ctx)).toBe('Saved as m3.')
        expect(await tool.execute({ action: 'update', id: 'm2', content: 'TWO' }, ctx)).toBe(
            'Updated m2.'
        )
        expect([...rows.values()].map((row) => row.content).sort()).toEqual(['TWO', 'three'])
        expect(await tool.execute({ action: 'delete', id: 'm1' }, ctx)).toMatch(/^Error/)
    })

    it('cannot reach a memory of another user, even with its row id', async () => {
        const { store, rows } = fakeStore()
        rows.set('theirs', { userId: 'u2', content: 'their fact', sessionId: null })
        const tool = make(store, [{ id: 'theirs', content: 'their fact' }])
        expect(await tool.execute({ action: 'update', id: 'm1', content: 'x' }, ctx)).toBe(
            'Error: note m1 is gone.'
        )
        expect(await tool.execute({ action: 'delete', id: 'theirs' }, ctx)).toMatch(/^Error/)
        expect(rows.get('theirs')?.content).toBe('their fact')
    })

    it('has no handle for a memory from the user, and says it is read-only (M5)', async () => {
        const { store } = fakeStore()
        const tool = make(store, [])
        const reply = await tool.execute({ action: 'delete', id: 'm1' }, ctx)
        expect(reply).toMatch(/^Error: no note m1\./)
        expect(reply).toContain('read-only')
    })

    it('refuses empty, too long and secret text', async () => {
        const { store, rows } = fakeStore()
        const tool = make(store)
        expect(await tool.execute({ action: 'save', content: ' ' }, ctx)).toMatch(/^Error/)
        expect(await tool.execute({ action: 'save', content: 'x'.repeat(501) }, ctx)).toMatch(
            /^Error/
        )
        expect(
            await tool.execute({ action: 'save', content: 'the key is sk-live-123456' }, ctx)
        ).toBe('Error: a memory must not hold a secret value.')
        // a very short secret value is not matched: it would refuse normal words
        expect(await tool.execute({ action: 'save', content: 'abc is fine' }, ctx)).toBe(
            'Saved as m2.'
        )
        expect(await tool.execute({ action: 'forget' } as any, ctx)).toMatch(/^Error/)
        expect(rows.size).toBe(1)
    })

    it('stops when the user turns memory off during the run', async () => {
        const { store, state, rows } = fakeStore()
        const tool = make(store)
        state.enabled = false
        expect(await tool.execute({ action: 'save', content: 'x' }, ctx)).toBe(
            'Error: the user turned off saving memories.'
        )
        expect(rows.size).toBe(0)
    })

    it('keeps the limits of 100 memories and 20 changes a run', async () => {
        const full = fakeStore()
        for (let i = 0; i < 100; i++) {
            full.rows.set(`r${i}`, { userId: 'u1', content: 'x', sessionId: null })
        }
        expect(await make(full.store).execute({ action: 'save', content: 'y' }, ctx)).toMatch(
            /memory is full/
        )

        const { store } = fakeStore()
        const tool = make(store, [])
        for (let i = 0; i < 20; i++) {
            expect(await tool.execute({ action: 'save', content: `f${i}` }, ctx)).toMatch(/^Saved/)
        }
        expect(await tool.execute({ action: 'save', content: 'one more' }, ctx)).toMatch(
            /already changed 20 memories/
        )
    })

    it('names handles from m1', () => {
        expect(memoryHandle(0)).toBe('m1')
        expect(memoryHandle(9)).toBe('m10')
    })
})

describe('loadAccountContext', () => {
    const stamp = Date.now()
    const ids: string[] = []

    afterEach(async () => {
        await prisma.user.deleteMany({ where: { id: { in: ids } } })
    })

    const makeUser = async (memoryEnabled: boolean) => {
        const user = await prisma.user.create({
            data: {
                name: 'ctx',
                email: `ctx-${stamp}-${ids.length}@example.com`,
                memoryEnabled,
            },
        })
        ids.push(user.id)
        return user.id
    }

    it('reads the memories that are on of this user only, newest first, split by source', async () => {
        const userId = await makeUser(true)
        const otherId = await makeUser(true)
        await prisma.userMemory.createMany({
            data: [
                { userId, content: 'old rule', createdAt: new Date('2026-01-01') },
                { userId, content: 'rule off', enabled: false },
                {
                    userId,
                    content: 'older note',
                    source: 'agent',
                    createdAt: new Date('2026-01-02'),
                },
                { userId, content: 'note off', source: 'agent', enabled: false },
                { userId: otherId, content: 'not mine' },
                { userId: otherId, content: 'their note', source: 'agent' },
            ],
        })
        await prisma.userMemory.create({ data: { userId, content: 'new rule' } })
        await prisma.userMemory.create({
            data: { userId, content: 'newer note', source: 'agent' },
        })

        const context = await loadAccountContext(userId)
        expect(context.userMemories).toEqual(['new rule', 'old rule'])
        expect(context.memoryEnabled).toBe(true)
        expect(context.memories.map((row) => row.content)).toEqual(['newer note', 'older note'])
    })

    it("reads the user's memories but not December's while saving is off (M4)", async () => {
        const userId = await makeUser(false)
        await prisma.userMemory.createMany({
            data: [
                { userId, content: 'kept but not read', source: 'agent' },
                { userId, content: 'always followed' },
            ],
        })
        const context = await loadAccountContext(userId)
        expect(context.memoryEnabled).toBe(false)
        expect(context.memories).toEqual([])
        expect(context.userMemories).toEqual(['always followed'])
        expect(await loadAccountContext(undefined)).toEqual({
            userMemories: [],
            memoryEnabled: false,
            memories: [],
        })
    })

    it("lets the database store change only December's own memories (M5)", async () => {
        const userId = await makeUser(true)
        const mine = await prisma.userMemory.create({ data: { userId, content: 'use bun' } })
        const note = await prisma.userMemory.create({
            data: { userId, content: 'uses pnpm', source: 'agent' },
        })
        expect(await prismaMemoryStore.update(userId, mine.id, 'changed')).toBe(false)
        expect(await prismaMemoryStore.remove(userId, mine.id)).toBe(false)
        expect((await prisma.userMemory.findUnique({ where: { id: mine.id } }))?.content).toBe(
            'use bun'
        )
        expect(await prismaMemoryStore.update(userId, note.id, 'uses pnpm 9')).toBe(true)
        expect(await prismaMemoryStore.remove(userId, note.id)).toBe(true)
        const saved = await prismaMemoryStore.create({
            userId,
            content: 'new note',
            sessionId: null,
            sessionTitle: null,
        })
        expect((await prisma.userMemory.findUnique({ where: { id: saved.id } }))?.source).toBe(
            'agent'
        )
    })
})
