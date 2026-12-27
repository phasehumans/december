import crypto from 'crypto'

import { prisma } from '@december/database'
import { describe, it, expect, afterAll, beforeAll, beforeEach } from 'bun:test'
import jwt from 'jsonwebtoken'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { authService } from '../../src/modules/auth/auth.service'
import { readConnectState, signConnectState } from '../../src/modules/githubapp/githubapp.utils'
import { appCache } from '../../src/shared/cache'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// The GitHub connection audit of 2026-12-22. GitHub is a stand-in: `github` says who each
// code belongs to, which installs that user sees, and what each install holds.

type FakeInstall = {
    id: number
    account: { id: number; login: string; type: 'User' | 'Organization' }
    /** what github lists for the signed-in github user in this install */
    userRepos?: { push: boolean }[]
    /** how many repositories the install holds */
    total?: number
    /** the signed-in github user is an owner of the organisation */
    isOrgOwner?: boolean
    /** github no longer has the install */
    isGone?: boolean
}

type FakeGithubUser = { id: number; installs: FakeInstall[] }

describe('GitHub connection: security and bug fixes (audit 2026-12-22)', () => {
    const stamp = Date.now()
    const n = stamp % 1_000_000
    const ATTACKER_GITHUB_ID = 990_000_000 + n
    const VICTIM_GITHUB_ID = 980_000_000 + n
    const id = (k: number) => 700_000_000 + n * 10 + k
    const OWN_INSTALL_IDS = Array.from({ length: 20 }, (_, k) => String(id(k)))
    const VICTIM_ORG = `victim-org-${stamp}`
    const VICTIM_APP_TOKEN = `ghs_victim_${stamp}`

    let victim: { userId: string; token: string }
    let attacker: { userId: string; token: string }
    const realFetch = globalThis.fetch

    /** code -> the github user it belongs to */
    let codes: Record<string, FakeGithubUser> = {}
    /** every install github knows, by id */
    let installs: Record<string, FakeInstall> = {}
    let githubCalls: string[] = []

    const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json' },
        })

    const fakeGithub = (async (input: any, init?: RequestInit) => {
        const url = String(input)
        if (!url.startsWith('https://api.github.com') && !url.startsWith('https://github.com')) {
            return realFetch(input, init)
        }
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? ''
        githubCalls.push(`${auth} ${url}`)

        if (url === 'https://github.com/login/oauth/access_token') {
            const { code } = JSON.parse(String(init?.body ?? '{}'))
            return json(codes[code] ? { access_token: `ghu_${code}` } : {})
        }

        // a user token: `ghu_<code>`
        const user = codes[auth.replace('Bearer ghu_', '')]
        const path = new URL(url).pathname
        if (user) {
            if (path === '/user') return json({ id: user.id })
            if (path === '/user/installations') {
                return json({
                    installations: user.installs.map((install) => ({
                        id: install.id,
                        account: install.account,
                        target_type: install.account.type,
                    })),
                })
            }
            const org = path.match(/^\/user\/memberships\/orgs\/([^/]+)$/)
            if (org) {
                const install = user.installs.find((row) => row.account.login === org[1])
                return json({ role: install?.isOrgOwner ? 'admin' : 'member', state: 'active' })
            }
            const repos = path.match(/^\/user\/installations\/(\d+)\/repositories$/)
            if (repos) {
                const install = user.installs.find((row) => String(row.id) === repos[1])
                const list = install?.userRepos ?? []
                return json({
                    total_count: list.length,
                    repositories: list.map((permissions) => ({ permissions })),
                })
            }
        }

        // the app: installs, tokens, the install of a repository
        const tokenOf = path.match(/^\/app\/installations\/(\d+)\/access_tokens$/)
        if (tokenOf) {
            const install = installs[tokenOf[1] as string]
            if (!install || install.isGone) return json({ message: 'Not Found' }, 404)
            return json({ token: `ghs_install_${install.id}`, expires_at: 'later' }, 201)
        }
        const installOf = path.match(/^\/app\/installations\/(\d+)$/)
        if (installOf) {
            const install = installs[installOf[1] as string]
            if (!install || install.isGone) return json({ message: 'Not Found' }, 404)
            return json({ id: install.id, account: install.account })
        }
        if (path === '/installation/repositories') {
            const install = installs[auth.replace('Bearer ghs_install_', '')]
            return json({ total_count: install?.total ?? 0, repositories: [] })
        }
        return json({ message: 'Not Found' }, 404)
    }) as typeof fetch

    const personal = (k: number, githubId: number, login: string): FakeInstall => ({
        id: id(k),
        account: { id: githubId, login, type: 'User' },
    })

    const know = (...rows: FakeInstall[]) => {
        for (const row of rows) installs[String(row.id)] = row
    }

    const installState = (userId: string, returnUrl = '/settings/repositories') =>
        encodeURIComponent(signConnectState({ userId, returnUrl, kind: 'install' }))

    const callback = (token: string | null, query: string) => {
        const req = request(app)
            .get(`/api/v1/githubapp/callback?${query}`)
            .set('x-forwarded-for', getRandomIP())
        return token ? req.set('Cookie', [`accessToken=${token}`]) : req
    }

    const rowOf = (installationId: number) =>
        prisma.githubAppInstallation.findUnique({
            where: { installationId: String(installationId) },
        })

    const userOf = (userId: string) => prisma.user.findUnique({ where: { id: userId } })

    const webhook = (event: string, payload: Record<string, unknown>) => {
        const body = JSON.stringify(payload)
        const secret = env.GITHUB_APP_WEBHOOK_SECRET || 'secret'
        const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`
        return request(app)
            .post('/api/v1/githubapp/webhook')
            .set('Content-Type', 'application/json')
            .set('x-github-event', event)
            .set('x-github-delivery', crypto.randomUUID())
            .set('x-hub-signature-256', signature)
            .set('x-forwarded-for', getRandomIP())
            .send(body)
    }

    beforeAll(async () => {
        victim = await createSignedInUser({ email: `gh-audit-victim-${stamp}@example.com` })
        attacker = await createSignedInUser({ email: `gh-audit-attacker-${stamp}@example.com` })
        globalThis.fetch = fakeGithub
    })

    beforeEach(async () => {
        codes = {}
        installs = {}
        githubCalls = []
        // only this file's rows: its two users, and the install ids it makes
        await prisma.githubAppInstallation.deleteMany({
            where: {
                OR: [
                    { userId: { in: [victim.userId, attacker.userId] } },
                    { installationId: { in: OWN_INSTALL_IDS } },
                ],
            },
        })
        await prisma.user.updateMany({
            where: { id: { in: [victim.userId, attacker.userId] } },
            data: {
                githubId: null,
                githubConnected: false,
                githubAppInstall: false,
            },
        })
        await appCache.clear()
    })

    afterAll(async () => {
        globalThis.fetch = realFetch
        await prisma.githubAppInstallation.deleteMany({
            where: {
                OR: [
                    { userId: { in: [victim.userId, attacker.userId] } },
                    { installationId: { in: OWN_INSTALL_IDS } },
                ],
            },
        })
        await cleanupTestUser({ id: victim.userId })
        await cleanupTestUser({ id: attacker.userId })
    })

    describe('S1: the install callback', () => {
        // the attacker installed the app on their own github account and kept the code
        const attackerSetup = async () => {
            const install = personal(1, ATTACKER_GITHUB_ID, 'attacker')
            know(install)
            codes['attacker-code'] = { id: ATTACKER_GITHUB_ID, installs: [install] }
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: null,
                    accountLogin: 'attacker',
                },
            })
            return install
        }

        it("a link with someone else's code never puts their github id on this account", async () => {
            const install = await attackerSetup()

            // the victim, signed in with email (cookie only), opens the attacker's link
            const res = await callback(
                victim.token,
                `installation_id=${install.id}&setup_action=install&code=attacker-code`
            )

            expect(res.status).toBe(302)
            // the code was never sent to github: it proves nothing about this user
            expect(githubCalls.some((call) => call.includes('login/oauth/access_token'))).toBe(
                false
            )
            expect((await userOf(victim.userId))?.githubId).toBeNull()
            expect((await rowOf(install.id))?.userId).toBeNull()

            // the victim's own github sign-in decides, with a state signed for the victim
            const location = new URL(res.headers.location as string)
            expect(`${location.origin}${location.pathname}`).toBe(
                'https://github.com/login/oauth/authorize'
            )
            expect(readConnectState({ state: location.searchParams.get('state') })).toMatchObject({
                userId: victim.userId,
                installationId: String(install.id),
            })

            // so "Continue with GitHub" as the attacker opens the attacker's own new account
            const signedIn = await authService.github({
                name: 'attacker',
                email: `gh-audit-attacker-own-${stamp}@example.com`,
                sub: String(ATTACKER_GITHUB_ID),
                username: 'attacker',
                userAgent: 'audit',
                ipAddress: getRandomIP(),
            } as any)
            const decoded = jwt.decode(signedIn.accessToken) as { userId: string }
            try {
                expect(decoded.userId).not.toBe(victim.userId)
            } finally {
                await cleanupTestUser({ id: decoded.userId })
            }
        })

        it('a state signed for another user does not make the code count', async () => {
            const install = await attackerSetup()

            const res = await callback(
                victim.token,
                `installation_id=${install.id}&code=attacker-code&state=${installState(attacker.userId)}`
            )

            expect(res.status).toBe(302)
            expect(githubCalls.some((call) => call.includes('login/oauth/access_token'))).toBe(
                false
            )
            expect((await userOf(victim.userId))?.githubId).toBeNull()
            expect((await rowOf(install.id))?.userId).toBeNull()
        })

        it('an install this user started from December links, and saves the github id', async () => {
            const install = personal(2, VICTIM_GITHUB_ID, 'victim')
            know(install)
            codes['own-code'] = { id: VICTIM_GITHUB_ID, installs: [install] }

            const res = await callback(
                victim.token,
                `installation_id=${install.id}&setup_action=install&code=own-code&state=${installState(victim.userId)}`
            )

            expect(res.status).toBe(302)
            expect(res.headers.location).toContain('/settings/repositories')
            expect(res.headers.location).not.toContain('github=')
            expect((await rowOf(install.id))?.userId).toBe(victim.userId)
            expect((await userOf(victim.userId))?.githubId).toBe(String(VICTIM_GITHUB_ID))
        })

        it('the sign-in after a callback links the install and goes back to the page', async () => {
            const install = personal(3, VICTIM_GITHUB_ID, 'victim')
            know(install)
            codes['signin-code'] = { id: VICTIM_GITHUB_ID, installs: [install] }
            const state = encodeURIComponent(
                signConnectState({
                    userId: victim.userId,
                    returnUrl: '/pull-requests',
                    installationId: String(install.id),
                })
            )

            const res = await request(app)
                .get(`/api/v1/githubapp/connect/callback?code=signin-code&state=${state}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Cookie', [`accessToken=${victim.token}`])

            expect(res.status).toBe(302)
            expect(res.headers.location).toEndWith('/pull-requests')
            expect((await rowOf(install.id))?.userId).toBe(victim.userId)
        })

        it('the sign-in after a callback says why an install did not link, and never opens the install page', async () => {
            // the victim's github user sees nothing of the attacker's install
            const install = await attackerSetup()
            codes['signin-code'] = { id: VICTIM_GITHUB_ID, installs: [] }
            const state = encodeURIComponent(
                signConnectState({
                    userId: victim.userId,
                    returnUrl: '/settings/repositories',
                    installationId: String(install.id),
                })
            )

            const res = await request(app)
                .get(`/api/v1/githubapp/connect/callback?code=signin-code&state=${state}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Cookie', [`accessToken=${victim.token}`])

            expect(res.status).toBe(302)
            expect(res.headers.location).toContain('/settings/repositories?github=unverified')
            expect((await rowOf(install.id))?.userId).toBeNull()
        })

        it('B6: a "%" in the return url of the state is not a server error', async () => {
            const res = await callback(
                victim.token,
                `setup_action=request&state=${encodeURIComponent('/sessions?q=100%')}`
            )

            expect(res.status).toBe(302)
            expect(res.headers.location).toContain('github=requested')
        })

        it('B7: a signed-out session links nothing, on the callback and on connect', async () => {
            const install = personal(4, VICTIM_GITHUB_ID, 'victim')
            know(install)
            await prisma.user.update({
                where: { id: victim.userId },
                data: { githubId: String(VICTIM_GITHUB_ID) },
            })
            const other = await createSignedInUser({ email: `gh-audit-out-${stamp}@example.com` })
            try {
                // the same account signs out in this browser: the token itself is still valid
                await prisma.user.update({
                    where: { id: other.userId },
                    data: { githubId: `${VICTIM_GITHUB_ID}9` },
                })
                await prisma.authSession.updateMany({
                    where: { userId: other.userId },
                    data: { isRevoked: true, revokedAt: new Date() },
                })

                const res = await callback(
                    other.token,
                    `installation_id=${install.id}&state=${installState(other.userId)}`
                )
                expect(res.status).toBe(302)
                expect(res.headers.location).toContain('github=signed_out')
                expect(await rowOf(install.id)).toBeNull()

                // connect: the install page, with no state signed for the signed-out user
                const connect = await request(app)
                    .get('/api/v1/githubapp/connect')
                    .set('x-forwarded-for', getRandomIP())
                    .set('Cookie', [`accessToken=${other.token}`])
                expect(connect.status).toBe(302)
                const state = new URL(connect.headers.location as string).searchParams.get('state')
                expect(connect.headers.location).toContain('/installations/new')
                expect(readConnectState({ state, kind: 'install' })).toBeNull()
            } finally {
                await cleanupTestUser({ id: other.userId })
            }
        })
    })

    describe('S3: who can link an install', () => {
        const orgInstall = (k: number, extra: Partial<FakeInstall>): FakeInstall => ({
            id: id(k),
            account: { id: 600_000_000 + n, login: VICTIM_ORG, type: 'Organization' },
            ...extra,
        })

        const linkWith = async (install: FakeInstall) => {
            know(install)
            codes['member-code'] = { id: ATTACKER_GITHUB_ID, installs: [install] }
            return callback(
                attacker.token,
                `installation_id=${install.id}&setup_action=install&code=member-code&state=${installState(attacker.userId)}`
            )
        }

        it('a member who reaches one repository of an organisation install does not get it', async () => {
            const install = orgInstall(5, { userRepos: [{ push: true }], total: 12 })
            // nobody holds the install: its owner never connected December
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: null,
                    accountLogin: VICTIM_ORG,
                },
            })

            const res = await linkWith(install)

            expect(res.status).toBe(302)
            expect(res.headers.location).toContain('github=not_owner')
            expect((await rowOf(install.id))?.userId).toBeNull()
            // and the repository list of that user stays empty
            const repos = await request(app)
                .get('/api/v1/githubapp/repos')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${attacker.token}`)
            expect(repos.body.data).toEqual([])
        })

        it('an owner of the organisation links it', async () => {
            const install = orgInstall(6, { isOrgOwner: true, total: 12 })

            const res = await linkWith(install)

            expect(res.headers.location).not.toContain('github=')
            expect((await rowOf(install.id))?.userId).toBe(attacker.userId)
        })

        it('a member who can push to each repository of the install links it', async () => {
            const install = orgInstall(7, { userRepos: [{ push: true }, { push: true }], total: 2 })

            const res = await linkWith(install)

            expect(res.headers.location).not.toContain('github=')
            expect((await rowOf(install.id))?.userId).toBe(attacker.userId)
        })
    })

    describe('Connect GitHub: an install another account holds', () => {
        const connectAs = (code: string) => {
            // the page address still has the problem of the last try
            const returnUrl = '/pull-requests?github=unverified'
            const state = encodeURIComponent(
                signConnectState({ userId: attacker.userId, returnUrl })
            )
            return request(app)
                .get(`/api/v1/githubapp/connect/callback?code=${code}&state=${state}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Cookie', [`accessToken=${attacker.token}`])
        }

        const heldByVictim = (install: FakeInstall) =>
            prisma.githubAppInstallation.create({
                data: { installationId: String(install.id), userId: victim.userId },
            })

        it('on their own github account: says which account, with a masked email', async () => {
            const install = personal(18, ATTACKER_GITHUB_ID, 'attacker')
            know(install)
            codes['own'] = { id: ATTACKER_GITHUB_ID, installs: [install] }
            await heldByVictim(install)

            const res = await connectAs('own')

            expect(res.status).toBe(302)
            const { pathname, searchParams } = new URL(res.headers.location as string)
            expect(pathname).toBe('/pull-requests')
            expect(searchParams.getAll('github')).toEqual(['in_use'])
            expect(searchParams.get('github_account')).toBe('g***@example.com')
            expect((await rowOf(install.id))?.userId).toBe(victim.userId)
        })

        it('on an organisation: opens the install page and names nobody', async () => {
            const install: FakeInstall = {
                id: id(19),
                account: { id: 600_000_000 + n, login: VICTIM_ORG, type: 'Organization' },
                isOrgOwner: true,
            }
            know(install)
            codes['member'] = { id: ATTACKER_GITHUB_ID, installs: [install] }
            await heldByVictim(install)

            const res = await connectAs('member')

            expect(res.status).toBe(302)
            expect(res.headers.location).toContain('/installations/new')
            expect(res.headers.location).not.toContain('example.com')
            expect((await rowOf(install.id))?.userId).toBe(victim.userId)
        })
    })

    describe('S2: tokens of another account', () => {
        it("a user with no install reads nothing of another account's private repository", async () => {
            const install: FakeInstall = {
                id: id(8),
                account: { id: 600_000_000 + n, login: VICTIM_ORG, type: 'Organization' },
            }
            know(install)
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: victim.userId,
                    accountLogin: VICTIM_ORG,
                    accountType: 'Organization',
                },
            })

            for (const path of ['/connections/import/preview', '/connections/import']) {
                const res = await request(app)
                    .post(`/api/v1${path}`)
                    .set('x-forwarded-for', getRandomIP())
                    .set('Authorization', `Bearer ${attacker.token}`)
                    .send({
                        repoFullName: `${VICTIM_ORG}/private-repo`,
                        skills: [],
                        mcps: [],
                        rules: [],
                    })

                expect(res.status).toBe(400)
            }
            // no token was made for the victim's install, and github was not asked for a file
            expect(githubCalls.some((call) => call.includes('/access_tokens'))).toBe(false)
            expect(githubCalls.some((call) => call.includes('/contents'))).toBe(false)
            expect(githubCalls.some((call) => call.includes(VICTIM_APP_TOKEN))).toBe(false)
        })

        it("a user with an install of their own still gets only their own install's token", async () => {
            const own = personal(9, ATTACKER_GITHUB_ID, 'attacker')
            const theirs: FakeInstall = {
                id: id(10),
                account: { id: 600_000_000 + n, login: VICTIM_ORG, type: 'Organization' },
            }
            know(own, theirs)
            await prisma.githubAppInstallation.createMany({
                data: [
                    {
                        installationId: String(own.id),
                        userId: attacker.userId,
                        accountLogin: 'attacker',
                    },
                    {
                        installationId: String(theirs.id),
                        userId: victim.userId,
                        accountLogin: VICTIM_ORG,
                    },
                ],
            })

            await request(app)
                .post('/api/v1/connections/import/preview')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${attacker.token}`)
                .send({ repoFullName: `${VICTIM_ORG}/private-repo` })

            const tokenCalls = githubCalls.filter((call) => call.includes('/access_tokens'))
            expect(tokenCalls.length).toBeGreaterThan(0)
            expect(tokenCalls.every((call) => call.includes(`/installations/${own.id}/`))).toBe(
                true
            )
            // the file reads go out with the user's own token, which github refuses there
            const reads = githubCalls.filter((call) => call.includes('/contents'))
            expect(reads.every((call) => call.startsWith(`Bearer ghs_install_${own.id} `))).toBe(
                true
            )
        })
    })

    describe('webhooks', () => {
        const installation = (install: FakeInstall) => ({
            id: install.id,
            account: install.account,
            target_type: install.account.type,
            permissions: { contents: 'write' },
        })

        it('B2: removing the app on GitHub ends "connected"', async () => {
            const install = personal(11, VICTIM_GITHUB_ID, 'victim')
            await prisma.user.update({
                where: { id: victim.userId },
                data: { githubId: String(VICTIM_GITHUB_ID) },
            })

            const created = await webhook('installation', {
                action: 'created',
                installation: installation(install),
                sender: { id: VICTIM_GITHUB_ID },
            })
            expect(created.status).toBe(200)
            expect(await userOf(victim.userId)).toMatchObject({
                githubConnected: true,
                githubAppInstall: true,
            })

            const deleted = await webhook('installation', {
                action: 'deleted',
                installation: installation(install),
                sender: { id: VICTIM_GITHUB_ID },
            })
            expect(deleted.status).toBe(200)
            expect(await userOf(victim.userId)).toMatchObject({
                githubConnected: false,
                githubAppInstall: false,
            })

            const me = await request(app)
                .get('/api/v1/setting/me')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${victim.token}`)
            expect(me.body.data.isGithubConnected).toBe(false)
        })

        it('B3: an install an owner approved does not link to the member who asked', async () => {
            const install: FakeInstall = {
                id: id(13),
                account: { id: 600_000_000 + n, login: VICTIM_ORG, type: 'Organization' },
            }
            await prisma.user.update({
                where: { id: victim.userId },
                data: { githubId: String(VICTIM_GITHUB_ID) },
            })

            const res = await webhook('installation', {
                action: 'created',
                installation: installation(install),
                // the owner who approved has no december account
                sender: { id: 123_000_000 + n },
                requester: { id: VICTIM_GITHUB_ID },
            })

            // the member links it by connecting GitHub, which checks authority (S3)
            expect(res.status).toBe(200)
            expect((await rowOf(install.id))?.userId ?? null).toBeNull()
        })

        it('B4: a renamed account keeps its install under the new name', async () => {
            const install = personal(14, VICTIM_GITHUB_ID, 'old-name')
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: victim.userId,
                    accountLogin: 'old-name',
                },
            })

            const res = await webhook('installation_target', {
                action: 'renamed',
                account: { id: VICTIM_GITHUB_ID, login: 'new-name' },
                changes: { login: { from: 'old-name' } },
                installation: { id: install.id },
                target_type: 'User',
            })

            expect(res.status).toBe(200)
            expect((await rowOf(install.id))?.accountLogin).toBe('new-name')
        })
    })

    describe('B8: Add from GitHub', () => {
        const add = () =>
            request(app)
                .get('/api/v1/githubapp/connect?mode=add')
                .set('x-forwarded-for', getRandomIP())
                .set('Cookie', [`accessToken=${victim.token}`])

        it('opens the page of the install GitHub still has', async () => {
            const install = personal(15, VICTIM_GITHUB_ID, 'victim')
            know(install)
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: victim.userId,
                    accountLogin: 'victim',
                    accountType: 'User',
                },
            })

            const res = await add()

            expect(res.headers.location).toBe(
                `https://github.com/settings/installations/${install.id}`
            )
            expect(await rowOf(install.id)).not.toBeNull()
        })

        it('opens the install page for an install GitHub no longer has, and drops the old row', async () => {
            const install = { ...personal(16, VICTIM_GITHUB_ID, 'victim'), isGone: true }
            know(install)
            await prisma.githubAppInstallation.create({
                data: {
                    installationId: String(install.id),
                    userId: victim.userId,
                    accountLogin: 'victim',
                    accountType: 'User',
                },
            })
            await prisma.user.update({
                where: { id: victim.userId },
                data: { githubConnected: true, githubAppInstall: true },
            })

            const res = await add()

            expect(res.headers.location).toContain('/installations/new?state=')
            expect(await rowOf(install.id)).toBeNull()
            expect((await userOf(victim.userId))?.githubConnected).toBe(false)
        })
    })
})
