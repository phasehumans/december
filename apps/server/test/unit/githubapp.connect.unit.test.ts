import { describe, it, expect } from 'bun:test'

import { env } from '../../src/env'
import { githubAppRepository } from '../../src/modules/githubapp/githubapp.repository'
import { githubAppService } from '../../src/modules/githubapp/githubapp.service'
import {
    isConnectState,
    readConnectState,
    signConnectState,
    toConnectCallbackUrl,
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
            globalThis.fetch = (async (input: any) => {
                const url = String(input)
                if (url.includes('login/oauth/access_token')) {
                    return Response.json(stubs.installations ? { access_token: 't' } : {})
                }
                if (url.endsWith('/user')) {
                    return Response.json({ id: stubs.githubId ?? 77 })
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
                            account: { login: 'chetan', type: 'User' },
                            target_type: 'User',
                        },
                    ],
                },
                async ({ upserts, savedIds, cleared }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res).toEqual({ outcome: 'linked', linkedCount: 1 })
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
                    installations: [{ id: 1 }],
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

        it('leaves an install that another live account holds', async () => {
            await withStubs(
                {
                    users: { me, other: { id: 'other', githubId: '9', isDeleted: false } },
                    rows: { '1': { installationId: '1', userId: 'other' } },
                    installations: [{ id: 1 }],
                },
                async ({ upserts }) => {
                    const res = await githubAppService.linkUserInstallations({
                        userId: 'me',
                        code: 'c',
                    })
                    expect(res).toEqual({ outcome: 'in_use', linkedCount: 0 })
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
