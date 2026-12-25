/**
 * The skills of a cloud run. The agent sees each one by name and description, and loads the
 * steps of one with run_skill when a task matches (the same as the cli). From strongest to
 * weakest, by name: the account's saved skills, its plugins, the repository, December's own.
 */
import { coreSkills, parseSkillContent, type DiscoveredSkill } from '@december/shared'

import type { SkillRow } from './connections'
import type { PlatformAdapter } from '@december/agent'

/** the folders of a repository with skills, weakest first (the order of the cli) */
const REPO_SKILL_DIRS = ['.claude/skills', '.agent/skills', '.agents/skills', '.december/skills']
export const MAX_REPO_SKILLS = 60
/** a SKILL.md over this size is not a skill */
export const MAX_REPO_SKILL_BYTES = 64 * 1024

/** one line for each SKILL.md: its path, a tab, its text in base64 */
const LIST_REPO_SKILLS = [
    `for d in ${REPO_SKILL_DIRS.join(' ')}; do`,
    'for f in "$d"/*/SKILL.md; do',
    `[ -f "$f" ] && [ "$(wc -c < "$f")" -le ${MAX_REPO_SKILL_BYTES} ] || continue;`,
    'printf "%s\\t" "$f"; base64 < "$f" | tr -d "\\n"; echo;',
    `done; done 2>/dev/null | tail -n ${MAX_REPO_SKILLS}`,
].join(' ')

/**
 * The skills in the repository of the run, read in the sandbox and never from the worker's
 * disk. A file that is not a skill is skipped. A read that fails gives no skills: it never
 * fails the run.
 */
export const loadSandboxRepoSkills = async (data: {
    bash: Pick<PlatformAdapter['bash'], 'exec'>
    workspaceDir: string
}): Promise<DiscoveredSkill[]> => {
    const { bash, workspaceDir } = data
    const root = workspaceDir.replace(/\/+$/, '')
    let output: string
    try {
        output = (await bash.exec(LIST_REPO_SKILLS, root || '/')).output
    } catch (error) {
        console.warn('[WORKER] could not read the skills of the repository:', error)
        return []
    }
    const skills = new Map<string, DiscoveredSkill>()
    for (const line of output.split('\n')) {
        const [file, encoded] = line.split('\t')
        if (!file?.endsWith('/SKILL.md') || !encoded) continue
        try {
            const { metadata, body } = parseSkillContent(
                Buffer.from(encoded, 'base64').toString('utf8'),
                file
            )
            if (metadata.disable) continue
            const path = `${root}/${file}`
            // the last folder wins, like in the cli
            skills.set(metadata.name, {
                name: metadata.name,
                metadata,
                directoryPath: path.slice(0, -'/SKILL.md'.length),
                entryFilePath: path,
                content: body,
                origin: 'workspace',
                scripts: [],
                references: [],
            })
        } catch {
            // Intentionally swallowed: a SKILL.md with bad front matter is not a skill
        }
    }
    return [...skills.values()]
}

/** a saved skill, or a skill of an installed plugin */
const accountSkill = (row: SkillRow): DiscoveredSkill => ({
    name: row.name,
    metadata: {
        name: row.name,
        description: row.description,
        // "Only you" on the Skills tab: the agent does not start it by itself
        ...(row.runs === 'agent' ? {} : { userOnly: true }),
    },
    directoryPath: '',
    entryFilePath: '',
    content: row.body,
    origin: 'global',
    scripts: [],
    references: [],
})

/** every skill of the run, one for each name, sorted so the prompt stays the same */
export const buildRunSkills = (data: {
    account: SkillRow[]
    repo: DiscoveredSkill[]
}): DiscoveredSkill[] => {
    const { account, repo } = data
    const byName = new Map<string, DiscoveredSkill>()
    const all = [
        ...coreSkills(),
        ...repo,
        ...account.filter((row) => row.enabled).map(accountSkill),
    ]
    for (const skill of all) byName.set(skill.name.toLowerCase(), skill)
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}
