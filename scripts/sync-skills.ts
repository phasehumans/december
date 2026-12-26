/**
 * Copies the skills of trydecember/skills into December, so the cli and the cloud have them
 * with no download. Run it after a change in that repository:
 *
 *   bun scripts/sync-skills.ts [path to the skills repository, ../skills by default]
 *   bun scripts/sync-skills.ts --check   fails when a file here is old
 */
import fs from 'node:fs'
import path from 'node:path'

import { CATALOG_PLUGINS } from '../packages/shared/src/plugin-catalog.generated'
import { parseSkillContent } from '../packages/shared/src/skills/parser'

import type {
    BuiltInMarketplaceEntry,
    CatalogMcpServer,
    CatalogSkill,
} from '../packages/shared/src/plugin-catalog'

const root = path.resolve(import.meta.dir, '..')
const given = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
const repo = path.resolve(given ?? path.join(root, '..', 'skills'))
const pluginsDir = path.join(repo, 'plugins')
const CORE_PLUGIN = 'december'

const walk = (dir: string): string[] =>
    fs
        .readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((item) => {
            const full = path.join(dir, item.name)
            return item.isDirectory() ? walk(full) : item.isFile() ? [full] : []
        })

type PluginFile = { path: string; content: string; base64?: boolean; executable?: boolean }

/** the skills of a plugin with all their files, and the licences of the copied ones */
const pluginFiles = (plugin: string): PluginFile[] => {
    const dir = path.join(pluginsDir, plugin)
    return ['skills', 'licenses']
        .map((name) => path.join(dir, name))
        .filter((folder) => fs.existsSync(folder))
        .flatMap(walk)
        .map((file) => {
            const data = fs.readFileSync(file)
            const text = data.toString('utf8')
            const isText = Buffer.from(text, 'utf8').equals(data)
            return {
                path: path.relative(dir, file).split(path.sep).join('/'),
                content: isText ? text : data.toString('base64'),
                ...(isText ? {} : { base64: true }),
                ...(fs.statSync(file).mode & 0o111 ? { executable: true } : {}),
            }
        })
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))

const { copied, linked } = readJson(path.join(repo, 'vendor.json')) as {
    copied: { plugin: string; repo: string; skills: string[] }[]
    linked: {
        plugin: string
        repo: string
        sha: string
        skills: string[]
        found: CatalogSkill[]
    }[]
}

const catalogSkills = (plugin: string): CatalogSkill[] =>
    pluginFiles(plugin)
        .filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file.path))
        .map((file) => {
            const { metadata } = parseSkillContent(file.content, file.path)
            const folder = file.path.split('/')[1]
            const from = copied.find(
                (item) =>
                    item.plugin === plugin &&
                    item.skills.some((skill) => path.basename(skill) === folder)
            )?.repo
            return {
                name: metadata.name,
                description: metadata.description,
                ...(metadata.userOnly ? { userOnly: true } : {}),
                ...(from ? { from } : {}),
            }
        })

/** a plugin folder as an entry of the marketplace */
const catalogEntry = (name: string): Omit<BuiltInMarketplaceEntry, 'env'> => {
    const dir = path.join(pluginsDir, name)
    const manifest = readJson(path.join(dir, '.december-plugin', 'plugin.json'))
    const december = readJson(path.join(dir, 'december.json'))
    const mcpFile = path.join(dir, '.mcp.json')
    const servers = fs.existsSync(mcpFile) ? readJson(mcpFile).mcpServers : {}
    const link = linked.find((item) => item.plugin === name)
    const skills = link ? link.found : catalogSkills(name)
    return {
        name,
        title: december.title,
        description: manifest.description,
        category: december.category,
        author: manifest.author.name,
        version: manifest.version,
        ...(manifest.homepage ? { docs: manifest.homepage } : {}),
        ...(december.keyUrl ? { keyUrl: december.keyUrl } : {}),
        ...(december.secrets ? { secrets: december.secrets } : {}),
        ...(december.defaultScope ? { defaultScope: december.defaultScope } : {}),
        mcpServers: Object.fromEntries(
            Object.entries(servers).map(([server, value]) => {
                const { type, ...config } = value as Record<string, unknown>
                const cloudArgs = december.cloudArgs?.[server]
                return [
                    server,
                    {
                        ...config,
                        ...(type ? { transport: type } : {}),
                        ...(cloudArgs ? { cloudArgs } : {}),
                        // december.json names the servers the user signs in to in the browser
                        ...(december.signIn?.includes(server) ? { auth: 'oauth' } : {}),
                    } as CatalogMcpServer,
                ]
            })
        ),
        ...(skills.length > 0 ? { skills } : {}),
        ...(link ? { remote: { repo: link.repo, sha: link.sha, skills: link.skills } } : {}),
    }
}

const check = process.argv.includes('--check')
const old: string[] = []
const write = (file: string, text: string) => {
    const target = path.join(root, 'packages/shared/src', file)
    const next = `// Made by scripts/sync-skills.ts from trydecember/skills. Do not edit it here.\n${text}`
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === next) return
    if (check) old.push(file)
    else fs.writeFileSync(target, next)
}
const json = (value: unknown) => JSON.stringify(value, null, 4)

const names = fs
    .readdirSync(pluginsDir)
    .sort()
    .filter((name) => name !== CORE_PLUGIN)
// a plugin keeps its place in the list, and a new one goes to the end
const before = CATALOG_PLUGINS.map((plugin) => plugin.name).filter((name) => names.includes(name))
const order = [...before, ...names.filter((name) => !before.includes(name))]
const entries = order.map(catalogEntry)

const core = pluginFiles(CORE_PLUGIN).filter((file) => file.path.endsWith('/SKILL.md'))
if (core.length === 0) throw new Error(`No core skills in ${pluginsDir}/${CORE_PLUGIN}.`)
write(
    'skills/core-skills.generated.ts',
    `\n/** the SKILL.md of each skill that every session has */\nexport const CORE_SKILLS: string[] = ${json(
        core.map((file) => file.content)
    )}\n`
)
write(
    'plugin-catalog.generated.ts',
    `import type { BuiltInMarketplaceEntry } from './plugin-catalog'\n\nexport const CATALOG_PLUGINS: Omit<BuiltInMarketplaceEntry, 'env'>[] = ${json(entries)}\n`
)
write(
    'plugin-files.generated.ts',
    `import type { BuiltInPluginFile } from './plugin-catalog'\n\n/** the skill files of the built-in plugins, by plugin name */\nexport const PLUGIN_FILES: Record<string, BuiltInPluginFile[]> = ${json(
        Object.fromEntries(
            order.map((name) => [name, pluginFiles(name)]).filter(([, files]) => files!.length > 0)
        )
    )}\n`
)

if (old.length > 0) {
    console.error(`Old: ${old.join(', ')}. Run: bun scripts/sync-skills.ts`)
    process.exit(1)
}
console.log(
    `${core.length} core skills, ${entries.length} plugins, ${entries.flatMap((entry) => entry.skills ?? []).length} plugin skills`
)
