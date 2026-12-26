// The skills on the "All skills" docs page: the built-in skills, and the skills of each plugin.
// They are read from the same generated files as the product, so scripts/sync-skills.ts also
// updates the page.
import { CATALOG_PLUGINS } from '../../../../packages/shared/src/plugin-catalog.generated'
import { CORE_SKILLS } from '../../../../packages/shared/src/skills/core-skills.generated'
import { parseSkillContent } from '../../../../packages/shared/src/skills/parser'

const REPO = 'trydecember/skills'
const TEXT_LIMIT = 220

export interface ListedSkill {
    name: string
    /** what it does and when to use it, on one line */
    text: string
    /** its SKILL.md on GitHub */
    url: string
}

export interface SkillGroup {
    /** the plugin name, for the link to the group and the install command */
    name: string
    title: string
    /** the repository of the skills that another team wrote */
    source?: string
    /** true: the group also has skills of ours */
    mixed: boolean
    skills: ListedSkill[]
}

export interface SkillSection {
    title: string
    intro: string
    groups: SkillGroup[]
}

/**
 * One line of at most TEXT_LIMIT characters. It ends after a sentence if one ends late enough.
 * If not, it ends in "..." after a whole word, and never after a joining word ("..., or...").
 */
export const shortText = (description: string): string => {
    const line = description
        .replace(/\s+/g, ' ')
        .replace(/ ?\u2014 ?/g, ' - ')
        .trim()
    if (line.length <= TEXT_LIMIT) return line
    const cut = line.slice(0, TEXT_LIMIT - 3)
    const sentence = cut.lastIndexOf('. ')
    if (sentence > TEXT_LIMIT / 3) return cut.slice(0, sentence + 1)
    const words = cut
        .slice(0, cut.lastIndexOf(' '))
        .replace(/(?:[\s,;:(-]+(?:and|or|but|nor)?)+$/i, '')
    return `${words}...`
}

export const coreSkillList: ListedSkill[] = CORE_SKILLS.map((content) => {
    const { name, description } = parseSkillContent(content).metadata
    return {
        name,
        text: shortText(description),
        url: `https://github.com/${REPO}/blob/main/plugins/december/skills/${name}/SKILL.md`,
    }
})

const groupOf = (plugin: (typeof CATALOG_PLUGINS)[number]): SkillGroup => {
    const { name, title, remote, skills = [] } = plugin
    const from = skills.map((skill) => remote?.repo ?? skill.from)
    return {
        name,
        title,
        source: from.find(Boolean),
        mixed: from.some((repo) => !repo),
        skills: skills.map((skill) => {
            const folder = remote?.skills.find((item) => item.split('/').pop() === skill.name)
            return {
                name: skill.name,
                text: shortText(skill.description),
                url:
                    remote && folder
                        ? `https://github.com/${remote.repo}/blob/${remote.sha}/${folder}/SKILL.md`
                        : `https://github.com/${REPO}/blob/main/plugins/${name}/skills/${skill.name}/SKILL.md`,
            }
        }),
    }
}

const withSkills = CATALOG_PLUGINS.filter((plugin) => plugin.skills?.length)
const groups = (isForWork: boolean) =>
    withSkills
        .filter((plugin) => (plugin.category === 'Skills') === isForWork)
        .map(groupOf)
        .sort((a, b) => a.title.localeCompare(b.title))

export const skillSections: SkillSection[] = [
    {
        title: 'Skills for your work',
        intro: 'These plugins help you plan, write, review and ship code.',
        groups: groups(true),
    },
    {
        title: 'Skills for your tools',
        intro: 'These plugins teach December to use one tool, service or file type.',
        groups: groups(false),
    },
]

export const skillCount =
    coreSkillList.length +
    skillSections.flatMap((section) => section.groups.flatMap((group) => group.skills)).length

/** "Skills from owner/repo." or, when some are ours, "Some skills are from owner/repo." */
export const sourceLead = (group: SkillGroup) =>
    group.mixed ? 'Some of these skills are from' : 'These skills are from'

const tableOf = (skills: ListedSkill[]) =>
    [
        '| Skill | When to use it |',
        '| :---- | :------------- |',
        ...skills.map(
            (skill) => `| [\`${skill.name}\`](${skill.url}) | ${skill.text.replace(/\|/g, '\\|')} |`
        ),
    ].join('\n')

/** The tables of the page as Markdown, for the .md copy */
export const coreSkillMarkdown = () => tableOf(coreSkillList)
export const pluginSkillMarkdown = () =>
    skillSections
        .flatMap((section) => [
            `## ${section.title}`,
            section.intro,
            ...section.groups.flatMap((group) => [
                `### ${group.title}`,
                `Install: \`december plugin install ${group.name}\`${
                    group.source
                        ? `. ${sourceLead(group)} [${group.source}](https://github.com/${group.source}).`
                        : ''
                }`,
                tableOf(group.skills),
            ]),
        ])
        .join('\n\n')
