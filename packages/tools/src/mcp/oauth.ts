/**
 * Sign-in to a remote mcp server with OAuth 2.1 (#671), for the web server, the worker and the
 * cli. The protocol work (discovery, dynamic client registration, PKCE) is the mcp sdk's. What
 * is here: the two halves of a sign-in (`startMcpSignIn` gives the page to open,
 * `finishMcpSignIn` trades the code for tokens), the refresh, and a fetch that sends the token.
 * Where a sign-in is kept is up to the caller (`McpSignInStore`).
 */
import crypto from 'node:crypto'

import {
    discoverOAuthServerInfo,
    exchangeAuthorization,
    extractWWWAuthenticateParams,
    refreshAuthorization,
    registerClient,
    selectResourceURL,
    startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import {
    InvalidClientError,
    InvalidGrantError,
    UnauthorizedClientError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'

import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type {
    AuthorizationServerMetadata,
    OAuthClientInformationMixed,
    OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'

export type McpFetch = (url: string | URL, init?: RequestInit) => Promise<Response>

/** the client December has at one authorization server */
export type McpOAuthClient = OAuthClientInformationMixed

/** what both halves of a sign-in and a refresh need to know. plain json */
interface McpSignInTarget {
    /** the address of the mcp server. the token is sent to this origin only */
    serverUrl: string
    authorizationServerUrl: string
    metadata: AuthorizationServerMetadata
    resource?: string
    client: McpOAuthClient
}

/** a sign-in that waits for the user, kept until the browser comes back */
export interface PendingMcpSignIn extends McpSignInTarget {
    redirectUrl: string
    state: string
    codeVerifier: string
}

/** a finished sign-in. it holds secrets: keep it encrypted, or in a file only the user reads */
export interface McpSignIn extends McpSignInTarget {
    accessToken: string
    refreshToken?: string
    /** ms since 1970; null when the server did not say */
    expiresAt: number | null
    /** the email or name of the account, when the server gave one */
    account: string | null
}

/** a sign-in that cannot start or finish. the message is ours, never text of the server */
export class McpSignInError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options)
        this.name = 'McpSignInError'
    }
}

/** there is no sign-in, or the server ended it: only the user can sign in again */
export class McpSignInNeededError extends McpSignInError {
    constructor(message = 'the server needs a sign-in') {
        super(message)
        this.name = 'McpSignInNeededError'
    }
}

/** a token is renewed this long before it ends, so no request starts with a dying one */
const REFRESH_MARGIN_MS = 2 * 60 * 1000
const REQUEST_TIMEOUT_MS = 15_000

/** every request of a sign-in ends by itself: a server that hangs must not hold a lock */
const withTimeout =
    (fetchFn: McpFetch): McpFetch =>
    (url, init) =>
        fetchFn(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

const isLoopback = (url: URL) => ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)

/** the browser opens this address, so it must be a web page and nothing else */
const isWebPage = (url: URL) =>
    url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url))

/** the first answer of a server that needs a sign-in says where to sign in, and for what */
const readChallenge = async (serverUrl: string, fetchFn: McpFetch) => {
    try {
        const response = await fetchFn(serverUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: LATEST_PROTOCOL_VERSION,
                    capabilities: {},
                    clientInfo: { name: 'december', version: '1.0.0' },
                },
            }),
        })
        const challenge = response.status === 401 ? extractWWWAuthenticateParams(response) : {}
        await response.body?.cancel().catch(() => {
            // Intentionally swallowed: only the headers matter
        })
        return challenge
    } catch {
        // Intentionally swallowed: the well-known addresses are read next and say what is wrong
        return {}
    }
}

/** a public client when the server allows one; if not, the way it takes a client secret */
const authMethodFor = (metadata: AuthorizationServerMetadata) => {
    const supported = metadata.token_endpoint_auth_methods_supported ?? ['none']
    if (supported.includes('none')) return 'none'
    return supported.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic'
}

/**
 * Finds where the server signs people in, gets a client there and makes the address the
 * browser opens. `loadClient` gives a client that was registered before; a new one goes to
 * `saveClient`.
 */
export const startMcpSignIn = async (data: {
    serverUrl: string
    redirectUrl: string
    fetch: McpFetch
    loadClient?: (authorizationServerUrl: string) => Promise<McpOAuthClient | null>
    saveClient?: (authorizationServerUrl: string, client: McpOAuthClient) => Promise<void>
}): Promise<{ authorizationUrl: string; pending: PendingMcpSignIn }> => {
    const { serverUrl, redirectUrl, loadClient, saveClient } = data
    const fetchFn = withTimeout(data.fetch)

    const challenge = await readChallenge(serverUrl, fetchFn)
    const info = await discoverOAuthServerInfo(serverUrl, {
        resourceMetadataUrl: challenge.resourceMetadataUrl,
        fetchFn,
    }).catch((error: unknown) => {
        throw new McpSignInError('the server could not be reached', { cause: error })
    })
    const { authorizationServerUrl, authorizationServerMetadata: metadata, resourceMetadata } = info
    if (!metadata) throw new McpSignInError('the server does not offer a sign-in')

    // the resource named in the metadata must be this server, or its token is for another one
    const matching = await selectResourceURL(
        serverUrl,
        {} as OAuthClientProvider,
        resourceMetadata
    ).catch((error: unknown) => {
        throw new McpSignInError('the server names another server for its sign-in', {
            cause: error,
        })
    })
    const resource = matching ? resourceMetadata?.resource : undefined
    const scope = challenge.scope || resourceMetadata?.scopes_supported?.join(' ') || undefined

    let client = (await loadClient?.(authorizationServerUrl)) ?? null
    if (!client) {
        client = await registerClient(authorizationServerUrl, {
            metadata,
            clientMetadata: {
                client_name: 'December',
                client_uri: 'https://trydecember.com',
                redirect_uris: [redirectUrl],
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
                token_endpoint_auth_method: authMethodFor(metadata),
            },
            scope,
            fetchFn,
        }).catch((error: unknown) => {
            throw new McpSignInError('the server does not let December sign in', { cause: error })
        })
        await saveClient?.(authorizationServerUrl, client)
    }

    const state = crypto.randomBytes(32).toString('base64url')
    const { authorizationUrl, codeVerifier } = await startAuthorization(authorizationServerUrl, {
        metadata,
        clientInformation: client,
        redirectUrl,
        scope,
        state,
        resource,
    }).catch((error: unknown) => {
        throw new McpSignInError('the server does not offer a safe sign-in', { cause: error })
    })
    if (!isWebPage(authorizationUrl)) {
        throw new McpSignInError('the sign-in page of the server is not a web page')
    }
    return {
        authorizationUrl: authorizationUrl.href,
        pending: {
            serverUrl,
            authorizationServerUrl,
            metadata,
            ...(resource ? { resource } : {}),
            client,
            redirectUrl,
            state,
            codeVerifier,
        },
    }
}

const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null

/**
 * The account in an id token, for "Signed in as". The token came straight from the token
 * address over tls and is only shown, never used to decide anything, so it is not verified.
 */
const accountOf = (idToken: string | undefined): string | null => {
    const payload = idToken?.split('.')[1]
    if (!payload) return null
    try {
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
        return text(claims?.email) ?? text(claims?.preferred_username) ?? text(claims?.name)
    } catch {
        // Intentionally swallowed: with no readable account the page says only "Signed in"
        return null
    }
}

const withTokens = (target: McpSignInTarget, tokens: OAuthTokens, now: number) => ({
    serverUrl: target.serverUrl,
    authorizationServerUrl: target.authorizationServerUrl,
    metadata: target.metadata,
    ...(target.resource ? { resource: target.resource } : {}),
    client: target.client,
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    expiresAt: tokens.expires_in ? now + tokens.expires_in * 1000 : null,
})

/** true when the server says it does not know this client (any more) */
export const isUnknownClientError = (error: unknown) => {
    const cause = error instanceof McpSignInError ? error.cause : error
    return cause instanceof InvalidClientError || cause instanceof UnauthorizedClientError
}

/** trades the code the browser came back with for the tokens. the caller has checked `state` */
export const finishMcpSignIn = async (data: {
    pending: PendingMcpSignIn
    code: string
    /** the `iss` of the callback: another issuer means the code is not from this server */
    issuer?: string
    fetch: McpFetch
    now?: number
}): Promise<McpSignIn> => {
    const { pending, code, issuer, now = Date.now() } = data
    if (issuer !== undefined && issuer !== pending.metadata.issuer) {
        throw new McpSignInError('the answer is from another sign-in page')
    }
    const tokens = await exchangeAuthorization(pending.authorizationServerUrl, {
        metadata: pending.metadata,
        clientInformation: pending.client,
        authorizationCode: code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUrl,
        resource: pending.resource,
        fetchFn: withTimeout(data.fetch),
    }).catch((error: unknown) => {
        throw new McpSignInError('the server refused the sign-in', { cause: error })
    })
    return { ...withTokens(pending, tokens, now), account: accountOf(tokens.id_token) }
}

/** new tokens for a sign-in. throws McpSignInNeededError when the server ended it */
export const refreshMcpSignIn = async (data: {
    signIn: McpSignIn
    fetch: McpFetch
    now?: number
}): Promise<McpSignIn> => {
    const { signIn, now = Date.now() } = data
    if (!signIn.refreshToken) throw new McpSignInNeededError()
    try {
        const tokens = await refreshAuthorization(signIn.authorizationServerUrl, {
            metadata: signIn.metadata,
            clientInformation: signIn.client,
            refreshToken: signIn.refreshToken,
            resource: signIn.resource,
            fetchFn: withTimeout(data.fetch),
        })
        return { ...withTokens(signIn, tokens, now), account: signIn.account }
    } catch (error) {
        if (error instanceof InvalidGrantError || isUnknownClientError(error)) {
            throw new McpSignInNeededError()
        }
        throw new McpSignInError('the sign-in could not be renewed', { cause: error })
    }
}

/** tells the server to end the tokens, when it has an address for that. never throws */
export const revokeMcpSignIn = async (data: { signIn: McpSignIn; fetch: McpFetch }) => {
    const { signIn } = data
    // the openid shape of the metadata has no name for it in the sdk's type
    const { revocation_endpoint: endpoint } = signIn.metadata as { revocation_endpoint?: unknown }
    if (typeof endpoint !== 'string') return
    const headers = new Headers({ 'Content-Type': 'application/x-www-form-urlencoded' })
    const body = new URLSearchParams({
        token: signIn.refreshToken ?? signIn.accessToken,
        token_type_hint: signIn.refreshToken ? 'refresh_token' : 'access_token',
    })
    const { client_id: id, client_secret: secret } = signIn.client
    if (secret && authMethodFor(signIn.metadata) === 'client_secret_basic') {
        const pair = `${encodeURIComponent(id)}:${encodeURIComponent(secret)}`
        headers.set('Authorization', `Basic ${Buffer.from(pair).toString('base64')}`)
    } else {
        body.set('client_id', id)
        if (secret) body.set('client_secret', secret)
    }
    try {
        const response = await withTimeout(data.fetch)(endpoint, { method: 'POST', headers, body })
        await response.body?.cancel()
    } catch {
        // Intentionally swallowed: the tokens are deleted here in any case
    }
}

/** where one sign-in is kept. two runs can hold the same one, so a refresh takes the lock */
export interface McpSignInStore {
    read: () => Promise<McpSignIn | null>
    /** runs `fn` while no other process renews this sign-in: a refresh token works once */
    lock: <T>(fn: () => Promise<T>) => Promise<T>
    save: (signIn: McpSignIn) => Promise<void>
    /** the server ended the sign-in: the user must sign in again */
    end: () => Promise<void>
}

/**
 * The access token to send now, renewed first when it is about to end. `rejected` is a token
 * the server just refused: it is never given back, whatever its end time says.
 */
export const getMcpAccessToken = async (data: {
    store: McpSignInStore
    fetch: McpFetch
    rejected?: string
}): Promise<string> => {
    const { store, fetch, rejected } = data
    const isLive = (signIn: McpSignIn, margin: number) =>
        signIn.accessToken !== rejected &&
        (signIn.expiresAt === null || signIn.expiresAt - margin > Date.now())

    const saved = await store.read()
    if (!saved) throw new McpSignInNeededError()
    if (isLive(saved, REFRESH_MARGIN_MS)) return saved.accessToken

    return store.lock(async () => {
        // another process may have renewed it while this one waited
        const signIn = await store.read()
        if (!signIn) throw new McpSignInNeededError()
        if (isLive(signIn, REFRESH_MARGIN_MS)) return signIn.accessToken
        try {
            const renewed = await refreshMcpSignIn({ signIn, fetch })
            await store.save(renewed)
            return renewed.accessToken
        } catch (error) {
            // the last minutes of a token are still good when the renewal fails
            if (isLive(signIn, 0)) return signIn.accessToken
            if (error instanceof McpSignInNeededError) await store.end()
            throw error
        }
    })
}

/**
 * The fetch of a server the user signed in to: every request carries the token, and a 401
 * renews it once and tries again, so a token that ends in the middle of a run is replaced.
 * The token never goes to another origin than the server's own.
 */
export const createSignedInFetch = (data: {
    serverUrl: string
    store: McpSignInStore
    fetch: McpFetch
}): McpFetch => {
    const { serverUrl, store, fetch } = data
    const { origin } = new URL(serverUrl)

    return async (url, init) => {
        if (new URL(String(url)).origin !== origin) {
            throw new McpSignInError('the server sent the connection to another address')
        }
        const send = (token: string) => {
            const headers = new Headers(init?.headers)
            headers.set('Authorization', `Bearer ${token}`)
            return fetch(url, { ...init, headers })
        }
        const token = await getMcpAccessToken({ store, fetch })
        const response = await send(token)
        if (response.status !== 401) return response
        await response.body?.cancel().catch(() => {
            // Intentionally swallowed: the answer is dropped anyway
        })
        return send(await getMcpAccessToken({ store, fetch, rejected: token }))
    }
}
