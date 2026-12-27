import { checkBranchPrefix } from '@december/shared'
import { z } from 'zod'

import { passwordSchema } from '../auth/auth.schema'
import { isValidTimezone } from '../notification/notification.utils'

// a control character (a new line, a tab, NUL) in a name breaks the emails and lists it
// shows in
const CONTROL_CHARACTERS = /\p{Cc}/u

export const updateNameSchema = z
    .object({
        name: z
            .string({ message: 'name is required' })
            .trim()
            .min(3, 'name must be at least 3 characters')
            .max(20, 'name must be at most 20 characters')
            .refine((value) => !CONTROL_CHARACTERS.test(value), {
                message: 'name cannot have control characters',
            }),
    })
    .strict()

// currentPassword is needed only when the account already has a password
export const changePasswordSchema = z
    .object({
        currentPassword: z.string().max(256, 'current password is incorrect').optional(),
        newPassword: passwordSchema('New password'),
    })
    .strict()

// every field is optional: the page saves one row at a time (#636)
export const updateNotificationSchema = z
    .object({
        notifyProductUpdates: z.boolean({ message: 'notifyProductUpdates must be a boolean' }),
        // security alerts stay on: the switch exists, but it cannot be turned off
        notifySecurityAlerts: z.literal(true, { message: 'security alerts cannot be turned off' }),
        notifyLevel: z.enum(['ALL', 'IMPORTANT', 'NONE'], {
            message: 'notifyLevel must be ALL, IMPORTANT or NONE',
        }),
        // turning push on goes through POST /notification/push/subscribe; off works here too
        notifyPush: z.literal(false, { message: 'turn push on from the browser' }),
        timezone: z
            .string()
            .min(1)
            .max(64)
            .refine(isValidTimezone, { message: 'timezone is not a known time zone' }),
    })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'at least one notification setting must be provided',
    })

export const updateOnboardingSchema = z
    .object({
        // a tab opened before the models step was removed can still send it
        step: z
            .enum(['github', 'start', 'models'], { message: 'step must be github or start' })
            .transform((step) => (step === 'models' ? 'start' : step)),
    })
    .strict()

// the same limit as the box in the web app
export const FEEDBACK_MAX_LENGTH = 5000

// the kinds of problem a session report can name (RP-B)
export const FEEDBACK_REASONS = ['wrong_result', 'stuck', 'error', 'broke_code', 'other'] as const

// the error card a report was sent from (X1-A). the web cleans keys, emails and paths out
// of the text first; the service keeps at most FEEDBACK_ERROR_TEXT_MAX of it
const feedbackErrorSchema = z
    .object({
        code: z.string().trim().max(80).optional(),
        provider: z.string().trim().max(80).optional(),
        providerName: z.string().trim().max(80).optional(),
        title: z.string().trim().min(1, 'the error needs a title').max(200),
        text: z.string().max(20000).optional(),
    })
    .strict()

export const submitFeedbackSchema = z
    .object({
        rating: z.enum(['sad', 'neutral', 'happy']).nullable(),
        // report: something went wrong in a session. a page from before kinds sends none
        kind: z.enum(['feedback', 'report']).default('feedback'),
        // the session it was sent from. a report needs one
        sessionId: z.string().uuid().optional(),
        // a report may be sent with only a reason or an error, and no note
        feedback: z
            .string({ message: 'feedback is required' })
            .trim()
            .max(FEEDBACK_MAX_LENGTH, `feedback must be at most ${FEEDBACK_MAX_LENGTH} characters`),
        reason: z
            .enum(FEEDBACK_REASONS, {
                message: 'reason must be wrong_result, stuck, error, broke_code or other',
            })
            .optional(),
        error: feedbackErrorSchema.optional(),
    })
    .strict()
    .refine((value) => value.kind !== 'report' || Boolean(value.sessionId), {
        message: 'a report needs a session',
        path: ['sessionId'],
    })
    .refine((value) => value.kind === 'report' || (!value.reason && !value.error), {
        message: 'only a report takes a reason or an error',
        path: ['kind'],
    })
    .refine((value) => value.feedback.length > 0 || Boolean(value.reason || value.error), {
        message: 'feedback cannot be empty',
        path: ['feedback'],
    })

// "Set as default" in the prompt box (#632): plan first. a web page from before the "open
// pull request" switch was removed still sends defaultOpenPullRequest: it is taken and not
// saved, since a pull request is opened only when the user asks for one
export const updateSessionDefaultsSchema = z
    .object({
        defaultPlanFirst: z.boolean(),
        defaultOpenPullRequest: z.boolean(),
    })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'send at least one default',
    })

// /permissions for cloud sessions (#632): tool calls the agent may never make
export const updateToolDenyRulesSchema = z
    .object({
        rules: z
            .array(z.string().trim().min(1, 'a rule cannot be empty').max(300))
            .max(100, 'at most 100 rules'),
    })
    .strict()

// every field is optional: the page saves one row at a time
export const updatePullRequestSettingsSchema = z
    .object({
        branchPrefix: z
            .string()
            .trim()
            .max(40, 'branchPrefix must be at most 40 characters')
            .regex(/^[A-Za-z0-9._/-]*$/, 'branchPrefix has characters git does not allow')
            // git's ref rules on the branch the prefix gives (review E2)
            .refine((value) => checkBranchPrefix(value).ok, {
                message: 'branchPrefix does not give a branch name git allows',
            }),
        prDraft: z.boolean(),
        prAuthor: z.enum(['december', 'user']),
        commitAuthor: z.enum(['both', 'december']),
        githubCommentsEnabled: z.boolean(),
        reviewReplies: z.enum(['all', 'mention', 'off']),
        fixFailedChecks: z.boolean(),
        autoReview: z.enum(['asked', 'mine', 'all']),
    })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'send at least one setting',
    })

export const unsubscribeQuerySchema = z.object({
    u: z.string().trim().min(1).max(100),
    t: z.string().trim().min(1).max(200),
})

// web preferences on the account (#636). the page saves one value at a time
export const preferencesSchema = z
    .object({
        sendKey: z.enum(['enter', 'mod-enter'], { message: 'sendKey must be enter or mod-enter' }),
        soundOnFinish: z.boolean({ message: 'soundOnFinish must be a boolean' }),
        messageWhileWorking: z.enum(['queue', 'send'], {
            message: 'messageWhileWorking must be queue or send',
        }),
    })
    .partial()
    .strict()

export const updatePreferencesSchema = preferencesSchema.refine(
    (value) => Object.keys(value).length > 0,
    { message: 'send at least one preference' }
)

// sandbox settings (#637). every field is optional: the page saves one row at a time
export const updateSandboxSettingsSchema = z
    .object({
        idleStopMinutes: z.union([z.literal(10), z.literal(30), z.literal(60)], {
            message: 'idleStopMinutes must be 10, 30 or 60',
        }),
        archiveAfterDays: z.union([z.literal(1), z.literal(7), z.literal(15)], {
            message: 'archiveAfterDays must be 1, 7 or 15',
        }),
    })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'send at least one sandbox setting',
    })
