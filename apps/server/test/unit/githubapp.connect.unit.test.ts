import { describe, it, expect } from 'bun:test'

import { env } from '../../src/env'
import { githubAppRepository } from '../../src/modules/githubapp/githubapp.repository'
import { githubAppService } from '../../src/modules/githubapp/githubapp.service'
import {
    canPushToAll,
    isConnectState,
    readConnectState,
    readStateReturnUrl,
    signConnectState,
    toConnectCallbackUrl,
    toInstallSettingsUrl,
    toInstallUrl,
    toLinkOutcome,
} from '../../src/modules/githubapp/githubapp.utils'
import { appCache } from '../../src/shared/cache'

// Connect GitHub: sign in with GitHub, then link an install the user already has. GitHub's
// Configure page (shown when the app is already installed) never comes back to us
describe('GitHubApp connect - Unit Tests', () => {
    describe('connect state', () => {
        const secret = 'test-secret'
        const now = 1_800_000_000_000

        it('reads back the user and return url it was signed with', () => {
            const state = signConnectState({
                userId: 'u1',
                returnUrl: 'https://app.trydecember.com/pull-requests',
                now,
                secret,
            })
            expect(isConnectState(state)).toBe(true)
            expect(readConnectState({ state, now: now + 1000, secret })).toEqual({
                userId: 'u1',
                returnUrl: 'https://app.trydecember.com/pull-requests',
            })
        })

        it('refuses a changed, foreign, old or missing state', () => {
            const state = signConnectState({ userId: 'u1', returnUrl: '/x', now, secret })
            const [prefix, rest] = [state.slice(0, 5), state.slice(5)]
            const [, signature] = rest.split('.')
            const otherPayload = Buffer.from(
                JSON.stringify({ u: 'attacker', r: '/x', t: now })
            ).toString('base64url')

            expect(
                readConnectState({ state: `${prefix}${otherPayload}.${signature}`, now, secret })
            ).toBeNull()
            expect(readConnectState({ state, now, secret: 'other-secret' })).toBeNull()
            expect(readConnectState({ state, now: now + 16 * 60 * 1000, secret })).toBeNull()
            expect(readConnectState({ state: 'auth.abc', now, secret })).toBeNull()
            expect(readConnectState({ state: 'link.', now, secret })).toBeNull()
            expect(readConnectState({ state: null, now, secret })).toBeNull()
        })

        it('sign-in states are not connect states', () => {
            expect(isConnectState('auth.123')).toBe(false)
            expect(isConnectState(undefined)).toBe(false)
        })

        it('S1: an install state and a link state are not each other', () => {
            const install = signConnectState({
                userId: 'u1',
                returnUrl: '/x',
                kind: 'install',
                now,
                secret,
            })
            const link = signConnectState({ userId: 'u1', returnUrl: '/x', now, secret })
            expect(install.startsWith('install.')).toBe(true)
            expect(readConnectState({ state: install, kind: 'install', now, secret })).toEqual({
                userId: 'u1',
                returnUrl: '/x',
            })
            expect(readConnectState({ state: install, now, secret })).toBeNull()
            expect(readConnectState({ state: link, kind: 'install', now, secret })).toBeNull()
            // the same payload under the other prefix: the prefix is signed too
            const moved = `install.${link.slice('link.'.length)}`
            expect(readConnectState({ state: moved, kind: 'install', now, secret })).toBeNull()
            // an install can take a while: the state lasts 2 hours, not 15 minutes
            const later = now + 60 * 60 * 1000
            expect(
                readConnectState({ state: install, kind: 'install', now: later, secret })
            ).not.toBeNull()
            expect(
                readConnectState({
                    state: install,
                    kind: 'install',
                    now: now + 3 * 60 * 60 * 1000,
                    secret,
                })
            ).toBeNull()
        })

        it('S1: a link state can name the install the sign-in is for', () => {
            const state = signConnectState({
                userId: 'u1',
                returnUrl: '/x',
                installationId: '66601',
                now,
                secret,
            })
            expect(readConnectState({ state, now, secret })).toEqual({
                userId: 'u1',
                returnUrl: '/x',
                installationId: '66601',
            })
        })
    })

    describe('readStateReturnUrl', () => {
        it('reads the page of a signed state, an old state and a plain return url', () => {
            const signed = signConnectState({
                userId: 'u1',
                returnUrl: 'https://app.trydecember.com/pull-requests',
                kind: 'install',
            })
            expect(readStateReturnUrl(signed)).toBe('https://app.trydecember.com/pull-requests')
            expect(readStateReturnUrl('user-1|/profile/integrations')).toBe('/profile/integrations')
            expect(readStateReturnUrl('/settings/repositories')).toBe('/settings/repositories')
            expect(readStateReturnUrl('')).toBeNull()
            expect(readStateReturnUrl('install.not-json.sig')).toBeNull()
        })

        it('B6: a "%" in the return url is plain text, not decoded a second time', () => {
            expect(readStateReturnUrl('/sessions?q=100%')).toBe('/sessions?q=100%')
            expect(readStateReturnUrl('u1|/sessions?q=a%2Fb')).toBe('/sessions?q=a%2Fb')
        })
    })

    describe('toInstallUrl', () => {
        const stateOf = (url: string) => new URL(url).searchParams.get('state')

        it('S1: signs the state for the user who starts the install', () => {
            const url = toInstallUrl({ returnUrl: '/settings/repositories', userId: 'u1' })
            expect(url).toContain('/installations/new?state=')
            expect(readConnectState({ state: stateOf(url), kind: 'install' })).toEqual({
                userId: 'u1',
                returnUrl: '/settings/repositories',
            })
        })

        it('carries only the return url when nobody is signed in', () => {
            const url = toInstallUrl({ returnUrl: '/settings/repositories' })
            expect(stateOf(url)).toBe('/settings/repositories')
        })
    })

    describe('toInstallSettingsUrl (G1-A, B8)', () => {
        const user = { installationId: '55', accountType: 'User', accountLogin: 'me' }
        const org = { installationId: '66', accountType: 'Organization', accountLogin: 'acme' }

        it('opens the page of the one install', () => {
            expect(toInstallSettingsUrl({ installs: [user], returnUrl: '/x' })).toBe(
                'https://github.com/settings/installations/55'
            )
            expect(toInstallSettingsUrl({ installs: [org], returnUrl: '/x' })).toBe(
                'https://github.com/organizations/acme/settings/installations/66'
            )
        })

        it('opens the install page for several installs, and for one GitHub no longer has', () => {
            expect(toInstallSettingsUrl({ installs: [user, org], returnUrl: '/x' })).toContain(
                '/installations/new?state='
            )
            expect(
                toInstallSettingsUrl({ installs: [user], returnUrl: '/x', isGone: true })
            ).toContain('/installations/new?state=')
        })
    })

    describe('canPushToAll (S3)', () => {
        const push = { permissions: { push: true } }
        const readOnly = { permissions: { push: false } }

        it('is true only when the user can push to each repository of the install', () => {
            expect(
                canPushToAll({ userTotal: 2, installTotal: 2, repositories: [push, push] })
            ).toBe(true)
            // one repository the user can only read
            expect(
                canPushToAll({ userTotal: 2, installTotal: 2, repositories: [push, readOnly] })
            ).toBe(false)
            // the install holds repositories the user cannot see
            expect(canPushToAll({ userTotal: 1, installTotal: 5, repositories: [push] })).toBe(
                false
            )
            // more repositories than the check read
            expect(canPushToAll({ userTotal: 3, installTotal: 3, repositories: [push] })).toBe(
                false
            )
            // github did not answer
            expect(canPushToAll({ userTotal: null, installTotal: 2, repositories: [] })).toBe(false)
            expect(canPushToAll({ userTotal: 2, installTotal: null, repositories: [] })).toBe(false)
        })
    })

    describe('toConnectCallbackUrl', () => {
        const appUrl = 'https://app.trydecember.com'

        it('uses the web app host the user started from', () => {
            expect(
                toConnectCallbackUrl({
                    returnUrl: 'https://app.trydecember.com/pull-requests',
                    appUrl,
                })
            ).toBe('https://app.trydecember.com/github/callback')
            expect(
                toConnectCallbackUrl({ returnUrl: 'http://localhost:3000/settings', appUrl })
            ).toBe('http://localhost:3000/github/callback')
        })

        it('uses the app host for any other host', () => {
            expect(
                toConnectCallbackUrl({ returnUrl: 'https://trydecember.com/docs', appUrl })
            ).toBe('https://app.trydecember.com/github/callback')
            expect(toConnectCallbackUrl({ returnUrl: '/settings', appUrl: `${appUrl}/` })).toBe(
                'https://app.trydecember.com/github/callback'
            )
        })
    })

    describe('toLinkOutcome', () => {
        it('goes back to the page after a link', () => {
            expect(toLinkOutcome({ linked: 1, alreadyOwned: 0, inUse: 1 })).toBe('linked')
        })

        it('says in use when every install belongs to another account', () => {
            expect(toLinkOutcome({ linked: 0, alreadyOwned: 0, inUse: 2 })).toBe('in_use')
        })

        it('opens the install page when there is nothing new to link', () => {
            expect(toLinkOutcome({ linked: 0, alreadyOwned: 0, inUse: 0 })).toBe('none')
            // already connected, adding a repository: the install page picks the account
            expect(toLinkOutcome({ linked: 0, alreadyOwned: 1, inUse: 1 })).toBe('none')
        })
    })

    describe('linkUserInstallations', () => {
        type Stubs = {
            users: Record<string, any>
            rows: Record<string, any>
            installations: any[] | null
            githubId?: number
            /** S3: the organisations the user is an owner of */
            adminOf?: string[]
            /** S3: what github lists for the user in an install, by install id */
            userRepos?: Record<string, { push: boolean }[]>
            /** S3: how many repositories an install holds, by install id */
            installTotals?: Record<string, number>
        }

        const withStubs = async (
            stubs: Stubs,
            run: (calls: { upserts: any[]; savedIds: any[]; cleared: string[] }) => Promise<void>
        ) => {
            const calls = { upserts: [] as any[], savedIds: [] as any[], cleared: [] as string[] }
            const original = {
                findUserGithubId: githubAppRepository.findUserGithubId,
                findByInstallationId: githubAppRepository.findByInstallationId,
                upsertInstallation: githubAppRepository.upsertInstallation,
                saveUserGithubId: githubAppRepository.saveUserGithubId,
                del: appCache.del,
                fetch: globalThis.fetch,
                clientId: env.GITHUB_CLIENT_ID,
                clientSecret: env.GITHUB_CLIENT_SECRET,
            }
            githubAppRepository.findUserGithubId = (async (id: string) =>
                stubs.users[id] ?? null) as any
            githubAppRepository.findByInstallationId = (async (id: string) =>
                stubs.rows[id] ?? null) as any
            githubAppRepository.upsertInstallation = (async (data: any) => {
                calls.upserts.push(data)
                return data
            }) as any
            githubAppRepository.saveUserGithubId = (async (data: any) => {
                calls.savedIds.push(data)
                return true
            }) as any
            appCache.del = (async (key: string) => {
                calls.cleared.push(key)
            }) as any
            ;(env as any).GITHUB_CLIENT_ID = 'client'
            ;(env as any).GITHUB_CLIENT_SECRET = 'secret'
            globalThis.fetch = (async (input: any, init?: RequestInit) => {
                const url = String(input)
                const auth = (init?.headers as Record<string, string> | undefined)?.Authorization
                if (url.includes('login/oauth/access_token')) {
                    return Response.json(stubs.installations ? { access_token: 't' } : {})
                }
                if (url.endsWith('/user')) {
                    return Response.json({ id: stubs.githubId ?? 77 })
                }
                const org = url.match(/\/user\/memberships\/orgs\/([^/?]+)$/)
                if (org) {
                    return stubs.adminOf?.includes(org[1] as string)
                        ? Response.json({ role: 'admin', state: 'active' })
                        : Response.json({ role: 'member', state: 'active' })
                }
                const userRepos = url.match(/\/user\/installations\/(\d+)\/repositories/)
                if (userRepos) {
                    const repos = stubs.userRepos?.[userRepos[1] as string] ?? []
                    return Response.json({
                        total_count: repos.length,
                        repositories: repos.map((repo) => ({ permissions: repo })),
                    })
                }
                const installToken = url.match(/\/app\/installations\/(\d+)\/access_tokens$/)
                if (installToken) {
                    return Response.json({ token: `ghs_${installToken[1]}`, expires_at: 'later' })
                }
                if (url.includes('/installation/repositories')) {
                    const id = String(auth).replace('Bearer ghs_', '')
                    return Response.json({ total_count: stubs.installTotals?.[id] ?? 0 })
                }
                return Response.json({ installations: stubs.installations ?? [] })
            }) as any
            try {
                await run(calls)
            } finally {
                githubAppRepository.findUserGithubId = original.findUserGithubId
                githubAppRepository.findByInstallationId = original.findByInstallationId
                githubAppRepository.upsertInstallation = original.upsertInstallation
                githubAppRepository.saveUserGithubId = original.saveUserGithubId
                appCache.del = original.del
                globalThis.fetch = original.fetch
                ;(env as any).GITHUB_CLIENT_ID = original.clientId
                ;(env as any).GITHUB_CLIENT_SECRET = original.clientSecret
            }
        }

        const me = { id: 'me', githubId: null, isDeleted: false }

        it('links an install that has no owner and saves the github id', async () => {
            await withStubs(
                {
                    users: { me },
                    rows: { '186454631': { installationId: '186454631', userId: null } },
                    installations: [
                        {
                            id: 186454631,
                            // the install is on the github account that signed in (id 77)
                            account: { id: 77, login: 'chetan', type: 'User' },
                            target_type: 'User',
                        },
                    ],
                },
                async ({ upserts, savedIds, cleared }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res).toEqual({
                        outcome: 'linked',
                        linkedCount: 1,
                        noAuthorityIds: [],
                        inUse: null,
                    })
                    expect(upserts).toEqual([
                        {
                            installationId: '186454631',
                            userId: 'me',
                            accountLogin: 'chetan',
                            accountType: 'User',
                            targetType: 'User',
                        },
                    ])
                    expect(savedIds).toEqual([{ userId: 'me', githubId: '77' }])
                    expect(cleared).toContain(appCache.key('setting', 'me', 'me'))
                }
            )
        })

        it('links an install whose owner account was deleted', async () => {
            await withStubs(
                {
                    users: { me, gone: { id: 'gone', githubId: '77', isDeleted: true } },
                    rows: { '1': { installationId: '1', userId: 'gone' } },
                    installations: [{ id: 1, account: { id: 77, type: 'User' } }],
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res.outcome).toBe('linked')
                    expect(upserts).toHaveLength(1)
                }
            )
        })

        const other = {
            id: 'other',
            githubId: '9',
            isDeleted: false,
            email: 'chetan@example.com',
        }

        it('leaves an install that another live account holds, and names it to its github user', async () => {
            await withStubs(
                {
                    users: { me, other },
                    rows: { '1': { installationId: '1', userId: 'other' } },
                    installations: [{ id: 1, account: { id: 77, type: 'User' } }],
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res).toEqual({
                        outcome: 'in_use',
                        linkedCount: 0,
                        noAuthorityIds: [],
                        inUse: { installationId: '1', holderEmail: 'c***@example.com' },
                    })
                    expect(upserts).toHaveLength(0)
                }
            )
        })

        it('an organisation a teammate connected does not stop the user', async () => {
            await withStubs(
                {
                    users: { me, other },
                    rows: { '1': { installationId: '1', userId: 'other' } },
                    installations: [org(1)],
                    // even an owner of the organisation can install on their own account
                    adminOf: ['acme'],
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    // none: Connect GitHub goes on to the install page
                    expect(res).toEqual({
                        outcome: 'none',
                        linkedCount: 0,
                        noAuthorityIds: [],
                        inUse: null,
                    })
                    expect(upserts).toHaveLength(0)
                }
            )
        })

        const org = (id: number, login = 'acme') => ({
            id,
            account: { id: 5000 + id, login, type: 'Organization' },
            target_type: 'Organization',
        })

        it('S3: a member github lists the install for does not get it', async () => {
            await withStubs(
                {
                    users: { me },
                    rows: {},
                    // an organisation install with 12 repositories; the user reaches one
                    installations: [org(1)],
                    userRepos: { '1': [{ push: true }] },
                    installTotals: { '1': 12 },
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    // nothing linked: Connect GitHub goes on to the install page
                    expect(res).toEqual({
                        outcome: 'none',
                        linkedCount: 0,
                        noAuthorityIds: ['1'],
                        inUse: null,
                    })
                    expect(upserts).toHaveLength(0)
                }
            )
        })

        it("S3: an outside collaborator does not get another user's personal install", async () => {
            await withStubs(
                {
                    users: { me },
                    rows: {},
                    installations: [{ id: 2, account: { id: 4040, login: 'bob', type: 'User' } }],
                    userRepos: { '2': [{ push: true }] },
                    installTotals: { '2': 3 },
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res.noAuthorityIds).toEqual(['2'])
                    expect(upserts).toHaveLength(0)
                }
            )
        })

        it('S3: an owner of the organisation links its install', async () => {
            await withStubs(
                { users: { me }, rows: {}, installations: [org(3)], adminOf: ['acme'] },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res).toEqual({
                        outcome: 'linked',
                        linkedCount: 1,
                        noAuthorityIds: [],
                        inUse: null,
                    })
                    expect(upserts[0]).toMatchObject({ installationId: '3', userId: 'me' })
                }
            )
        })

        it('S3: a member who can push to each repository of the install links it', async () => {
            await withStubs(
                {
                    users: { me },
                    rows: {},
                    installations: [org(4)],
                    userRepos: { '4': [{ push: true }, { push: true }] },
                    installTotals: { '4': 2 },
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res.outcome).toBe('linked')
                    expect(upserts).toHaveLength(1)
                }
            )
            // read access to one of them is not enough
            await withStubs(
                {
                    users: { me },
                    rows: {},
                    installations: [org(4)],
                    userRepos: { '4': [{ push: true }, { push: false }] },
                    installTotals: { '4': 2 },
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res.noAuthorityIds).toEqual(['4'])
                    expect(upserts).toHaveLength(0)
                }
            )
        })

        it('says none when github lists no install, so the install page opens', async () => {
            await withStubs({ users: { me }, rows: {}, installations: [] }, async ({ upserts }) => {
                const res = await githubAppService.linkUserInstallations({
                    userId: 'me',
                    code: 'c',
                })
                expect(res.outcome).toBe('none')
                expect(upserts).toHaveLength(0)
            })
        })

        it('is unverified when github refuses the code or the user is deleted', async () => {
            await withStubs(
                { users: { me }, rows: {}, installations: null },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'bad',
                    })
                    expect(res.outcome).toBe('unverified')
                    expect(upserts).toHaveLength(0)
                }
            )
            await withStubs(
                {
                    users: { me: { ...me, isDeleted: true } },
                    rows: {},
                    installations: [{ id: 1 }],
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res.outcome).toBe('unverified')
                    expect(upserts).toHaveLength(0)
                }
            )
        })
    })
})
