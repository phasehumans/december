import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { collectLocalEnvironment, type HarnessConfig } from '@december/agent'
import { ACCOUNT_COPY_DIR, ACCOUNT_SKILLS_FILE, getDecemberDir } from '@december/shared'
import {
    createMemoryTool,
    toAccountContext,
    withAccountContext,
} from '@december/shared/agent-context'
import { projectCommandsOf } from '@december/shared/repository-setup'
import { getCommandShellName } from '@december/tools'

import { getDecemberServerUrl } from './december-credits'
import { readGitRepository } from './github-app'

import type { DecemberConfig } from '../config'
import type { AccountSkillRow, Tool } from '@december/shared'
import type { AccountContext, MemoryStore } from '@december/shared/agent-context'

/**
 * What a signed-in terminal session takes from the December account, as a cloud session
 * does: the memory (with the memory tool), the saved skills, and the saved commands of the
 * repository. Each read has a short timeout. When it fails, the session starts with the copy
 * of the last read. The copy is in the December folder of the user, and only the user can
 * read it. It never holds the token. Nobody signed in means no call and no copy.
 */

/** the start of a session waits at most this long for the account */
export const ACCOUNT_TIMEOUT_MS = 2500
const MEMORY_FILE = 'memory.json'
const COMMANDS_FILE = 'commands.json'

type MemoryCopyRow = { id: string; content: string; source: string }
type MemoryCopy = { owner: string; enabled: boolean; rows: MemoryCopyRow[] }
type SkillsCopy = { owner: string; skills: AccountSkillRow[] }
type CommandsCopy = { owner: string; repos: Record<string, Record<string, string>> }

export type AccountConfig = Pick<
    DecemberConfig,
    'decemberToken' | 'accountMemory' | 'accountSkills' | 'providers'
>

export interface AccountStart {
    /** the Memory part of the system prompt */
    userRules?: string
    memoryTool?: Tool
    /** the saved commands of the repository, for the environment block */
    commands?: Record<string, string>
    /** one short line for the user: a copy is in use, or the account could not be read */
    notice?: string
}

export interface AccountStartInput {
    config: AccountConfig
    workspaceDir: string
    /** a session that only reads (ask mode) gets the memories, not the tool */
    readOnly?: boolean
    /** the title of the session when a note is saved */
    sessionTitle?: () => string | null | undefined
    fetchImpl?: typeof fetch
    /** the December folder of the user; tests pass their own */
    decemberDir?: string
    timeoutMs?: number
    /** `owner/name` of the GitHub repository of the folder; tests pass their own */
    readRepository?: (workspaceDir: string) => string | undefined
}

/** who the token belongs to, as a short hash: the copy of one account is never used for another */
export const accountOwnerOf = (token: string): string => {
    let id = token
    try {
        const payload = JSON.parse(
            Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')
        )
        if (typeof payload?.userId === 'string' && payload.userId) id = payload.userId
    } catch {
        // Intentionally swallowed: a token that is not a JWT is hashed as it is
    }
    return createHash('sha256').update(id).digest('hex').slice(0, 24)
}

const copyDir = (decemberDir: string) => path.join(decemberDir, ACCOUNT_COPY_DIR)

const readCopy = <T extends { owner: string }>(file: string, owner: string): T | null => {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
        return parsed && parsed.owner === owner ? (parsed as T) : null
    } catch {
        // Intentionally swallowed: no copy yet
        return null
    }
}

/** writes a copy that only the user can read; a failed write only means no copy */
const writeCopy = (file: string, value: unknown): void => {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
        const temp = `${file}.${process.pid}.tmp`
        fs.writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 })
        fs.renameSync(temp, file)
        fs.chmodSync(file, 0o600)
    } catch {
        // Intentionally swallowed: the session goes on without an offline copy
    }
}

const removeFile = (file: string): void => {
    try {
        fs.rmSync(file, { force: true })
    } catch {
        // Intentionally swallowed: a copy that cannot be removed is not read either
    }
}

/** removes the copy of the account from this machine */
export const clearAccountCopy = (decemberDir: string = getDecemberDir()): void => {
    const dir = copyDir(decemberDir)
    for (const name of [MEMORY_FILE, ACCOUNT_SKILLS_FILE, COMMANDS_FILE]) {
        removeFile(path.join(dir, name))
    }
}

type ReadFailure = 'offline' | 'signed-out'

class AccountReadError extends Error {
    constructor(
        readonly kind: ReadFailure,
        message: string,
        readonly status?: number
    ) {
        super(message)
    }
}

type Api = (path: string, init?: { method: string; body?: unknown }) => Promise<any>

/** one call to the server with the token of the user. the token goes nowhere else */
const createApi = (data: { token: string; fetchImpl: typeof fetch; timeoutMs: number }): Api => {
    const { token, fetchImpl, timeoutMs } = data
    return async (apiPath, init) => {
        let res: Response
        try {
            res = await fetchImpl(`${getDecemberServerUrl()}/api/v1${apiPath}`, {
                method: init?.method ?? 'GET',
                headers: {
                    Authorization: `Bearer ${token}`,
                    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                },
                ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
                signal: AbortSignal.timeout(timeoutMs),
            })
        } catch {
            // the cause can name the request: only a fixed text goes on
            throw new AccountReadError('offline', 'December could not be reached.')
        }
        let body: any = null
        try {
            body = await res.json()
        } catch {
            // Intentionally swallowed: an answer with no JSON has no message
        }
        if (res.status === 401) throw new AccountReadError('signed-out', 'The sign-in ended.')
        if (!res.ok) {
            throw new AccountReadError(
                'offline',
                typeof body?.message === 'string' && res.status < 500
                    ? body.message
                    : `The server returned ${res.status}.`,
                res.status
            )
        }
        return body?.data ?? body
    }
}

type MemoryList = { enabled: boolean; rows: MemoryCopyRow[]; total: number }

const readMemoryList = async (api: Api): Promise<MemoryList> => {
    const data = await api('/connections/memory')
    const all: any[] = Array.isArray(data?.memories) ? data.memories : []
    return {
        enabled: data?.enabled === true,
        total: all.length,
        // only what a session reads is kept: the memories that are on
        rows: all
            .filter(
                (row) =>
                    row?.enabled !== false &&
                    typeof row?.id === 'string' &&
                    typeof row?.content === 'string'
            )
            .map((row) => ({
                id: row.id,
                content: row.content,
                source: row.source === 'agent' ? 'agent' : 'user',
            })),
    }
}

/**
 * The memory tool writes through the server: the routes keep the limits and the switch of
 * the account. After a change the copy on this machine is read again.
 */
const createServerMemoryStore = (data: {
    api: Api
    sessionTitle?: () => string | null | undefined
    onList: (list: MemoryList) => void
}): MemoryStore => {
    const { api, sessionTitle, onList } = data
    let last: MemoryList | null = null
    const read = async () => {
        last = await readMemoryList(api)
        onList(last)
        return last
    }
    const refresh = () =>
        read().catch(() => {
            // Intentionally swallowed: the copy is read again at the next start
        })
    const missing = (error: unknown) =>
        error instanceof AccountReadError && error.status === 404 ? false : Promise.reject(error)
    return {
        isEnabled: async () => (await read()).enabled,
        count: async () => (last ?? (await read())).total,
        create: async (row) => {
            const title = (sessionTitle?.() ?? row.sessionTitle ?? '').slice(0, 200)
            const saved = await api('/connections/memory/notes', {
                method: 'POST',
                body: { content: row.content, ...(title ? { sessionTitle: title } : {}) },
            })
            void refresh()
            return { id: String(saved?.memory?.id), content: row.content }
        },
        update: async (_userId, id, content) => {
            try {
                await api(`/connections/memory/notes/${id}`, { method: 'PATCH', body: { content } })
            } catch (error) {
                return missing(error)
            }
            void refresh()
            return true
        },
        remove: async (_userId, id) => {
            try {
                await api(`/connections/memory/notes/${id}`, { method: 'DELETE' })
            } catch (error) {
                return missing(error)
            }
            void refresh()
            return true
        },
    }
}

/** the keys and sign-ins of this machine: the memory tool never saves one of them */
const secretValuesOf = (config: AccountConfig): string[] =>
    [
        config.decemberToken,
        ...Object.values(config.providers ?? {}),
        process.env.TEST_LOGIN_EMAIL,
        process.env.TEST_LOGIN_PASSWORD,
        process.env.TEST_LOGIN_TOTP,
    ].filter((value): value is string => typeof value === 'string' && value.length > 0)

type PartResult = { copyUsed?: boolean; failure?: ReadFailure }

const failureOf = (error: unknown): ReadFailure =>
    error instanceof AccountReadError ? error.kind : 'offline'

const noticeOf = (parts: Array<{ name: string; result: PartResult }>): string | undefined => {
    const failed = parts.filter((part) => part.result.failure)
    if (failed.length === 0) return undefined
    const why = failed.some((part) => part.result.failure === 'signed-out')
        ? 'The December sign-in ended'
        : 'December is not reachable'
    const fromCopy = failed.filter((part) => part.result.copyUsed).map((part) => part.name)
    if (fromCopy.length > 0) {
        return `${why}: account ${fromCopy.join(' and ')} from the last copy.`
    }
    return `${why}: no account ${failed.map((part) => part.name).join(' or ')} in this session.`
}

/**
 * Reads the account for the start of a session. It never throws and never takes longer than
 * the timeout: a read that fails uses the copy of the last read.
 */
export const loadAccountStart = async (input: AccountStartInput): Promise<AccountStart> => {
    const {
        config,
        workspaceDir,
        readOnly = false,
        sessionTitle,
        fetchImpl = fetch,
        decemberDir = getDecemberDir(),
        timeoutMs = ACCOUNT_TIMEOUT_MS,
        readRepository = (dir) => readGitRepository(dir).repo,
    } = input
    const dir = copyDir(decemberDir)
    const token = config.decemberToken
    if (!token) {
        // nobody is signed in: no call, and no copy of an account stays on the machine
        if (fs.existsSync(dir)) clearAccountCopy(decemberDir)
        return {}
    }

    const owner = accountOwnerOf(token)
    const api = createApi({ token, fetchImpl, timeoutMs })
    const memoryFile = path.join(dir, MEMORY_FILE)
    const skillsFile = path.join(dir, ACCOUNT_SKILLS_FILE)
    const commandsFile = path.join(dir, COMMANDS_FILE)
    const saveMemoryCopy = (list: MemoryList) =>
        writeCopy(memoryFile, { owner, enabled: list.enabled, rows: list.rows } as MemoryCopy)

    const start: AccountStart = {}

    const memory = async (): Promise<PartResult> => {
        if (config.accountMemory === false) {
            removeFile(memoryFile)
            return {}
        }
        let context: AccountContext | null = null
        const result: PartResult = {}
        try {
            const list = await readMemoryList(api)
            saveMemoryCopy(list)
            context = toAccountContext({ memoryEnabled: list.enabled, rows: list.rows })
        } catch (error) {
            result.failure = failureOf(error)
            const copy = readCopy<MemoryCopy>(memoryFile, owner)
            if (copy) {
                result.copyUsed = true
                context = toAccountContext({ memoryEnabled: copy.enabled, rows: copy.rows })
            }
        }
        if (!context) return result
        start.userRules = withAccountContext({ context, userRules: undefined }) || undefined
        if (context.memoryEnabled && !readOnly) {
            const tool = createMemoryTool({
                userId: owner,
                sessionId: null,
                sessionTitle: null,
                memories: context.memories,
                secretValues: secretValuesOf(config),
                store: createServerMemoryStore({ api, sessionTitle, onList: saveMemoryCopy }),
            })
            start.memoryTool = {
                ...tool,
                execute: async (toolInput, toolContext) => {
                    try {
                        return await tool.execute(toolInput, toolContext)
                    } catch (error) {
                        const reason =
                            error instanceof AccountReadError
                                ? error.message
                                : 'December could not be reached.'
                        return `Error: the memory is not changed. ${reason}`
                    }
                },
            }
        }
        return result
    }

    const skills = async (): Promise<PartResult> => {
        if (config.accountSkills === false) {
            removeFile(skillsFile)
            return {}
        }
        try {
            const data = await api('/connections/skills')
            const rows: AccountSkillRow[] = (Array.isArray(data?.skills) ? data.skills : [])
                .filter((row: any) => typeof row?.name === 'string' && row.enabled !== false)
                .map((row: any) => ({
                    name: row.name,
                    description: String(row.description ?? ''),
                    body: String(row.body ?? ''),
                    runs: row.runs === 'agent' ? 'agent' : 'user',
                    enabled: true,
                }))
            // the skill discovery of the terminal reads this file
            writeCopy(skillsFile, { owner, skills: rows } as SkillsCopy)
            return {}
        } catch (error) {
            const copy = readCopy<SkillsCopy>(skillsFile, owner)
            // the copy of another account is never loaded
            if (!copy) removeFile(skillsFile)
            return { failure: failureOf(error), copyUsed: Boolean(copy) }
        }
    }

    const commands = async (): Promise<PartResult> => {
        let repo: string | undefined
        try {
            repo = readRepository(workspaceDir)?.toLowerCase()
        } catch {
            // Intentionally swallowed: a folder with no readable remote has no saved commands
            repo = undefined
        }
        if (!repo) return {}
        const copy = readCopy<CommandsCopy>(commandsFile, owner) ?? { owner, repos: {} }
        try {
            const query = new URLSearchParams({ provider: 'GITHUB', repoFullName: repo })
            // the setup commands prepare a cloud computer: the terminal shows only the
            // commands the agent is told about, and runs none of them by itself
            const found = projectCommandsOf(await api(`/repository-setup?${query}`), {
                setup: false,
            })
            if (found) copy.repos[repo] = found
            else delete copy.repos[repo]
            writeCopy(commandsFile, copy)
            start.commands = found
            return {}
        } catch (error) {
            start.commands = copy.repos[repo]
            return { failure: failureOf(error), copyUsed: Boolean(start.commands) }
        }
    }

    const run = (part: () => Promise<PartResult>) =>
        part().catch((): PartResult => ({ failure: 'offline' }))
    const [memoryResult, skillsResult, commandsResult] = await Promise.all([
        run(memory),
        run(skills),
        run(commands),
    ])
    start.notice = noticeOf([
        { name: 'memory', result: memoryResult },
        { name: 'skills', result: skillsResult },
        // a repository with no copy mostly has no saved commands: nothing to say
        { name: 'commands', result: commandsResult.copyUsed ? commandsResult : {} },
    ])
    return start
}

/**
 * The account parts of the harness of a session. With saved commands the environment of this
 * machine is read here, as the harness reads it, and the commands are added: they are text
 * for the model, and the terminal runs none of them by itself.
 */
export const harnessAccountOptions = (data: {
    account: AccountStart
    workspaceDir: string
}): Pick<HarnessConfig, 'userRules' | 'environment'> => {
    const { account, workspaceDir } = data
    return {
        ...(account.userRules ? { userRules: account.userRules } : {}),
        ...(account.commands
            ? {
                  environment: {
                      ...collectLocalEnvironment(workspaceDir, { shell: getCommandShellName() }),
                      commands: account.commands,
                  },
              }
            : {}),
    }
}
