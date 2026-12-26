import { apiRequest } from '@/shared/api/client'

// plugins installed on the account, in the cli's plugin format. server module: plugin

export type ApiPluginMcpServer = {
    name: string
    /** stdio runs a command in the sandbox; http and sse are remote servers */
    transport: 'stdio' | 'http' | 'sse'
    /** the command line, or the url */
    target: string
}

/** the browser sign-in of a plugin whose server takes no key (#671) */
export type ApiPluginSignIn = {
    /** ended: the tool stopped the sign-in, so the user must sign in again */
    state: 'signed_in' | 'signed_out' | 'ended'
    /** the email or name, when the tool gave one */
    account: string | null
}

export type ApiPlugin = {
    name: string
    /** the brand name of a marketplace plugin ("GitHub"); the name for any other */
    title: string
    description: string
    version: string | null
    author: string | null
    sourceKind: 'github' | 'marketplace' | 'upload'
    /** owner/repo (with folder and branch), name@marketplace, or the name of the .zip */
    source: string
    commitSha: string | null
    enabled: boolean
    skills: { name: string; description: string }[]
    mcpServers: ApiPluginMcpServer[]
    /** environment values the plugin needs (add them as secrets) */
    env: string[]
    /** null for a plugin that needs no sign-in */
    signIn?: ApiPluginSignIn | null
    updateAvailable: boolean
    fileCount: number
    sizeBytes: number
    installedAt: string
    updatedAt: string
}

/** what an uploaded .zip holds, before it is installed */
export type ApiPluginPreview = Pick<
    ApiPlugin,
    | 'name'
    | 'description'
    | 'version'
    | 'author'
    | 'skills'
    | 'mcpServers'
    | 'env'
    | 'fileCount'
    | 'sizeBytes'
>

/** a value a marketplace plugin reads from the Secrets page */
export type ApiCatalogSecret = {
    name: string
    /** what it is, for the field: "API key", "Region" */
    label: string
    /** a value that is not secret, like a host or a region */
    setting: boolean
    /** the server starts without it */
    optional: boolean
}

/** an MCP server of a marketplace plugin: hosted at an address, or a command on the computer */
export type ApiCatalogServer = {
    name: string
    kind: 'hosted' | 'command'
    /** the host ("mcp.linear.app"), or the program ("npx") */
    target: string
}

export type ApiMarketplacePlugin = {
    name: string
    /** the brand name: "GitHub", "Brave Search" */
    title: string
    /** one short line */
    description: string
    category: string
    author: string
    version: string
    /** the tool's own page about its MCP server */
    docs: string | null
    /** where a key is made, when the plugin needs one */
    keyUrl: string | null
    /** the names of the secrets it needs to start */
    env: string[]
    secrets: ApiCatalogSecret[]
    /** the user signs in to it in the browser */
    needsSignIn: boolean
    mcpServers: string[]
    servers: ApiCatalogServer[]
    /** `from` is the repository of a skill that December did not write */
    skills: { name: string; description: string; from: string | null }[]
    installed: boolean
    updateAvailable: boolean
}

export type ApiMarketplace = {
    name: string
    description: string
    plugins: ApiMarketplacePlugin[]
}

const pluginPath = (name: string) => `/connections/plugins/${encodeURIComponent(name)}`

const listPlugins = async () => {
    const data = await apiRequest<{ plugins: ApiPlugin[] }>('/connections/plugins')
    return data.plugins ?? []
}

const listMarketplace = async () => {
    const data = await apiRequest<{ marketplaces: ApiMarketplace[] }>(
        '/connections/plugins/marketplace'
    )
    return data.marketplaces ?? []
}

/** a marketplace name, owner/repo or a github.com link, like `december plugin install` */
const installPlugin = async (source: string) => {
    const data = await apiRequest<{ plugin: ApiPlugin }>('/connections/plugins', {
        method: 'POST',
        body: JSON.stringify({ source }),
    })
    return data.plugin
}

// the .zip itself is the body
const zipRequest = (file: File) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
})

/** reads a .zip and says what is in it. nothing is installed */
const checkPluginUpload = (file: File) =>
    apiRequest<{ plugin: ApiPluginPreview; replaces: boolean }>(
        `/connections/plugins/upload/check?fileName=${encodeURIComponent(file.name)}`,
        zipRequest(file)
    )

const uploadPlugin = async (file: File, replace: boolean) => {
    const data = await apiRequest<{ plugin: ApiPlugin }>(
        `/connections/plugins/upload?fileName=${encodeURIComponent(file.name)}${replace ? '&replace=1' : ''}`,
        zipRequest(file)
    )
    return data.plugin
}

const setPluginEnabled = async (name: string, enabled: boolean) => {
    const data = await apiRequest<{ plugin: ApiPlugin }>(pluginPath(name), {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
    })
    return data.plugin
}

const updatePlugin = (name: string) =>
    apiRequest<{ plugin: ApiPlugin; changed: boolean }>(`${pluginPath(name)}/update`, {
        method: 'POST',
    })

const uninstallPlugin = (name: string) =>
    apiRequest<{ deleted: boolean }>(pluginPath(name), { method: 'DELETE' })

const signInPath = (name: string) => `/connections/sign-ins/${encodeURIComponent(name)}`

/** the address of the tool's sign-in page. it sends the browser back to the plugin's page */
const startSignIn = async (name: string) => {
    const data = await apiRequest<{ url: string }>(signInPath(name), { method: 'POST' })
    return data.url
}

const signOut = (name: string) =>
    apiRequest<{ signedOut: boolean }>(signInPath(name), { method: 'DELETE' })

export const pluginsAPI = {
    listPlugins,
    listMarketplace,
    installPlugin,
    checkPluginUpload,
    uploadPlugin,
    setPluginEnabled,
    updatePlugin,
    uninstallPlugin,
    startSignIn,
    signOut,
}
