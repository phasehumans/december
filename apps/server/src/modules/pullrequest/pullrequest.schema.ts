import { z } from 'zod'

import { COMMIT_SHA_PATTERN, THREAD_ID_PATTERN } from './pullrequest.utils'

export const pullRequestParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const threadParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
    threadId: z.string().regex(THREAD_ID_PATTERN, 'Invalid thread ID'),
})

const commitShaSchema = z.string().regex(COMMIT_SHA_PATTERN, 'Invalid commit')

// ?number=N picks one of the session's pull requests; with none, the newest
const pullRequestNumberSchema = z.coerce
    .number({ message: 'Invalid pull request number' })
    .int('Invalid pull request number')
    .positive('Invalid pull request number')
    .max(2_147_483_647, 'Invalid pull request number')

export const pullRequestQuerySchema = z.object({
    number: pullRequestNumberSchema.optional(),
})

export const pullRequestFilesQuerySchema = pullRequestQuerySchema.extend({
    sha: commitShaSchema.optional(),
})

export const postCommentBodySchema = z.object({
    body: z.string().trim().min(1, 'Write a comment').max(65536, 'The comment is too long'),
    replyTo: z.number().int().positive().optional(),
})

const reviewCommentSchema = z
    .object({
        path: z.string().min(1).max(1024),
        line: z.number().int().positive(),
        startLine: z.number().int().positive().optional(),
        side: z.enum(['LEFT', 'RIGHT']),
        body: z.string().trim().min(1, 'Write a comment').max(65536, 'The comment is too long'),
    })
    .refine((comment) => comment.startLine === undefined || comment.startLine < comment.line, {
        message: 'The first line must come before the last line',
        path: ['startLine'],
    })

export const submitReviewBodySchema = z
    .object({
        event: z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']),
        body: z.string().trim().max(65536, 'The review is too long').optional(),
        commitId: z.string().regex(/^[0-9a-f]{40}$/i, 'Invalid commit'),
        comments: z.array(reviewCommentSchema).max(50, 'At most 50 comments').default([]),
    })
    // GitHub's rule: a comment or a change request says something
    .refine(
        (review) =>
            review.event === 'APPROVE' || Boolean(review.body) || review.comments.length > 0,
        {
            message: 'Write a comment',
            path: ['body'],
        }
    )

export const mergeBodySchema = z.object({
    method: z.enum(['squash', 'merge', 'rebase']),
    sha: z.string().regex(/^[0-9a-f]{40}$/i, 'Invalid commit'),
})

export const setStateBodySchema = z.object({
    state: z.enum(['open', 'closed']),
})

export const resolveThreadBodySchema = z.object({
    resolved: z.boolean(),
})

export const setViewedBodySchema = z.object({
    path: z.string().min(1).max(1024),
    viewed: z.boolean(),
})
