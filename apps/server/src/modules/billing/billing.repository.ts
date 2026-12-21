import { Prisma, prisma } from '@december/database'

import { AppError } from '../../shared/appError'

import type {
    PayReferral,
    TransactionRow,
    ReferralPayout,
    UsageBucketSum,
    UsageDayLookup,
    UsageFilter,
    UsageGroupRow,
    UsageTotals,
} from './billing.types'

/** the where part that the usage sums share */
const usageConditions = (filter: UsageFilter) => {
    const { userId, start, end, billingSource } = filter
    const conditions = [Prisma.sql`"userId" = ${userId}`]
    // createdAt is a timestamp in UTC. the cast keeps the compare free of the session time zone
    if (start) {
        conditions.push(Prisma.sql`"createdAt" >= ${start.toISOString()}::timestamp`)
    }
    if (end) {
        conditions.push(Prisma.sql`"createdAt" <= ${end.toISOString()}::timestamp`)
    }
    if (billingSource) {
        conditions.push(Prisma.sql`"billingSource" = ${billingSource}::"BillingSource"`)
    }
    return Prisma.join(conditions, ' AND ')
}

/**
 * The day (YYYY-MM-DD) of a usage event in the time zone of the list. The day comes from
 * the starts of the days, worked out on the server: a time zone name in the query fails
 * for a name Postgres does not know (Chrome sends Asia/Calcutta).
 */
const usageDaySql = (days: UsageDayLookup) => {
    const thresholds = days.startsAt.map((instant) => instant.toISOString())
    return Prisma.sql`COALESCE(
        (${days.dates}::text[])[width_bucket("createdAt", ${thresholds}::timestamp[])],
        to_char("createdAt" + make_interval(mins => ${days.offsetMinutes}::int), 'YYYY-MM-DD')
    )`
}

export const billingRepository = {
    /** what the balance strip, the sidebar and the CLI read: the payments list has its own route */
    async findUserForOverview(id: string) {
        return prisma.user.findUnique({
            where: { id },
            select: { id: true, createdAt: true, creditBalance: true },
        })
    },

    /**
     * One page of the payments list: wallet transactions that are not pending (an opened
     * checkout that was not paid is pending), and redeem code claims, newest first.
     */
    async listTransactions(data: {
        userId: string
        limit: number
        offset: number
    }): Promise<TransactionRow[]> {
        const { userId, limit, offset } = data
        return prisma.$queryRaw<TransactionRow[]>`
            SELECT * FROM (
                SELECT "id", "createdAt", "amountInCents", "status"::text AS "status",
                       "provider"::text AS "provider", NULL::text AS "code"
                FROM "WalletTransaction"
                WHERE "userId" = ${userId} AND "status" <> 'PENDING'
                UNION ALL
                SELECT c."id", c."redeemedAt" AS "createdAt", r."creditAmount" AS "amountInCents",
                       'SUCCESS' AS "status", 'CODE' AS "provider", r."metadata"->>'code' AS "code"
                FROM "RedeemCodeClaim" c
                JOIN "RedeemCode" r ON r."id" = c."redeemCodeId"
                WHERE c."userId" = ${userId}
            ) AS "rows"
            ORDER BY "createdAt" DESC, "id" DESC
            LIMIT ${limit} OFFSET ${offset}
        `
    },

    /** how many rows the payments list has in all */
    async countTransactions(userId: string): Promise<number> {
        const [transactions, claims] = await Promise.all([
            prisma.walletTransaction.count({ where: { userId, status: { not: 'PENDING' } } }),
            prisma.redeemCodeClaim.count({ where: { userId } }),
        ])
        return transactions + claims
    },

    async createWalletTransaction(data: {
        userId: string
        amountInCents: number
        currency: string
        provider: 'RAZORPAY' | 'COINBASE' | 'GRANT' | 'ADJUSTMENT'
        providerOrderId?: string
        metadata?: any
    }) {
        return prisma.walletTransaction.create({
            data: {
                userId: data.userId,
                amountInCents: data.amountInCents,
                currency: data.currency,
                provider: data.provider,
                providerOrderId: data.providerOrderId,
                metadata: data.metadata || {},
            },
        })
    },

    async findWalletTransactionByOrderId(providerOrderId: string) {
        return prisma.walletTransaction.findFirst({
            where: { providerOrderId },
        })
    },

    /** one wallet transaction with what a receipt says about its user */
    async findWalletTransactionForReceipt(id: string) {
        return prisma.walletTransaction.findUnique({
            where: { id },
            include: {
                user: {
                    select: { name: true, email: true, timezone: true },
                },
            },
        })
    },

    /**
     * A failed payment of an order that is still pending. A row that verify or the webhook
     * marked paid in the meantime stays paid: a late "failed" event must not turn it back,
     * or a second "captured" event would add the credit again.
     */
    async markWalletTransactionFailed(
        id: string,
        data: { providerPaymentId?: string; error: string }
    ) {
        const { providerPaymentId, error } = data
        // the error is added to the metadata: the INR amount of the order stays for a receipt
        // of a later attempt on the same order that goes through
        const count = await prisma.$executeRaw`
            UPDATE "WalletTransaction"
            SET "status" = 'FAILED',
                "providerPaymentId" = ${providerPaymentId ?? null},
                "metadata" = COALESCE("metadata", '{}'::jsonb) || jsonb_build_object('error', ${error}::text),
                "updatedAt" = NOW()
            WHERE "id" = ${id} AND "status" = 'PENDING'
        `
        return count > 0
    },

    async verifyAndUpdateWalletTransaction(
        transactionId: string,
        userId: string,
        amountInCents: number,
        providerPaymentId: string
    ) {
        return prisma.$transaction(async (tx) => {
            const currentTx = await tx.walletTransaction.findUnique({
                where: { id: transactionId },
            })

            if (!currentTx) {
                throw new AppError('transaction order not found', 404)
            }

            if (currentTx.userId !== userId) {
                throw new AppError('unauthorized to verify this transaction', 403)
            }

            // Idempotency: If already credited, return current user state without re-crediting
            if (currentTx.status === 'SUCCESS') {
                const user = await tx.user.findUnique({
                    where: { id: userId },
                })
                return {
                    user: user || { id: userId, creditBalance: 0 },
                    alreadyProcessed: true,
                }
            }

            // Atomically update transaction status to SUCCESS (from PENDING or transient FAILED)
            const updateCount = await tx.walletTransaction.updateMany({
                where: {
                    id: transactionId,
                    status: {
                        in: ['PENDING', 'FAILED'],
                    },
                },
                data: {
                    status: 'SUCCESS',
                    providerPaymentId,
                },
            })

            if (updateCount.count === 0) {
                // If another concurrent request completed it in the millisecond between findUnique and updateMany
                const user = await tx.user.findUnique({
                    where: { id: userId },
                })
                return {
                    user: user || { id: userId, creditBalance: 0 },
                    alreadyProcessed: true,
                }
            }

            const updatedUser = await tx.user.update({
                where: { id: userId },
                data: {
                    creditBalance: {
                        increment: amountInCents,
                    },
                },
            })

            return {
                user: updatedUser,
                alreadyProcessed: false,
            }
        })
    },

    async findManyUsageEvents(where: any, offset: number, limit: number) {
        return prisma.usageEvent.findMany({
            where,
            orderBy: {
                createdAt: 'desc',
            },
            // only what the usage list shows: request ids, chat ids and periods stay on the server
            select: {
                id: true,
                model: true,
                inputTokens: true,
                outputTokens: true,
                totalTokens: true,
                costInCents: true,
                billingSource: true,
                metadata: true,
                periodStart: true,
                periodEnd: true,
                createdAt: true,
                session: {
                    select: {
                        title: true,
                    },
                },
            },
            skip: offset,
            take: limit,
        })
    },

    async countUsageEvents(where: any) {
        return prisma.usageEvent.count({
            where,
        })
    },

    /** cost, tokens and sessions of every matching event. own-key cost is not december spend */
    async sumUsage(filter: UsageFilter): Promise<UsageTotals> {
        const rows = await prisma.$queryRaw<UsageTotals[]>`
            SELECT COALESCE(SUM("costInCents") FILTER (WHERE "billingSource" = 'CREDITS'), 0)::float8 AS "costInCents",
                   COALESCE(SUM("totalTokens"), 0)::float8 AS "totalTokens",
                   COUNT(DISTINCT "sessionId")::int AS "sessions"
            FROM "UsageEvent"
            WHERE ${usageConditions(filter)}
        `
        return rows[0] ?? { costInCents: 0, totalTokens: 0, sessions: 0 }
    },

    /**
     * The usage list with one row for each session (G1-A): the calls stay one row each in
     * the table, and are summed here. A call with no session goes to its terminal session,
     * or to a row for its day (AI search, older terminal calls, deleted sessions). Each row
     * carries its calls split by kind and model. Newest activity first, one page.
     */
    async findUsageGroups(
        filter: UsageFilter,
        days: UsageDayLookup,
        offset: number,
        limit: number
    ): Promise<{ rows: UsageGroupRow[]; total: number }> {
        const rows = await prisma.$queryRaw<Array<UsageGroupRow & { total: number }>>`
            WITH e AS (
                SELECT "sessionId", "createdAt", "model", "billingSource",
                       "inputTokens", "outputTokens", "totalTokens", "costInCents",
                       -- a deleted session keeps its name on its calls (U3)
                       COALESCE(metadata->>'cliSessionTitle', metadata->>'sessionTitle') AS "cliTitle",
                       metadata->>'deletedSessionId' AS "deletedId",
                       metadata->>'type' AS "type",
                       metadata->>'subagentId' AS "subagentId",
                       CASE WHEN metadata->>'calls' ~ '^[0-9]+$'
                            THEN (metadata->>'calls')::int END AS "dailyCalls",
                       COALESCE(
                           metadata->>'kind',
                           metadata->>'type',
                           'agent'
                       ) AS "kind",
                       CASE
                           WHEN "sessionId" IS NOT NULL THEN 'session'
                           WHEN metadata->>'deletedSessionId' IS NOT NULL THEN 'deleted'
                           WHEN metadata->>'cliSessionId' IS NOT NULL THEN 'cli'
                           WHEN metadata->>'type' IS NOT NULL THEN 'daily'
                           WHEN metadata->>'requestedModel' IS NOT NULL THEN 'terminal'
                           ELSE 'other'
                       END AS "source",
                       ${usageDaySql(days)} AS "day",
                       metadata->>'cliSessionId' AS "cliSessionId"
                FROM "UsageEvent"
                WHERE ${usageConditions(filter)}
            ),
            k AS (
                SELECT *,
                       CASE "source"
                           WHEN 'session' THEN 's:' || "sessionId"
                           WHEN 'deleted' THEN 'x:' || "deletedId"
                           WHEN 'cli' THEN 'c:' || "cliSessionId"
                           WHEN 'daily' THEN 'd:' || "type" || ':' || "day"
                           ELSE "source" || ':' || "day"
                       END AS "key"
                FROM e
            ),
            parts AS (
                SELECT "key", "kind", "model", "billingSource",
                       SUM("inputTokens")::float8 AS "inputTokens",
                       SUM("outputTokens")::float8 AS "outputTokens",
                       SUM("totalTokens")::float8 AS "totalTokens",
                       SUM("costInCents")::float8 AS "costInCents",
                       COUNT(*)::int AS "calls",
                       COUNT(DISTINCT "subagentId")::int AS "subagents"
                FROM k
                GROUP BY "key", "kind", "model", "billingSource"
            ),
            groups AS (
                SELECT "key",
                       MAX("sessionId") AS "sessionId",
                       (ARRAY_AGG("cliTitle" ORDER BY "createdAt" DESC) FILTER (WHERE "cliTitle" IS NOT NULL))[1] AS "cliTitle",
                       MAX("type") AS "type",
                       MAX("source") AS "source",
                       MIN("day") AS "day",
                       MAX("createdAt") AS "lastAt",
                       COALESCE(SUM("totalTokens"), 0)::float8 AS "totalTokens",
                       COALESCE(SUM("costInCents") FILTER (WHERE "billingSource" = 'CREDITS'), 0)::float8 AS "costInCents",
                       BOOL_AND("billingSource" = 'OWN_KEY') AS "ownKeyOnly",
                       COUNT(*)::int AS "calls",
                       SUM("dailyCalls")::int AS "dailyCalls"
                FROM k
                GROUP BY "key"
            )
            SELECT g.*,
                   COUNT(*) OVER ()::int AS "total",
                   (
                       SELECT json_agg(json_build_object(
                           'kind', p."kind",
                           'model', p."model",
                           'billingSource', p."billingSource",
                           'inputTokens', p."inputTokens",
                           'outputTokens', p."outputTokens",
                           'totalTokens', p."totalTokens",
                           'costInCents', p."costInCents",
                           'calls', p."calls",
                           'subagents', p."subagents"
                       ) ORDER BY p."costInCents" DESC, p."totalTokens" DESC)
                       FROM parts p
                       WHERE p."key" = g."key"
                   ) AS "parts"
            FROM groups g
            ORDER BY g."lastAt" DESC, g."key"
            OFFSET ${offset}
            LIMIT ${limit}
        `
        const total = rows[0]?.total ?? (offset > 0 ? await this.countUsageGroups(filter, days) : 0)
        return { rows: rows.map(({ total: _total, ...row }) => row), total }
    },

    /** the number of rows of the grouped list, for a page past its end */
    async countUsageGroups(filter: UsageFilter, days: UsageDayLookup): Promise<number> {
        const rows = await prisma.$queryRaw<Array<{ total: number }>>`
            SELECT COUNT(DISTINCT CASE
                       WHEN "sessionId" IS NOT NULL THEN 's:' || "sessionId"
                       WHEN metadata->>'deletedSessionId' IS NOT NULL THEN 'x:' || (metadata->>'deletedSessionId')
                       WHEN metadata->>'cliSessionId' IS NOT NULL THEN 'c:' || (metadata->>'cliSessionId')
                       ELSE COALESCE(metadata->>'type', CASE WHEN metadata->>'requestedModel' IS NOT NULL THEN 'terminal' ELSE 'other' END)
                            || ':' || ${usageDaySql(days)}
                   END)::int AS "total"
            FROM "UsageEvent"
            WHERE ${usageConditions(filter)}
        `
        return rows[0]?.total ?? 0
    },

    /** session titles for the grouped list, by id */
    async findSessionTitles(sessionIds: string[]) {
        if (sessionIds.length === 0) return []
        return prisma.session.findMany({
            where: { id: { in: sessionIds } },
            select: { id: true, title: true },
        })
    },

    /** the events of a csv export, newest first, with no more than `limit` rows */
    async findUsageEventsForExport(where: any, limit: number) {
        return prisma.usageEvent.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            select: {
                model: true,
                inputTokens: true,
                outputTokens: true,
                totalTokens: true,
                costInCents: true,
                billingSource: true,
                createdAt: true,
                metadata: true,
                session: { select: { title: true } },
            },
            take: limit,
        })
    },

    /**
     * Cost and tokens for each bucket of time. `startsAt` has the start of each bucket in
     * time order: bucket 1 starts at the first one, and 0 is before it. A bucket with no
     * events has no row.
     */
    async sumUsageByBucket(filter: UsageFilter, startsAt: Date[]): Promise<UsageBucketSum[]> {
        if (startsAt.length === 0) return []
        const thresholds = startsAt.map((instant) => instant.toISOString())
        return prisma.$queryRaw<UsageBucketSum[]>`
            SELECT width_bucket("createdAt", ${thresholds}::timestamp[])::int AS "bucket",
                   COALESCE(SUM("costInCents") FILTER (WHERE "billingSource" = 'CREDITS'), 0)::float8 AS "costInCents",
                   COALESCE(SUM("totalTokens"), 0)::float8 AS "totalTokens",
                   COALESCE(SUM("totalTokens") FILTER (WHERE "billingSource" = 'OWN_KEY'), 0)::float8 AS "ownKeyTokens"
            FROM "UsageEvent"
            WHERE ${usageConditions(filter)}
            GROUP BY 1
        `
    },

    async findUserContact(id: string) {
        return prisma.user.findUnique({
            where: { id },
            select: { id: true, email: true, name: true },
        })
    },

    async findCreditRequestByEmail(normalizedEmail: string) {
        return prisma.creditRequest.findUnique({ where: { normalizedEmail } })
    },

    async createCreditRequest(data: {
        userId: string
        normalizedEmail: string
        buildPlan: string
        heardFrom: string
        ipAddress?: string
        userAgent?: string
    }) {
        return prisma.creditRequest.create({ data })
    },

    async findUserById(id: string) {
        return prisma.user.findUnique({
            where: { id },
            select: {
                id: true,
                isDeleted: true,
                // the usage days are in the time zone of the user
                timezone: true,
                createdAt: true,
            },
        })
    },

    async findUserByIdForCredits(id: string) {
        return prisma.user.findUnique({
            where: { id },
        })
    },

    async findReferralCode(userId: string) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, referralCode: true },
        })
    },

    /**
     * Saves the code only when the user has none, so two first reads end with one code.
     * A code that another user has fails with P2002.
     */
    async setReferralCodeIfEmpty(userId: string, referralCode: string) {
        return prisma.user.updateMany({
            where: { id: userId, referralCode: null },
            data: { referralCode },
        })
    },

    async findUserByReferralCode(referralCode: string) {
        return prisma.user.findUnique({
            where: { referralCode },
            select: { id: true, email: true, isDeleted: true, deletedAt: true },
        })
    },

    /** how many accounts signed up with the link of this user, and how many of them were paid */
    async countReferrals(inviterId: string) {
        const [invited, credited] = await Promise.all([
            prisma.referral.count({ where: { inviterId } }),
            prisma.referral.count({ where: { inviterId, status: 'CREDITED' } }),
        ])
        return { invited, credited }
    },

    /** inviteeId is unique: a second referral for one account fails with P2002 */
    async createReferral(data: { inviterId: string; inviteeId: string }) {
        return prisma.referral.create({ data })
    },

    /**
     * Pays the referral of an account that paid for credits, one time. Under the cap, the
     * inviter and the new account each get the amount and a wallet transaction, and the
     * referral is CREDITED. At the cap, or when the inviter is deleted, it is SKIPPED and
     * nobody is paid. Returns null when the account has no pending referral.
     */
    async payReferral(data: PayReferral): Promise<ReferralPayout | null> {
        const { inviteeId, amountInCents, maxCredited } = data
        return prisma.$transaction(async (tx) => {
            const referral = await tx.referral.findUnique({ where: { inviteeId } })
            if (!referral || referral.status !== 'PENDING') return null
            const { id: referralId, inviterId } = referral

            // the lock lets one payout at a time read the count of an inviter, so two new
            // accounts that pay together cannot both take the last place under the cap
            const inviters = await tx.$queryRaw<Array<{ isDeleted: boolean }>>`
                SELECT "isDeleted" FROM "User" WHERE "id" = ${inviterId} FOR UPDATE
            `
            const credited = await tx.referral.count({
                where: { inviterId, status: 'CREDITED' },
            })
            const isPaid =
                inviters[0] !== undefined && !inviters[0].isDeleted && credited < maxCredited

            // only a pending referral changes. verify and the webhook of one payment, or two
            // top-ups together, wait here for the first one and then find nothing to claim
            const claimed = await tx.referral.updateMany({
                where: { id: referralId, status: 'PENDING' },
                data: isPaid
                    ? { status: 'CREDITED', creditedAt: new Date() }
                    : { status: 'SKIPPED' },
            })
            if (claimed.count === 0) return null

            if (isPaid) {
                for (const [userId, role] of [
                    [inviterId, 'inviter'],
                    [inviteeId, 'invitee'],
                ] as const) {
                    await tx.user.update({
                        where: { id: userId },
                        data: { creditBalance: { increment: amountInCents } },
                    })
                    await tx.walletTransaction.create({
                        data: {
                            userId,
                            amountInCents,
                            currency: 'USD',
                            provider: 'REFERRAL',
                            status: 'SUCCESS',
                            metadata: { referralId, role },
                        },
                    })
                }
            }

            return { referralId, inviterId, inviteeId, status: isPaid ? 'CREDITED' : 'SKIPPED' }
        })
    },

    // spend limits and the low balance alert (#638 section 1)
    async findLimits(userId: string) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: { lowBalanceAlertCents: true, sessionLimitCents: true, dayLimitCents: true },
        })
    },

    async updateLimits(
        userId: string,
        limits: {
            lowBalanceAlertCents?: number | null
            sessionLimitCents?: number | null
            dayLimitCents?: number | null
        }
    ) {
        return prisma.user.update({
            where: { id: userId },
            data: limits,
            select: { lowBalanceAlertCents: true, sessionLimitCents: true, dayLimitCents: true },
        })
    },
}
