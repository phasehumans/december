import { readUsageTokens, WALLET_HELPER_MODEL } from '@december/shared'

import { env } from '../../env'
import { claimOnce } from '../../shared/claim-once'
import { normalizeEmail } from '../billing/billing.utils'
import { cliDispatcher } from '../cli/cli.dispatcher'
import { usageService } from '../usage/usage.service'

import { freeplanRepository } from './freeplan.repository'
import {
    isDisposableEmail,
    parsePlanCheck,
    PLAN_CHECK_MAX_CHARS,
    PLAN_CHECK_SYSTEM_PROMPT,
    PLAN_CHECKS_PER_DAY,
    startOfUtcDay,
    utcDayKey,
} from './freeplan.utils'

import type {
    CheckPlanPrompt,
    FreePlanStatus,
    GetFreePlanStatus,
    LinkFreePlanSession,
    ListFreePlans,
    PlanCheck,
    ReleaseFreeRun,
    PersonOf,
    StartFreePlan,
    TakeCheckOfToday,
    TakeFreeRun,
} from './freeplan.types'

const PLAN_CHECK_TIMEOUT_MS = 15_000

/** the person a free plan is counted under: email with no +tag, account, GitHub account */
const personOf = (data: PersonOf) => {
    const { userId, email, githubId } = data
    return { normalizedEmail: normalizeEmail(email), userId, githubId }
}

/**
 * Whether a new session at $0 can still get the free plan. Only the things the web needs
 * to send in place of the card: a send can still be refused (IP limit, daily budget, a
 * prompt that is not a task), and then the card shows.
 */
const getFreePlanStatus = async (data: GetFreePlanStatus): Promise<FreePlanStatus> => {
    const { userId } = data
    if (!env.FREE_PLAN_ENABLED) return { available: false }
    const user = await freeplanRepository.findUserForFreePlan(userId)
    if (!user || !user.emailVerified || isDisposableEmail(user.email)) return { available: false }
    const plan = await freeplanRepository.findPlanOfPerson(personOf({ userId, ...user }))
    return { available: !plan }
}

/**
 * "Can this prompt become a plan?" (P1-A, G11): one small Claude Haiku call that answers
 * yes or no. A failed call is a no, so the normal card shows and the free plan is kept.
 */
const checkPlanPrompt = async (data: CheckPlanPrompt): Promise<PlanCheck> => {
    const { prompt } = data
    let text = ''
    let tokens = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 }
    try {
        const { provider, model } = cliDispatcher.resolveServerProvider(WALLET_HELPER_MODEL)
        const stream = provider.stream(
            [{ role: 'user', content: prompt.slice(0, PLAN_CHECK_MAX_CHARS) }],
            undefined,
            PLAN_CHECK_SYSTEM_PROMPT,
            { model, thinkingLevel: 'off', max_tokens: 20 },
            AbortSignal.timeout(PLAN_CHECK_TIMEOUT_MS)
        )
        for await (const chunk of stream) {
            if (chunk.type === 'text') text += chunk.text
            else if (chunk.type === 'usage') {
                const read = readUsageTokens(chunk)
                tokens = {
                    inputTokens: read.inputTokens,
                    outputTokens: read.outputTokens,
                    cacheWriteTokens: read.cacheWriteTokens,
                    cacheReadTokens: read.cacheReadTokens,
                }
            }
        }
    } catch (error) {
        console.warn('[FreePlan] the plan check failed, answered as no', error)
        return { isTask: false, costInCents: 0 }
    }
    const costInCents = usageService.calculateGenerationCost({
        modelName: WALLET_HELPER_MODEL,
        ...tokens,
    })
    return { isTask: parsePlanCheck(text), costInCents }
}

/** one of the user's checks of today, or false when the day's checks are used (G11) */
const takeCheckOfToday = async (data: TakeCheckOfToday): Promise<boolean> => {
    const { userId } = data
    const day = utcDayKey()
    for (let n = 1; n <= PLAN_CHECKS_PER_DAY; n += 1) {
        if (await claimOnce(`freeplan:check:${userId}:${day}:${n}`, 26 * 60 * 60)) return true
    }
    return false
}

/**
 * The free plan for a new session at $0 (G2): the server alone decides. Returns the id
 * of the new claim, or null when this send gets the normal out of credits card. The caller
 * has already found the balance under the start minimum.
 */
const startFreePlan = async (data: StartFreePlan): Promise<string | null> => {
    const { userId, prompt, ipAddress } = data
    if (!env.FREE_PLAN_ENABLED) return null

    const user = await freeplanRepository.findUserForFreePlan(userId)
    if (!user || !user.emailVerified || isDisposableEmail(user.email)) return null
    // the wallet can pay: a normal run, never a free one
    if (user.creditBalance >= env.MIN_SESSION_START_BALANCE_IN_CENTS) return null

    const person = personOf({ userId, ...user })
    if (await freeplanRepository.findPlanOfPerson(person)) return null

    const today = startOfUtcDay()
    if (
        ipAddress &&
        (await freeplanRepository.countPlansFromIp(ipAddress, today)) >=
            env.FREE_PLAN_PER_IP_PER_DAY
    ) {
        return null
    }
    const committed = await freeplanRepository.committedSince(today)
    if (committed + env.FREE_PLAN_CAP_IN_CENTS > env.FREE_PLAN_DAILY_BUDGET_IN_CENTS) return null

    if (!(await takeCheckOfToday({ userId }))) return null
    const check = await checkPlanPrompt({ prompt })
    if (!check.isTask) return null

    try {
        const plan = await freeplanRepository.createPlan({
            ...person,
            ipAddress,
            capInCents: env.FREE_PLAN_CAP_IN_CENTS,
            // the check is paid from the same $1 (G11)
            spentInCents: check.costInCents,
        })
        return plan.id
    } catch (error) {
        // a second tab claimed it at the same time: the unique email lets one in (G3)
        if ((error as { code?: string } | null)?.code === 'P2002') return null
        throw error
    }
}

const linkFreePlanSession = async (data: LinkFreePlanSession) => {
    const { planId, sessionId } = data
    await freeplanRepository.linkSession(planId, sessionId)
}

/**
 * The first message of a free-plan session starts the free run, once (G8). A session that
 * already has an answer (a paid run came first) never turns free later.
 */
const takeFreeRun = async (data: TakeFreeRun): Promise<boolean> => {
    const { userId, sessionId } = data
    if (!env.FREE_PLAN_ENABLED) return false
    if ((await freeplanRepository.countAnswers(sessionId)) > 0) return false
    return (await freeplanRepository.takeRun(sessionId, userId)) === 1
}

/** the run was taken but not queued: the claim goes back */
const releaseFreeRun = async (data: ReleaseFreeRun) => {
    const { sessionId } = data
    await freeplanRepository.releaseRun(sessionId)
}

/** the admin list (G14): the newest free plans and what today's cost */
const listFreePlans = async (data: ListFreePlans) => {
    const { limit = 100 } = data
    const [plans, today] = await Promise.all([
        freeplanRepository.listPlans(Math.min(Math.max(limit, 1), 500)),
        freeplanRepository.spentSince(startOfUtcDay()),
    ])
    return {
        enabled: env.FREE_PLAN_ENABLED,
        capInCents: env.FREE_PLAN_CAP_IN_CENTS,
        dailyBudgetInCents: env.FREE_PLAN_DAILY_BUDGET_IN_CENTS,
        today,
        plans: plans.map((plan) => ({
            id: plan.id,
            email: plan.user?.email ?? plan.normalizedEmail,
            userId: plan.userId,
            sessionId: plan.sessionId,
            state: plan.state,
            capInCents: plan.capInCents,
            spentInCents: Math.round(plan.spentInCents * 100) / 100,
            createdAt: plan.createdAt,
            endedAt: plan.endedAt,
        })),
    }
}

export const freeplanService = {
    getFreePlanStatus,
    checkPlanPrompt,
    startFreePlan,
    linkFreePlanSession,
    takeFreeRun,
    releaseFreeRun,
    listFreePlans,
}
