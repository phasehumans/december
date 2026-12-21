import { ApiError, apiFetch, apiRequest } from '@/shared/api/client'

/** the balance the sidebar, the home page and Billing show. the payments list has its own route */
export interface BillingOverview {
    creditBalance: number
    createdAt: string
    // the INR for one USD that a Razorpay top-up is charged at
    usdToInrRate?: number
    // the one-time free credits a user can request, in cents
    freeCreditsInCents?: number
    // B1: what a new session on December credits needs before it starts, in cents
    minSessionStartInCents?: number
    // a new session at $0 can still get the free plan (review SgKC2kAqZKfZZg95nYvCFi)
    freePlanAvailable?: boolean
}

/** one row of the payments list on Billing. pending checkouts are not in it */
export interface BillingTransaction {
    id: string
    createdAt: string
    amountInCents: number
    status: 'SUCCESS' | 'FAILED'
    kind: 'payment' | 'grant' | 'adjustment' | 'referral' | 'code'
    // the redeem code, for a code row
    code: string | null
    // a payment that went through has a receipt pdf
    hasReceipt: boolean
}

export interface TransactionsParams {
    limit: number
    offset: number
}

export interface TransactionsResponse {
    items: BillingTransaction[]
    // the count of every row, not of this page
    total: number
    limit: number
    offset: number
}

/** the invite link of the user. both sides get the amount when the new account first pays */
export interface Referral {
    code: string
    link: string
    amountInCents: number
    // the smallest payment of the invited account that pays the credit
    minTopUpInCents: number
    // accounts that signed up with the link, and how many of them were paid
    invited: number
    credited: number
    maxCredited: number
}

/** spend limits and the low balance alert (#638). whole cents, null is off */
export interface SpendLimits {
    lowBalanceAlertCents: number | null
    sessionLimitCents: number | null
    dayLimitCents: number | null
}

export interface FreeCreditRequest {
    status: 'PENDING' | 'APPROVED' | 'REJECTED'
    createdAt: string
    reviewedAt?: string | null
    rejectReason?: string | null
    amountInCents: number
}

export interface FreeCreditRequestInput {
    buildPlan: string
    heardFrom: string
}

export interface CreateRazorpayOrderInput {
    amountInCents: number
    currency?: string
}

export interface CreateRazorpayOrderResponse {
    keyId: string
    orderId: string
    amount: number
    currency: string
    usdToInrRate?: number
}

export interface VerifyRazorpayPaymentInput {
    razorpay_order_id: string
    razorpay_payment_id: string
    razorpay_signature: string
}

export interface VerifyRazorpayPaymentResponse {
    success: boolean
    alreadyProcessed?: boolean
    newBalance?: number
}

export interface UsageEvent {
    id: string
    model: string
    /** the name of the model from the model list the server ships. null: show the id */
    modelLabel?: string | null
    inputTokens: number
    outputTokens: number
    totalTokens: number
    // For own-key runs this is an estimate of the provider cost: December did not charge it
    costInCents: number
    billingSource?: 'CREDITS' | 'OWN_KEY'
    periodStart: string
    periodEnd: string
    metadata: any
    createdAt: string
    session?: { title: string | null } | null
}

export type UsageBillingSource = 'CREDITS' | 'OWN_KEY'

/** one kind of call and model inside a session row: what the open row lists */
export interface UsageGroupPart {
    /** agent, subagent, skill, compaction, search, or a daily kind like search-filters */
    kind: string
    model: string
    modelLabel?: string | null
    billingSource: UsageBillingSource
    /** every input token: plain, cache writes and cache reads */
    inputTokens: number
    outputTokens: number
    totalTokens: number
    costInCents: number
    calls: number
    /** how many subagents made these calls */
    subagents: number
}

/** one row of the usage list grouped by session: a session, or a day of calls with none */
export interface UsageGroup {
    key: string
    sessionId: string | null
    title: string | null
    /** the type of a daily row with no session, such as 'search-filters' */
    type: string | null
    /** 'session', 'deleted', 'cli', 'daily', 'terminal' or 'other' */
    source: string
    day: string
    lastAt: string
    model: string | null
    modelLabel?: string | null
    /** models besides the one with the most cost */
    otherModels: number
    totalTokens: number
    /** the cost on December credits */
    costInCents: number
    /** every call ran on the user's own key */
    ownKeyOnly: boolean
    calls: number
    /** the calls a daily row counts, such as the searches of an AI search day */
    dailyCalls?: number | null
    parts: UsageGroupPart[]
}

/** the sums of every event of the range. own-key cost is not in the cost */
export interface UsageTotals {
    costInCents: number
    totalTokens: number
    sessions: number
}

/** one day (YYYY-MM-DD) of the range. a day with no usage has zeros */
export interface UsageDay {
    date: string
    costInCents: number
    totalTokens: number
    // the part of totalTokens that ran on the user's own keys
    ownKeyTokens: number
}

/** one hour of the day (0 to 23), in time order. only a range of one day has hours */
export interface UsageHour {
    hour: number
    costInCents: number
    totalTokens: number
    ownKeyTokens: number
}

export interface CreditsHistoryParams {
    limit?: number
    offset?: number
    periodStart?: string
    periodEnd?: string
    // no value is all events
    billingSource?: UsageBillingSource
    // the time zone of the days and hours
    timezone?: string
    // 'session': one row for each session in place of one for each model call
    group?: 'session'
}

export interface CreditsHistoryResponse {
    // one page of events (no group)
    events?: UsageEvent[]
    // one page of session rows (group 'session')
    groups?: UsageGroup[]
    total: number
    limit: number
    offset: number
    // the sums of every event of the range
    totals: UsageTotals
    days: UsageDay[]
    hours?: UsageHour[]
}

const getOverview = () => {
    return apiRequest<BillingOverview>('/billing/overview')
}

const createRazorpayOrder = (data: CreateRazorpayOrderInput) => {
    return apiRequest<CreateRazorpayOrderResponse>('/billing/wallet/order/razorpay', {
        method: 'POST',
        body: JSON.stringify(data),
    })
}

const verifyRazorpayPayment = (data: VerifyRazorpayPaymentInput) => {
    return apiRequest<VerifyRazorpayPaymentResponse>('/billing/wallet/verify/razorpay', {
        method: 'POST',
        body: JSON.stringify(data),
    })
}

const getCreditsHistory = (params: CreditsHistoryParams = {}) => {
    const query = new URLSearchParams()
    if (params.limit !== undefined) query.set('limit', params.limit.toString())
    if (params.offset !== undefined) query.set('offset', params.offset.toString())
    if (params.periodStart !== undefined) query.set('periodStart', params.periodStart)
    if (params.periodEnd !== undefined) query.set('periodEnd', params.periodEnd)
    if (params.billingSource !== undefined) query.set('billingSource', params.billingSource)
    if (params.timezone !== undefined) query.set('timezone', params.timezone)
    if (params.group !== undefined) query.set('group', params.group)

    const queryString = query.toString()
    const path = `/billing/credits/history${queryString ? `?${queryString}` : ''}`
    return apiRequest<CreditsHistoryResponse>(path)
}

const listTransactions = (params: TransactionsParams) =>
    apiRequest<TransactionsResponse>(
        `/billing/transactions?limit=${params.limit}&offset=${params.offset}`
    )

/** a file the server sends (a receipt, a csv). a fetch, not a link, so the sign-in goes with it */
const fetchFile = async (path: string) => {
    const res = await apiFetch(path)

    if (!res.ok) {
        let payload: { message?: string } | null
        try {
            payload = await res.json()
        } catch {
            // Intentionally swallowed: an error with no json body still gets a message
            payload = null
        }
        throw new ApiError(
            payload?.message || `Request failed with status ${res.status}`,
            res.status
        )
    }

    return {
        blob: await res.blob(),
        // a browser on another origin cannot read this header: then the caller names the file
        fileName:
            res.headers.get('Content-Disposition')?.match(/filename="?([^";]+)"?/)?.[1] ?? null,
    }
}

/** the receipt pdf of one payment */
const downloadReceipt = (transactionId: string) =>
    fetchFile(`/billing/transactions/${encodeURIComponent(transactionId)}/receipt`)

/** every usage event of the range as csv (the newest 10,000) */
const exportUsage = (params: Pick<CreditsHistoryParams, 'periodStart' | 'periodEnd'>) => {
    const query = new URLSearchParams()
    if (params.periodStart) query.set('periodStart', params.periodStart)
    if (params.periodEnd) query.set('periodEnd', params.periodEnd)
    const queryString = query.toString()
    return fetchFile(`/billing/credits/export${queryString ? `?${queryString}` : ''}`)
}

const getReferral = () => {
    return apiRequest<Referral>('/billing/referral')
}

const getFreeCreditRequest = () => {
    return apiRequest<FreeCreditRequest | null>('/billing/credit-request')
}

const requestFreeCredits = (data: FreeCreditRequestInput) => {
    return apiRequest<FreeCreditRequest>('/billing/credit-request', {
        method: 'POST',
        body: JSON.stringify(data),
    })
}

const getLimits = () => apiRequest<SpendLimits>('/billing/limits')

/** only the amounts that are sent change. null turns one off */
const updateLimits = (data: Partial<SpendLimits>) =>
    apiRequest<SpendLimits>('/billing/limits', {
        method: 'PATCH',
        body: JSON.stringify(data),
    })

export const billingAPI = {
    getLimits,
    updateLimits,
    getReferral,
    getFreeCreditRequest,
    requestFreeCredits,
    getOverview,
    createRazorpayOrder,
    verifyRazorpayPayment,
    getCreditsHistory,
    listTransactions,
    downloadReceipt,
    exportUsage,
}
