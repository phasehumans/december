import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, runAgentLoop } from '@december/agent'
import { BrowserActionTool, CORE_TOOLS } from '@december/tools'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { FileSessionRepository } from '../../src/file-session-repository'
import { localOperations } from '../../src/local-operations'
import { setupAgentInterceptors } from '../../src/store/interceptors'
import { browserRunner } from '../../src/utils/browser/browser-runner'

import type { LLMProvider, Message, ProviderStreamChunk } from '@december/providers'

const VALUE = 'Pa55-word-of-the-integration-test'

const readAll = (dir: string): string =>
    fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf-8'))
        .join('\n')

/**
 * #706: the real tool, permission check, agent loop and session file of a terminal session.
 * The model is scripted, and the browser is a fake that types into nothing.
 */
describe('a $NAME typed in a terminal session', () => {
    let dir: string
    let sessions: string
    const typed: string[] = []
    const questions: string[] = []
    const savedValue = process.env.TEST_LOGIN_PASSWORD

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-typed-'))
        sessions = fs.mkdtempSync(path.join(os.tmpdir(), 'december-typed-sessions-'))
        typed.length = 0
        questions.length = 0
        process.env.TEST_LOGIN_PASSWORD = VALUE
        ;(browserRunner as any).activeSession = {
            pageLabel: () => 'http://localhost:3000',
            type: async (_selector: string, text: string, secret?: { name: string }) => {
                typed.push(text)
                return {
                    success: true,
                    output: `Typed $${secret?.name}`,
                    // a page that prints what it got
                    consoleErrors: [`[console.error] sign-in with ${text}`],
                    networkErrors: [],
                }
            },
            close: async () => {},
        }
    })
    afterEach(() => {
        ;(browserRunner as any).activeSession = null
        ;(browserRunner as any).typedSecrets.clear()
        if (savedValue === undefined) delete process.env.TEST_LOGIN_PASSWORD
        else process.env.TEST_LOGIN_PASSWORD = savedValue
        fs.rmSync(dir, { recursive: true, force: true })
        fs.rmSync(sessions, { recursive: true, force: true })
    })

    const run = async (decision: 'approve' | 'deny') => {
        const requests: Message[][] = []
        const steps: ProviderStreamChunk[][] = [
            [
                {
                    type: 'tool_call',
                    toolCall: {
                        id: 't1',
                        name: 'browser_action',
                        input: JSON.stringify({
                            action: 'type',
                            selector: '#password',
                            text: '$TEST_LOGIN_PASSWORD',
                        }),
                    },
                },
            ],
        ]
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream(messages: Message[]) {
                requests.push(structuredClone(messages))
                yield* steps.shift() ?? [{ type: 'text', text: 'done' }]
            },
        }
        const agent = new AgentHarness({
            llm,
            tools: [...CORE_TOOLS, BrowserActionTool],
            operations: { ...localOperations, ui: { ...localOperations.ui } },
            workspaceDir: dir,
            sessionId: 'typed',
            sessionRepository: new FileSessionRepository(sessions),
            modelOptions: { model: 'claude-sonnet-5-5' },
        }).getAgent()
        setupAgentInterceptors(agent, {
            requestToolPermission: async (call: { commandOrTarget: string }) => {
                questions.push(call.commandOrTarget)
                return decision
            },
        })
        const events: unknown[] = []
        for await (const event of runAgentLoop(agent, 'sign in')) events.push(event)
        const result = agent.messages.find((m) => m.role === 'tool' && m.toolCallId === 't1')
        return { agent, events, requests, result }
    }

    it('the value is typed, and is in no message, event or saved file', async () => {
        const { agent, events, requests, result } = await run('approve')

        expect(questions).toEqual([
            'browser_action: type $TEST_LOGIN_PASSWORD into #password on http://localhost:3000',
        ])
        expect(typed).toEqual([VALUE])
        expect(result?.content).toContain('Typed $TEST_LOGIN_PASSWORD')
        expect(result?.content).toContain('sign-in with $TEST_LOGIN_PASSWORD')

        const saved = readAll(sessions)
        expect(saved).toContain('$TEST_LOGIN_PASSWORD')
        for (const text of [
            saved,
            JSON.stringify(agent.messages),
            JSON.stringify(events),
            JSON.stringify(requests),
        ]) {
            expect(text).not.toContain(VALUE)
        }
    })

    it('a no from the user types nothing', async () => {
        const { result } = await run('deny')
        expect(questions).toHaveLength(1)
        expect(typed).toEqual([])
        expect(JSON.stringify(result)).toContain('User denied permission')
    })
})
