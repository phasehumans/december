import { lookup } from 'node:dns/promises'

import { checkMcpUrl, isInternalAddress } from '@december/shared'

export const PROVIDER_REFUSED_INTERNAL = 'the server must be on a public address'
export const PROVIDER_REFUSED_REDIRECT = 'the server answered with a redirect'
export const PROVIDER_REFUSED_NO_ADDRESS = 'the server name was not found'

export class ProviderUrlRefusedError extends Error {
    public readonly reason: string

    constructor(reason: string) {
        super(reason)
        this.name = 'ProviderUrlRefusedError'
        this.reason = reason
    }
}

export type ProviderAddressResolver = (hostname: string) => Promise<string[]>

const resolveWithSystem: ProviderAddressResolver = async (hostname) => {
    const answers = await lookup(hostname, { all: true, verbatim: true })
    return answers.map((answer) => answer.address)
}

const isIpLiteral = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')

export interface GuardedFetchOptions {
    resolve?: ProviderAddressResolver
    send?: (request: { url: URL; address: string; init: RequestInit }) => Promise<Response>
}

const fetchAtAddress = async (request: {
    url: URL
    address: string
    init: RequestInit
}): Promise<Response> => {
    const { url, address, init } = request
    const target = new URL(url.href)
    target.hostname = address.includes(':') ? `[${address}]` : address
    const headers = new Headers(init.headers)
    headers.set('host', url.host)
    return fetch(target, {
        ...init,
        headers,
        redirect: 'manual',
        tls: { serverName: url.hostname },
    } as RequestInit)
}

/**
 * SSRF-guarded fetch for user-supplied provider base URLs in cloud runs (W12):
 * checks https + public host, refuses internal/private DNS answers, pins the
 * connection to the resolved IP with TLS SNI, and refuses redirects.
 */
export const createGuardedProviderFetch = (options: GuardedFetchOptions = {}): typeof fetch => {
    const { resolve = resolveWithSystem, send = fetchAtAddress } = options

    const guarded = async (
        input: string | URL | Request,
        init?: RequestInit
    ): Promise<Response> => {
        const rawUrl =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const reqInit: RequestInit =
            input instanceof Request
                ? {
                      method: init?.method ?? input.method,
                      headers: init?.headers ?? input.headers,
                      body: init?.body ?? input.body,
                      signal: init?.signal ?? input.signal,
                  }
                : (init ?? {})

        const checked = checkMcpUrl(rawUrl)
        if (checked.ok === false) throw new ProviderUrlRefusedError(checked.reason)
        const { url } = checked
        const host = url.hostname.replace(/^\[|\]$/g, '')

        let addresses: string[]
        if (isIpLiteral(host)) {
            addresses = [host]
        } else {
            try {
                addresses = await resolve(host)
            } catch {
                // Intentionally swallowed: an unresolvable host is reported with a fixed reason
                addresses = []
            }
        }
        if (addresses.length === 0) throw new ProviderUrlRefusedError(PROVIDER_REFUSED_NO_ADDRESS)
        if (addresses.some((address) => isInternalAddress(address))) {
            throw new ProviderUrlRefusedError(PROVIDER_REFUSED_INTERNAL)
        }

        const address = addresses[0] as string
        const response = await send({ url, address, init: { ...reqInit, redirect: 'manual' } })
        if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel().catch(() => {
                // Intentionally swallowed: redirect response body is discarded
            })
            throw new ProviderUrlRefusedError(PROVIDER_REFUSED_REDIRECT)
        }
        return response
    }

    return guarded as typeof fetch
}
