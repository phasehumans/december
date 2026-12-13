import { z } from 'zod'

export const WAITLIST_FEATURES = ['super-crew'] as const

// the goals on the Super Crew intro's goal screen (web: features/supercrew/lib/intro.ts)
export const WAITLIST_GOALS = ['ci', 'bugs', 'reviews', 'deps', 'scratch'] as const

export const WaitlistParamsSchema = z.object({
    feature: z.enum(WAITLIST_FEATURES, {
        message: "feature must be one of 'super-crew'",
    }),
})

export const JoinWaitlistBodySchema = z
    .object({
        goal: z.enum(WAITLIST_GOALS, { message: 'goal is not one of the listed goals' }).optional(),
    })
    .strict()

export type WaitlistFeature = (typeof WAITLIST_FEATURES)[number]
export type WaitlistGoal = (typeof WAITLIST_GOALS)[number]
