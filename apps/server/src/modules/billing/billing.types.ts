export type GetOverview = {
    userId: string
}

export type CreateRazorpayOrder = {
    userId: string
    amountInCents: number
    currency?: string
}

export type VerifyRazorpayPayment = {
    userId: string
    razorpay_order_id: string
    razorpay_payment_id: string
    razorpay_signature: string
}

export type UsageBillingSource = 'CREDITS' | 'OWN_KEY'

export type CreditsHistory = {
    userId: string
    limit: number
    offset: number
    periodStart?: string
    periodEnd?: string
    billingSource?: UsageBillingSource
    // the time zone of the days and hours. no value is the time zone saved for the user
    timezone?: string
    /** 'session': the list has one row for each session, not one for each model call */
    group?: 'session'
}

/** one page of the usage list grouped by session */
export type FindSessionRows = {
    filter: UsageFilter
    /** the days that rows with no session are grouped by */
    days: UsageDayLookup
    offset: number
    limit: number
}

/** one kind of call and model inside a usage row: what the open row lists (G3-A) */
export type UsageGroupPart = {
    /** agent, subagent, skill, compaction, search, or the type of a daily row */
    kind: string
    model: string
    billingSource: UsageBillingSource
    /** every input token: plain, cache writes and cache reads */
    inputTokens: number
    outputTokens: number
    totalTokens: number
    costInCents: number
    calls: number
    /** how many subagents made these calls (Q3-a) */
    subagents: number
}

/**
 * One row of the usage list grouped by session: a cloud session, a terminal session, or a
 * day of calls with no session (AI search, older terminal calls, deleted sessions).
 */
export type UsageGroupRow = {
    key: string
    sessionId: string | null
    /** the title the terminal sent, for a terminal session */
    cliTitle: string | null
    /** the type of a daily row with no session, such as 'search-filters' */
    type: string | null
    /** 'session', 'cli', 'daily', 'terminal' (calls from before terminal sessions) or 'other' */
    source: string
    /** the day of the first call in the range, YYYY-MM-DD in the list's time zone */
    day: string
    lastAt: Date
    totalTokens: number
    /** the cost on December credits. own-key calls are not in it */
    costInCents: number
    /** every call was on the user's own key */
    ownKeyOnly: boolean
    calls: number
    /** the calls a daily row counts, such as the searches of an AI search day */
    dailyCalls: number | null
    parts: UsageGroupPart[]
}

/** the usage events that a sum reads */
export type UsageFilter = {
    userId: string
    start?: Date
    end?: Date
    billingSource?: UsageBillingSource
}

export type UsageTotals = {
    costInCents: number
    totalTokens: number
    sessions: number
}

/** the range that the usage chart shows, in the time zone of its bars */
export type UsageRange = {
    start: Date
    end: Date
    timezone: string
}

/** a day (YYYY-MM-DD) in a time zone and the instant it starts */
export type UsageDayBucket = {
    date: string
    startsAt: Date
}

/**
 * How the database finds the day of a usage event. It gets instants and dates, and no
 * time zone name: Postgres does not know every name a browser sends (Asia/Calcutta).
 */
export type UsageDayLookup = {
    /** the instant each day starts, in time order */
    startsAt: Date[]
    /** the date (YYYY-MM-DD) of each day, in the same order */
    dates: string[]
    /** how many minutes the zone is ahead of UTC at the first day: for events before it */
    offsetMinutes: number
}

/** an hour of the day (0 to 23) in a time zone and the instant it starts */
export type UsageHourBucket = {
    hour: number
    startsAt: Date
}

/** the sum of one bucket. bucket 1 starts at the first threshold */
/** the usage events of a range, as a csv file */
export type ExportUsage = {
    userId: string
    periodStart?: string
    periodEnd?: string
    billingSource?: UsageBillingSource
}

export type UsageBucketSum = {
    bucket: number
    costInCents: number
    totalTokens: number
    // the part of totalTokens that ran on the user's own provider keys
    ownKeyTokens: number
}

/** one bar of the usage chart for a range of more than one day */
export type UsageDay = {
    date: string
    costInCents: number
    totalTokens: number
    ownKeyTokens: number
}

/** one bar of the usage chart for a one-day range */
export type UsageHour = {
    hour: number
    costInCents: number
    totalTokens: number
    ownKeyTokens: number
}

export type ListTransactions = {
    userId: string
    limit: number
    offset: number
}

/** one row of the payments list as the database gives it */
export type TransactionRow = {
    id: string
    createdAt: Date
    amountInCents: number
    status: string
    // a PaymentProvider, or CODE for a redeem code claim
    provider: string
    code: string | null
}

/** one row of the payments list on Billing */
export type TransactionItem = {
    id: string
    createdAt: Date
    amountInCents: number
    status: 'SUCCESS' | 'FAILED'
    kind: 'payment' | 'grant' | 'adjustment' | 'referral' | 'code'
    // the redeem code, for a code row
    code: string | null
    // a payment that went through has a receipt pdf
    hasReceipt: boolean
}

export type RequestFreeCredits = {
    userId: string
    buildPlan: string
    heardFrom: string
    ipAddress?: string
    userAgent?: string
}

export type CreditRequestRecord = {
    status: string
    createdAt: Date
    reviewedAt: Date | null
    rejectReason: string | null
}

export type GetFreeCreditRequest = {
    userId: string
}

export type HandleRazorpayWebhook = {
    rawBody: string | Buffer
    signature: string
    eventPayload: any
}

export type GetReceipt = {
    userId: string
    transactionId: string
}

/** what a receipt shows about one payment */
export type ReceiptData = {
    paidAt: Date
    timezone: string
    // the credits added to the wallet, in USD cents
    amountInCents: number
    currency: string
    // the amount charged in INR paise, when the payment was in INR
    amountInPaise?: number
    // the fee of the payment in USD cents (#668). a payment from before the fee has none
    feeInCents?: number
    paymentId?: string | null
    orderId?: string | null
    name: string
    email: string
}

export type GetReferral = {
    userId: string
}

/** a new account that signed up with the invite link of another user */
export type AttachReferral = {
    inviteeId: string
    inviteeEmail: string
    // what the sign-up sent. no value, or a code that no user has, makes no referral
    code?: string | null
}

export type SettleReferral = {
    // the account that paid for credits
    userId: string
    // the amount of this paid top-up. under the minimum, the referral stays pending
    paidInCents: number
}

/** an order razorpay says is paid: what verify and the webhook both finish */
export type CompletePaidTopUp = {
    // amountInCents is the credits the wallet gets. the fee of the order is in the metadata
    transaction: {
        id: string
        userId: string
        amountInCents: number
        status: string
        metadata?: unknown
    }
    paymentId: string
    // 'verify' or 'webhook', for the log line of a failed notification
    source: string
}

/** the payment verify asks razorpay about, before any credit is added (#653) */
export type ConfirmRazorpayCapture = {
    orderId: string
    paymentId: string
    // the paise of the saved order. null for a row with no saved amount: no amount check
    amountInPaise: number | null
}

export type PayReferral = {
    inviteeId: string
    amountInCents: number
    // how many paid referrals one inviter can have
    maxCredited: number
}

/** what a paid top-up did to the referral of the account */
export type ReferralPayout = {
    referralId: string
    inviterId: string
    inviteeId: string
    status: 'CREDITED' | 'SKIPPED'
}

// #638 section 1: spend limits and the low balance alert. whole cents, null is off
export type SpendLimits = {
    lowBalanceAlertCents: number | null
    sessionLimitCents: number | null
    dayLimitCents: number | null
}

export type GetLimits = {
    userId: string
}

export type UpdateLimits = { userId: string } & Partial<SpendLimits>
