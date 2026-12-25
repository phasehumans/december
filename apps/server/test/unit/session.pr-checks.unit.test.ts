import { describe, expect, it } from 'bun:test'

import {
    applyCheckEvent,
    applyHeadCommit,
    summarizeCheckSuites,
    toChecksDetail,
    toPullRequestChecks,
} from '../../src/modules/session/session.utils'

import type { PullRequestChecksDetail } from '../../src/modules/session/session.types'

// the state of the checks of a pull request (#672): how check events and head commits change
// the saved detail, and the one state the lists show

const t = (second: number) => Date.UTC(2026, 11, 25, 10, 0, second)

const detailOf = (
    suites: PullRequestChecksDetail['suites'] = {},
    over: Partial<PullRequestChecksDetail> = {}
): PullRequestChecksDetail => ({ number: 7, sha: 'aaa', at: t(0), suites, ...over })

const event = (over: object = {}) => ({
    number: 7,
    headSha: 'aaa',
    suiteId: '1',
    state: 'pending' as const,
    at: t(10),
    ...over,
})

describe('summarizeCheckSuites', () => {
    it('no suite is no state', () => {
        expect(summarizeCheckSuites({})).toBeNull()
    })

    it('failing when a finished suite failed, also while another runs', () => {
        expect(
            summarizeCheckSuites({
                1: { state: 'failing', at: t(1) },
                2: { state: 'pending', at: t(2) },
                3: { state: 'passing', at: t(3) },
            })
        ).toBe('failing')
    })

    it('pending while a suite runs and none failed', () => {
        expect(
            summarizeCheckSuites({
                1: { state: 'passing', at: t(1) },
                2: { state: 'pending', at: t(2) },
            })
        ).toBe('pending')
    })

    it('passing when every suite passed', () => {
        expect(
            summarizeCheckSuites({
                1: { state: 'passing', at: t(1) },
                2: { state: 'passing', at: t(2) },
            })
        ).toBe('passing')
    })
})

describe('applyCheckEvent', () => {
    it('the first event of a pull request starts the detail', () => {
        expect(applyCheckEvent(null, event())).toEqual({
            number: 7,
            sha: 'aaa',
            at: t(10),
            suites: { 1: { state: 'pending', at: t(10) } },
        })
    })

    it('keeps the other suites of the same commit', () => {
        const next = applyCheckEvent(
            detailOf({ 1: { state: 'passing', at: t(5) } }),
            event({ suiteId: '2', state: 'failing' })
        )
        expect(next?.suites).toEqual({
            1: { state: 'passing', at: t(5) },
            2: { state: 'failing', at: t(10) },
        })
        // the head commit and the time it was learnt stay
        expect(next?.at).toBe(t(0))
    })

    it('a run that starts again after the suite finished makes it pending again', () => {
        const next = applyCheckEvent(
            detailOf({ 1: { state: 'failing', at: t(5) } }),
            event({ state: 'pending', at: t(20) })
        )
        expect(next?.suites['1']).toEqual({ state: 'pending', at: t(20) })
    })

    it('an older event of a suite that came late changes nothing', () => {
        const detail = detailOf({ 1: { state: 'passing', at: t(30) } })
        expect(applyCheckEvent(detail, event({ state: 'pending', at: t(10) }))).toBeNull()
    })

    it('a finish wins over a start of the same second, in both orders', () => {
        const finished = detailOf({ 1: { state: 'passing', at: t(10) } })
        expect(applyCheckEvent(finished, event({ state: 'pending', at: t(10) }))).toBeNull()
        const started = detailOf({ 1: { state: 'pending', at: t(10) } })
        expect(
            applyCheckEvent(started, event({ state: 'passing', at: t(10) }))?.suites['1']
        ).toEqual({ state: 'passing', at: t(10) })
    })

    it('an end always ends a suite that runs, and a start of that run that comes after is late', () => {
        const running = detailOf({ 1: { state: 'pending', at: t(20) } })
        const ended = applyCheckEvent(running, event({ state: 'passing', at: t(15) }))
        expect(ended?.suites['1']).toEqual({ state: 'passing', at: t(20) })
        expect(applyCheckEvent(ended, event({ state: 'pending', at: t(18) }))).toBeNull()
        // a run that starts after it is new work
        expect(
            applyCheckEvent(ended, event({ state: 'pending', at: t(25) }))?.suites['1']?.state
        ).toBe('pending')
    })

    it('an older end does not replace a newer end', () => {
        const detail = detailOf({ 1: { state: 'passing', at: t(30) } })
        expect(applyCheckEvent(detail, event({ state: 'failing', at: t(20) }))).toBeNull()
        expect(
            applyCheckEvent(detail, event({ state: 'failing', at: t(40) }))?.suites['1']
        ).toEqual({ state: 'failing', at: t(40) })
    })

    it('the same event twice changes nothing', () => {
        const detail = detailOf({ 1: { state: 'failing', at: t(10) } })
        expect(applyCheckEvent(detail, event({ state: 'failing', at: t(10) }))).toBeNull()
    })

    it('an event of an old commit that came late changes nothing', () => {
        // the head moved to bbb at second 20; this suite ran on aaa before that
        const detail = detailOf({ 9: { state: 'pending', at: t(21) } }, { sha: 'bbb', at: t(20) })
        expect(applyCheckEvent(detail, event({ state: 'failing', at: t(15) }))).toBeNull()
    })

    it('an event of a newer commit the server did not hear of starts new', () => {
        const detail = detailOf({ 1: { state: 'failing', at: t(5) } })
        expect(applyCheckEvent(detail, event({ headSha: 'bbb', suiteId: '2', at: t(40) }))).toEqual(
            {
                number: 7,
                sha: 'bbb',
                at: t(40),
                suites: { 2: { state: 'pending', at: t(40) } },
            }
        )
    })
})

describe('applyHeadCommit', () => {
    it('the first head commit is kept, with no suites', () => {
        expect(applyHeadCommit(null, { number: 7, sha: 'aaa', at: t(1) })).toEqual({
            number: 7,
            sha: 'aaa',
            at: t(1),
            suites: {},
        })
    })

    it('a new head commit drops the suites of the commit before', () => {
        const detail = detailOf({ 1: { state: 'failing', at: t(5) } })
        expect(applyHeadCommit(detail, { number: 7, sha: 'bbb', at: t(9) })).toEqual({
            number: 7,
            sha: 'bbb',
            at: t(9),
            suites: {},
        })
    })

    it('the same head commit changes nothing', () => {
        const detail = detailOf({ 1: { state: 'failing', at: t(5) } })
        expect(applyHeadCommit(detail, { number: 7, sha: 'aaa', at: t(9) })).toBeNull()
    })

    it('an older event of another commit changes nothing', () => {
        const detail = detailOf({}, { sha: 'bbb', at: t(20) })
        expect(applyHeadCommit(detail, { number: 7, sha: 'aaa', at: t(9) })).toBeNull()
    })
})

describe('toChecksDetail and toPullRequestChecks', () => {
    const saved = detailOf({ 1: { state: 'failing', at: t(5) } })

    it('reads the state of the pull request the detail is of', () => {
        expect(toChecksDetail(saved, 7)).toEqual(saved)
        expect(
            toPullRequestChecks({ prNumber: 7, prChecks: 'failing', prChecksDetail: saved })
        ).toBe('failing')
    })

    it('a later pull request of the session starts with no checks', () => {
        expect(toChecksDetail(saved, 8)).toBeNull()
        expect(
            toPullRequestChecks({ prNumber: 8, prChecks: 'failing', prChecksDetail: saved })
        ).toBeNull()
    })

    it('no pull request, no detail, a broken detail or an unknown word is no state', () => {
        expect(
            toPullRequestChecks({ prNumber: null, prChecks: 'failing', prChecksDetail: saved })
        ).toBeNull()
        expect(
            toPullRequestChecks({ prNumber: 7, prChecks: 'failing', prChecksDetail: null })
        ).toBeNull()
        expect(toChecksDetail({ number: 7, sha: 'aaa' }, 7)).toBeNull()
        expect(toChecksDetail('text', 7)).toBeNull()
        expect(
            toPullRequestChecks({ prNumber: 7, prChecks: 'green', prChecksDetail: saved })
        ).toBeNull()
    })
})
