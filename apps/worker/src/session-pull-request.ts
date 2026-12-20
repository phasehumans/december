/**
 * The SessionPullRequest row of a pull request the worker opened or read. The pr* fields of
 * Session keep the newest pull request; this row keeps each one, so the pull request tab
 * lists them all after a later run opens a new one.
 */
import { prisma } from '@december/database'
import { toPullRequestRowFields } from '@december/shared/git'

import type { GitProviderName, SessionPullRequestFields } from '@december/shared/git'

export const saveSessionPullRequestRow = async (data: {
    sessionId: string
    gitProvider: GitProviderName
    /** the pr* fields just saved on the session; prNumber is the row's key */
    fields: SessionPullRequestFields & { prNumber: number }
    baseRef?: string | null
    changedFiles?: number | null
}): Promise<void> => {
    const { sessionId, gitProvider, fields, baseRef, changedFiles } = data
    const row = {
        ...toPullRequestRowFields(fields),
        ...(baseRef ? { baseRef } : {}),
        ...(typeof changedFiles === 'number' ? { changedFiles } : {}),
    }
    try {
        await prisma.sessionPullRequest.upsert({
            where: { sessionId_number: { sessionId, number: fields.prNumber } },
            create: { sessionId, gitProvider, number: fields.prNumber, ...row },
            update: row,
        })
    } catch (error) {
        // the session row still has the pull request; the list shows it from there
        console.error('[WORKER] could not save the pull request row of the session', error)
    }
}
