import { describe, expect, test } from 'bun:test'

import { gitlabRepoIn, parsePromptRefs, repoRefusalOf } from '../src/features/home/lib/promptRefs'
import { ApiError } from '../src/shared/api/client'

describe('words in the prompt (S6)', () => {
    test('@branch: sets the branch', () => {
        expect(parsePromptRefs('fix the login @branch:release-2 please')).toEqual({
            branch: 'release-2',
        })
        expect(parsePromptRefs('@branch:feature/auth.v2')).toEqual({ branch: 'feature/auth.v2' })
    })

    test('a full issue link sets the issue', () => {
        expect(parsePromptRefs('fix https://github.com/acme/web/issues/42 today')).toEqual({
            issue: {
                owner: 'acme',
                repo: 'web',
                number: 42,
                url: 'https://github.com/acme/web/issues/42',
            },
        })
    })

    test('stray words set nothing', () => {
        expect(parsePromptRefs('use -b for verbose, see #12 and issue 4')).toEqual({})
        expect(parsePromptRefs('run it with --branch main')).toEqual({})
        expect(parsePromptRefs('Implement repository onboarding #583')).toEqual({})
        expect(parsePromptRefs('see https://github.com/acme/web/pull/7')).toEqual({})
    })
})

describe('GitLab links (S7)', () => {
    test('a gitlab.com repo link is found', () => {
        expect(gitlabRepoIn('clone https://gitlab.com/acme/api and fix it')).toBe('acme/api')
        expect(gitlabRepoIn('gitlab.com/acme/api.git')).toBe('acme/api')
    })

    test('no gitlab link: nothing', () => {
        expect(gitlabRepoIn('https://github.com/acme/web')).toBeNull()
        expect(gitlabRepoIn('I like gitlab.com')).toBeNull()
    })
})

describe('a refused session (S2)', () => {
    test('the two codes are read from the error', () => {
        expect(
            repoRefusalOf(
                new ApiError("December can't see acme/web.", 409, { code: 'repo_not_visible' })
            )
        ).toEqual({ code: 'repo_not_visible', message: "December can't see acme/web." })
        expect(
            repoRefusalOf(
                new ApiError('Branch "x" does not exist in acme/web.', 409, {
                    code: 'branch_not_found',
                })
            )
        ).toEqual({ code: 'branch_not_found', message: 'Branch "x" does not exist in acme/web.' })
    })

    test('other errors are not refusals', () => {
        expect(repoRefusalOf(new ApiError('no key', 400))).toBeNull()
        expect(repoRefusalOf(new Error('Failed to fetch'))).toBeNull()
        expect(repoRefusalOf(new ApiError('x', 409, { code: 'no_credits' }))).toBeNull()
    })
})
