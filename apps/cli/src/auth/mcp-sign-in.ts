/**
 * The browser sign-in to a hosted mcp server from this computer (#671): a callback port that is
 * open only while the user signs in, and the tokens in ~/.december/mcp-sign-ins.json.
 */
import {
    McpSignInError,
    finishMcpSignIn,
    listMcpServersWithScope,
    readLocalMcpSignIn,
    removeLocalMcpSignIn,
    saveLocalMcpSignIn,
    signInUrlOf,
    startMcpSignIn,
} from '@december/tools'

import { openUrl } from '../utils/open'

import { startLocalOAuthServer } from './subscriptions/oauth-server'

import type { McpFetch, McpSignIn } from '@december/tools'

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000

/**
 * The address comes from the server of the tool and goes to the browser through a shell, so
 * the characters a shell reads are written as percent codes. The page reads the same address.
 */
export const shellSafeUrl = (address: string): string => {
    const url = new URL(address)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new McpSignInError('the sign-in page is not a web page')
    }
    return url.href.replace(
        /[`$"'\\()|;<>^!*{}\s]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
    )
}

export const signInToMcpServer = async (data: {
    name: string
    serverUrl: string
    /** gets the address too, for a computer with no browser */
    onOpen?: (url: string) => void
    open?: (url: string) => Promise<void>
    fetch?: McpFetch
}): Promise<McpSignIn> => {
    const { name, serverUrl, onOpen, open = openUrl, fetch: fetchFn = fetch } = data
    const server = await startLocalOAuthServer({ planName: name, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const callback = server.waitForCallback()
    // Intentionally swallowed here: the await below reports a timeout, this stops an early one
    callback.catch(() => undefined)
    try {
        const { authorizationUrl, pending } = await startMcpSignIn({
            serverUrl,
            redirectUrl: server.redirectUri,
            fetch: fetchFn,
        })
        const url = shellSafeUrl(authorizationUrl)
        onOpen?.(url)
        await open(url).catch(() => {
            // Intentionally swallowed: with no browser the user opens the printed address
        })
        const answer = await callback
        if (answer.state !== pending.state)
            throw new McpSignInError('the sign-in was not started here')
        if (!answer.code) throw new McpSignInError('the sign-in was refused')
        const signIn = await finishMcpSignIn({
            pending,
            code: answer.code,
            issuer: answer.params.iss,
            fetch: fetchFn,
        })
        await saveLocalMcpSignIn(signIn)
        return signIn
    } finally {
        await server.close()
    }
}

export interface PluginSignIn {
    /** the name of the server */
    name: string
    serverUrl: string
    isSignedIn: boolean
}

/** the servers of an installed plugin that the user signs in to */
export const pluginSignIns = async (data: {
    pluginId: string
    workspaceDir: string
}): Promise<PluginSignIn[]> => {
    const { pluginId, workspaceDir } = data
    const servers = await listMcpServersWithScope({ workspaceDir })
    const found: PluginSignIn[] = []
    for (const { name, config, plugin } of servers) {
        const serverUrl = plugin === pluginId ? signInUrlOf(config) : null
        if (!serverUrl) continue
        const isSignedIn = (await readLocalMcpSignIn(serverUrl)) !== null
        found.push({ name, serverUrl, isSignedIn })
    }
    return found
}

/** after an uninstall: signs out of the servers that nothing left here uses */
export const endUnusedSignIns = async (data: {
    signIns: PluginSignIn[]
    workspaceDir: string
}): Promise<void> => {
    const { signIns, workspaceDir } = data
    const left = await listMcpServersWithScope({ workspaceDir })
    const used = new Set(left.map(({ config }) => signInUrlOf(config)))
    for (const { serverUrl, isSignedIn } of signIns) {
        if (isSignedIn && !used.has(serverUrl)) await removeLocalMcpSignIn(serverUrl)
    }
}
