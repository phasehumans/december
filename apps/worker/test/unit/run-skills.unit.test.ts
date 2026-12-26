import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { formatSkillsCatalog } from '@december/shared'
import { afterAll, describe, expect, it } from 'bun:test'

import { buildRunSkills, loadSandboxRepoSkills } from '../../src/run-skills'

import type { SkillRow } from '../../src/connections'

const row = (name: string, extra: Partial<SkillRow> = {}): SkillRow => ({
    name,
    description: `what ${name} does`,
    body: `steps of ${name}`,
    runs: 'agent',
    enabled: true,
    ...extra,
})

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-skills-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const write = (file: string, text: string) => {
    const target = path.join(dir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, text)
}
const md = (name: string, description: string, body = 'steps') =>
    `---\nname: ${name}\ndescription: ${description}\n---\n${body}`

// the real command in a real shell: only the sandbox around it is left out
const bash = {
    exec: (command: string, cwd?: string) =>
        new Promise<any>((resolve) =>
            execFile('bash', ['-c', command], { cwd }, (error, stdout) =>
                resolve({ output: stdout, exitCode: error ? 1 : 0 })
            )
        ),
}

describe('the skills of a cloud run', () => {
    it("has December's own skills with no setup", () => {
        const names = buildRunSkills({ account: [], repo: [] }).map((skill) => skill.name)
        expect(names).toEqual([
            'code-review',
            'debug',
            'plan',
            'pr-ready',
            'tdd',
            'using-december-skills',
            'verify',
        ])
    })

    it('an account skill wins over the repository, and that wins over ours', async () => {
        write('.december/skills/tdd/SKILL.md', md('tdd', 'from the repo'))
        write('.claude/skills/ship/SKILL.md', md('ship', 'from claude'))
        write('.december/skills/ship/SKILL.md', md('ship', "from december's folder"))
        write('.agents/skills/broken/SKILL.md', 'no front matter')
        write('.agents/skills/huge/SKILL.md', md('huge', 'too big', 'x'.repeat(70_000)))
        const repo = await loadSandboxRepoSkills({ bash, workspaceDir: dir })
        expect(repo.map((skill) => skill.name).sort()).toEqual(['ship', 'tdd'])

        const skills = buildRunSkills({
            account: [row('ship', { description: 'mine' }), row('off', { enabled: false })],
            repo,
        })
        const by = new Map(skills.map((skill) => [skill.name, skill.metadata.description]))
        expect(by.get('ship')).toBe('mine')
        expect(by.get('tdd')).toBe('from the repo')
        expect(by.has('off')).toBe(false)
    })

    it('a skill that only the user starts is not offered to the agent', () => {
        const catalog = formatSkillsCatalog(
            buildRunSkills({ account: [row('deploy'), row('audit', { runs: 'user' })], repo: [] })
        )
        expect(catalog).toContain('- deploy: what deploy does')
        expect(catalog).not.toContain('audit')
    })

    it('a read that fails gives no skills, and does not stop the run', async () => {
        const failing = { exec: async () => Promise.reject(new Error('gone')) }
        expect(await loadSandboxRepoSkills({ bash: failing, workspaceDir: dir })).toEqual([])
    })
})
