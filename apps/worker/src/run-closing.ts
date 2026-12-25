/**
 * A stopped run that still backs up its work (#670).
 *
 * The chat says "stopped" at once, and the lists must too: the session row says it before the
 * backup commit and push. Everything that keeps its hands off a computer whose agent works
 * reads that status, so the row also says that the run is not over: the lease passes to
 * CLOSING_LEASE_OWNER until the last write of the run. The run mark in redis stays as it is,
 * so no other run starts. When the worker dies, the lease runs out like the mark does.
 */
import { prisma } from '@december/database'
import { RUN_MARK_SECONDS } from '@december/shared'

/** Session.leaseOwner of a stopped run that is not over */
export const CLOSING_LEASE_OWNER = 'closing-run'
const CLOSING_LEASE_MS = RUN_MARK_SECONDS * 1000
const RENEW_MS = 30_000

const leaseEnd = () => new Date(Date.now() + CLOSING_LEASE_MS)

/** the columns that isRunClosing reads */
export const RUN_CLOSING_SELECT = { leaseOwner: true, leaseExpiresAt: true } as const

/** true while a stopped run still works in the computer: it is not idle */
export const isRunClosing = (
    session: { leaseOwner: string | null; leaseExpiresAt: Date | null } | null,
    now: number = Date.now()
): boolean =>
    session?.leaseOwner === CLOSING_LEASE_OWNER &&
    session.leaseExpiresAt !== null &&
    session.leaseExpiresAt.getTime() > now

/** the same rule for a query: the sessions with no closing run */
export const noRunClosingWhere = (now: number) => ({
    // the empty values are written out: NOT alone would leave out the null rows
    OR: [
        { leaseOwner: null },
        { leaseOwner: { not: CLOSING_LEASE_OWNER } },
        { leaseExpiresAt: null },
        { leaseExpiresAt: { lte: new Date(now) } },
    ],
})

export const isSessionRunClosing = async (sessionId: string): Promise<boolean> =>
    isRunClosing(
        await prisma.session.findUnique({ where: { id: sessionId }, select: RUN_CLOSING_SELECT })
    )

/**
 * Saves the end of a stopped run before its backup. Returns the end of the closing: call it
 * before the last write of the run, so no renewal lands after that write.
 */
export const startRunClosing = async (data: {
    sessionId: string
    /** the status the run ends with */
    vmStatus: 'STOPPED' | 'FAILED'
    renewMs?: number
}): Promise<() => Promise<void>> => {
    const { sessionId, vmStatus, renewMs = RENEW_MS } = data
    await prisma.session
        .updateMany({
            where: { id: sessionId },
            data: { vmStatus, leaseOwner: CLOSING_LEASE_OWNER, leaseExpiresAt: leaseEnd() },
        })
        .catch((error: unknown) => {
            // the last write of the run still ends the status, after the backup
            console.warn(`[RUN CLOSING] could not save the stop of ${sessionId}`, error)
        })

    let renewal: Promise<unknown> = Promise.resolve()
    const timer = setInterval(() => {
        renewal = prisma.session
            .updateMany({
                where: { id: sessionId, leaseOwner: CLOSING_LEASE_OWNER },
                data: { leaseExpiresAt: leaseEnd() },
            })
            .catch((error: unknown) => {
                // the next one is in time: a lease lasts three of them
                console.warn(`[RUN CLOSING] could not renew the lease of ${sessionId}`, error)
            })
    }, renewMs)
    ;(timer as { unref?: () => void }).unref?.()

    return async () => {
        clearInterval(timer)
        await renewal
    }
}
