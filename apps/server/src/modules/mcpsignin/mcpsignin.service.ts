import {
    McpSignInError,
    finishMcpSignIn,
    isUnknownClientError,
    revokeMcpSignIn,
    startMcpSignIn,
} from '@december/tools/mcp-oauth'

import { AppError } from '../../shared/appError'
import { appCache } from '../../shared/cache'
import { claimOnce } from '../../shared/claim-once'
import { pluginRepository } from '../plugin/plugin.repository'

import { mcpSignInRepository } from './mcpsignin.repository'
import {
    PENDING_SECONDS,
    SIGN_IN_REDIRECT_URL,
    isClientOld,
    pendingKey,
    seal,
    signInHttp,
    signInUrlOfPlugin,
    unseal,
} from './mcpsignin.utils'

import type {
    PluginSignInRef,
    ServerUrls,
    SignInCallback,
    SignInOutcome,
    StartedSignIn,
} from './mcpsignin.types'
import type { McpOAuthClient, McpSignIn } from '@december/tools/mcp-oauth'

const requireServerUrl = async (data: PluginSignInRef) => {
    const { userId, plugin } = data
    const saved = await pluginRepository.findPlugin(userId, plugin)
    if (!saved) throw new AppError(`No plugin named ${plugin} is installed.`, 404)
    const serverUrl = signInUrlOfPlugin(saved)
    if (!serverUrl) throw new AppError(`${plugin} does not need a sign-in.`, 400)
    return serverUrl
}

/** the reason goes to the log. it can hold text of the server, so the user gets a fixed one */
const logFailure = (step: string, serverUrl: string, error: unknown) => {
    const cause = error instanceof Error && error.cause ? ` (${String(error.cause)})` : ''
    console.warn(`[McpSignIn] ${step} failed for ${new URL(serverUrl).host}: ${error}${cause}`)
}

/** the address of the sign-in page for the browser; the rest waits, encrypted, for the callback */
const startSignIn = async (data: PluginSignInRef) => {
    const { userId, plugin } = data
    const serverUrl = await requireServerUrl({ userId, plugin })
    const redirectUrl = SIGN_IN_REDIRECT_URL
    try {
        const { authorizationUrl, pending } = await startMcpSignIn({
            serverUrl,
            redirectUrl,
            fetch: signInHttp.fetch,
            loadClient: async (authorizationServerUrl) => {
                const row = await mcpSignInRepository.findClient(
                    authorizationServerUrl,
                    redirectUrl
                )
                return row && !isClientOld(row.createdAt)
                    ? unseal<McpOAuthClient>(row.encryptedClient)
                    : null
            },
            saveClient: async (authorizationServerUrl, client) => {
                await mcpSignInRepository.saveClient({
                    authorizationServerUrl,
                    redirectUrl,
                    encryptedClient: seal(client),
                })
            },
        })
        const started: StartedSignIn = { userId, plugin, pending }
        await appCache.set(pendingKey(pending.state), seal(started), PENDING_SECONDS)
        return { url: authorizationUrl }
    } catch (error) {
        if (!(error instanceof McpSignInError)) throw error
        logFailure('start', serverUrl, error)
        throw new AppError('Could not open the sign-in page. Try again.', 502)
    }
}

/**
 * The browser is back. The sign-in must be one that this account started, so a link that
 * someone else made never connects their tool to this account, or this user's tool to theirs.
 */
const finishSignIn = async (data: SignInCallback): Promise<SignInOutcome> => {
    const { userId, state, code, issuer } = data
    const key = pendingKey(state)
    const sealed = await appCache.get<string>(key)
    const started = sealed ? unseal<StartedSignIn>(sealed) : null
    if (!started || started.userId !== userId) return { plugin: null, isDone: false }

    const { plugin, pending } = started
    // one callback for each sign-in, also with two servers
    if (!(await claimOnce(`used:${key}`, PENDING_SECONDS))) return { plugin, isDone: false }
    await appCache.del(key)
    if (!code) return { plugin, isDone: false }

    try {
        const signIn = await finishMcpSignIn({ pending, code, issuer, fetch: signInHttp.fetch })
        await mcpSignInRepository.replaceSignIn({
            userId,
            serverUrl: signIn.serverUrl,
            encryptedSignIn: seal(signIn),
            account: signIn.account,
        })
        return { plugin, isDone: true }
    } catch (error) {
        if (!(error instanceof McpSignInError)) throw error
        logFailure('finish', pending.serverUrl, error)
        // the server forgot december's client: the next sign-in registers a new one
        if (isUnknownClientError(error)) {
            await mcpSignInRepository.deleteClient(
                pending.authorizationServerUrl,
                SIGN_IN_REDIRECT_URL
            )
        }
        return { plugin, isDone: false }
    }
}

/** deletes the tokens first, then asks the server to end them */
const removeSignIns = async (data: ServerUrls) => {
    const { userId, serverUrls } = data
    const rows = await mcpSignInRepository.findSecretSignIns(userId, serverUrls)
    await mcpSignInRepository.deleteSignIns(rows.map((row) => row.id))
    await Promise.all(
        rows.map(async (row) => {
            try {
                const signIn = unseal<McpSignIn>(row.encryptedSignIn)
                await revokeMcpSignIn({ signIn, fetch: signInHttp.fetch })
            } catch (error) {
                // the tokens are gone from december in any case
                logFailure('revoke', row.serverUrl, error)
            }
        })
    )
}

const signOut = async (data: PluginSignInRef) => {
    const { userId, plugin } = data
    const serverUrl = await requireServerUrl({ userId, plugin })
    await removeSignIns({ userId, serverUrls: [serverUrl] })
    return { signedOut: true }
}

/** after an uninstall: ends the sign-ins that no plugin left on the account uses */
const removeUnusedSignIns = async (data: ServerUrls) => {
    const { userId, serverUrls } = data
    if (serverUrls.length === 0) return
    const plugins = await pluginRepository.findPlugins(userId)
    const used = new Set(plugins.map(signInUrlOfPlugin))
    await removeSignIns({ userId, serverUrls: serverUrls.filter((url) => !used.has(url)) })
}

export const mcpSignInService = {
    startSignIn,
    finishSignIn,
    signOut,
    removeUnusedSignIns,
}
