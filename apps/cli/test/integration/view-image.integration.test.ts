import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, runAgentLoop } from '@december/agent'
import { CORE_TOOLS } from '@december/tools'
import { DifferentialApp } from '@december/tui'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { localOperations } from '../../src/local-operations'
import { setupAgentInterceptors } from '../../src/store/interceptors'
import { ViewImageTool } from '../../src/utils/view-image'

import type { LLMProvider, Message, ProviderStreamChunk } from '@december/providers'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

const view = (id: string, file: string): ProviderStreamChunk => ({
    type: 'tool_call',
    toolCall: { id, name: 'view_image', input: JSON.stringify({ path: file }) },
})

/** #706: the real tool, safety checks and agent loop of a terminal session. Only the model is scripted */
describe('view_image in the terminal', () => {
    let dir: string
    let app: DifferentialApp

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-view-'))
        fs.writeFileSync(path.join(dir, 'shot.png'), PNG)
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

    /** runs one turn in which the model opens `file`; gives the second request of the turn */
    const openPicture = async (file: string, model: string) => {
        const requests: Message[][] = []
        const steps: ProviderStreamChunk[][] = [[view('v1', file)]]
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream(messages: Message[]) {
                requests.push(structuredClone(messages))
                yield* steps.shift() ?? [{ type: 'text', text: 'done' }]
            },
        }
        const agent = new AgentHarness({
            llm,
            tools: [...CORE_TOOLS, ViewImageTool],
            operations: { ...localOperations, ui: { ...localOperations.ui } },
            workspaceDir: dir,
            sessionId: 'view',
            modelOptions: { model },
        }).getAgent()
        setupAgentInterceptors(agent, app)
        for await (const event of runAgentLoop(agent, { content: 'look at the picture' })) {
            if (event.type === 'AgentError') throw new Error(event.error)
        }
        expect(requests).toHaveLength(2)
        return requests[1]!.at(-1)!
    }

    it('the model gets the picture with the result of the tool', async () => {
        const file = path.join(dir, 'shot.png')
        const result = await openPicture(file, 'claude-sonnet-5-5')
        expect(result.role).toBe('tool')
        expect(result.content).toBe(`The image ${file}.`)
        expect(result.images).toEqual([{ mediaType: 'image/png', data: PNG.toString('base64') }])
    })

    it('a model that reads no pictures gets a short message and no picture', async () => {
        const result = await openPicture(path.join(dir, 'shot.png'), 'deepseek-v4-pro')
        expect(result.content).toContain('this model does not read pictures')
        expect(result.images).toBeUndefined()
        // a failed tool call for the model, not a request that the provider refuses
        expect(result.isError).toBe(true)
    })

    it('a picture outside the project is not opened', async () => {
        const outside = path.join(os.tmpdir(), `december-view-outside-${process.pid}.png`)
        fs.writeFileSync(outside, PNG)
        try {
            const result = await openPicture(outside, 'claude-sonnet-5-5')
            expect(result.content).toContain('Non-workspace access is disabled')
            expect(result.images).toBeUndefined()
        } finally {
            fs.rmSync(outside, { force: true })
        }
    })
})
