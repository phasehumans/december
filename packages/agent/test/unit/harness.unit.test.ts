import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, test, expect, beforeEach, afterEach } from 'bun:test'

import { AgentHarness } from '../../src/harness/agent-harness'
import { MockLLM } from '../mock-provider'

describe('AgentHarness (Unit)', () => {
    let tmpDir: string

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-test-'))
    })

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    test('reads AGENTS.md and ignores legacy rule and memory files', () => {
        const decDir = path.join(tmpDir, '.december')
        fs.mkdirSync(decDir, { recursive: true })

        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Root Agents Guide\nRules here.')
        fs.writeFileSync(path.join(decDir, 'AGENTS.md'), '# Legacy December Agents\nIgnored.')
        fs.writeFileSync(path.join(decDir, 'rules.md'), '# Legacy Rules File\nIgnored.')
        fs.writeFileSync(path.join(decDir, 'memory.md'), '## conventions\n- legacy memory entry')
        fs.writeFileSync(path.join(tmpDir, 'RULES.md'), '# Legacy Root Rules\nIgnored.')

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            rootBoundary: tmpDir,
        })

        const systemPrompt = harness.getAgent().systemPrompt

        expect(systemPrompt).toContain('Root Agents Guide')
        expect(systemPrompt).not.toContain('Legacy December Agents')
        expect(systemPrompt).not.toContain('Legacy Rules File')
        expect(systemPrompt).not.toContain('legacy memory entry')
        expect(systemPrompt).not.toContain('Legacy Root Rules')
        expect(systemPrompt).not.toContain('<project_memory>')
        expect(systemPrompt).toContain('<how_to_work>')
        expect(systemPrompt).toContain('Understand before you change')
    })

    test('a cloud run (localDiscovery false) never reads the disk, only the rules it is given', () => {
        // the worker's disk has rule and skill files that must not reach a user's run
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Worker Disk Rules\nnot the repo')
        const skillDir = path.join(tmpDir, '.december', 'skills', 'host-skill')
        fs.mkdirSync(skillDir, { recursive: true })
        fs.writeFileSync(
            path.join(skillDir, 'SKILL.md'),
            '---\nname: host-skill\ndescription: a skill on the worker disk\n---\nbody'
        )

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            homeDir: tmpDir,
            rootBoundary: tmpDir,
            localDiscovery: false,
            projectRules: [{ path: '/workspace/AGENTS.md', content: '# Repo Rules\nuse bun' }],
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('Repo Rules')
        expect(systemPrompt).toContain('use bun')
        expect(systemPrompt).not.toContain('Worker Disk Rules')
        expect(systemPrompt).not.toContain('host-skill')
        expect(
            harness
                .getAgent()
                .getTools()
                .some((t) => t.name === 'run_skill')
        ).toBe(false)
    })

    test('localDiscovery false with no rules given has no project rules at all', () => {
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Worker Disk Rules\nnot the repo')
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            rootBoundary: tmpDir,
            localDiscovery: false,
        })
        expect(harness.getAgent().systemPrompt).not.toContain('Worker Disk Rules')
        // a refresh (a tool turned on) keeps it that way
        expect(harness.refreshSystemPrompt()).not.toContain('Worker Disk Rules')
    })

    test('rules given by the caller win over the disk even with discovery on', () => {
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Disk Rules\nignored')
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            rootBoundary: tmpDir,
            projectRules: [{ path: '/x/AGENTS.md', content: '# Given Rules' }],
        })
        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('Given Rules')
        expect(systemPrompt).not.toContain('Disk Rules')
    })

    test('reads CLAUDE.md only when the folder has no AGENTS.md', () => {
        const subDir = path.join(tmpDir, 'packages', 'app')
        fs.mkdirSync(subDir, { recursive: true })

        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Root Agents\nRoot rules.')
        fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# Root Claude\nShadowed by AGENTS.md.')
        fs.writeFileSync(path.join(subDir, 'CLAUDE.md'), '# Package Claude\nPackage rules.')

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: subDir,
            rootBoundary: tmpDir,
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('Root Agents')
        expect(systemPrompt).toContain('Package Claude')
        expect(systemPrompt).not.toContain('Root Claude')
    })

    test('discovers global AGENTS.md from DECEMBER_CONFIG_DIR', () => {
        const globalDir = path.join(tmpDir, 'global-december')
        fs.mkdirSync(globalDir, { recursive: true })
        fs.writeFileSync(
            path.join(globalDir, 'AGENTS.md'),
            '# Global Machine Rules\nGlobal rules here.'
        )
        fs.writeFileSync(path.join(globalDir, 'rules.md'), '# Legacy Global Rules\nIgnored.')

        const originalConfigDir = process.env.DECEMBER_CONFIG_DIR
        process.env.DECEMBER_CONFIG_DIR = globalDir

        try {
            const harness = new AgentHarness({
                llm: new MockLLM(),
                tools: [],
                operations: {} as any,
                workspaceDir: tmpDir,
            })

            const agent = harness.getAgent()
            expect(agent.systemPrompt).toContain('Global Machine Rules')
            expect(agent.systemPrompt).not.toContain('Legacy Global Rules')
        } finally {
            if (originalConfigDir) {
                process.env.DECEMBER_CONFIG_DIR = originalConfigDir
            } else {
                delete process.env.DECEMBER_CONFIG_DIR
            }
        }
    })

    test('discovers structured skills from .december/skills and .agents/skills and injects alphabetized <skills> catalog', () => {
        const decSkillDir = path.join(tmpDir, '.december', 'skills', 'docker-deploy')
        fs.mkdirSync(decSkillDir, { recursive: true })
        fs.writeFileSync(
            path.join(decSkillDir, 'SKILL.md'),
            `---
name: docker-deploy
description: Prepares and builds docker deployments.
argument-hint: '[dev|prod]'
---
# Docker Deploy Instructions`
        )

        const agentsSkillDir = path.join(tmpDir, '.agents', 'skills', 'ponytail')
        fs.mkdirSync(agentsSkillDir, { recursive: true })
        fs.writeFileSync(
            path.join(agentsSkillDir, 'SKILL.md'),
            `---
name: ponytail
description: Forces the laziest solution that actually works.
---
# Ponytail Runbook`
        )

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            homeDir: path.join(tmpDir, 'mock-home'),
        })

        const discovered = harness.getDiscoveredSkills()
        expect(discovered.length).toBe(2)
        expect(discovered.map((s) => s.name)).toEqual(['docker-deploy', 'ponytail'])

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('<skills>')
        expect(systemPrompt).toContain('</skills>')
        expect(systemPrompt).toContain('- docker-deploy: Prepares')
        expect(systemPrompt).toContain(': Prepares and builds docker deployments.')
        expect(systemPrompt).toContain('- ponytail: Forces')
        expect(systemPrompt).toContain(': Forces the laziest solution that actually works.')

        // Verify raw instructions are not dumped into system prompt (progressive disclosure)
        expect(systemPrompt).not.toContain('# Docker Deploy Instructions')
        expect(systemPrompt).not.toContain('# Ponytail Runbook')

        // Verify prompt cache invariant: <skills> catalog comes before <project_context> and Current date
        const skillsIndex = systemPrompt.indexOf('<skills>')
        const dateIndex = systemPrompt.indexOf('Current date:')
        expect(skillsIndex).toBeGreaterThan(0)
        expect(dateIndex).toBeGreaterThan(skillsIndex)
    })

    test('formats discovered skills with lightweight 1-line descriptions in system prompt', () => {
        const skillDir = path.join(tmpDir, '.december', 'skills', 'verbose-skill')
        fs.mkdirSync(skillDir, { recursive: true })
        fs.writeFileSync(
            path.join(skillDir, 'SKILL.md'),
            `---
name: verbose-skill
description: |
  Summary of verbose skill.
  Here are paragraphs of additional explanations that would bloat the system prompt.
  More lines here.
---
# Body`
        )

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            homeDir: path.join(tmpDir, 'mock-home'),
        })

        const systemPrompt = harness.getAgent().systemPrompt
        // the whole description on one line: its end says when to use the skill
        expect(systemPrompt).toMatch(
            /- verbose-skill: Summary of verbose skill\. .*More lines here\.\n/
        )
        expect(systemPrompt).not.toContain('# Body')
    })

    test('uses the default identity and rules when baseSystemPrompt is omitted', () => {
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt.startsWith('You are December, a coding agent.')).toBe(true)
        expect(systemPrompt).toContain('<how_to_work>')
        expect(systemPrompt).toContain('<checks_before_done>')
        expect(systemPrompt).toContain(
            'Do not paste code that is in the files, unless the user asks'
        )
    })

    test('P3: a terminal harness reads this machine once and puts it in the environment block', () => {
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
        })
        const prompt = harness.getAgent().systemPrompt
        expect(prompt).toContain(`<environment>\nWorking directory: ${tmpDir}`)
        expect(prompt).toContain('Platform: ')
        expect(prompt).toContain('Shell of the bash tool: ')
        // a temp folder is not a git repository
        expect(prompt).toContain('Git repository: no')

        // a refresh gives the same environment: the prompt must not change inside a session
        fs.writeFileSync(path.join(tmpDir, 'new-file-after-start.txt'), 'x')
        expect(harness.refreshSystemPrompt()).toBe(prompt)
    })

    test('P3: a cloud harness (localDiscovery false) never reads this machine', () => {
        const none = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: '/workspace/repo',
            localDiscovery: false,
            runtime: 'cloud',
        })
        const bare = none.getAgent().systemPrompt
        expect(bare).toContain('<environment>\nWorking directory: /workspace/repo\n</environment>')
        expect(bare).not.toContain('Platform:')
        expect(bare).not.toContain('Tools found:')

        const given = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: '/workspace/repo',
            localDiscovery: false,
            runtime: 'cloud',
            environment: { platform: 'Ubuntu 24.04 (linux)', shell: 'bash', tools: ['git'] },
        })
        const prompt = given.getAgent().systemPrompt
        expect(prompt).toContain('Platform: Ubuntu 24.04 (linux)')
        expect(prompt).toContain(
            'Search: rg is not installed. Use grep -rnE. Write [0-9], not \\d.'
        )
    })

    test('climbs ancestor directories to root collecting rules with root-most rules ordered first', () => {
        const rootDir = tmpDir
        const subDir = path.join(tmpDir, 'packages', 'agent')
        fs.mkdirSync(subDir, { recursive: true })

        fs.writeFileSync(path.join(rootDir, 'AGENTS.md'), '# Root Instructions\nRoot level policy.')
        fs.writeFileSync(
            path.join(subDir, 'AGENTS.md'),
            '# Nested Instructions\nAgent module policy.'
        )

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: subDir,
            rootBoundary: rootDir,
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('Root Instructions')
        expect(systemPrompt).toContain('Nested Instructions')

        const rootPos = systemPrompt.indexOf('Root Instructions')
        const nestedPos = systemPrompt.indexOf('Nested Instructions')
        expect(rootPos).toBeLessThan(nestedPos)
    })

    test('maintains prompt cache stability across different model targets without unnecessary prompt drift', () => {
        const o3Harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            modelOptions: { model: 'o3-mini' },
        })

        const anthropicHarness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            modelOptions: { model: 'claude-3-5-sonnet-20241022' },
        })

        const o3Prompt = o3Harness.getAgent().systemPrompt
        const anthropicPrompt = anthropicHarness.getAgent().systemPrompt

        // one prompt for every model: nothing in it depends on the model
        expect(o3Prompt).toBe(anthropicPrompt)
        expect(o3Prompt).toContain('You are December, a coding agent.')
        expect(o3Prompt).toContain('<how_to_work>')
    })

    test('keeps dynamic environment context (<cwd> and date) strictly at the end of the prompt', () => {
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
        })

        const prompt = harness.getAgent().systemPrompt
        const rulesIndex = prompt.indexOf('</messages_to_the_user>')
        const cwdIndex = prompt.indexOf('<cwd>')
        const dateIndex = prompt.indexOf('Current date:')

        expect(rulesIndex).toBeGreaterThan(0)
        expect(cwdIndex).toBeGreaterThan(rulesIndex)
        expect(dateIndex).toBeGreaterThan(cwdIndex)
    })

    test('injects userRules into system prompt alongside discovered workspace rules', () => {
        fs.writeFileSync(
            path.join(tmpDir, 'AGENTS.md'),
            '# Workspace Rules\nFollow project architecture.'
        )

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            userRules: '# User Custom Rules\nAlways prefer TypeScript and concise responses.',
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('<project_context>')
        expect(systemPrompt).toContain('<project_instructions path="User Custom Rules">')
        expect(systemPrompt).toContain('Always prefer TypeScript and concise responses.')
        expect(systemPrompt).toContain('Follow project architecture.')
    })

    test('does not duplicate userRules if identical content exists in workspace rules', () => {
        const rulesContent = '# Custom Rules\nSame content everywhere.'
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), rulesContent)

        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            userRules: rulesContent,
        })

        const systemPrompt = harness.getAgent().systemPrompt
        const matches = systemPrompt.match(/Same content everywhere\./g)
        expect(matches?.length).toBe(1)
    })

    test('injects availableSecrets into system prompt with instructions on @secret: and $KEY', () => {
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
            availableSecrets: ['STRIPE_API_KEY', 'DATABASE_URL'],
        })

        const systemPrompt = harness.getAgent().systemPrompt
        expect(systemPrompt).toContain('<injected_secrets>')
        expect(systemPrompt).toContain(
            '- $STRIPE_API_KEY (referenced in prompts as @secret:STRIPE_API_KEY or $STRIPE_API_KEY)'
        )
        expect(systemPrompt).toContain(
            '- $DATABASE_URL (referenced in prompts as @secret:DATABASE_URL or $DATABASE_URL)'
        )
    })

    test('automatically injects invoke_subagent and manage_subagent tools', () => {
        const harness = new AgentHarness({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            workspaceDir: tmpDir,
        })

        const agent = harness.getAgent()
        expect(agent.tools.has('invoke_subagent')).toBe(true)
        expect(agent.tools.has('manage_subagent')).toBe(true)
    })
})
