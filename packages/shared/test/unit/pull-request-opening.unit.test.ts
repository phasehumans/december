import { describe, expect, it } from 'bun:test'

import {
    openPullRequestWithTokens,
    toPullRequestText,
    toSavedPullRequestFields,
} from '../../src/git'
import { readPushedBranch } from '../../src/session-config'

import type { GitProvider, PullRequest } from '../../src/git'

const pullRequest: PullRequest = {
    number: 9,
    url: 'https://gitlab.com/acme/shop/-/merge_requests/9',
    title: '',
    state: 'open',
    status: 'draft',
    additions: 0,
    deletions: 0,
}

// how a session's pull request is opened, by the worker and by "Create pull request"
describe('pull request opening', () => {
    it('reads the pushed branch of the run config', () => {
        expect(readPushedBranch({ pushedBranch: 'feat/cart' })).toBe('feat/cart')
        expect(readPushedBranch({ pushedBranch: '' })).toBeNull()
        expect(readPushedBranch({ pushedBranch: 3 })).toBeNull()
        expect(readPushedBranch(null)).toBeNull()
        expect(readPushedBranch(['feat/cart'])).toBeNull()
    })

    it('names the branch in the body and the session in the title', () => {
        expect(
            toPullRequestText({ sessionTitle: 'Refactor the cart', branch: 'feat/cart' })
        ).toEqual({
            title: 'feat: Refactor the cart',
            body: '## Summary of Changes\nRefactor the cart\n\nOpened from the branch `feat/cart`.',
        })
        expect(toPullRequestText({ sessionTitle: null, branch: 'feat/cart' }).title).toBe(
            'Automated Task Branch feat/cart'
        )
    })

    it('saves no GitLab line counts, and the fallback title for an empty one', () => {
        const now = new Date('2026-12-01T10:00:00Z')
        expect(
            toSavedPullRequestFields({
                pullRequest,
                provider: 'GITLAB',
                branch: 'feat/cart',
                fallbackTitle: 'feat: Refactor the cart',
                now,
            })
        ).toEqual({
            prNumber: 9,
            prUrl: pullRequest.url,
            prState: 'draft',
            prTitle: 'feat: Refactor the cart',
            prBranch: 'feat/cart',
            prOpenedAt: now,
            prUpdatedAt: now,
            prCheckedAt: now,
            prAdditions: null,
            prDeletions: null,
        })
    })

    it('tries each token until the host opens it, and tells each refusal', async () => {
        const used: string[] = []
        const refused: unknown[] = []
        const provider = {
            createPullRequest: async ({ token }: { token: string }) => {
                used.push(token)
                if (token === 'app') throw new Error('refused')
                return token === 'user' ? pullRequest : null
            },
        } as unknown as GitProvider
        const opened = await openPullRequestWithTokens({
            provider,
            tokens: ['app', 'user'],
            repoPath: 'acme/shop',
            title: 't',
            head: 'feat/cart',
            base: 'main',
            body: 'b',
            draft: false,
            onRefused: (error) => refused.push(error),
        })
        expect(used).toEqual(['app', 'user'])
        expect(opened).toEqual({ pullRequest, token: 'user' })
        expect(refused).toHaveLength(1)

        const none = await openPullRequestWithTokens({
            provider,
            tokens: [],
            repoPath: 'acme/shop',
            title: 't',
            head: 'feat/cart',
            base: 'main',
            body: 'b',
            draft: false,
        })
        expect(none).toBeNull()
    })
})
