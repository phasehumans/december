import { toPullRequestRowFields } from '@december/shared/git'
import { describe, expect, it } from 'bun:test'

import {
    isPullRequestAsked,
    mergeSessionPullRequests,
    toRowPullRequest,
} from '../../src/modules/session/session.utils'

import type {
    SessionPullRequest,
    SessionPullRequestRow,
} from '../../src/modules/session/session.types'

// the pull requests of one session: each SessionPullRequest row in the shape of the
// session's pull request, the list newest first, and "Opens when this run ends"

const row = (data: Partial<SessionPullRequestRow> = {}): SessionPullRequestRow => ({
    number: 7,
    gitProvider: 'GITHUB',
    url: 'https://github.com/acme/web/pull/7',
    title: 'Add dark mode',
    state: 'merged',
    headRef: 'december/dark-mode',
    baseRef: 'main',
    openedAt: new Date('2026-12-01T10:00:00Z'),
    hostUpdatedAt: new Date('2026-12-02T10:00:00Z'),
    additions: 40,
    deletions: 3,
    changedFiles: 5,
    ...data,
})

describe('toRowPullRequest', () => {
    it('has the shape of the session pull request', () => {
        expect(toRowPullRequest({ row: row(), sessionTitle: 'Session' })).toEqual({
            prNumber: 7,
            gitProvider: 'GITHUB',
            url: 'https://github.com/acme/web/pull/7',
            title: 'Add dark mode',
            state: 'merged',
            headRef: 'december/dark-mode',
            baseRef: 'main',
            diffSummary: { additions: 40, deletions: 3, changedFiles: 5 },
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-02T10:00:00.000Z',
        })
    })

    it('leaves out what is not known, GitLab line counts and a link that is not a web link', () => {
        const pr = toRowPullRequest({
            row: row({
                gitProvider: 'GITLAB',
                url: 'javascript:alert(1)',
                title: null,
                state: null,
                headRef: null,
                baseRef: null,
                openedAt: null,
                hostUpdatedAt: null,
                changedFiles: null,
            }),
            sessionTitle: 'Fix login',
        })
        expect(pr).toEqual({
            prNumber: 7,
            gitProvider: 'GITLAB',
            title: 'Fix login',
            state: 'open',
            headRef: '',
        })
    })
})

describe('mergeSessionPullRequests', () => {
    const newest: SessionPullRequest = {
        prNumber: 9,
        gitProvider: 'GITHUB',
        title: 'Second try',
        state: 'open',
        headRef: 'december/dark-mode',
        ciStatus: 'passing',
        createdAt: '2026-12-10T10:00:00.000Z',
    }

    it('lists the newest (the session one) first, then the older rows by date and number', () => {
        const list = mergeSessionPullRequests({
            rows: [
                row({ number: 9, title: 'row of the newest' }),
                row({ number: 3, openedAt: new Date('2026-11-01T00:00:00Z') }),
                row({ number: 7 }),
                row({ number: 5, openedAt: new Date('2026-11-01T00:00:00Z') }),
            ],
            newest,
            sessionTitle: 'Session',
        })
        expect(list.map((pr) => pr.prNumber)).toEqual([9, 7, 5, 3])
        // the newest is the session pull request itself, not its row
        expect(list[0]).toBe(newest)
    })

    it('is empty with no pull request, and the rows alone with no newest', () => {
        expect(mergeSessionPullRequests({ rows: [], newest: null, sessionTitle: null })).toEqual([])
        const list = mergeSessionPullRequests({
            rows: [row({ number: 2, openedAt: null }), row({ number: 4, openedAt: null })],
            newest: null,
            sessionTitle: null,
        })
        expect(list.map((pr) => pr.prNumber)).toEqual([4, 2])
    })
})

describe('isPullRequestAsked', () => {
    const asked = { openPullRequest: true }
    const merged: SessionPullRequest = { title: 'x', state: 'merged', headRef: 'b', prNumber: 1 }
    const open: SessionPullRequest = { title: 'x', state: 'open', headRef: 'b', prNumber: 2 }

    it('true while a run goes, the user asked, and no pull request is open', () => {
        for (const vmStatus of ['RUNNING', 'PROVISIONING']) {
            expect(
                isPullRequestAsked({
                    config: asked,
                    hasRepository: true,
                    vmStatus,
                    pullRequests: [merged],
                })
            ).toBe(true)
        }
        expect(
            isPullRequestAsked({
                config: asked,
                hasRepository: true,
                vmStatus: 'RUNNING',
                pullRequests: [],
            })
        ).toBe(true)
    })

    it('false with an open or draft pull request, no run, no ask or no repository', () => {
        const base = {
            config: asked,
            hasRepository: true,
            vmStatus: 'RUNNING',
            pullRequests: [merged],
        }
        expect(isPullRequestAsked({ ...base, pullRequests: [open, merged] })).toBe(false)
        expect(isPullRequestAsked({ ...base, pullRequests: [{ ...open, state: 'draft' }] })).toBe(
            false
        )
        expect(isPullRequestAsked({ ...base, vmStatus: 'STOPPED' })).toBe(false)
        expect(isPullRequestAsked({ ...base, vmStatus: 'IDLE' })).toBe(false)
        expect(isPullRequestAsked({ ...base, config: { openPullRequest: false } })).toBe(false)
        expect(isPullRequestAsked({ ...base, config: null })).toBe(false)
        expect(isPullRequestAsked({ ...base, hasRepository: false })).toBe(false)
    })
})

describe('toPullRequestRowFields', () => {
    it('renames the session pr* fields and leaves out what the write leaves out', () => {
        const at = new Date('2026-12-01T00:00:00Z')
        expect(
            toPullRequestRowFields({
                githubRepoId: '99',
                prUrl: 'https://github.com/acme/web/pull/7',
                prState: 'open',
                prTitle: 'Add dark mode',
                prBranch: 'december/dark-mode',
                prOpenedAt: at,
                prUpdatedAt: at,
                prMergedAt: null,
                prAdditions: 4,
                prDeletions: null,
            })
        ).toEqual({
            repoId: '99',
            url: 'https://github.com/acme/web/pull/7',
            state: 'open',
            title: 'Add dark mode',
            headRef: 'december/dark-mode',
            openedAt: at,
            hostUpdatedAt: at,
            mergedAt: null,
            additions: 4,
            deletions: null,
        })
        expect(toPullRequestRowFields({ prState: 'merged' })).toEqual({ state: 'merged' })
    })
})
