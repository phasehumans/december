import crypto from 'node:crypto'

import type { McpFetch } from '../../src/mcp/oauth'

/**
 * A hosted mcp server with its own sign-in, in memory: discovery, registration, PKCE,
 * refresh tokens that work once, and an mcp endpoint that lists one tool. `fetch` answers for
 * its origin, `approve` is the user who presses Allow on the sign-in page.
 */
export const createFakeOAuthMcp = (options: { origin?: string; tokenSeconds?: number } = {}) => {
    const { origin = 'https://mcp.fake-tool.dev', tokenSeconds = 3600 } = options
    const serverUrl = `${origin}/mcp`
    const clients = new Map<string, string[]>()
    const codes = new Map<string, { client: string; challenge: string; redirect: string }>()
    const access = new Set<string>()
    const refresh = new Set<string>()
    const seen: { path: string; auth: string | null; body: string }[] = []
    const state = { registrations: 0, refreshes: 0, revoked: [] as string[], refuseClients: false }
    let count = 0

    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json', ...headers },
        })
    const fail = (error: string, status = 400) => json({ error }, status)

    const issue = () => {
        count += 1
        const tokens = { access: `access-${count}`, refresh: `refresh-${count}` }
        access.add(tokens.access)
        refresh.add(tokens.refresh)
        const claims = Buffer.from(JSON.stringify({ email: 'asha@example.com' })).toString(
            'base64url'
        )
        return json({
            access_token: tokens.access,
            refresh_token: tokens.refresh,
            token_type: 'bearer',
            expires_in: tokenSeconds,
            id_token: `e30.${claims}.sig`,
        })
    }

    const token = (form: URLSearchParams) => {
        if (state.refuseClients || !clients.has(form.get('client_id') ?? '')) {
            return fail('invalid_client', 401)
        }
        if (form.get('grant_type') === 'refresh_token') {
            state.refreshes += 1
            // a refresh token works once
            return refresh.delete(form.get('refresh_token') ?? '') ? issue() : fail('invalid_grant')
        }
        const code = codes.get(form.get('code') ?? '')
        codes.delete(form.get('code') ?? '')
        const challenge = crypto
            .createHash('sha256')
            .update(form.get('code_verifier') ?? '')
            .digest('base64url')
        const isGood =
            code?.client === form.get('client_id') &&
            code?.challenge === challenge &&
            code?.redirect === form.get('redirect_uri') &&
            form.get('resource') === serverUrl
        return isGood ? issue() : fail('invalid_grant')
    }

    const mcp = (body: string, auth: string | null) => {
        if (!auth || !access.has(auth.replace('Bearer ', ''))) {
            return json({ error: 'invalid_token' }, 401, {
                'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read"`,
            })
        }
        const message = JSON.parse(body)
        const result = (value: unknown) => json({ jsonrpc: '2.0', id: message.id, result: value })
        if (message.method === 'initialize') {
            return result({
                protocolVersion: message.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: 'fake', version: '1.0.0' },
            })
        }
        if (message.method === 'tools/list') {
            return result({ tools: [{ name: 'search', inputSchema: { type: 'object' } }] })
        }
        if (message.method === 'tools/call') {
            return result({ content: [{ type: 'text', text: 'found' }] })
        }
        return message.id === undefined ? new Response(null, { status: 202 }) : result({})
    }

    const fetch: McpFetch = async (input, init) => {
        const url = new URL(String(input))
        const body = init?.body ? String(init.body) : ''
        const auth = new Headers(init?.headers).get('authorization')
        seen.push({ path: url.pathname, auth, body })
        if (url.origin !== origin) return new Response(null, { status: 404 })
        if (url.pathname === '/mcp') {
            return init?.method === 'POST' ? mcp(body, auth) : new Response(null, { status: 405 })
        }
        if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
            return json({ resource: serverUrl, authorization_servers: [origin] })
        }
        if (url.pathname === '/.well-known/oauth-authorization-server') {
            return json({
                issuer: origin,
                authorization_endpoint: `${origin}/authorize`,
                token_endpoint: `${origin}/token`,
                registration_endpoint: `${origin}/register`,
                revocation_endpoint: `${origin}/revoke`,
                response_types_supported: ['code'],
                code_challenge_methods_supported: ['S256'],
                token_endpoint_auth_methods_supported: ['none'],
            })
        }
        if (url.pathname === '/register') {
            state.registrations += 1
            const wanted = JSON.parse(body)
            const id = `client-${state.registrations}`
            clients.set(id, wanted.redirect_uris)
            return json({ ...wanted, client_id: id }, 201)
        }
        if (url.pathname === '/token') return token(new URLSearchParams(body))
        if (url.pathname === '/revoke') {
            state.revoked.push(new URLSearchParams(body).get('token') ?? '')
            return new Response(null, { status: 200 })
        }
        return new Response(null, { status: 404 })
    }

    /** the user allows it: the address the browser is sent back to */
    const approve = (authorizationUrl: string) => {
        const url = new URL(authorizationUrl)
        const get = (name: string) => url.searchParams.get(name) ?? ''
        const redirect = get('redirect_uri')
        if (!clients.get(get('client_id'))?.includes(redirect)) throw new Error('unknown client')
        if (get('code_challenge_method') !== 'S256') throw new Error('no pkce')
        const code = crypto.randomBytes(8).toString('hex')
        codes.set(code, { client: get('client_id'), challenge: get('code_challenge'), redirect })
        const back = new URL(redirect)
        back.searchParams.set('code', code)
        back.searchParams.set('state', get('state'))
        back.searchParams.set('iss', origin)
        return back
    }

    return {
        origin,
        serverUrl,
        fetch,
        approve,
        state,
        seen,
        /** the server forgets every access token: the next request gets a 401 */
        dropAccess: () => access.clear(),
        dropRefresh: () => refresh.clear(),
    }
}
