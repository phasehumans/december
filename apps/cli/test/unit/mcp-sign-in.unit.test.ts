import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { PluginManager, readLocalMcpSignIn } from '@december/tools'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { createFakeOAuthMcp } from '../../../../packages/tools/test/support/fake-oauth-mcp'
import {
    endUnusedSignIns,
    pluginSignIns,
    shellSafeUrl,
    signInToMcpServer,
} from '../../src/auth/mcp-sign-in'
import { handleMcpCommand } from '../../src/commands'

describe('mcp sign-in from the cli (#671)', () => {
    let dir: string
    let cwd: string
    const before = { home: process.env.HOME, config: process.env.DECEMBER_CONFIG_DIR }

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-cli-sign-in-'))
        cwd = process.cwd()
        process.chdir(dir)
        process.env.HOME = dir
        // os.homedir() does not follow HOME in bun, so this keeps the installs in the temp folder
        process.env.DECEMBER_CONFIG_DIR = path.join(dir, '.december')
    })
    afterEach(() => {
        process.chdir(cwd)
        process.env.HOME = before.home
        if (before.config) process.env.DECEMBER_CONFIG_DIR = before.config
        else delete process.env.DECEMBER_CONFIG_DIR
        process.exitCode = 0
        fs.rmSync(dir, { recursive: true, force: true })
    })

    /** the user presses Allow, and the browser calls the port of the cli */
    const browser =
        (fake: ReturnType<typeof createFakeOAuthMcp>, edit?: (back: URL) => void) =>
        async (url: string) => {
            const back = fake.approve(url)
            edit?.(back)
            await fetch(back)
        }

    it('signs in through the browser and saves the tokens', async () => {
        const fake = createFakeOAuthMcp()
        const opened: string[] = []
        const signIn = await signInToMcpServer({
            name: 'notion',
            serverUrl: fake.serverUrl,
            fetch: fake.fetch,
            onOpen: (url) => opened.push(url),
            open: browser(fake),
        })
        expect(signIn.account).toBe('asha@example.com')
        expect(new URL(opened[0]!).searchParams.get('redirect_uri')).toMatch(
            /^http:\/\/127\.0\.0\.1:\d+\/callback$/
        )
        expect((await readLocalMcpSignIn(fake.serverUrl))?.accessToken).toBe('access-1')
    })

    it('saves nothing when the answer has another state, another issuer or no code', async () => {
        const fake = createFakeOAuthMcp()
        const edits: ((back: URL) => void)[] = [
            (back) => back.searchParams.set('state', 'x'),
            (back) => back.searchParams.set('iss', 'https://evil.example'),
            (back) => {
                back.searchParams.delete('code')
                back.searchParams.set('error', 'access_denied')
            },
        ]
        for (const edit of edits) {
            const signIn = signInToMcpServer({
                name: 'notion',
                serverUrl: fake.serverUrl,
                fetch: fake.fetch,
                open: browser(fake, edit),
            })
            await expect(signIn).rejects.toThrow()
        }
        expect(await readLocalMcpSignIn(fake.serverUrl)).toBeNull()
    })

    it('gives the shell an address with no shell characters', () => {
        const safe = shellSafeUrl('https://a.example/p(1)?a=$(touch x)`id`&b=\'"\\;c|d')
        expect(safe).not.toMatch(/[`$"'\\()|;\s]/)
        expect(new URL(safe).searchParams.get('a')).toBe('$(touch x)`id`')
        expect(() => shellSafeUrl('file:///etc/passwd')).toThrow()
    })

    // jira and confluence have one server, and the folder that is read first owns it
    for (const [first, last] of [
        ['jira', 'confluence'],
        ['confluence', 'jira'],
    ] as const) {
        it(`two plugins share a sign-in: ${first} goes and it stays, ${last} goes and it ends`, async () => {
            const place = { workspaceDir: dir }
            const manager = new PluginManager(place)
            await manager.installPlugin(first, { scope: 'user' })
            await manager.installPlugin(last, { scope: 'user' })
            const serverUrl = 'https://mcp.atlassian.com/v2/mcp'
            fs.writeFileSync(
                path.join(dir, '.december', 'mcp-sign-ins.json'),
                JSON.stringify({ [serverUrl]: { serverUrl, accessToken: 'a', metadata: {} } })
            )
            const signInsOf = (pluginId: string) => pluginSignIns({ pluginId, ...place })
            expect([...(await signInsOf(first)), ...(await signInsOf(last))]).toEqual([
                { name: 'atlassian', serverUrl, isSignedIn: true },
            ])

            for (const [name, isLeft] of [
                [first, true],
                [last, false],
            ] as const) {
                const signIns = await signInsOf(name)
                await manager.uninstallPlugin(name)
                await endUnusedSignIns({ signIns, ...place })
                expect((await readLocalMcpSignIn(serverUrl)) !== null).toBe(isLeft)
            }
        })
    }

    it('mcp login and logout name the servers they can use', async () => {
        await new PluginManager({ workspaceDir: dir }).installPlugin('notion', { scope: 'user' })
        const lines: string[] = []
        const log = spyOn(console, 'log').mockImplementation((line) => void lines.push(line))
        const error = spyOn(console, 'error').mockImplementation((line) => void lines.push(line))
        try {
            await handleMcpCommand({ action: 'logout', name: 'notion' })
            await handleMcpCommand({ action: 'login', name: 'nothing' })
        } finally {
            log.mockRestore()
            error.mockRestore()
        }
        expect(lines[0]).toContain('Not signed in to "notion"')
        expect(lines[1]).toContain('"nothing" not found')
    })
})
