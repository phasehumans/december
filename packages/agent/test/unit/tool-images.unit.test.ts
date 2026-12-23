import { TOOL_IMAGE_MARKER, TOOL_IMAGE_NOT_SHOWN } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'

import type { SessionRepository } from '../../src/harness/session-repository'
import type { LLMProvider, Message } from '@december/providers'
import type { AgentEvent, AgentMessage, Tool, ToolOutput } from '@december/shared'

const shot = (n: number) => ({ mediaType: 'image/png' as const, data: `IMG${n}` })

/** a provider that calls `toolName` `calls` times (one call a turn), then answers */
const scriptedLlm = (toolName: string, calls: number) => {
    const seen: Message[][] = []
    const llm: LLMProvider = {
        id: 'anthropic',
        stream: async function* (messages) {
            seen.push(structuredClone(messages))
            if (seen.length <= calls) {
                yield {
                    type: 'tool_call',
                    toolCall: { id: `call_${seen.length}`, name: toolName, input: '{}' },
                }
            } else {
                yield { type: 'text', text: 'Done.' }
            }
        },
    }
    return { llm, seen }
}

const screenshotTool = (): Tool => {
    let n = 0
    return {
        name: 'computer',
        description: 'screen',
        inputSchema: {},
        execute: async (): Promise<ToolOutput> => {
            n++
            return { text: `Took screenshot ${n}`, images: [shot(n)] }
        },
    }
}

const run = async (agent: Agent, prompt: string) => {
    const events: AgentEvent[] = []
    for await (const event of runAgentLoop(agent, prompt)) events.push(event)
    return events
}

const toolMessages = <T extends { role: string }>(messages: T[]) =>
    messages.filter((m) => m.role === 'tool')

describe('tool results with images in the agent loop', () => {
    it('sends the images to a model that reads images and keeps them off events', async () => {
        const { llm, seen } = scriptedLlm('computer', 1)
        const agent = new Agent({
            llm,
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
        })
        const events = await run(agent, 'look at the screen')

        const sent = toolMessages(seen[1]!)
        expect(sent).toHaveLength(1)
        expect(sent[0]!.content).toBe('Took screenshot 1')
        expect(sent[0]!.images).toEqual([shot(1)])

        const result = events.find((e) => e.type === 'ToolCallResult') as any
        expect(result.result.result).toBe('Took screenshot 1')
        expect(result.result.imageCount).toBe(1)
        expect(JSON.stringify(events)).not.toContain('IMG1')
    })

    it('gives a model without image input the note in place of the screenshot', async () => {
        const { llm, seen } = scriptedLlm('computer', 1)
        const agent = new Agent({
            llm: { ...llm, id: 'deepseek' },
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'deepseek-v4-pro' },
        })
        await run(agent, 'look at the screen')

        const sent = toolMessages(seen[1]!)
        expect(sent[0]!.images).toBeUndefined()
        expect(sent[0]!.content).toBe(`Took screenshot 1\n${TOOL_IMAGE_NOT_SHOWN}`)
        // the live context keeps the image: a switch to a model that reads images gets it
        expect(toolMessages(agent.messages)[0]!.images).toEqual([shot(1)])
    })

    it('keeps up to 8 screenshots, so the prompt cache is not written again on each one', async () => {
        const { llm, seen } = scriptedLlm('computer', 8)
        const agent = new Agent({
            llm,
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
        })
        await run(agent, 'click around')

        const last = toolMessages(seen[8]!)
        expect(last.map((m) => m.images?.[0]?.data ?? null)).toEqual([
            'IMG1',
            'IMG2',
            'IMG3',
            'IMG4',
            'IMG5',
            'IMG6',
            'IMG7',
            'IMG8',
        ])
    })

    it('cuts to the newest 3 screenshots in one batch past 8', async () => {
        const { llm, seen } = scriptedLlm('computer', 9)
        const agent = new Agent({
            llm,
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
        })
        await run(agent, 'click around')

        const last = toolMessages(seen[9]!)
        expect(last.map((m) => m.images?.[0]?.data ?? null)).toEqual([
            null,
            null,
            null,
            null,
            null,
            null,
            'IMG7',
            'IMG8',
            'IMG9',
        ])
        expect(last[0]!.content).toBe(`Took screenshot 1\n${TOOL_IMAGE_MARKER}`)
        expect(toolMessages(agent.messages).filter((m) => m.images)).toHaveLength(3)
    })

    it('saves the history with a marker, not the base64', async () => {
        const saves: AgentMessage[][] = []
        const repository: SessionRepository = {
            saveContext: async (_id, messages) => {
                saves.push(structuredClone(messages))
            },
            loadContext: async () => [],
        } as any
        const { llm } = scriptedLlm('computer', 1)
        const agent = new Agent({
            llm,
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
            sessionRepository: repository,
        })
        await run(agent, 'look at the screen')

        expect(saves.length).toBeGreaterThan(0)
        const saved = saves[saves.length - 1]!
        expect(JSON.stringify(saved)).not.toContain('IMG1')
        expect(toolMessages(saved)[0]!.content).toBe(`Took screenshot 1\n${TOOL_IMAGE_MARKER}`)
        // the live context still has it
        expect(toolMessages(agent.messages)[0]!.images).toEqual([shot(1)])
    })

    it('gives the screenshots to a repository that keeps them', async () => {
        const saves: AgentMessage[][] = []
        const repository: SessionRepository = {
            keepsImages: true,
            saveContext: async (_id, messages) => {
                saves.push(structuredClone(messages))
            },
            loadContext: async () => [],
        }
        const { llm } = scriptedLlm('computer', 1)
        const agent = new Agent({
            llm,
            tools: [screenshotTool()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
            sessionRepository: repository,
        })
        await run(agent, 'look at the screen')

        expect(toolMessages(saves.at(-1)!)[0]!.images).toEqual([shot(1)])
    })

    it('leaves a plain string tool exactly as before', async () => {
        const { llm, seen } = scriptedLlm('read_file', 1)
        const tool: Tool = {
            name: 'read_file',
            description: 'read',
            inputSchema: {},
            execute: async () => 'file text',
        }
        const agent = new Agent({
            llm,
            tools: [tool],
            operations: {} as any,
            modelOptions: { model: 'deepseek-v4-pro' },
        })
        const events = await run(agent, 'read it')

        const sent = toolMessages(seen[1]!)
        expect(sent[0]!.content).toBe('file text')
        expect('images' in sent[0]!).toBe(false)
        const result = events.find((e) => e.type === 'ToolCallResult') as any
        expect(result.result.result).toBe('file text')
        expect('imageCount' in result.result).toBe(false)
    })
})
