import { SESSION_DELETE_DAYS } from '@december/shared/run-contract'

const DAY_MS = 24 * 60 * 60 * 1000

type ArchivedSession = {
    archivedAt?: string | null
    prState?: string | null
}

/**
 * The tooltip of the archive mark on a row. The daily sweep deletes an archived session
 * SESSION_DELETE_DAYS after the archive, but keeps one whose pull request is still open
 */
export const archivedTooltip = (session: ArchivedSession, now = Date.now()): string => {
    if (session.prState === 'open' || session.prState === 'draft') {
        return 'Archived, kept while its pull request is open'
    }
    if (!session.archivedAt) return 'This session is archived'
    const archivedAt = new Date(session.archivedAt).getTime()
    if (Number.isNaN(archivedAt)) return 'This session is archived'
    const left = Math.ceil((archivedAt + SESSION_DELETE_DAYS * DAY_MS - now) / DAY_MS)
    if (left <= 1) return 'Archived, deleted within a day'
    return `Archived, deleted in ${left} days`
}
