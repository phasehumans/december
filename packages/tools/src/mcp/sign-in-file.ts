/**
 * The mcp sign-ins of the cli (#671): one file in ~/.december that only the user can read,
 * by server address. Two december processes can renew one sign-in, so a change takes a lock.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createSignedInFetch, revokeMcpSignIn } from './oauth'

import type { McpFetch, McpSignIn, McpSignInStore } from './oauth'
import type { McpServerConfig } from './types'

const LOCK_WAIT_MS = 40_000
/** a lock older than this is from a process that is gone. a refresh ends in 15 seconds */
const LOCK_STALE_MS = 30_000
const LOCK_STEP_MS = 100

const signInFile = () => {
    const home = process.env.HOME || process.env.USERPROFILE || os.homedir()
    return path.join(
        process.env.DECEMBER_CONFIG_DIR || path.join(home, '.december'),
        'mcp-sign-ins.json'
    )
}

const isMissing = (error: unknown) => (error as { code?: string })?.code === 'ENOENT'

const readAll = async (): Promise<Record<string, McpSignIn>> => {
    let text: string
    try {
        text = await fs.readFile(signInFile(), 'utf8')
    } catch (error) {
        if (isMissing(error)) return {}
        throw error
    }
    try {
        const parsed = JSON.parse(text)
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
        // Intentionally swallowed: a broken file has no sign-ins, and the next sign-in replaces it
        return {}
    }
}

/** writes a new file and moves it in place, so a reader never sees half of it */
const writeAll = async (signIns: Record<string, McpSignIn>) => {
    const file = signInFile()
    const temp = `${file}.${process.pid}.${Date.now()}`
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(temp, `${JSON.stringify(signIns, null, 2)}\n`, { mode: 0o600 })
    await fs.rename(temp, file)
}

const withLock = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const dir = `${signInFile()}.${name}.lock`
    await fs.mkdir(path.dirname(dir), { recursive: true })
    const until = Date.now() + LOCK_WAIT_MS
    for (;;) {
        try {
            await fs.mkdir(dir)
            break
        } catch (error) {
            if ((error as { code?: string })?.code !== 'EEXIST') throw error
            const age = await fs.stat(dir).then(
                (stat) => Date.now() - stat.mtimeMs,
                () => 0
            )
            if (age > LOCK_STALE_MS || Date.now() > until) {
                await fs.rm(dir, { recursive: true, force: true })
                continue
            }
            await new Promise((resolve) => setTimeout(resolve, LOCK_STEP_MS))
        }
    }
    try {
        return await fn()
    } finally {
        await fs.rm(dir, { recursive: true, force: true })
    }
}

const change = (serverUrl: string, signIn: McpSignIn | null) =>
    withLock('write', async () => {
        const { [serverUrl]: _old, ...rest } = await readAll()
        await writeAll(signIn ? { ...rest, [serverUrl]: signIn } : rest)
    })

export const readLocalMcpSignIn = async (serverUrl: string): Promise<McpSignIn | null> =>
    (await readAll())[serverUrl] ?? null

export const saveLocalMcpSignIn = (signIn: McpSignIn) => change(signIn.serverUrl, signIn)

/** signs out: the tokens leave this machine, and the server is told to end them */
export const removeLocalMcpSignIn = async (
    serverUrl: string,
    fetchFn: McpFetch = fetch
): Promise<boolean> => {
    const signIn = await readLocalMcpSignIn(serverUrl)
    if (!signIn) return false
    await change(serverUrl, null)
    await revokeMcpSignIn({ signIn, fetch: fetchFn })
    return true
}

const localStore = (serverUrl: string): McpSignInStore => ({
    read: () => readLocalMcpSignIn(serverUrl),
    lock: (fn) => withLock('renew', fn),
    save: saveLocalMcpSignIn,
    end: () => change(serverUrl, null),
})

/** the address of a server the user signs in to in the browser, or null for any other server */
export const signInUrlOf = (config: McpServerConfig): string | null =>
    'auth' in config && config.auth === 'oauth' && config.url ? config.url : null

/** the fetch of the cli's manager: the token from the file, for a server that needs a sign-in */
export const localSignedInFetch = (config: McpServerConfig): McpFetch | undefined => {
    const serverUrl = signInUrlOf(config)
    return serverUrl
        ? createSignedInFetch({ serverUrl, store: localStore(serverUrl), fetch })
        : undefined
}
