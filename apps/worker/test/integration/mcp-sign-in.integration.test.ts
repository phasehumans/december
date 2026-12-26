import { prisma } from '@december/database'
import { decryptText, encryptText } from '@december/shared/crypto'
import { finishMcpSignIn, getMcpAccessToken, startMcpSignIn } from '@december/tools'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import { createFakeOAuthMcp } from '../../../../packages/tools/test/support/fake-oauth-mcp'
import { resolveSecretsEncKey } from '../../src/llm-source'
import { savedMcpSignInStore } from '../../src/mcp-sign-in'
import { connectPluginMcpServers, pluginMcpServers } from '../../src/plugins'

import type { McpSignIn } from '@december/tools'

// a run uses the browser sign-in of a plugin (#671): the tokens the server saved, renewed here
describe('plugin sign-ins in a run', () => {
    const keyHex = resolveSecretsEncKey()!
    let userId: string
    let fake: ReturnType<typeof createFakeOAuthMcp>

    const save = async (change: Partial<McpSignIn> = {}) => {
        const { authorizationUrl, pending } = await startMcpSignIn({
            serverUrl: fake.serverUrl,
            redirectUrl: 'https://api.example.com/callback',
            fetch: fake.fetch,
        })
        const code = fake.approve(authorizationUrl).searchParams.get('code')!
        const signIn = await finishMcpSignIn({ pending, code, fetch: fake.fetch })
        return prisma.userMcpSignIn.create({
            data: {
                userId,
                serverUrl: fake.serverUrl,
                encryptedSignIn: encryptText({
                    text: JSON.stringify({ ...signIn, ...change }),
                    keyHex,
                }),
            },
        })
    }
    const readRow = async () => {
        const row = await prisma.userMcpSignIn.findFirstOrThrow({ where: { userId } })
        const text = decryptText({ encryptedText: row.encryptedSignIn, keyHex })
        return { row, signIn: JSON.parse(text) as McpSignIn }
    }
    const connect = async (user: string | undefined) => {
        const registered: string[] = []
        const agent: any = {
            registerMcpServerTools: (name: string) => registered.push(name),
            unregisterMcpServerTools: () => {},
        }
        const result = await connectPluginMcpServers({
            agent,
            sandbox: null,
            servers: pluginMcpServers({
                plugins: [
                    {
                        name: 'notion',
                        mcpServers: {
                            notion: { url: fake.serverUrl, transport: 'http', auth: 'oauth' },
                        },
                    },
                ],
                takenNames: [],
                disabledMcps: [],
            }),
            cwd: '/workspace',
            secrets: {},
            userId: user,
            remoteFetch: fake.fetch,
        })
        return { agent, registered, result }
    }

    beforeAll(async () => {
        const user = await prisma.user.create({
            data: { email: `mcp-sign-in-${Date.now()}@example.com`, name: 'Sign-in' },
        })
        userId = user.id
    })
    beforeEach(async () => {
        fake = createFakeOAuthMcp()
        await prisma.userMcpSignIn.deleteMany({ where: { userId } })
    })
    afterAll(async () => {
        await prisma.user.delete({ where: { id: userId } })
    })

    it('lists the tools of the server, and renews the token when it ends during the run', async () => {
        await save()
        const { agent, registered, result } = await connect(userId)
        expect(result).toEqual([{ name: 'notion', status: 'connected' }])
        expect(registered).toEqual(['notion'])
        expect(agent.mcpClientManager.getServer('notion').availableTools).toEqual(['search'])

        fake.dropAccess()
        const answer = await agent.mcpClientManager.callTool('notion', 'search', {})
        expect(answer.content[0].text).toBe('found')
        const { row, signIn } = await readRow()
        expect(signIn.refreshToken).toBe('refresh-2')
        expect(row.renewingUntil).toBeNull()
        await agent.mcpClientManager.disconnectAll()
    })

    it('sends no request to the sign-in when the user has none, and none for a run with no user', async () => {
        expect((await connect(userId)).result).toEqual([{ name: 'notion', status: 'error' }])
        await save()
        fake.seen.length = 0
        expect((await connect(undefined)).result).toEqual([{ name: 'notion', status: 'error' }])
        expect(fake.seen).toEqual([])
    })

    it('two runs renew one time', async () => {
        await save({ expiresAt: Date.now() - 1000 })
        const token = () =>
            getMcpAccessToken({
                store: savedMcpSignInStore({ userId, serverUrl: fake.serverUrl }),
                fetch: fake.fetch,
            })
        expect(await Promise.all([token(), token(), token()])).toEqual([
            'access-2',
            'access-2',
            'access-2',
        ])
        expect(fake.state.refreshes).toBe(1)
    })

    it('marks a sign-in the server ended, and leaves a newer one alone', async () => {
        const old = await save({ expiresAt: Date.now() - 1000 })
        const store = savedMcpSignInStore({ userId, serverUrl: fake.serverUrl })
        expect(await store.read()).not.toBeNull()
        // the user signs in again while the run holds the old row
        await prisma.userMcpSignIn.delete({ where: { id: old.id } })
        await save()
        await store.end()
        expect((await readRow()).row.endedAt).toBeNull()

        await prisma.userMcpSignIn.deleteMany({ where: { userId } })
        await save({ expiresAt: Date.now() - 1000 })
        fake.dropRefresh()
        expect((await connect(userId)).result).toEqual([{ name: 'notion', status: 'error' }])
        expect((await readRow()).row.endedAt).toBeInstanceOf(Date)
    })
})
