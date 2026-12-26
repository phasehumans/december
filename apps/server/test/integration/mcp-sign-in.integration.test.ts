import { prisma } from '@december/database'
import { BUILT_IN_MARKETPLACE } from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import request from 'supertest'

import { createFakeOAuthMcp } from '../../../../packages/tools/test/support/fake-oauth-mcp'
import app from '../../src/app'
import { signInHttp } from '../../src/modules/mcpsignin/mcpsignin.utils'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// a plugin whose server needs a sign-in in the browser (#671). the tool is a fake in memory at
// the address of the catalog, with real discovery, registration, pkce and refresh tokens
describe('Connections: sign-in to plugins', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }
    let fake: ReturnType<typeof createFakeOAuthMcp>
    let fetchSpy: ReturnType<typeof spyOn>

    const call = (token: string | null, method: 'get' | 'post' | 'delete', path: string) => {
        const req = request(app)
            [method](`/api/v1/connections${path}`)
            .set('x-forwarded-for', getRandomIP())
        return token ? req.set('Authorization', `Bearer ${token}`) : req
    }
    const install = (name: string, token = owner.token) =>
        call(token, 'post', '/plugins').send({ source: name })
    const start = (name = 'notion', token = owner.token) => call(token, 'post', `/sign-ins/${name}`)
    /** the browser comes back from the tool */
    const comeBack = (back: URL, token: string | null = owner.token) =>
        call(token, 'get', `/sign-ins/callback${back.search}`)
    const signIn = async (name = 'notion') => {
        const { body } = await start(name)
        return comeBack(fake.approve(body.data.url))
    }
    const signInOf = async (name: string, token = owner.token) => {
        const { body } = await call(token, 'get', '/plugins')
        return body.data.plugins.find((plugin: { name: string }) => plugin.name === name)?.signIn
    }

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `sign-in-${stamp}@example.com`, name: 'Owner' })
        other = await createSignedInUser({ email: `sign-in-b-${stamp}@example.com`, name: 'Other' })
    })
    beforeEach(async () => {
        const userId = { in: [owner.userId, other.userId] }
        await prisma.userPlugin.deleteMany({ where: { userId } })
        await prisma.userMcpSignIn.deleteMany({ where: { userId } })
        fetchSpy?.mockRestore()
        fake = createFakeOAuthMcp({ origin: 'https://mcp.notion.com' })
        await prisma.mcpOAuthClient.deleteMany({
            where: { authorizationServerUrl: { startsWith: fake.origin } },
        })
        fetchSpy = spyOn(signInHttp, 'fetch').mockImplementation(fake.fetch as never)
    })
    afterAll(async () => {
        fetchSpy.mockRestore()
        await prisma.mcpOAuthClient.deleteMany({
            where: { authorizationServerUrl: { startsWith: 'https://mcp.notion.com' } },
        })
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: other.userId })
    })

    it('signs in: the page of the tool, the callback, and an encrypted token', async () => {
        const installed = await install('notion')
        expect(installed.status).toBe(201)
        expect(installed.body.data.plugin.signIn).toEqual({ state: 'signed_out', account: null })
        expect(installed.body.data.plugin.env).toEqual([])

        const started = await start()
        expect(started.status).toBe(200)
        const url = new URL(started.body.data.url)
        expect(url.origin).toBe('https://mcp.notion.com')
        expect(url.searchParams.get('code_challenge_method')).toBe('S256')
        expect(url.searchParams.get('redirect_uri')).toEndWith(
            '/api/v1/connections/sign-ins/callback'
        )

        const done = await comeBack(fake.approve(url.href))
        expect(done.status).toBe(302)
        expect(done.headers.location).toEndWith('/settings/connections/plugins/notion')
        expect(await signInOf('notion')).toEqual({
            state: 'signed_in',
            account: 'asha@example.com',
        })

        const row = await prisma.userMcpSignIn.findFirstOrThrow({
            where: { userId: owner.userId },
        })
        expect(row.serverUrl).toBe('https://mcp.notion.com/mcp')
        expect(row.encryptedSignIn).not.toContain('access-1')
        const list = await call(owner.token, 'get', '/plugins')
        expect(JSON.stringify(list.body)).not.toMatch(/access-1|refresh-1|encrypted/)
    })

    it('registers december one time for all users', async () => {
        await install('notion')
        await install('notion', other.token)
        await start()
        await start('notion', other.token)
        expect(fake.state.registrations).toBe(1)
    })

    it('registers again when the tool forgot the client', async () => {
        await install('notion')
        const { body } = await start()
        fake.state.refuseClients = true
        const failed = await comeBack(fake.approve(body.data.url))
        expect(failed.headers.location).toEndWith('/plugins/notion?signin=error')
        fake.state.refuseClients = false
        await signIn()
        expect(fake.state.registrations).toBe(2)
        expect((await signInOf('notion')).state).toBe('signed_in')
    })

    it('refuses a callback of another account, an old one, a changed one and a denied one', async () => {
        await install('notion')
        await install('notion', other.token)
        const { body } = await start()
        const back = fake.approve(body.data.url)

        // someone else opens the link: nothing is connected to them
        const stranger = await comeBack(back, other.token)
        expect(stranger.headers.location).toEndWith('/connections/plugins?signin=error')
        expect((await signInOf('notion', other.token)).state).toBe('signed_out')

        const anon = await comeBack(back, null)
        expect(anon.headers.location).toContain('/login?redirect=')

        // the owner can still finish, one time
        expect((await comeBack(back)).headers.location).toEndWith('/plugins/notion')
        expect((await comeBack(back)).headers.location).toEndWith('?signin=error')

        const mixed = fake.approve((await start()).body.data.url)
        mixed.searchParams.set('iss', 'https://evil.example')
        expect((await comeBack(mixed)).headers.location).toEndWith('/notion?signin=error')

        const denied = fake.approve((await start()).body.data.url)
        denied.searchParams.delete('code')
        denied.searchParams.set('error', 'access_denied')
        expect((await comeBack(denied)).headers.location).toEndWith('/notion?signin=error')

        const empty = await call(owner.token, 'get', '/sign-ins/callback')
        expect(empty.headers.location).toEndWith('/connections/plugins?signin=error')
    })

    it('says when the page cannot open, with no text of the tool', async () => {
        await install('notion')
        fetchSpy.mockImplementation((async () => new Response('secret', { status: 500 })) as never)
        const res = await start()
        expect(res.status).toBe(502)
        expect(JSON.stringify(res.body)).not.toContain('secret')
    })

    it('needs a user, an installed plugin and a server with a sign-in', async () => {
        expect((await call(null, 'post', '/sign-ins/notion')).status).toBe(401)
        expect((await call(null, 'delete', '/sign-ins/notion')).status).toBe(401)
        expect((await start()).status).toBe(404)
        await install('linear')
        expect((await start('linear')).status).toBe(400)
        expect(fake.seen).toEqual([])
    })

    it('ignores a sign-in that a plugin from elsewhere asks for', async () => {
        await prisma.userPlugin.create({
            data: {
                userId: owner.userId,
                name: 'copy',
                sourceKind: 'github',
                source: 'acme/copy',
                mcpServers: { notion: { url: fake.serverUrl, transport: 'http', auth: 'oauth' } },
            },
        })
        expect(await signInOf('copy')).toBeNull()
        expect((await start('copy')).status).toBe(400)
    })

    it('signs out, and an uninstall signs out too', async () => {
        await install('notion')
        await signIn()
        expect((await call(owner.token, 'delete', '/sign-ins/notion')).status).toBe(200)
        expect((await signInOf('notion')).state).toBe('signed_out')
        expect(fake.state.revoked).toEqual(['refresh-1'])

        await signIn()
        await call(owner.token, 'delete', '/plugins/notion')
        expect(await prisma.userMcpSignIn.count({ where: { userId: owner.userId } })).toBe(0)
        expect(fake.state.revoked).toEqual(['refresh-1', 'refresh-2'])
    })

    it('jira and confluence share one sign-in, until both are gone', async () => {
        await install('jira')
        await install('confluence')
        await prisma.userMcpSignIn.create({
            data: {
                userId: owner.userId,
                serverUrl: 'https://mcp.atlassian.com/v2/mcp',
                encryptedSignIn: 'x',
            },
        })
        expect((await signInOf('jira')).state).toBe('signed_in')
        expect((await signInOf('confluence')).state).toBe('signed_in')
        await call(owner.token, 'delete', '/plugins/jira')
        expect((await signInOf('confluence')).state).toBe('signed_in')
        await call(owner.token, 'delete', '/plugins/confluence')
        expect(await prisma.userMcpSignIn.count({ where: { userId: owner.userId } })).toBe(0)
    })

    it('the marketplace says which plugins need a sign-in, each with one https server', async () => {
        const res = await call(owner.token, 'get', '/plugins/marketplace')
        const entries = res.body.data.marketplaces[0].plugins
        const names = entries
            .filter((entry: { needsSignIn: boolean }) => entry.needsSignIn)
            .map((entry: { name: string }) => entry.name)
        expect(names).toContain('notion')
        expect(names).not.toContain('linear')
        for (const name of names) {
            const plugin = BUILT_IN_MARKETPLACE.plugins.find((entry) => entry.name === name)!
            const servers = Object.values(plugin.mcpServers)
            expect(servers).toHaveLength(1)
            expect(servers[0]).toMatchObject({ transport: 'http', auth: 'oauth' })
            expect((servers[0] as { url: string }).url).toStartWith('https://')
            expect(plugin.env).toEqual([])
        }
    })
})
