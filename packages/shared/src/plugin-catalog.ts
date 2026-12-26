/**
 * The plugin marketplace that is built in, shared by the cli (`december plugin`) and the
 * web (Connections > Plugins), so a name means the same plugin in both. The list is kept in
 * github.com/trydecember/skills and copied here with scripts/sync-skills.ts. Each entry
 * installs as a plugin folder with a plugin.json, an mcp.json and its skills. Entries list
 * real, published MCP servers only, each checked against its own docs page (`docs`).
 *
 * A server runs as a command, or is hosted at an address. `${NAME}` in an argument, an
 * address or a header is filled in from the secret NAME: in a cloud session from the
 * Secrets page, in the cli from the environment. A header whose secret is not set is
 * not sent. A hosted server with `auth: 'oauth'` has no key: the user signs in to it in the
 * browser (#671). Such a server is here only when it lets December register by itself. Not
 * here: servers that need Docker or a key file (review HGBwnW5mucPUui2mjTvhir).
 */
import { CATALOG_PLUGINS } from './plugin-catalog.generated'

export type CatalogMcpServer =
    | {
          command: string
          args: string[]
          /** environment of the server; a value can read a secret: { ACCESS_TOKEN: '${SQUARE_ACCESS_TOKEN}' } */
          env?: Record<string, string>
          /** the arguments in a cloud session, where the computer differs from a laptop
           * (a headless Chromium at a fixed path) */
          cloudArgs?: string[]
      }
    | {
          url: string
          transport: 'http' | 'sse'
          headers?: Record<string, string>
          /** the user signs in to the server in the browser, in place of a key */
          auth?: 'oauth'
      }

/** a value a plugin reads from the Secrets page (or the environment, in the cli) */
export interface CatalogSecret {
    name: string
    /** what it is, for the field of the install dialog: "API key", "Site, like datadoghq.com" */
    label: string
    /** a value that is not secret: a host, a region, an id */
    setting?: boolean
    /** the server starts without it */
    optional?: boolean
}

export interface CatalogSkill {
    name: string
    description: string
    /** only the user starts it, with its slash command */
    userOnly?: boolean
    /** the repository it was copied from (owner/repo), when we did not write it */
    from?: string
}

/** one file of a built-in plugin, by its path in the plugin folder */
export interface BuiltInPluginFile {
    path: string
    content: string
    /** `content` is base64: the file is not text */
    base64?: boolean
    executable?: boolean
}

export interface BuiltInMarketplaceEntry {
    /** the install name: `december plugin install linear` */
    name: string
    /** the brand name people see */
    title: string
    /** one short line */
    description: string
    category: string
    author: string
    version: string
    /** the tool's own page about its MCP server */
    docs?: string
    /** where the key is made */
    keyUrl?: string
    secrets?: CatalogSecret[]
    /** the names of the secrets the plugin needs before it works (the ones not optional) */
    env?: string[]
    /** suggested install scope in the cli */
    defaultScope?: 'user' | 'project'
    mcpServers: Record<string, CatalogMcpServer>
    skills?: CatalogSkill[]
    /**
     * The skills are not in December: an install downloads these folders from the public
     * GitHub repository, at this commit and no other
     */
    remote?: { repo: string; sha: string; skills: string[] }
}

export interface BuiltInMarketplace {
    name: string
    owner: string
    description: string
    plugins: BuiltInMarketplaceEntry[]
}

export const BUILT_IN_MARKETPLACE_NAME = 'december-official'

/** an entry with `env` made from its secrets, so the two never differ */
const entry = (plugin: Omit<BuiltInMarketplaceEntry, 'env'>): BuiltInMarketplaceEntry => ({
    ...plugin,
    env: (plugin.secrets ?? []).filter((secret) => !secret.optional).map((secret) => secret.name),
})

/** the server of an entry as one plugin file has it: a command, or an address and headers */
export const catalogServerConfig = (
    server: CatalogMcpServer,
    where: 'cloud' | 'local'
): CatalogMcpServer => {
    if ('command' in server) {
        return {
            command: server.command,
            args: [...(where === 'cloud' && server.cloudArgs ? server.cloudArgs : server.args)],
            ...(server.env ? { env: { ...server.env } } : {}),
        }
    }
    return {
        url: server.url,
        transport: server.transport,
        ...(server.auth ? { auth: server.auth } : {}),
        ...(server.headers ? { headers: { ...server.headers } } : {}),
    }
}

export const BUILT_IN_MARKETPLACE: BuiltInMarketplace = {
    name: BUILT_IN_MARKETPLACE_NAME,
    owner: 'December Team',
    description: 'Skills, plugins and connections maintained with December',
    plugins: CATALOG_PLUGINS.map(entry),
}
