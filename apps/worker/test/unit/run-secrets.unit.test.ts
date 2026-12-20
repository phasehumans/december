import { encryptText } from '@december/shared/crypto'
import { describe, expect, it } from 'bun:test'

import { resolveSecretsEncKey } from '../../src/llm-source'
import { loadRunSecrets } from '../../src/run-secrets'

import type { RunSecretsStore } from '../../src/run-secrets'

const keyHex = resolveSecretsEncKey() as string
const sealed = (text: string) => encryptText({ text, keyHex })

/** rows as the database gives them; `asked` lists the repositories read */
const fakeStore = (
    rows: Array<{ name: string; repoFullName: string | null; value: string }>,
    sessionRepo: { owner: string; name: string } | null = null
) => {
    const asked: string[] = []
    const store: RunSecretsStore = {
        findSessionRepo: async () =>
            sessionRepo
                ? {
                      githubRepoOwner: sessionRepo.owner,
                      githubRepoName: sessionRepo.name,
                      repoUrl: null,
                      githubRepoUrl: null,
                  }
                : null,
        findSecrets: async (_userId, repo) => {
            asked.push(repo)
            return rows.filter((row) => !row.repoFullName || row.repoFullName === repo)
        },
    }
    return { store, asked }
}

describe('loadRunSecrets (K1-A: no secret values in redis)', () => {
    it('reads and opens the secrets of the session repository', async () => {
        const { store, asked } = fakeStore(
            [
                { name: 'API_TOKEN', repoFullName: '', value: sealed('all') },
                { name: 'API_TOKEN', repoFullName: 'acme/web', value: sealed('repo') },
                { name: 'OTHER', repoFullName: 'acme/api', value: sealed('no') },
                { name: 'NPM_TOKEN', repoFullName: '', value: sealed('npm') },
            ],
            { owner: 'Acme', name: 'Web' }
        )
        const secrets = await loadRunSecrets({ userId: 'u1', sessionId: 's1' }, store)
        expect(asked).toEqual(['acme/web'])
        // the row of the repository wins over the "all repositories" row
        expect(secrets).toEqual([
            { key: 'API_TOKEN', value: 'repo' },
            { key: 'NPM_TOKEN', value: 'npm' },
        ])
    })

    it('a run with no secrets (a fork pull request) reads nothing', async () => {
        const { store, asked } = fakeStore([
            { name: 'API_TOKEN', repoFullName: '', value: sealed('all') },
        ])
        const secrets = await loadRunSecrets(
            { userId: 'u1', sessionId: 's1', secretScope: { none: true } },
            store
        )
        expect(secrets).toEqual([])
        expect(asked).toEqual([])
    })

    it('the repository of the job wins over the session', async () => {
        const { store, asked } = fakeStore([], { owner: 'acme', name: 'web' })
        await loadRunSecrets(
            { userId: 'u1', sessionId: 's1', secretScope: { repoFullName: 'Acme/API' } },
            store
        )
        expect(asked).toEqual(['acme/api'])
    })

    it('a job queued before the change keeps the values it holds', async () => {
        const { store, asked } = fakeStore([])
        const secrets = await loadRunSecrets(
            { userId: 'u1', sessionId: 's1', secrets: [{ key: 'OLD', value: 'v' }] },
            store
        )
        expect(secrets).toEqual([{ key: 'OLD', value: 'v' }])
        expect(asked).toEqual([])
    })

    it('leaves out system names and rows that do not open', async () => {
        const { store } = fakeStore([
            { name: 'PATH', repoFullName: '', value: sealed('/evil') },
            { name: 'BROKEN', repoFullName: '', value: 'not-sealed' },
            { name: 'GOOD', repoFullName: '', value: sealed('ok') },
        ])
        const secrets = await loadRunSecrets({ userId: 'u1' }, store)
        expect(secrets).toEqual([{ key: 'GOOD', value: 'ok' }])
    })

    it('a database error gives no secrets, and the run still starts', async () => {
        const store: RunSecretsStore = {
            findSessionRepo: async () => {
                throw new Error('db down')
            },
            findSecrets: async () => [],
        }
        expect(await loadRunSecrets({ userId: 'u1', sessionId: 's1' }, store)).toEqual([])
    })

    it('no user, no secrets', async () => {
        const { store, asked } = fakeStore([])
        expect(await loadRunSecrets({ sessionId: 's1' }, store)).toEqual([])
        expect(asked).toEqual([])
    })
})
