/**
 * The sign-ins of the user's plugins in a cloud run (#671). The server saves them after the
 * browser sign-in; here a run reads one, renews it before it ends and sends its token to the
 * server it is for. The tokens stay in the worker: they never go into the sandbox, the logs
 * or the model.
 */
import { prisma } from '@december/database'
import { decryptText, encryptText } from '@december/shared/crypto'
import { createSignedInFetch } from '@december/tools'

import { resolveSecretsEncKey } from './llm-source'

import type { McpFetch, McpServerConfig, McpSignIn, McpSignInStore } from '@december/tools'

/** longer than the 15 seconds a renewal can take, so a live holder never loses the row */
const RENEW_LEASE_MS = 30_000
const RENEW_WAIT_MS = 45_000
const RENEW_STEP_MS = 250

const encKey = () => {
    const keyHex = resolveSecretsEncKey()
    if (!keyHex) throw new Error('SECRETS_ENC_KEY is not set')
    return keyHex
}

/**
 * One saved sign-in. Two runs of a user can renew it at the same time, and a refresh token
 * works once, so the one that sets `renewingUntil` renews and the other one waits for it.
 * Every write names the row by id: a user who signs in again gets a new row, and a run that
 * still holds the old one does not write over it.
 */
export const savedMcpSignInStore = (data: {
    userId: string
    serverUrl: string
}): McpSignInStore => {
    const { userId, serverUrl } = data
    let id: string | null = null

    return {
        read: async () => {
            const row = await prisma.userMcpSignIn.findUnique({
                where: { userId_serverUrl: { userId, serverUrl } },
                select: { id: true, encryptedSignIn: true, endedAt: true },
            })
            id = row?.id ?? null
            if (!row || row.endedAt) return null
            return JSON.parse(
                decryptText({ encryptedText: row.encryptedSignIn, keyHex: encKey() })
            ) as McpSignIn
        },
        lock: async (fn) => {
            const held = id
            if (!held) return fn()
            const until = Date.now() + RENEW_WAIT_MS
            for (;;) {
                const now = Date.now()
                const { count } = await prisma.userMcpSignIn.updateMany({
                    where: {
                        id: held,
                        OR: [{ renewingUntil: null }, { renewingUntil: { lt: new Date(now) } }],
                    },
                    data: { renewingUntil: new Date(now + RENEW_LEASE_MS) },
                })
                if (count === 1) break
                // the row is gone: the user signed out, or signed in again
                const isThere = await prisma.userMcpSignIn.count({ where: { id: held } })
                if (!isThere) return fn()
                if (now > until) throw new Error('the sign-in is busy')
                await new Promise((resolve) => setTimeout(resolve, RENEW_STEP_MS))
            }
            try {
                return await fn()
            } finally {
                await prisma.userMcpSignIn.updateMany({
                    where: { id: held },
                    data: { renewingUntil: null },
                })
            }
        },
        save: async (signIn) => {
            if (!id) return
            await prisma.userMcpSignIn.updateMany({
                where: { id },
                data: {
                    encryptedSignIn: encryptText({
                        text: JSON.stringify(signIn),
                        keyHex: encKey(),
                    }),
                },
            })
        },
        end: async () => {
            if (!id) return
            await prisma.userMcpSignIn.updateMany({ where: { id }, data: { endedAt: new Date() } })
        },
    }
}

/** the fetch of a run for the servers its user signs in to, on top of the guarded fetch */
export const signedInFetchOf =
    (data: { userId: string; fetch: McpFetch }) =>
    (config: McpServerConfig): McpFetch | undefined => {
        const { userId, fetch } = data
        const serverUrl = 'url' in config ? config.url : undefined
        if (!serverUrl) return undefined
        return createSignedInFetch({
            serverUrl,
            store: savedMcpSignInStore({ userId, serverUrl }),
            fetch,
        })
    }
