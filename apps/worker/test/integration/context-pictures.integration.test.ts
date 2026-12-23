import { prisma } from '@december/database'
import { normalizeForAnthropic } from '@december/providers'
import { TOOL_IMAGE_MARKER } from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import {
    loadSavedConversation,
    prismaSavedConversationStore,
    savedConversationRepository,
    type SavedConversationStore,
} from '../../src/saved-conversation'

import type { AgentMessage, ToolImage } from '@december/shared'

/**
 * #688: a run that follows a run with screenshots sends the same messages, so the prompt
 * cache is read past the system prompt. Goes through the real jsonb column.
 */
describe('the live screenshots of a saved conversation (database)', () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const files = new Map<string, Uint8Array>()
    let puts = 0
    let failPut = false
    const store: SavedConversationStore = {
        ...prismaSavedConversationStore,
        pictures: {
            put: async ({ key, bytes }) => {
                puts++
                if (failPut) throw new Error('store down')
                files.set(key, bytes)
            },
            load: async (key) => files.get(key) ?? null,
            remove: async (key) => {
                files.delete(key)
            },
        },
    }
    let userId = ''
    let sessionId = ''

    const image = (text: string): ToolImage => ({
        mediaType: 'image/jpeg',
        data: Buffer.from(text).toString('base64'),
    })
    const step = (n: number): AgentMessage[] => [
        {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: `tu_${n}`, name: 'computer', input: '{"content":"x","id":1}' }],
            providerBlocks: {
                provider: 'anthropic',
                blocks: [
                    { type: 'thinking', thinking: 'look', signature: 'sig' },
                    {
                        type: 'tool_use',
                        id: `tu_${n}`,
                        name: 'computer',
                        // jsonb would sort these keys
                        input: { content: 'x', path: 'a.ts', id: 1 },
                    },
                ],
            },
        },
        { role: 'tool', toolCallId: `tu_${n}`, content: `shot ${n}`, images: [image(`IMG${n}`)] },
    ]
    const conversation = (): AgentMessage[] => [
        { role: 'user', content: 'open the app' },
        ...step(1),
        ...step(2),
        { role: 'assistant', content: 'done' },
    ]
    const repository = () =>
        savedConversationRepository({
            store,
            sessionId,
            contextStartSequence: 0,
            throughSequence: 1,
        })
    const load = (now?: number) =>
        loadSavedConversation({
            store,
            sessionId,
            contextStartSequence: 0,
            userMessageSequence: 3,
            now,
        })
    const sent = (messages: AgentMessage[]) => JSON.stringify(normalizeForAnthropic(messages))

    beforeAll(async () => {
        const user = await prisma.user.create({
            data: { name: 'pictures', email: `worker-context-pictures-${stamp}@example.com` },
        })
        userId = user.id
        const session = await prisma.session.create({ data: { userId, title: 'pictures' } })
        sessionId = session.id
        await prisma.message.create({
            data: { sessionId, role: 'USER', content: 'open the app', sequence: 1, status: 'done' },
        })
    })

    beforeEach(() => {
        files.clear()
        puts = 0
        failPut = false
    })

    afterAll(async () => {
        await prisma.session.deleteMany({ where: { userId } })
        await prisma.user.delete({ where: { id: userId } })
    })

    it('a quick next run sends the same bytes to the provider', async () => {
        const messages = conversation()
        await repository().saveContext('s', messages)
        const loaded = await load()
        expect(sent(loaded!)).toBe(sent(messages))
        expect(sent(loaded!)).toContain(image('IMG1').data)
    })

    it('the row holds keys, not base64, and each picture is stored once a run', async () => {
        const messages = conversation()
        const repo = repository()
        await repo.saveContext('s', messages)
        await repo.saveContext('s', messages)
        expect(puts).toBe(2)
        const row = await prisma.agentContext.findUnique({ where: { sessionId } })
        expect(JSON.stringify(row?.messages)).not.toContain(image('IMG1').data)
        for (const key of files.keys()) {
            expect(key.startsWith(`sessions/${sessionId}/context/`)).toBe(true)
        }
    })

    it('a late next run gets markers, and the pictures are removed', async () => {
        await repository().saveContext('s', conversation())
        const loaded = await load(Date.now() + 5 * 60_000)
        const tools = loaded!.filter((message) => message.role === 'tool')
        expect(tools.map((message) => message.content)).toEqual([
            `shot 1\n${TOOL_IMAGE_MARKER}`,
            `shot 2\n${TOOL_IMAGE_MARKER}`,
        ])
        expect(tools.some((message) => message.images)).toBe(false)
        await Bun.sleep(0)
        expect(files.size).toBe(0)
    })

    it('a picture that is gone or was never stored becomes a marker', async () => {
        await repository().saveContext('s', conversation())
        files.delete([...files.keys()][0]!)
        const gone = (await load())!.filter((message) => message.role === 'tool')
        expect(gone.filter((message) => message.images)).toHaveLength(1)

        failPut = true
        await repository().saveContext('s', conversation())
        const failed = (await load())!.filter((message) => message.role === 'tool')
        expect(failed[0]).toMatchObject({ content: `shot 1\n${TOOL_IMAGE_MARKER}` })
        expect(failed[0]?.images).toBeUndefined()
    })

    it('a picture cut from the context is removed from the file store', async () => {
        const messages = conversation()
        const repo = repository()
        await repo.saveContext('s', messages)
        expect(files.size).toBe(2)
        const { images: _images, ...cut } = messages[2]!
        await repo.saveContext(
            's',
            messages.map((message, index) => (index === 2 ? cut : message))
        )
        expect(files.size).toBe(1)
    })
})
