import { prisma } from '@december/database'

import type { CreateFreePlan, FreePlanPerson } from './freeplan.types'

async function findUserForFreePlan(userId: string) {
    return prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true, githubId: true, creditBalance: true },
    })
}

/** the free plan of this person: by email, by account, or by GitHub account (G13) */
async function findPlanOfPerson(data: FreePlanPerson) {
    const { normalizedEmail, userId, githubId } = data
    return prisma.freePlan.findFirst({
        where: {
            OR: [{ normalizedEmail }, { userId }, ...(githubId ? [{ githubId }] : [])],
        },
        select: { id: true },
    })
}

async function countPlansFromIp(ipAddress: string, since: Date) {
    return prisma.freePlan.count({ where: { ipAddress, createdAt: { gte: since } } })
}

/**
 * What the free plans of a day can cost: what ended ones spent, and the full cap of the
 * ones that can still spend (G9)
 */
async function committedSince(since: Date) {
    const [ended, open] = await Promise.all([
        prisma.freePlan.aggregate({
            where: { createdAt: { gte: since }, state: { in: ['DONE', 'FAILED'] } },
            _sum: { spentInCents: true },
        }),
        prisma.freePlan.aggregate({
            where: { createdAt: { gte: since }, state: { in: ['CLAIMED', 'RUNNING'] } },
            _sum: { capInCents: true },
        }),
    ])
    return (ended._sum.spentInCents ?? 0) + (open._sum.capInCents ?? 0)
}

async function createPlan(data: CreateFreePlan) {
    return prisma.freePlan.create({
        data: {
            normalizedEmail: data.normalizedEmail,
            userId: data.userId,
            githubId: data.githubId,
            ipAddress: data.ipAddress ?? null,
            capInCents: data.capInCents,
            spentInCents: data.spentInCents,
        },
        select: { id: true },
    })
}

async function linkSession(planId: string, sessionId: string) {
    return prisma.freePlan.update({ where: { id: planId }, data: { sessionId } })
}

/** the claimed plan of this session starts its run; 1 when this call took it (G3, G8) */
async function takeRun(sessionId: string, userId: string) {
    const result = await prisma.freePlan.updateMany({
        where: { sessionId, userId, state: 'CLAIMED' },
        data: { state: 'RUNNING', startedAt: new Date() },
    })
    return result.count
}

/** a run that was taken but never queued gives the claim back */
async function releaseRun(sessionId: string) {
    return prisma.freePlan.updateMany({
        where: { sessionId, state: 'RUNNING' },
        data: { state: 'CLAIMED', startedAt: null },
    })
}

async function countAnswers(sessionId: string) {
    return prisma.message.count({ where: { sessionId, role: 'ASSISTANT' } })
}

/** the newest free plans, for the admin panel (G14) */
async function listPlans(limit: number) {
    return prisma.freePlan.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
            id: true,
            normalizedEmail: true,
            userId: true,
            sessionId: true,
            state: true,
            capInCents: true,
            spentInCents: true,
            createdAt: true,
            endedAt: true,
            user: { select: { email: true } },
        },
    })
}

async function spentSince(since: Date) {
    const result = await prisma.freePlan.aggregate({
        where: { createdAt: { gte: since } },
        _sum: { spentInCents: true },
        _count: { _all: true },
    })
    return { spentInCents: result._sum.spentInCents ?? 0, count: result._count._all }
}

export const freeplanRepository = {
    findUserForFreePlan,
    findPlanOfPerson,
    countPlansFromIp,
    committedSince,
    createPlan,
    linkSession,
    takeRun,
    releaseRun,
    countAnswers,
    listPlans,
    spentSince,
}
