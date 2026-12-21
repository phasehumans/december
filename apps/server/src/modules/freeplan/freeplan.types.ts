/** the free plan of one person at $0 (review SgKC2kAqZKfZZg95nYvCFi) */

export type FreePlanStatus = {
    /** a new session at $0 can still get the free plan (it may still be refused) */
    available: boolean
}

export type GetFreePlanStatus = {
    userId: string
}

export type StartFreePlan = {
    userId: string
    prompt: string
    ipAddress?: string
}

export type LinkFreePlanSession = {
    planId: string
    sessionId: string
}

export type TakeFreeRun = {
    userId: string
    sessionId: string
}

export type ReleaseFreeRun = {
    sessionId: string
}

export type CheckPlanPrompt = {
    prompt: string
}

/** the answer of the "can this become a plan?" check and what it cost */
export type PlanCheck = {
    isTask: boolean
    costInCents: number
}

export type ListFreePlans = {
    limit?: number
}

export type FreePlanPerson = {
    normalizedEmail: string
    userId: string
    githubId: string | null
}

export type CreateFreePlan = FreePlanPerson & {
    ipAddress?: string
    capInCents: number
    spentInCents: number
}

export type PersonOf = {
    userId: string
    email: string
    githubId: string | null
}

export type TakeCheckOfToday = {
    userId: string
}
