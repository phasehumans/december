import { describe, expect, test } from 'bun:test'

import {
    formatLoadedSkill,
    formatSkillsCatalog,
    SKILLS_CATALOG_LIMIT,
} from '../../src/skills/formatter'

import type { DiscoveredSkill } from '../../src/skills/types'

describe('Skills Formatter (Unit)', () => {
    test('returns empty string when no skills are provided', () => {
        expect(formatSkillsCatalog([])).toBe('')
    })

    test('formats compact alphabetized catalog with XML delimiters and prompt caching instructions', () => {
        const skills: DiscoveredSkill[] = [
            {
                name: 'docker-deploy',
                metadata: {
                    name: 'docker-deploy',
                    description: 'Prepares multi-container deployments.',
                    argumentHint: '[dev|prod]',
                },
                directoryPath: '/workspace/.december/skills/docker-deploy',
                entryFilePath: '/workspace/.december/skills/docker-deploy/SKILL.md',
                origin: 'workspace',
                scripts: [],
                references: [],
            },
            {
                name: 'ponytail',
                metadata: {
                    name: 'ponytail',
                    description: 'Forces the laziest solution that works.',
                },
                directoryPath: '/workspace/.agents/skills/ponytail',
                entryFilePath: '/workspace/.agents/skills/ponytail/SKILL.md',
                origin: 'workspace',
                scripts: [],
                references: [],
            },
        ]

        const formatted = formatSkillsCatalog(skills)

        expect(formatted).toContain('<skills>')
        expect(formatted).toContain('</skills>')
        expect(formatted).toContain('Available skills:')
        expect(formatted).toContain('- docker-deploy: Prepares multi-container deployments.')
        expect(formatted).toContain('- ponytail: Forces the laziest solution that works.')
    })

    const make = (name: string, description: string, extra = {}): DiscoveredSkill => ({
        name,
        metadata: { name, description, ...extra },
        directoryPath: `/s/${name}`,
        entryFilePath: `/s/${name}/SKILL.md`,
        origin: 'workspace',
        scripts: [],
        references: [],
    })

    test('keeps the whole description on one line: "Use when" is what the agent chooses by', () => {
        const formatted = formatSkillsCatalog([
            make('tdd', 'Test-driven development.\n\nUse when the user wants\n  tests first.'),
        ])
        expect(formatted).toContain(
            '- tdd: Test-driven development. Use when the user wants tests first.'
        )
    })

    test('does not list a skill that only the user starts', () => {
        const formatted = formatSkillsCatalog([
            make('plan', 'Plans.'),
            make('grill-me', 'Asks.', { userOnly: true }),
        ])
        expect(formatted).toContain('- plan: Plans.')
        expect(formatted).not.toContain('grill-me')
    })

    test('stays under the limit with many long skills, and still names each one', () => {
        const skills = Array.from({ length: 150 }, (_, i) => make(`skill-${i}`, 'd '.repeat(500)))
        const formatted = formatSkillsCatalog(skills)
        expect(formatted.length).toBeLessThan(SKILLS_CATALOG_LIMIT + 1500)
        for (const skill of skills) expect(formatted).toContain(`- ${skill.name}`)
    })

    test('a loaded skill has its text, its arguments and its folder', () => {
        const skill = { ...make('deploy', 'Ships.'), content: 'Deploy $ARGUMENTS with $1.' }
        const loaded = formatLoadedSkill({ skill, args: ['web', 'now'] })
        expect(loaded).toContain('Deploy web now with web.')
        expect(loaded).toContain('/s/deploy')
    })
})
