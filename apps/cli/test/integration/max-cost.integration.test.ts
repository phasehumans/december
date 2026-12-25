import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'

import { AgentHarness } from '@december/agent'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { runHeadlessTask, type HeadlessTaskOptions } from '../../src/headless-runner'

import type { LLMProvider, ProviderStreamChunk } from '@december/providers'

const MODEL = 'claude-sonnet-5-5'
/** 500,000 input tokens of the model: $1 at its published price */
const ONE_DOLLAR: ProviderStreamChunk = {
    type: 'usage',
    promptTokens: 500_000,
    completionTokens: 0,
}

const echoTool = {
    name: 'echo',
    description: 'echo',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => 'ok',
}

/**
 * #706: `--max-cost` with the real one-prompt runner and the real agent loop. Only the
 * model is scripted: each of its calls costs $1.
 */
describe('--max-cost in a one-prompt run', () => {
    let dir: string
    let out: string
    let err: string

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-max-cost-'))
        out = ''
        err = ''
    })
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    /** `toolCalls`: how many answers call a tool before the model ends with text */
    const start = (toolCalls: number, model = MODEL) => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream() {
                calls++
                if (calls > toolCalls) {
                    yield { type: 'text', text: 'all done' }
                } else {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: `t${calls}`, name: 'echo', input: '{}' },
                    }
                }
                yield ONE_DOLLAR
            },
        }
        const agent = new AgentHarness({
            llm,
            tools: [echoTool],
            operations: { ui: {} } as any,
            workspaceDir: dir,
            sessionId: 'max-cost',
            modelOptions: { model },
        }).getAgent()
        const run = (options: Partial<HeadlessTaskOptions>) => {
            const stdout = new PassThrough()
            const stderr = new PassThrough()
            stdout.on('data', (chunk) => (out += chunk.toString()))
            stderr.on('data', (chunk) => (err += chunk.toString()))
            return runHeadlessTask('go', {
                agent,
                cwd: dir,
                stdin: new PassThrough() as any,
                stdout: stdout as any,
                stderr: stderr as any,
                nonInteractive: true,
                backgroundWaitMs: 0,
                authMethod: 'byok',
                ...options,
            })
        }
        return { agent, run, calls: () => calls }
    }

    const events = () =>
        out
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))

    it('stops before the model call that follows the limit, and says so in the json output', async () => {
        const { agent, run, calls } = start(10)
        const result = await run({ json: true, rpc: false, maxCostUsd: 2 })

        expect(calls()).toBe(2)
        // the exit code of the cli is 1 when success is false
        expect(result.success).toBe(false)
        expect(result.costLimitReached).toBe(true)
        const line = 'Stopped: the cost reached the limit of $2 (--max-cost). The run cost $2.00.'
        expect(result.error).toBe(line)
        expect(events().filter((event) => event.type === 'error')).toEqual([
            { type: 'error', error: line, reason: 'cost_limit', limitUsd: 2, costUsd: 2 },
        ])
        expect(events().at(-1)).toEqual({ type: 'done', success: false })
        // a clean stop: the tools of the last answer ran, and the check is gone from the agent
        expect(agent.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 't2' })
        expect(agent.hooks?.beforeModelCall).toBeUndefined()
    })

    it('says it in one line on stderr with --print, and in the rpc events', async () => {
        const print = start(10)
        const result = await print.run({ print: true, maxCostUsd: 0.5 })
        expect(print.calls()).toBe(1)
        expect(result.success).toBe(false)
        expect(err.split('\n').filter((line) => line.startsWith('Stopped:'))).toEqual([
            'Stopped: the cost reached the limit of $0.50 (--max-cost). The run cost $1.00.',
        ])
        expect(out).not.toContain('Stopped')

        out = ''
        const rpc = start(10)
        await rpc.run({ rpc: true, maxCostUsd: 1 })
        expect(events().find((event) => event.type === 'error')).toMatchObject({
            reason: 'cost_limit',
            limitUsd: 1,
            costUsd: 1,
        })
        expect(events().at(-1)).toMatchObject({ type: 'turn_complete', success: false })
    })

    it('a run that ends by itself is a success, also when its last answer passes the limit', async () => {
        const below = start(1)
        expect(await below.run({ json: true, rpc: false, maxCostUsd: 5 })).toEqual({
            success: true,
        })
        expect(below.calls()).toBe(2)

        out = ''
        const last = start(1)
        expect(await last.run({ json: true, rpc: false, maxCostUsd: 2 })).toEqual({ success: true })
        expect(events().some((event) => event.type === 'error')).toBe(false)
    })

    it('does not start on a linked plan or with a model that has no published price', async () => {
        const plan = start(10)
        const onPlan = await plan.run({ print: true, maxCostUsd: 2, authMethod: 'subscription' })
        expect(onPlan).toEqual({
            success: false,
            error: 'A linked plan has no cost for each call, so --max-cost cannot hold. The run did not start.',
        })
        expect(err).toBe(`Error: ${onPlan.error}\n`)
        expect(plan.calls()).toBe(0)

        const unknown = start(10, 'my-local-model')
        const noPrice = await unknown.run({ json: true, rpc: false, maxCostUsd: 2 })
        expect(noPrice.error).toBe(
            'The price of my-local-model is not known, so --max-cost cannot hold. The run did not start.'
        )
        expect(events()).toEqual([{ type: 'error', error: noPrice.error }])
        expect(unknown.calls()).toBe(0)

        // with no limit, a plan runs as before
        const free = start(1)
        expect((await free.run({ print: true, authMethod: 'subscription' })).success).toBe(true)
    })

    it('stops the whole run when a subagent takes the cost to the limit', async () => {
        const abort = mock()
        const agent: any = {
            messages: [],
            operations: { ui: {} },
            steer: mock(),
            abort,
            modelOptions: { model: MODEL },
        }
        const stdout = new PassThrough()
        stdout.on('data', (chunk) => (out += chunk.toString()))
        const usage = {
            type: 'AgentUsage',
            model: MODEL,
            promptTokens: 500_000,
            completionTokens: 0,
        }
        const result = await runHeadlessTask('go', {
            agent,
            cwd: dir,
            runLoop: async function* () {
                yield { ...usage, kind: 'subagent' }
                expect(abort).not.toHaveBeenCalled()
                yield { ...usage, kind: 'subagent' }
                expect(abort).toHaveBeenCalledTimes(1)
            } as any,
            stdin: new PassThrough() as any,
            stdout: stdout as any,
            stderr: new PassThrough() as any,
            json: true,
            rpc: false,
            nonInteractive: true,
            backgroundWaitMs: 0,
            authMethod: 'byok',
            maxCostUsd: 2,
        })
        expect(result.costLimitReached).toBe(true)
        expect(events().find((event) => event.type === 'error')).toMatchObject({
            reason: 'cost_limit',
            costUsd: 2,
        })
    })
})
