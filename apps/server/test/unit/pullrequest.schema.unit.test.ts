import { describe, expect, it } from 'bun:test'

import {
    mergeBodySchema,
    postCommentBodySchema,
    pullRequestFilesQuerySchema,
    pullRequestParamsSchema,
    resolveThreadBodySchema,
    setStateBodySchema,
    setViewedBodySchema,
    submitReviewBodySchema,
    threadParamsSchema,
} from '../../src/modules/pullrequest/pullrequest.schema'

// the request shapes of the pull request tab routes

const ID = '3f2c9a4e-1b7d-4c8e-9f00-0a1b2c3d4e5f'
const SHA = 'a'.repeat(40)

describe('pull request tab schemas', () => {
    it('the session id is a uuid', () => {
        expect(pullRequestParamsSchema.safeParse({ id: ID }).success).toBe(true)
        expect(pullRequestParamsSchema.safeParse({ id: 'nope' }).success).toBe(false)
    })

    it('a thread id is a GraphQL node id', () => {
        expect(threadParamsSchema.safeParse({ id: ID, threadId: 'PRRT_kwDOAbc-_=1' }).success).toBe(
            true
        )
        for (const threadId of ['', 'a/b', 'a b', '../x', 'x'.repeat(201)]) {
            expect(threadParamsSchema.safeParse({ id: ID, threadId }).success).toBe(false)
        }
    })

    it('files: an optional commit sha of 7 to 40 hex', () => {
        expect(pullRequestFilesQuerySchema.parse({})).toEqual({})
        expect(pullRequestFilesQuerySchema.safeParse({ sha: 'a91c2f0' }).success).toBe(true)
        expect(pullRequestFilesQuerySchema.safeParse({ sha: SHA }).success).toBe(true)
        for (const sha of ['a91c2f', 'g'.repeat(7), 'a'.repeat(41), '../../x']) {
            expect(pullRequestFilesQuerySchema.safeParse({ sha }).success).toBe(false)
        }
    })

    it('a comment has text, at most 65536, and an optional reply id', () => {
        expect(postCommentBodySchema.safeParse({ body: 'hi' }).success).toBe(true)
        expect(postCommentBodySchema.safeParse({ body: 'hi', replyTo: 12 }).success).toBe(true)
        expect(postCommentBodySchema.safeParse({ body: '   ' }).success).toBe(false)
        expect(postCommentBodySchema.safeParse({ body: 'x'.repeat(65537) }).success).toBe(false)
        expect(postCommentBodySchema.safeParse({ body: 'hi', replyTo: -1 }).success).toBe(false)
    })

    it('a review: approve needs nothing, comment and request changes need words', () => {
        expect(
            submitReviewBodySchema.safeParse({ event: 'APPROVE', commitId: SHA, comments: [] })
                .success
        ).toBe(true)
        expect(
            submitReviewBodySchema.safeParse({ event: 'COMMENT', commitId: SHA, comments: [] })
                .success
        ).toBe(false)
        expect(
            submitReviewBodySchema.safeParse({ event: 'REQUEST_CHANGES', commitId: SHA, body: ' ' })
                .success
        ).toBe(false)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'REQUEST_CHANGES',
                commitId: SHA,
                body: 'fix the cart',
            }).success
        ).toBe(true)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: SHA,
                comments: [{ path: 'a.ts', line: 3, side: 'RIGHT', body: 'why?' }],
            }).success
        ).toBe(true)
    })

    it('review comments: start line before line, at most 50, a full commit id', () => {
        const comment = { path: 'a.ts', line: 3, side: 'RIGHT', body: 'x' }
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: SHA,
                comments: [{ ...comment, startLine: 3 }],
            }).success
        ).toBe(false)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: SHA,
                comments: [{ ...comment, startLine: 1 }],
            }).success
        ).toBe(true)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: SHA,
                comments: Array.from({ length: 51 }, () => comment),
            }).success
        ).toBe(false)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: 'abc',
                body: 'x',
            }).success
        ).toBe(false)
        expect(
            submitReviewBodySchema.safeParse({
                event: 'COMMENT',
                commitId: SHA,
                comments: [{ ...comment, side: 'BOTH' }],
            }).success
        ).toBe(false)
    })

    it('merge: a known method and the head sha the user saw', () => {
        expect(mergeBodySchema.safeParse({ method: 'squash', sha: SHA }).success).toBe(true)
        expect(mergeBodySchema.safeParse({ method: 'fast-forward', sha: SHA }).success).toBe(false)
        expect(mergeBodySchema.safeParse({ method: 'merge' }).success).toBe(false)
    })

    it('state, resolve and viewed', () => {
        expect(setStateBodySchema.safeParse({ state: 'closed' }).success).toBe(true)
        expect(setStateBodySchema.safeParse({ state: 'merged' }).success).toBe(false)
        expect(resolveThreadBodySchema.safeParse({ resolved: true }).success).toBe(true)
        expect(resolveThreadBodySchema.safeParse({ resolved: 'yes' }).success).toBe(false)
        expect(setViewedBodySchema.safeParse({ path: 'a.ts', viewed: false }).success).toBe(true)
        expect(setViewedBodySchema.safeParse({ path: '', viewed: true }).success).toBe(false)
    })
})
