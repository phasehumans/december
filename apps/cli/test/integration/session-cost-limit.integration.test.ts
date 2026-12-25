import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, runAgentLoop } from '@december/agent'
import { DifferentialApp } from '@december/tui'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { SessionUsage } from '../../src/agents/session-usage'
import { createSessionCostLimit } from '../../src/utils/cost-limit'

import type { LLMProvider } from '@december/providers'

const echoTool = {
    name: 'echo',
    description: 'echo',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => 'ok',
}

/**
 * #706: the session limit of /settings with the real menu and agent loop, joined as the
 * terminal joins them. Only the model is scripted: each of its calls costs $1.
 */
describe('the session cost limit in a terminal session', () => {
    let dir: string
    let app: DifferentialApp

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-session-limit-'))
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

    const start = (limitUsd: number | undefined, authMethod = 'byok') => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream() {
                calls++
                if (calls > 4) {
                    yield { type: 'text', text: 'all done' }
                } else {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: `t${calls}`, name: 'echo', input: '{}' },
                    }
                }
                yield { type: 'usage', promptTokens: 500_000, completionTokens: 0 }
            },
        }
        const agent = new AgentHarness({
            llm,
            tools: [echoTool],
            operations: { ui: {} } as any,
            workspaceDir: dir,
            sessionId: 'limit',
            modelOptions: { model: 'claude-sonnet-5-5' },
        }).getAgent()
        const sessionUsage = new SessionUsage()
        agent.hooks = {
            ...agent.hooks,
            beforeModelCall: createSessionCostLimit({
                limitUsd: () => limitUsd,
                sessionId: () => agent.sessionId,
                costCents: (id) => {
                    const usage = sessionUsage.get(id, authMethod !== 'subscription')
                    return usage ? usage.costCents : 0
                },
                confirm: (question) => agent.askPermission(() => app.requestConfirm(question)),
            }),
        }
        const run = (async () => {
            for await (const event of runAgentLoop(agent, 'go')) {
                if (event.type === 'AgentUsage') sessionUsage.add(agent.sessionId, event)
                if (event.type === 'AgentError') throw new Error(event.error)
            }
        })()
        return { agent, run, calls: () => calls }
    }

    const question = async (title: string) => {
        for (let i = 0; i < 400; i++) {
            if (app.getPendingPrompt()?.title === title) return
            await new Promise((resolve) => setTimeout(resolve, 5))
        }
        throw new Error(`the question "${title}" did not open`)
    }

    it('asks before the next model call, and a yes goes on to the next amount', async () => {
        const { run, calls, agent } = start(2)
        await question('Reached $2. Continue?')
        // the model was not called while the question is open
        expect(calls()).toBe(2)
        expect(agent.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 't2' })
        app.handleKey('y')

        await question('Reached $4. Continue?')
        expect(calls()).toBe(4)
        app.handleKey('y')
        await run
        expect(calls()).toBe(5)
        expect(agent.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'all done' })
    })

    it('a no stops the run there', async () => {
        const { run, calls, agent } = start(1)
        await question('Reached $1. Continue?')
        app.handleKey('n')
        await run
        expect(calls()).toBe(1)
        expect(agent.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 't1' })
        expect(app.state.activeOverlay).toBe('none')
    })

    it('never asks when the limit is off, or on a linked plan', async () => {
        const off = start(undefined)
        await off.run
        expect(off.calls()).toBe(5)

        const plan = start(1, 'subscription')
        await plan.run
        expect(plan.calls()).toBe(5)
        expect(app.getPendingPrompt()).toBeNull()
    })
})
