import crypto from 'crypto'

import { env } from '../../env'

export function formatVmStatus(status: string): string {
    return status.toLowerCase()
}

/**
 * the runtime callback has no user token, so the shared secret is its only check.
 * with no RUNTIME_SHARED_SECRET set, no call passes
 */
export function isRuntimeSecretValid(received: string | undefined): boolean {
    const expected = env.RUNTIME_SHARED_SECRET
    if (!expected || !received) return false

    const a = Buffer.from(expected, 'utf8')
    const b = Buffer.from(received, 'utf8')
    if (a.length !== b.length) return false

    return crypto.timingSafeEqual(a, b)
}
