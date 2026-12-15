import { describe, it, expect, afterEach } from 'bun:test'

import { memoryRepository } from '../../src/modules/memory/memory.repository'
import {
    memoryContentSchema,
    memoryIdParamsSchema,
    memoryUpdateSchema,
} from '../../src/modules/memory/memory.schema'
import { memoryService } from '../../src/modules/memory/memory.service'
import { isOverUserTotal, memoryLengthError } from '../../src/modules/memory/memory.utils'
import { AppError } from '../../src/shared/appError'

// the memory service with its repository replaced: the edge cases a real database makes hard
// to reach (rows of another user, old rows over the limits)

const row = (content: string, source: 'user' | 'agent' = 'user', id = content.slice(0, 8)) => ({
    id,
    userId: 'u1',
    content,
    source,
    enabled: true,
    sessionId: null,
    sessionTitle: null,
    createdAt: new Date(),
    updatedAt: new Date(),
})

const original = { ...memoryRepository }

afterEach(() => {
    Object.assign(memoryRepository, original)
})

const statusOf = async (work: Promise<unknown>) => {
    try {
        await work
        return 200
    } catch (error) {
        return error instanceof AppError ? error.statusCode : 500
    }
}

describe('memoryService.addMemory', () => {
    it('refuses a new memory at the limit of 100, from the user and December together', async () => {
        memoryRepository.countMemories = (async () => 100) as any
        let created = false
        memoryRepository.createMemory = (async () => {
            created = true
        }) as any
        expect(await statusOf(memoryService.addMemory({ userId: 'u1', content: 'x' }))).toBe(409)
        expect(created).toBe(false)
    })

    it('takes a memory of 16 KiB from the user', async () => {
        memoryRepository.countMemories = (async () => 0) as any
        memoryRepository.findMemories = (async () => []) as any
        const content = 'x'.repeat(16 * 1024)
        memoryRepository.createMemory = (async (data: { content: string }) =>
            row(data.content)) as any
        const { memory } = await memoryService.addMemory({ userId: 'u1', content })
        expect(memory.content).toBe(content)
        expect(memory.source).toBe('user')
        expect(memory.enabled).toBe(true)
    })

    it('keeps the memories from the user to 32 KiB together', async () => {
        memoryRepository.countMemories = (async () => 2) as any
        memoryRepository.findMemories = (async () => [
            row('a'.repeat(16 * 1024)),
            row('b'.repeat(16 * 1024)),
            // December's notes do not count
            row('c'.repeat(500), 'agent'),
        ]) as any
        let created = false
        memoryRepository.createMemory = (async () => {
            created = true
        }) as any
        expect(await statusOf(memoryService.addMemory({ userId: 'u1', content: 'x' }))).toBe(400)
        expect(created).toBe(false)
    })
})

describe('memoryService.updateMemory', () => {
    it('answers 404 for a memory of another user, and changes nothing', async () => {
        memoryRepository.findMemory = (async () => null) as any
        let updated = false
        memoryRepository.updateMemory = (async () => {
            updated = true
        }) as any
        const status = await statusOf(
            memoryService.updateMemory({ userId: 'u2', id: 'm1', content: 'x' })
        )
        expect(status).toBe(404)
        expect(updated).toBe(false)

        memoryRepository.deleteMemory = (async () => ({ count: 0 })) as any
        expect(await statusOf(memoryService.deleteMemory({ userId: 'u2', id: 'm1' }))).toBe(404)
    })

    it("keeps December's memories at 500 characters, also when the user edits them", async () => {
        memoryRepository.findMemory = (async () => row('note', 'agent')) as any
        let updated = false
        memoryRepository.updateMemory = (async () => {
            updated = true
        }) as any
        const status = await statusOf(
            memoryService.updateMemory({ userId: 'u1', id: 'note', content: 'x'.repeat(501) })
        )
        expect(status).toBe(400)
        expect(updated).toBe(false)
    })

    it('turns a memory off without touching its text', async () => {
        memoryRepository.findMemory = (async () => row('use bun')) as any
        let change: unknown = null
        memoryRepository.updateMemory = (async (_id: string, data: object) => {
            change = data
            return { ...row('use bun'), enabled: false }
        }) as any
        const { memory } = await memoryService.updateMemory({
            userId: 'u1',
            id: 'use bun',
            enabled: false,
        })
        expect(change).toEqual({ enabled: false })
        expect(memory.enabled).toBe(false)
    })

    it('lets an account over the total (old rows) shorten a memory', async () => {
        const big = row('a'.repeat(30 * 1024), 'user', 'big')
        memoryRepository.findMemory = (async () => big) as any
        memoryRepository.findMemories = (async () => [big, row('b'.repeat(10 * 1024))]) as any
        memoryRepository.updateMemory = (async (_id: string, data: { content: string }) => ({
            ...big,
            content: data.content,
        })) as any
        const { memory } = await memoryService.updateMemory({
            userId: 'u1',
            id: 'big',
            content: 'short',
        })
        expect(memory.content).toBe('short')
        // and not grow one
        const status = await statusOf(
            memoryService.updateMemory({ userId: 'u1', id: 'big', content: 'a'.repeat(31 * 1024) })
        )
        expect(status).toBe(400)
    })
})

describe('memoryService.listMemories', () => {
    it('reads the switch as off for a user that is gone', async () => {
        memoryRepository.findMemories = (async () => []) as any
        memoryRepository.findMemoryEnabled = (async () => false) as any
        expect(await memoryService.listMemories({ userId: 'gone' })).toEqual({
            enabled: false,
            memories: [],
        })
    })

    it('never returns the user id', async () => {
        memoryRepository.findMemories = (async () => [row('x')]) as any
        memoryRepository.findMemoryEnabled = (async () => true) as any
        const { memories } = await memoryService.listMemories({ userId: 'u1' })
        expect(Object.keys(memories[0] ?? {}).sort()).toEqual([
            'content',
            'createdAt',
            'enabled',
            'id',
            'sessionId',
            'sessionTitle',
            'source',
            'updatedAt',
        ])
    })
})

describe('memory limits', () => {
    it('check the length by source', () => {
        expect(memoryLengthError('agent', 'x'.repeat(500))).toBeNull()
        expect(memoryLengthError('agent', 'x'.repeat(501))).not.toBeNull()
        expect(memoryLengthError('user', 'x'.repeat(16 * 1024))).toBeNull()
        expect(memoryLengthError('user', 'é'.repeat(8193))).not.toBeNull()
    })

    it('allow a change that does not grow the total', () => {
        const memories = [row('a'.repeat(40 * 1024))]
        expect(isOverUserTotal({ memories, before: 'abc', after: 'ab' })).toBe(false)
        expect(isOverUserTotal({ memories, before: '', after: 'x' })).toBe(true)
        expect(isOverUserTotal({ memories: [], before: '', after: 'x' })).toBe(false)
    })
})

describe('memory schemas', () => {
    it('trim the text and take up to 16 KiB', () => {
        expect(memoryContentSchema.parse({ content: '  a  ' }).content).toBe('a')
        expect(memoryContentSchema.safeParse({ content: 'x'.repeat(16 * 1024) }).success).toBe(true)
        expect(memoryContentSchema.safeParse({ content: 'x'.repeat(16 * 1024 + 1) }).success).toBe(
            false
        )
        expect(memoryContentSchema.safeParse({ content: '   ' }).success).toBe(false)
    })

    it('take the text, the switch or both in an edit, and nothing else', () => {
        expect(memoryUpdateSchema.safeParse({ enabled: false }).success).toBe(true)
        expect(memoryUpdateSchema.safeParse({ content: 'x' }).success).toBe(true)
        expect(memoryUpdateSchema.safeParse({ content: 'x', enabled: true }).success).toBe(true)
        expect(memoryUpdateSchema.safeParse({}).success).toBe(false)
        expect(memoryUpdateSchema.safeParse({ enabled: 'no' }).success).toBe(false)
        expect(memoryUpdateSchema.safeParse({ source: 'agent' }).success).toBe(false)
    })

    it('take a uuid id only', () => {
        expect(memoryIdParamsSchema.safeParse({ id: '../x' }).success).toBe(false)
        expect(
            memoryIdParamsSchema.safeParse({ id: '00000000-0000-4000-8000-000000000000' }).success
        ).toBe(true)
    })
})
