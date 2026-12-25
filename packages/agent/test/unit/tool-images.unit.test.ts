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

    it('gives the times a tool measured to the tracer, and the model reads none of them', async () => {
        const { llm, seen } = scriptedLlm('computer', 1)
        const traced: any[] = []
        const tool: Tool = {
            name: 'computer',
            description: 'screen',
            inputSchema: {},
            execute: async (_input, context): Promise<ToolOutput> => {
                context.onTiming?.({ actionMs: 5, settleMs: 80 })
                context.onTiming?.({ captureMs: 20, pictureBytes: 4096 })
                return { text: 'Clicked at 1, 1.', images: [shot(1)] }
            },
        }
        const agent = new Agent({
            llm,
            tools: [tool],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
            tracer: {
                startSession: () => {},
                startTurn: () => {},
                recordGeneration: () => {},
                recordToolExecution: (data) => void traced.push(data),
                endTurn: () => {},
                endSession: () => {},
                flush: async () => {},
            },
        })
        const events = await run(agent, 'click')

        expect(traced).toHaveLength(1)
        expect(traced[0].timing).toEqual({
            actionMs: 5,
            settleMs: 80,
            captureMs: 20,
            pictureBytes: 4096,
        })
        expect(toolMessages(seen[1]!)[0]!.content).toBe('Clicked at 1, 1.')
        expect(JSON.stringify(seen)).not.toContain('settleMs')
        expect(JSON.stringify(events)).not.toContain('settleMs')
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

/** what a provider gets of a message: ids and times are not part of the prompt */
const wire = (messages: Message[]) =>
    messages.map(({ role, content, toolCalls, toolCallId, images }: any) => ({
        role,
        content,
        toolCalls,
        toolCallId,
        images,
    }))

/** true when every message of `before` is the same at the start of `after` */
const isPrefix = (before: Message[], after: Message[]) =>
    JSON.stringify(wire(after).slice(0, before.length)) === JSON.stringify(wire(before))

/**
 * A provider that takes `callsOf(run)` screenshots after each message of the user, then
 * answers. The id of a call comes from the messages, so a loaded history gives the same ids
 */
const steppedLlm = (callsOf: (run: number) => number) => {
    const seen: Message[][] = []
    const llm: LLMProvider = {
        id: 'anthropic',
        stream: async function* (messages) {
            seen.push(structuredClone(messages))
            const lastUser = messages.findLastIndex((m) => m.role === 'user')
            const run = messages.filter((m) => m.role === 'user').length
            const done = toolMessages(messages.slice(lastUser)).length
            if (done < callsOf(run)) {
                const id = `call_${toolMessages(messages).length + 1}`
                yield { type: 'tool_call', toolCall: { id, name: 'computer', input: '{}' } }
            } else {
                yield { type: 'text', text: 'Done.' }
            }
        },
    }
    return { llm, seen }
}

/** a screen whose pictures are numbered from `from` on */
const numberedScreen = (from = 0): Tool => {
    let n = from
    return {
        name: 'computer',
        description: 'screen',
        inputSchema: {},
        execute: async (): Promise<ToolOutput> => {
            n++
            return { text: `Clicked at ${n}, ${n}.`, images: [shot(n)] }
        },
    }
}

describe('old screenshots leave the context in blocks', () => {
    it('the prompt changes only at a cut: every other request starts with the one before it', async () => {
        const { llm, seen } = steppedLlm(() => 15)
        const agent = new Agent({
            llm,
            tools: [numberedScreen()],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-4-6' },
        })
        await run(agent, 'click around')

        expect(seen).toHaveLength(16)
        const changed: number[] = []
        for (let turn = 1; turn < seen.length; turn++) {
            if (!isPrefix(seen[turn - 1]!, seen[turn]!)) changed.push(turn)
        }
        // the 9th and the 15th screenshot each cut to 3; the six requests between them and
        // the eight before the first cut read the cache of the request before
        expect(changed).toEqual([9, 15])

        const pictures = (turn: number) =>
            toolMessages(seen[turn]!).flatMap((m) => (m.images ?? []).map((image) => image.data))
        expect(pictures(8)).toHaveLength(8)
        expect(pictures(9)).toEqual(['IMG7', 'IMG8', 'IMG9'])
        expect(pictures(14)).toHaveLength(8)
        expect(pictures(15)).toEqual(['IMG13', 'IMG14', 'IMG15'])
        // an old step keeps its label, with the note in place of the picture
        expect(toolMessages(seen[9]!)[0]!.content).toBe(`Clicked at 1, 1.\n${TOOL_IMAGE_MARKER}`)
        expect(toolMessages(seen[9]!)[8]!.content).toBe('Clicked at 9, 9.')
    })

    it('a run that starts from the saved conversation cuts at the same step as one that went on', async () => {
        const calls = (runNumber: number) => (runNumber === 1 ? 5 : 6)
        const config = { operations: {} as any, modelOptions: { model: 'claude-opus-4-6' } }

        // one agent, two runs, nothing loaded
        const whole = steppedLlm(calls)
        const stayed = new Agent({ ...config, llm: whole.llm, tools: [numberedScreen()] })
        await run(stayed, 'first')
        const firstRun = whole.seen.length
        await run(stayed, 'second')

        // the same two runs with a new agent for the second, as the worker starts it
        let saved: AgentMessage[] = []
        const repository: SessionRepository = {
            keepsImages: true,
            saveContext: async (_id, messages) => {
                saved = structuredClone(messages)
            },
            loadContext: async () => structuredClone(saved),
        }
        const before = steppedLlm(calls)
        const first = new Agent({
            ...config,
            llm: before.llm,
            tools: [numberedScreen()],
            sessionRepository: repository,
        })
        await run(first, 'first')
        expect(toolMessages(saved).filter((m) => m.images)).toHaveLength(5)

        const after = steppedLlm(calls)
        const second = new Agent({
            ...config,
            llm: after.llm,
            tools: [numberedScreen(5)],
            sessionRepository: repository,
        })
        await second.loadContext()
        await run(second, 'second')

        const wanted = whole.seen.slice(firstRun)
        expect(after.seen).toHaveLength(wanted.length)
        expect(after.seen.map(wire)).toEqual(wanted.map(wire))
        // the cut came in the second run, at the 9th picture of the session
        const pictures = (messages: Message[]) => toolMessages(messages).filter((m) => m.images)
        expect(after.seen.map((messages) => pictures(messages).length)).toEqual([
            5, 6, 7, 8, 3, 4, 5,
        ])
    })
})
