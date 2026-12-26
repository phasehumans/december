import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import {
    McpClientManager,
    McpSignInError,
    McpSignInNeededError,
    createSignedInFetch,
    finishMcpSignIn,
    getMcpAccessToken,
    loadMcpConfigSync,
    localSignedInFetch,
    normalizeMcpServerConfig,
    readLocalMcpSignIn,
    removeLocalMcpSignIn,
    saveLocalMcpSignIn,
    startMcpSignIn,
} from '../../src'
import { createFakeOAuthMcp } from '../support/fake-oauth-mcp'

import type { McpSignIn, McpSignInStore } from '../../src'

const redirectUrl = 'https://api.example.com/callback'
type Fake = ReturnType<typeof createFakeOAuthMcp>

const signInTo = async (fake: Fake): Promise<McpSignIn> => {
    const { authorizationUrl, pending } = await startMcpSignIn({
        serverUrl: fake.serverUrl,
        redirectUrl,
        fetch: fake.fetch,
    })
    const back = fake.approve(authorizationUrl)
    expect(back.searchParams.get('state')).toBe(pending.state)
    return finishMcpSignIn({
        pending,
        code: back.searchParams.get('code')!,
        issuer: back.searchParams.get('iss')!,
        fetch: fake.fetch,
    })
}

const memoryStore = (first: McpSignIn | null) => {
    let saved = first
    let queue: Promise<unknown> = Promise.resolve()
    const ended: string[] = []
    const store: McpSignInStore = {
        read: async () => saved,
        lock: (fn) => {
            const next = queue.then(fn)
            queue = next.catch(() => undefined)
            return next
        },
        save: async (signIn) => {
            saved = signIn
        },
        end: async () => {
            ended.push('ended')
        },
    }
    return { store, ended, read: () => saved }
}

describe('mcp sign-in (#671)', () => {
    it('finds the sign-in page, registers, and trades the code for tokens with pkce', async () => {
        const fake = createFakeOAuthMcp()
        const signIn = await signInTo(fake)
        expect(signIn).toMatchObject({
            serverUrl: fake.serverUrl,
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            account: 'asha@example.com',
            resource: fake.serverUrl,
        })
        expect(signIn.expiresAt).toBeGreaterThan(Date.now())
    })

    it('uses a client that was registered before', async () => {
        const fake = createFakeOAuthMcp()
        const clients = new Map()
        const start = () =>
            startMcpSignIn({
                serverUrl: fake.serverUrl,
                redirectUrl,
                fetch: fake.fetch,
                loadClient: async (url) => clients.get(url) ?? null,
                saveClient: async (url, client) => void clients.set(url, client),
            })
        const first = await start()
        const second = await start()
        expect(fake.state.registrations).toBe(1)
        expect(second.pending.state).not.toBe(first.pending.state)
        expect(second.pending.codeVerifier).not.toBe(first.pending.codeVerifier)
    })

    it('refuses an answer from another issuer, and a code with the wrong verifier', async () => {
        const fake = createFakeOAuthMcp()
        const { authorizationUrl, pending } = await startMcpSignIn({
            serverUrl: fake.serverUrl,
            redirectUrl,
            fetch: fake.fetch,
        })
        const code = fake.approve(authorizationUrl).searchParams.get('code')!
        const finish = (change: object, issuer?: string) =>
            finishMcpSignIn({
                pending: { ...pending, ...change },
                code,
                issuer,
                fetch: fake.fetch,
            })
        await expect(finish({}, 'https://evil.example')).rejects.toBeInstanceOf(McpSignInError)
        await expect(finish({ codeVerifier: 'x'.repeat(43) })).rejects.toThrow(
            'the server refused the sign-in'
        )
    })

    it('refuses a server with no sign-in, another resource, or a page that is not a web page', async () => {
        const fake = createFakeOAuthMcp()
        const start = (change: (url: URL, body: any) => any) =>
            startMcpSignIn({
                serverUrl: fake.serverUrl,
                redirectUrl,
                fetch: async (url, init) => {
                    const response = await fake.fetch(url, init)
                    if (!String(url).includes('.well-known')) return response
                    const body = change(
                        new URL(String(url)),
                        await response.json().catch(() => ({}))
                    )
                    return body ? Response.json(body) : new Response(null, { status: 404 })
                },
            })
        await expect(start(() => null)).rejects.toThrow('does not offer a sign-in')
        await expect(
            start((_url, body) =>
                body.resource ? { ...body, resource: 'https://other.example/mcp' } : body
            )
        ).rejects.toThrow('names another server')
        await expect(
            start((_url, body) =>
                body.issuer ? { ...body, authorization_endpoint: 'javascript:alert(1)' } : body
            )
        ).rejects.toBeInstanceOf(McpSignInError)
    })

    it('renews a token that is about to end, one time for two callers', async () => {
        const fake = createFakeOAuthMcp({ tokenSeconds: 3600 })
        const signIn = { ...(await signInTo(fake)), expiresAt: Date.now() + 30_000 }
        const { store, read } = memoryStore(signIn)
        const tokens = await Promise.all([
            getMcpAccessToken({ store, fetch: fake.fetch }),
            getMcpAccessToken({ store, fetch: fake.fetch }),
        ])
        expect(tokens).toEqual(['access-2', 'access-2'])
        expect(fake.state.refreshes).toBe(1)
        expect(read()).toMatchObject({ refreshToken: 'refresh-2', account: 'asha@example.com' })
    })

    it('ends the sign-in when the server refuses the refresh token, not when it is down', async () => {
        const fake = createFakeOAuthMcp()
        const signIn = { ...(await signInTo(fake)), expiresAt: Date.now() - 1000 }
        const down = memoryStore(signIn)
        const failing = async () => new Response('oops', { status: 503 })
        await expect(getMcpAccessToken({ store: down.store, fetch: failing })).rejects.toThrow(
            'could not be renewed'
        )
        expect(down.ended).toEqual([])

        fake.dropRefresh()
        await expect(
            getMcpAccessToken({ store: down.store, fetch: fake.fetch })
        ).rejects.toBeInstanceOf(McpSignInNeededError)
        expect(down.ended).toEqual(['ended'])
    })

    it('connects, lists the tools, and goes on when the token ends in the middle of a run', async () => {
        const fake = createFakeOAuthMcp()
        const { store } = memoryStore(await signInTo(fake))
        const manager = new McpClientManager({
            remoteFetch: fake.fetch,
            signedInFetch: () =>
                createSignedInFetch({ serverUrl: fake.serverUrl, store, fetch: fake.fetch }),
        })
        const info = await manager.connectServer('fake', {
            url: fake.serverUrl,
            transport: 'http',
            auth: 'oauth',
        })
        expect(info.availableTools).toEqual(['search'])

        fake.dropAccess()
        const result = await manager.callTool('fake', 'search', {})
        expect(result.content[0].text).toBe('found')
        expect(fake.state.refreshes).toBe(1)
        await manager.disconnectAll()
    })

    it('never sends the token to another origin', async () => {
        const fake = createFakeOAuthMcp()
        const { store } = memoryStore(await signInTo(fake))
        const calls: string[] = []
        const signedIn = createSignedInFetch({
            serverUrl: fake.serverUrl,
            store,
            fetch: async (url) => {
                calls.push(String(url))
                return new Response()
            },
        })
        await expect(signedIn('https://evil.example/mcp')).rejects.toBeInstanceOf(McpSignInError)
        expect(calls).toEqual([])
    })

    it('keeps the transport and the sign-in of a server in a config file', () => {
        expect(
            normalizeMcpServerConfig('notion', {
                url: 'https://mcp.notion.com/mcp',
                type: 'http',
                auth: 'oauth',
            })
        ).toEqual({ url: 'https://mcp.notion.com/mcp', transport: 'http', auth: 'oauth' })
        expect(normalizeMcpServerConfig('old', { url: 'https://a.example/sse' })).toEqual({
            url: 'https://a.example/sse',
        })
    })
})

describe('mcp sign-ins of the cli (#671)', () => {
    let dir: string
    let before: string | undefined

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-sign-ins-'))
        before = process.env.DECEMBER_CONFIG_DIR
        process.env.DECEMBER_CONFIG_DIR = dir
    })
    afterEach(() => {
        if (before === undefined) delete process.env.DECEMBER_CONFIG_DIR
        else process.env.DECEMBER_CONFIG_DIR = before
        fs.rmSync(dir, { recursive: true, force: true })
    })

    it('keeps them in a file only the user can read, and signs out with a revoke', async () => {
        const fake = createFakeOAuthMcp()
        expect(await readLocalMcpSignIn(fake.serverUrl)).toBeNull()
        await saveLocalMcpSignIn(await signInTo(fake))
        const file = path.join(dir, 'mcp-sign-ins.json')
        // windows has no such mode: the folder of the user is private there
        if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
        expect(fs.readdirSync(dir)).toEqual(['mcp-sign-ins.json'])

        expect(await removeLocalMcpSignIn(fake.serverUrl, fake.fetch)).toBe(true)
        expect(await readLocalMcpSignIn(fake.serverUrl)).toBeNull()
        expect(fake.state.revoked).toEqual(['refresh-1'])
        expect(await removeLocalMcpSignIn(fake.serverUrl, fake.fetch)).toBe(false)
    })

    it('renews in the file, and says a server needs a sign-in when there is none', async () => {
        const fake = createFakeOAuthMcp()
        const config = { url: fake.serverUrl, transport: 'http', auth: 'oauth' } as const
        const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(fake.fetch as typeof fetch)
        try {
            const manager = new McpClientManager({ signedInFetch: localSignedInFetch })
            const refused = await manager.connectServer('fake', config)
            expect(refused).toMatchObject({ status: 'error', error: 'the server needs a sign-in' })

            await saveLocalMcpSignIn({ ...(await signInTo(fake)), expiresAt: Date.now() - 1 })
            expect((await manager.restartServer('fake')).status).toBe('connected')
            expect((await readLocalMcpSignIn(fake.serverUrl))?.refreshToken).toBe('refresh-2')
            await manager.disconnectAll()
        } finally {
            fetchSpy.mockRestore()
        }
    })

    it('gives other servers no token', () => {
        expect(localSignedInFetch({ url: 'https://a.example/mcp' })).toBeUndefined()
        expect(localSignedInFetch({ command: 'npx' })).toBeUndefined()
        expect(loadMcpConfigSync({ workspaceDir: dir, homeDir: dir })).toEqual({})
    })
})
