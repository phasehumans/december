// the secrets of a run (K1-A). a job in redis carries no secret values: the worker reads the
// user's secrets from the database and opens them here, when the run or the computer starts

import { prisma } from '@december/database'
import { decryptText } from '@december/shared/crypto'
import {
    pickSecretsForRepository,
    toSessionRepoFullName,
    toStoredRepo,
    type JobSecretScope,
} from '@december/shared/secret-scope'
import { isSandboxSecretName } from '@december/shared/secrets'

import { resolveSecretsEncKey } from './llm-source'

export type RunSecrets = Array<{ key: string; value: string }>

type SecretRow = { name: string; repoFullName: string | null; value: string }

/** the database reads, so a test can give its own rows */
export type RunSecretsStore = {
    findSessionRepo: (
        userId: string,
        sessionId: string
    ) => Promise<Parameters<typeof toSessionRepoFullName>[0]>
    findSecrets: (userId: string, repo: string) => Promise<SecretRow[]>
}

const prismaStore: RunSecretsStore = {
    findSessionRepo: (userId, sessionId) =>
        prisma.session.findFirst({
            where: { id: sessionId, userId },
            select: {
                githubRepoOwner: true,
                githubRepoName: true,
                repoUrl: true,
                githubRepoUrl: true,
            },
        }),
    findSecrets: (userId, repo) =>
        prisma.secret.findMany({
            where: { userId, repoFullName: { in: repo ? ['', repo] : [''] } },
            select: { name: true, repoFullName: true, value: true },
            orderBy: [{ name: 'asc' }, { repoFullName: 'asc' }],
        }),
}

const readScope = (value: unknown): JobSecretScope => {
    if (!value || typeof value !== 'object') return {}
    if ((value as { none?: unknown }).none === true) return { none: true }
    const repoFullName = (value as { repoFullName?: unknown }).repoFullName
    return typeof repoFullName === 'string' ? { repoFullName } : {}
}

const isSecretList = (value: unknown): value is RunSecrets =>
    Array.isArray(value) &&
    value.every(
        (item) =>
            item &&
            typeof item === 'object' &&
            typeof (item as { key?: unknown }).key === 'string' &&
            typeof (item as { value?: unknown }).value === 'string'
    )

/**
 * The secrets for the sandbox of a job: the "all repositories" secrets plus the ones of the
 * session's repository, opened with SECRETS_ENC_KEY. A job queued before K1-A still holds
 * its values, and they are used as they are. A row that does not open is left out, and a
 * database error gives no secrets: the run still starts (a woken sandbox keeps the secrets
 * file of its last run).
 */
export const loadRunSecrets = async (
    data: {
        userId?: unknown
        sessionId?: unknown
        secretScope?: unknown
        secrets?: unknown
    },
    store: RunSecretsStore = prismaStore
): Promise<RunSecrets> => {
    const { userId, sessionId, secretScope, secrets } = data
    if (isSecretList(secrets)) return secrets
    const scope = readScope(secretScope)
    if ('none' in scope) return []
    if (typeof userId !== 'string' || !userId) return []

    try {
        const repo = toStoredRepo(
            scope.repoFullName ||
                (typeof sessionId === 'string' && sessionId
                    ? toSessionRepoFullName(await store.findSessionRepo(userId, sessionId))
                    : null)
        )
        const rows = await store.findSecrets(userId, repo)
        const picked = pickSecretsForRepository(rows, repo).filter((row) =>
            isSandboxSecretName(row.name)
        )
        if (picked.length === 0) return []

        const keyHex = resolveSecretsEncKey()
        if (!keyHex) {
            console.warn('[Secrets] SECRETS_ENC_KEY is not set: the run gets no secrets')
            return []
        }
        const opened: RunSecrets = []
        for (const row of picked) {
            try {
                opened.push({
                    key: row.name,
                    value: decryptText({ encryptedText: row.value, keyHex }),
                })
            } catch {
                // Intentionally swallowed: one damaged row is left out, and only its name is logged
                console.warn(`[Secrets] could not open the secret ${row.name}; it is left out`)
            }
        }
        return opened
    } catch (error) {
        console.warn('[Secrets] could not read the secrets of a run:', error)
        return []
    }
}
