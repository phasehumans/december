import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, runAgentLoop } from '@december/agent'
import { AskQuestionTool, CORE_TOOLS } from '@december/tools'
import { DifferentialApp } from '@december/tui'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { askOneAtATime } from '../../src/ask-question'
import { localOperations } from '../../src/local-operations'
import { setupAgentInterceptors } from '../../src/store/interceptors'

import type { LLMProvider, Message, ProviderStreamChunk } from '@december/providers'

const ask = (id: string, question: string, options: string[]): ProviderStreamChunk => ({
    type: 'tool_call',
    toolCall: {
        id,
        name: 'ask_question',
        input: JSON.stringify({ questions: [{ question, options }] }),
    },
})

/** #706: the real menu, tool and agent loop of a terminal session. Only the model is scripted */
describe('ask_question in the terminal', () => {
    let dir: string
    let app: DifferentialApp

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-ask-'))
        app = new DifferentialApp({
            terminal: { write: () => {}, on: () => {}, off: () => {} } as any,
            width: 80,
            height: 24,
        })
    })
    afterEach(() => {
        app.stop()
        fs.rmSync(dir, { recursive: true, force: true })
    })

    const start = (steps: ProviderStreamChunk[][], readOnly = false) => {
        const requests: Message[][] = []
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream(messages: Message[]) {
                requests.push(structuredClone(messages))
                yield* steps.shift() ?? [{ type: 'text', text: 'done' }]
            },
        }
        const agent = new AgentHarness({
            llm,
            tools: [...CORE_TOOLS, AskQuestionTool],
            operations: { ...localOperations, ui: { ...localOperations.ui } },
            workspaceDir: dir,
            sessionId: 'ask',
            modelOptions: { model: 'claude-sonnet-5-5' },
        }).getAgent()
        agent.parallelReads = true
        setupAgentInterceptors(agent, app)
        askOneAtATime(agent)
        const run = (async () => {
            for await (const event of runAgentLoop(agent, { content: 'go', readOnly })) {
                if (event.type === 'AgentError') throw new Error(event.error)
            }
        })()
        const answerTo = (id: string) =>
            agent.messages.find((m) => m.role === 'tool' && m.toolCallId === id)?.content
        return { agent, requests, run, answerTo }
    }

    const menu = async (question: string) => {
        for (let i = 0; i < 200; i++) {
            if (app.state.pendingQuestions?.[0]?.question === question) return
            await new Promise((resolve) => setTimeout(resolve, 5))
        }
        throw new Error(`the menu for "${question}" did not open`)
    }

    it.each([false, true])('the answer reaches the model as text (read only: %s)', async (ro) => {
        const { requests, run } = start([[ask('q1', 'Which one?', ['A', 'B'])]], ro)
        await menu('Which one?')
        app.handleKey('2')
        await run
        const last = requests[1]!.at(-1)!
        expect(last.content).toBe('Question: Which one?\nAnswer: B')
        expect(last.isError).toBeUndefined()
    })

    it('esc closes the menu, and the turn goes on without an answer', async () => {
        const { run, answerTo, requests } = start([[ask('q1', 'Which one?', ['A', 'B'])]])
        await menu('Which one?')
        app.handleKey('\x1b')
        await run
        expect(answerTo('q1')).toStartWith('The user closed the question without an answer.')
        expect(requests).toHaveLength(2)
    })

    it('two questions in one step open one after the other', async () => {
        const { run, answerTo } = start([[ask('q1', 'First?', ['A']), ask('q2', 'Second?', ['B'])]])
        await menu('First?')
        app.handleKey('1')
        await menu('Second?')
        app.handleKey('1')
        await run
        expect(answerTo('q1')).toContain('Answer: A')
        expect(answerTo('q2')).toContain('Answer: B')
    })

    it('a permission question of a background subagent waits for the answer', async () => {
        const { agent, run, answerTo } = start([[ask('q1', 'Which one?', ['A'])]])
        await menu('Which one?')
        const permission = agent.askPermission(() =>
            app.requestToolPermission({ toolName: 'bash', commandOrTarget: 'npm publish' })
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(app.state.activeOverlay).toBe('ask_question')
        app.handleKey('1')
        await run
        expect(answerTo('q1')).toContain('Answer: A')
        expect(app.state.activeOverlay).toBe('tool_permission')
        app.handleKey('y')
        expect(await permission).toBe('approve')
    })

    it('a stopped turn opens no menu that waited in the line', async () => {
        const { agent, run } = start([[ask('q1', 'First?', ['A']), ask('q2', 'Second?', ['B'])]])
        await menu('First?')
        agent.activeAbortController!.abort()
        app.handleAbortStream()
        await run
        expect(app.state.pendingQuestions).toBeNull()
        expect(app.state.activeOverlay).toBe('none')
    })
})
