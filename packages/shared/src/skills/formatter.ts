import fs from 'node:fs'

import { interpolateSkillPrompt } from './interpolate'
import { parseSkillFile } from './parser'

import type { DiscoveredSkill } from './types'

/** the longest description of the Agent Skills format */
export const SKILL_DESCRIPTION_LIMIT = 1024
/** all skills together take at most this many characters of the prompt (about 4,000 tokens) */
export const SKILLS_CATALOG_LIMIT = 16_000
/** descriptions get shorter in these steps when there are too many skills for the limit */
const DESCRIPTION_STEPS = [SKILL_DESCRIPTION_LIMIT, 400, 200, 100]

const CATALOG_HEADING = [
    '<skills>',
    'A skill is a set of tested steps for one kind of task. Each line is a skill and when to use it.',
    '',
    '- Before you start a task, look for a skill that matches it. If one does, call `run_skill` with its name first, then follow the steps it returns in this conversation.',
    '- Load a skill only when the task matches its description, and only once: its steps stay in the conversation.',
    '- What the user and the project rules say wins over a skill.',
    '',
    'Available skills:',
]

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const cut = (text: string, limit: number) => {
    if (text.length <= limit) return text
    const short = text.slice(0, limit - 3)
    const space = short.lastIndexOf(' ')
    return `${(space > limit / 2 ? short.slice(0, space) : short).trimEnd()}...`
}

/** the skills the agent may start by itself */
export const agentSkills = (skills: DiscoveredSkill[]): DiscoveredSkill[] =>
    skills.filter((skill) => !skill.metadata.userOnly)

/**
 * The skills block of the system prompt: each skill with its whole description, because the
 * "use when" part at the end is what tells the agent that a task matches. With many skills the
 * descriptions get shorter, then names go alone, so the block stays under its limit.
 */
export function formatSkillsCatalog(skills: DiscoveredSkill[]): string {
    const listed = agentSkills(skills)
    if (listed.length === 0) return ''

    const room = SKILLS_CATALOG_LIMIT - CATALOG_HEADING.join('\n').length - 200
    let lines: string[] = []
    for (const limit of DESCRIPTION_STEPS) {
        lines = listed.map(
            (skill) => `- ${skill.name}: ${cut(oneLine(skill.metadata.description), limit)}`
        )
        if (lines.join('\n').length <= room) {
            return [...CATALOG_HEADING, ...lines, '</skills>'].join('\n')
        }
    }

    // too many for short descriptions too: names only, and a count of what is left
    const names: string[] = []
    let used = 0
    for (const skill of listed) {
        if (used + skill.name.length + 3 > room) break
        names.push(`- ${skill.name}`)
        used += skill.name.length + 3
    }
    const left = listed.length - names.length
    return [
        ...CATALOG_HEADING,
        ...names,
        ...(left > 0 ? [`and ${left} more.`] : []),
        '</skills>',
    ].join('\n')
}

/** the steps of a skill: the text the caller gave, or its SKILL.md without the front matter */
export function readSkillBody(skill: DiscoveredSkill): string {
    if (skill.content !== undefined) return skill.content
    try {
        return parseSkillFile(skill.entryFilePath).body
    } catch {
        // Intentionally swallowed: a file with bad front matter still has readable steps
        return fs.readFileSync(skill.entryFilePath, 'utf8')
    }
}

/** the text the agent gets when it loads a skill into the conversation */
export function formatLoadedSkill(data: {
    skill: DiscoveredSkill
    args?: string[]
    task?: string
}): string {
    const { skill, args = [], task } = data
    const files = [
        ...skill.scripts,
        ...skill.references,
        ...(skill.examples ?? []),
        ...(skill.resources ?? []),
    ]
    return [
        `<skill name="${skill.name}">`,
        interpolateSkillPrompt(skill.name, readSkillBody(skill), args, skill.directoryPath),
        ...(files.length > 0
            ? [
                  '',
                  'Files of this skill. Read one when a step names it:',
                  ...files.map((f) => `- ${f}`),
              ]
            : []),
        '</skill>',
        '',
        ...(task ? [`Task: ${task}`] : []),
        'Follow these steps now, in this conversation. A path in the steps is relative to the skill directory.',
    ].join('\n')
}
