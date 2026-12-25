import { describe, it, expect } from 'bun:test'

import { Agent } from '../../src/agent'
import { createRunSkillTool } from '../../src/skills/run-skill-tool'

import type { LLMProvider } from '@december/providers'
import type { DiscoveredSkill, Tool } from '@december/shared'

describe('RunSkillTool (Unit)', () => {
    const dummySkill: DiscoveredSkill = {
        name: 'test-coverage',
        metadata: {
            name: 'test-coverage',
            description: 'Computes test coverage',
        },
        directoryPath: '/workspace/skills/test-coverage',
        entryFilePath: '/workspace/skills/test-coverage/SKILL.md',
        origin: 'workspace',
        scripts: [],
        references: [],
    }

    const bashTool: Tool = {
        name: 'bash',
        description: 'Run bash',
        inputSchema: {},
        execute: async () => 'coverage is 98%',
    }

    const run = async (
        input: { task?: string; isolation?: 'inherit' },
        options: { metadata?: object; sessionId?: string } = {}
    ) => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                calls += 1
                yield { type: 'text', text: 'Coverage is 98%.' }
            },
        }
        const agent = new Agent({ tools: [bashTool], llm, operations: {} as any })
        if (options.sessionId) agent.sessionId = options.sessionId
        const skill = {
            ...dummySkill,
            metadata: { ...dummySkill.metadata, ...options.metadata },
            content: '# Coverage\nCheck coverage.',
        }
        const output = await createRunSkillTool(() => [skill]).execute(
            { skillName: 'test-coverage', ...input },
            { operations: {} as any, env: new Map(), onStream: () => {}, agent }
        )
        return { output, calls }
    }

    it('loads the steps into the conversation, with no subagent', async () => {
        const { output, calls } = await run({ task: 'Check package coverage' })
        expect(output).toContain('Check coverage.')
        expect(calls).toBe(0)
    })

    it('runs in a subagent when the call or the skill asks for one', async () => {
        for (const { output, calls } of [
            await run({ isolation: 'inherit' }),
            await run({}, { metadata: { context: 'fork' } }),
        ]) {
            expect(output).toContain('Coverage is 98%.')
            expect(calls).toBeGreaterThan(0)
        }
    })

    it('a skill that forks does not fork again inside a subagent', async () => {
        const { output, calls } = await run(
            {},
            { metadata: { context: 'fork' }, sessionId: 'subagent-1' }
        )
        expect(output).toContain('Check coverage.')
        expect(calls).toBe(0)
    })
})
