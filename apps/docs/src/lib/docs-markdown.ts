// The docs pages as plain Markdown, for AI tools: /docs/<page>.md and /llms-full.txt.
// It reads the source of each page at build time, so the text is always the text of the page.
import { byokProviders } from './byok-providers'
import { docsStartMarkdown } from './docs-start'
import { coreSkillMarkdown, pluginSkillMarkdown, skillCount } from './skill-list'

const SITE = 'https://trydecember.com'

const docSources = import.meta.glob<string>('../pages/docs/*.mdx', {
    eager: true,
    query: '?raw',
    import: 'default',
})

const slugFromPath = (filePath: string) => filePath.replace(/^.*\//, '').replace(/\.mdx$/, '')

/** The slug of each docs page. The intro page has the slug "index". */
export const docSlugs = Object.keys(docSources).map(slugFromPath)

const providerTable = () =>
    [
        '| Provider | Name for `december key` |',
        '| :------- | :--------------------- |',
        ...byokProviders.map((provider) => `| ${provider.name} | \`${provider.id}\` |`),
    ].join('\n')

/** A diagram of HTML boxes becomes one list item for each line of text in it. */
const diagramToList = (html: string) =>
    html
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<[^>]+>/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^\d+$/.test(line))
        .map((line) => `- ${line}`)
        .join('\n')

/** Changes the parts of a page that are not in a code block. */
const convertText = (text: string) =>
    text
        .replace(/^import .*$/gm, '')
        .replaceAll('{byokProviders.length}', String(byokProviders.length))
        .replaceAll('{skillCount}', String(skillCount))
        .replace(/^<CoreSkills \/>$/gm, coreSkillMarkdown)
        .replace(/^<PluginSkills \/>$/gm, pluginSkillMarkdown)
        .replace(/^<table>[\s\S]*?^<\/table>/gm, providerTable)
        .replace(/^<div[\s\S]*?^<\/div>/gm, diagramToList)
        .replace(/\]\(\//g, `](${SITE}/`)

export function docMarkdown(slug: string): string {
    const entry = Object.entries(docSources).find(([path]) => slugFromPath(path) === slug)
    if (!entry) throw new Error(`No docs page with the slug "${slug}"`)

    const [, frontmatter = '', body = ''] =
        entry[1].match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/) ?? []
    const field = (name: string) =>
        frontmatter
            .match(new RegExp(`^${name}: *(.*)$`, 'm'))?.[1]
            .trim()
            .replace(/^(['"])(.*)\1$/, '$2') ?? ''

    const content = body
        .split(/(^ *```[\s\S]*?^ *```)/m)
        .map((part) => (/^ *```/.test(part) ? part : convertText(part)))
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    // the cards of the docs home are in the layout, not in the text of the page
    const start = slug === 'index' ? `${docsStartMarkdown()}\n\n` : ''
    return `# ${field('title')}\n\n> ${field('description')}\n\n${start}${content}\n`
}
