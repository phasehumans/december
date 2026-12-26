import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { readPluginMcpServersSync } from '../plugins/discovery'

import type { LoadMcpConfigOptions, McpServerConfig, McpServerSseConfig } from './types'

export type McpServerSourceScope = 'global' | 'project'

export interface McpServerWithScope {
    name: string
    config: McpServerConfig
    scope: McpServerSourceScope
    /** Set when the server comes from a plugin instead of a config file */
    plugin?: string
}

/** ${NAME} in a value, from the environment; an unknown name is empty (like the cloud) */
export const fillFromEnv = (value: string, env: Record<string, string | undefined> = process.env) =>
    value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => env[name] ?? '')

const fillRecord = (record: Record<string, string> | undefined) =>
    record
        ? Object.fromEntries(
              Object.entries(record).map(([key, value]) => [key, fillFromEnv(value)])
          )
        : undefined

/** headers with ${NAME} filled in; a header whose name is not set is left out (optional ones) */
const fillHeaders = (headers: Record<string, string>) =>
    Object.fromEntries(
        Object.entries(headers)
            .filter(([, value]) =>
                [...value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].every(
                    (match) => process.env[match[1]!]
                )
            )
            .map(([key, value]) => [key, fillFromEnv(value)])
    )

/**
 * A plugin's server with ${NAME} filled in from the environment: the key of a hosted server
 * (`Authorization: Bearer ${LINEAR_API_KEY}`), a setting in its address or arguments. The
 * marketplace writes these, so the key stays in the shell and never in a plugin file.
 */
export function fillPluginServerEnv(config: McpServerConfig): McpServerConfig {
    if ('command' in config && typeof config.command === 'string') {
        return {
            ...config,
            ...(config.args ? { args: config.args.map((arg) => fillFromEnv(arg)) } : {}),
            ...(config.env ? { env: fillRecord(config.env) } : {}),
        }
    }
    const remote = config as McpServerSseConfig
    return {
        ...remote,
        ...(remote.url ? { url: fillFromEnv(remote.url) } : {}),
        ...(remote.headers ? { headers: fillHeaders(remote.headers) } : {}),
    }
}

/** Servers from turned-on plugins. Config files override them by name. */
function loadPluginServers(options?: LoadMcpConfigOptions): McpServerWithScope[] {
    try {
        return readPluginMcpServersSync({
            workspaceDir: options?.workspaceDir,
            homeDir: options?.homeDir,
        }).map((entry) => ({
            name: entry.name,
            config: fillPluginServerEnv(
                normalizeMcpServerConfig(entry.name, entry.config) || entry.config
            ),
            scope: entry.pluginScope === 'workspace' ? 'project' : 'global',
            plugin: entry.pluginId,
        }))
    } catch {
        // Intentionally swallowed: plugin servers are optional
        return []
    }
}

export function normalizeMcpServerConfig(name: string, raw: any): McpServerConfig | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return null
    }

    const disabled = Boolean(raw.disabled)
    const description = typeof raw.description === 'string' ? raw.description : undefined
    const eager = typeof raw.eager === 'boolean' ? raw.eager : undefined
    const scope = raw.scope === 'global' || raw.scope === 'project' ? raw.scope : undefined

    if (typeof raw.command === 'string' && raw.command.trim().length > 0) {
        const args = Array.isArray(raw.args) ? raw.args.map(String) : undefined
        const env =
            raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
                ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, String(v ?? '')]))
                : undefined
        const cwd = typeof raw.cwd === 'string' ? raw.cwd : undefined

        return {
            command: raw.command.trim(),
            ...(args ? { args } : {}),
            ...(env ? { env } : {}),
            ...(cwd ? { cwd } : {}),
            ...(disabled ? { disabled } : {}),
            ...(description ? { description } : {}),
            ...(eager !== undefined ? { eager } : {}),
            ...(scope ? { scope } : {}),
        }
    }

    const urlCandidate = raw.url || raw.endpoint || raw.sse
    if (typeof urlCandidate === 'string' && urlCandidate.trim().length > 0) {
        const headers =
            raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
                ? Object.fromEntries(
                      Object.entries(raw.headers).map(([k, v]) => [k, String(v ?? '')])
                  )
                : undefined
        // without this a server that names its transport was opened as sse, the default
        const kind = raw.transport ?? raw.type
        const transport =
            kind === 'http' || kind === 'streamable-http' ? 'http' : kind === 'sse' ? 'sse' : null

        return {
            url: urlCandidate.trim(),
            ...(transport ? { transport } : {}),
            ...(raw.auth === 'oauth' ? { auth: 'oauth' as const } : {}),
            ...(headers ? { headers } : {}),
            ...(disabled ? { disabled } : {}),
            ...(description ? { description } : {}),
            ...(eager !== undefined ? { eager } : {}),
            ...(scope ? { scope } : {}),
        }
    }

    return null
}

function parseMcpJsonContent(content: string): Record<string, McpServerConfig> {
    try {
        const parsed = JSON.parse(content)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {}
        }

        const result: Record<string, McpServerConfig> = {}
        const serverSource =
            parsed.mcpServers &&
            typeof parsed.mcpServers === 'object' &&
            !Array.isArray(parsed.mcpServers)
                ? parsed.mcpServers
                : parsed

        for (const [key, val] of Object.entries(serverSource)) {
            const normalized = normalizeMcpServerConfig(key, val)
            if (normalized) {
                result[key] = normalized
            }
        }

        return result
    } catch {
        // Intentionally swallowed: malformed json is ignored gracefully
        return {}
    }
}

export async function loadMcpConfig(
    options?: LoadMcpConfigOptions
): Promise<Record<string, McpServerConfig>> {
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()

    const merged: Record<string, McpServerConfig> = {}
    for (const server of loadPluginServers(options)) {
        if (!merged[server.name]) merged[server.name] = server.config
    }

    // 1. Load global config from ~/.december/config.json (or options.globalConfigPath)
    const globalConfigPath =
        options?.globalConfigPath ||
        (process.env.DECEMBER_CONFIG_DIR
            ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
            : path.join(home, '.december', 'config.json'))

    try {
        const globalRaw = await fs.readFile(globalConfigPath, 'utf8')
        const globalJson = JSON.parse(globalRaw)
        const globalServers = globalJson?.mcpServers || globalJson?.mcp
        if (globalServers && typeof globalServers === 'object') {
            for (const [key, val] of Object.entries(globalServers)) {
                const norm = normalizeMcpServerConfig(key, val)
                if (norm) {
                    merged[key] = norm
                }
            }
        }
    } catch {
        // Intentionally swallowed: global config is optional
    }

    // 2. Load workspace config from <workspace>/.december/mcp.json
    const projectMcpPath = path.join(workspace, '.december', 'mcp.json')
    try {
        const projectRaw = await fs.readFile(projectMcpPath, 'utf8')
        const projectConfigs = parseMcpJsonContent(projectRaw)
        for (const [key, val] of Object.entries(projectConfigs)) {
            merged[key] = val
        }
    } catch {
        // Intentionally swallowed: project mcp.json is optional
    }

    // 3. Fallback: check <workspace>/.december/settings.json for mcpServers
    const projectSettingsPath = path.join(workspace, '.december', 'settings.json')
    try {
        const settingsRaw = await fs.readFile(projectSettingsPath, 'utf8')
        const settingsJson = JSON.parse(settingsRaw)
        if (settingsJson?.mcpServers && typeof settingsJson.mcpServers === 'object') {
            for (const [key, val] of Object.entries(settingsJson.mcpServers)) {
                const norm = normalizeMcpServerConfig(key, val)
                if (norm) {
                    merged[key] = norm
                }
            }
        }
    } catch {
        // Intentionally swallowed: settings.json is optional
    }

    return merged
}

export function loadMcpConfigSync(options?: LoadMcpConfigOptions): Record<string, McpServerConfig> {
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()

    const merged: Record<string, McpServerConfig> = {}
    for (const server of loadPluginServers(options)) {
        if (!merged[server.name]) merged[server.name] = server.config
    }

    const globalConfigPath =
        options?.globalConfigPath ||
        (process.env.DECEMBER_CONFIG_DIR
            ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
            : path.join(home, '.december', 'config.json'))

    try {
        if (fsSync.existsSync(globalConfigPath)) {
            const globalRaw = fsSync.readFileSync(globalConfigPath, 'utf8')
            const globalJson = JSON.parse(globalRaw)
            const globalServers = globalJson?.mcpServers || globalJson?.mcp
            if (globalServers && typeof globalServers === 'object') {
                for (const [key, val] of Object.entries(globalServers)) {
                    const norm = normalizeMcpServerConfig(key, val)
                    if (norm) {
                        merged[key] = norm
                    }
                }
            }
        }
    } catch {
        // Intentionally swallowed: global config is optional
    }

    const projectMcpPath = path.join(workspace, '.december', 'mcp.json')
    try {
        if (fsSync.existsSync(projectMcpPath)) {
            const projectRaw = fsSync.readFileSync(projectMcpPath, 'utf8')
            const projectConfigs = parseMcpJsonContent(projectRaw)
            for (const [key, val] of Object.entries(projectConfigs)) {
                merged[key] = val
            }
        }
    } catch {
        // Intentionally swallowed: project mcp.json is optional
    }

    const projectSettingsPath = path.join(workspace, '.december', 'settings.json')
    try {
        if (fsSync.existsSync(projectSettingsPath)) {
            const settingsRaw = fsSync.readFileSync(projectSettingsPath, 'utf8')
            const settingsJson = JSON.parse(settingsRaw)
            if (settingsJson?.mcpServers && typeof settingsJson.mcpServers === 'object') {
                for (const [key, val] of Object.entries(settingsJson.mcpServers)) {
                    const norm = normalizeMcpServerConfig(key, val)
                    if (norm) {
                        merged[key] = norm
                    }
                }
            }
        }
    } catch {
        // Intentionally swallowed: settings.json is optional
    }

    return merged
}

export interface McpConfigMutationOptions extends LoadMcpConfigOptions {
    scope?: 'global' | 'project'
}

export async function addMcpServerConfig(
    name: string,
    config: McpServerConfig,
    options?: McpConfigMutationOptions
): Promise<void> {
    const scope = options?.scope || 'global'
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()

    const targetFile =
        scope === 'global'
            ? options?.globalConfigPath ||
              (process.env.DECEMBER_CONFIG_DIR
                  ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
                  : path.join(home, '.december', 'config.json'))
            : path.join(workspace, '.december', 'mcp.json')

    await fs.mkdir(path.dirname(targetFile), { recursive: true })

    let existingData: Record<string, any> = {}
    try {
        const raw = await fs.readFile(targetFile, 'utf8')
        existingData = JSON.parse(raw)
        if (!existingData || typeof existingData !== 'object' || Array.isArray(existingData)) {
            existingData = {}
        }
    } catch {
        // Intentionally swallowed: file does not exist or invalid json, start fresh
        existingData = {}
    }

    if (!existingData.mcpServers || typeof existingData.mcpServers !== 'object') {
        existingData.mcpServers = {}
    }

    existingData.mcpServers[name] = config

    await fs.writeFile(targetFile, JSON.stringify(existingData, null, 2) + '\n', 'utf8')
}

async function removeServerFromFile(filePath: string, name: string): Promise<boolean> {
    try {
        const raw = await fs.readFile(filePath, 'utf8')
        const data = JSON.parse(raw)
        if (data?.mcpServers?.[name]) {
            delete data.mcpServers[name]
            await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8')
            return true
        } else if (data?.[name]) {
            delete data[name]
            await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8')
            return true
        }
    } catch {
        // Intentionally swallowed: file does not exist
    }
    return false
}

export async function removeMcpServerConfig(
    name: string,
    options?: McpConfigMutationOptions
): Promise<boolean> {
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()

    const globalConfigPath =
        options?.globalConfigPath ||
        (process.env.DECEMBER_CONFIG_DIR
            ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
            : path.join(home, '.december', 'config.json'))
    const projectMcpPath = path.join(workspace, '.december', 'mcp.json')

    if (options?.scope === 'global') {
        return removeServerFromFile(globalConfigPath, name)
    }

    if (options?.scope === 'project') {
        return removeServerFromFile(projectMcpPath, name)
    }

    const removedFromProject = await removeServerFromFile(projectMcpPath, name)
    if (removedFromProject) return true

    return removeServerFromFile(globalConfigPath, name)
}

export async function getMcpServerConfig(
    name: string,
    options?: LoadMcpConfigOptions
): Promise<McpServerWithScope | null> {
    const list = await listMcpServersWithScope(options)
    const found = list.find((s) => s.name === name)
    return found || null
}

export async function listMcpServersWithScope(
    options?: LoadMcpConfigOptions
): Promise<McpServerWithScope[]> {
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()

    const results: McpServerWithScope[] = []
    for (const server of loadPluginServers(options)) {
        if (!results.some((r) => r.name === server.name)) results.push(server)
    }

    // 1. Global config
    const globalConfigPath =
        options?.globalConfigPath ||
        (process.env.DECEMBER_CONFIG_DIR
            ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
            : path.join(home, '.december', 'config.json'))

    try {
        const globalRaw = await fs.readFile(globalConfigPath, 'utf8')
        const globalJson = JSON.parse(globalRaw)
        const globalServers = globalJson?.mcpServers || globalJson?.mcp
        if (globalServers && typeof globalServers === 'object') {
            for (const [key, val] of Object.entries(globalServers)) {
                const norm = normalizeMcpServerConfig(key, val)
                if (norm) {
                    const idx = results.findIndex((r) => r.name === key)
                    const item: McpServerWithScope = { name: key, config: norm, scope: 'global' }
                    if (idx >= 0) {
                        results[idx] = item
                    } else {
                        results.push(item)
                    }
                }
            }
        }
    } catch {
        // Intentionally swallowed: optional
    }

    // 2. Project config
    const projectMcpPath = path.join(workspace, '.december', 'mcp.json')
    try {
        const projectRaw = await fs.readFile(projectMcpPath, 'utf8')
        const projectConfigs = parseMcpJsonContent(projectRaw)
        for (const [key, val] of Object.entries(projectConfigs)) {
            // If already present in global, project overrides it in final resolution or shows as project
            const idx = results.findIndex((r) => r.name === key)
            if (idx >= 0) {
                results[idx] = { name: key, config: val, scope: 'project' }
            } else {
                results.push({ name: key, config: val, scope: 'project' })
            }
        }
    } catch {
        // Intentionally swallowed: optional
    }

    return results
}

/**
 * Turns a config-file server on or off by setting its "disabled" flag in the
 * file it lives in. Returns false when the server is not in that file.
 */
export async function setMcpServerDisabled(
    name: string,
    disabled: boolean,
    options?: McpConfigMutationOptions
): Promise<boolean> {
    const home = options?.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir()
    const workspace = options?.workspaceDir || process.cwd()
    const filePath =
        options?.scope === 'project'
            ? path.join(workspace, '.december', 'mcp.json')
            : options?.globalConfigPath ||
              (process.env.DECEMBER_CONFIG_DIR
                  ? path.join(process.env.DECEMBER_CONFIG_DIR, 'config.json')
                  : path.join(home, '.december', 'config.json'))

    let data: any
    try {
        data = JSON.parse(await fs.readFile(filePath, 'utf8'))
    } catch {
        // Intentionally swallowed: the file does not exist, so the server is not in it
        return false
    }
    const servers = data?.mcpServers || (options?.scope === 'project' ? data : data?.mcp)
    if (!servers || typeof servers !== 'object' || !servers[name]) return false

    if (disabled) {
        servers[name].disabled = true
    } else {
        delete servers[name].disabled
    }
    await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8')
    return true
}
