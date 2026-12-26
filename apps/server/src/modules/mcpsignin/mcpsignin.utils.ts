import crypto from 'node:crypto'

import { decryptText, encryptText } from '@december/shared/crypto'
import { createGuardedMcpFetch } from '@december/tools/mcp-oauth'

import { env } from '../../env'
import { appCache } from '../../shared/cache'

import type { PublicSignIn, SignInRow } from './mcpsignin.types'

/** the address every sign-in page sends the browser back to */
export const SIGN_IN_REDIRECT_URL = `${env.SERVER_URL.replace(/\/+$/, '')}/api/v1/connections/sign-ins/callback`

/** a started sign-in is good for this long */
export const PENDING_SECONDS = 10 * 60

/** a client is registered again after this time, so one that a server forgot heals itself */
const CLIENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const isClientOld = (createdAt: Date) => Date.now() - createdAt.getTime() > CLIENT_MAX_AGE_MS

/** every request goes to a public https address, and never follows a redirect */
export const signInHttp = { fetch: createGuardedMcpFetch() }

export const seal = (value: unknown) =>
    encryptText({ text: JSON.stringify(value), keyHex: env.SECRETS_ENC_KEY })

export const unseal = <T>(encryptedText: string): T =>
    JSON.parse(decryptText({ encryptedText, keyHex: env.SECRETS_ENC_KEY })) as T

/** the state itself is a secret of the browser, so only its hash is a key */
export const pendingKey = (state: string) =>
    appCache.key('mcp-sign-in', crypto.createHash('sha256').update(state).digest('hex'))

/**
 * The address of the server a plugin's user signs in to, from the saved servers of the plugin.
 * Only the marketplace marks a server with `auth: 'oauth'`; a plugin has one at most.
 */
export const signInUrlOfPlugin = (plugin: {
    sourceKind: string
    mcpServers: unknown
}): string | null => {
    if (plugin.sourceKind !== 'marketplace') return null
    const servers = Object.values((plugin.mcpServers ?? {}) as Record<string, unknown>) as {
        url?: unknown
        auth?: unknown
    }[]
    const server = servers.find((item) => item?.auth === 'oauth' && typeof item.url === 'string')
    return (server?.url as string | undefined) ?? null
}

/** the sign-in of a plugin for the web, or null for a plugin that needs none */
export const toPublicSignIn = (
    plugin: { sourceKind: string; mcpServers: unknown },
    rows: SignInRow[]
): PublicSignIn | null => {
    const serverUrl = signInUrlOfPlugin(plugin)
    if (!serverUrl) return null
    const row = rows.find((item) => item.serverUrl === serverUrl)
    if (!row) return { state: 'signed_out', account: null }
    return { state: row.endedAt ? 'ended' : 'signed_in', account: row.account }
}
