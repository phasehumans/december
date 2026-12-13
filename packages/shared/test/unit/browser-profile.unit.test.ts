import { describe, expect, it } from 'bun:test'

import {
    NO_REPO_PROFILE_KEY,
    browserProfileFileKey,
    browserProfilePrefix,
    browserProfileRepoKey,
    browserProfileRepoLabel,
} from '../../src/browser-profile'

describe('browser profile keys (DV2-B)', () => {
    it('names the repository by host, owner and name, lowercased', () => {
        expect(
            browserProfileRepoKey({
                gitProvider: 'GITHUB',
                githubRepoOwner: 'Acme',
                githubRepoName: 'Web',
            })
        ).toBe('github/acme/web')
        expect(
            browserProfileRepoKey({
                gitProvider: 'GITLAB',
                githubRepoOwner: 'group/team',
                githubRepoName: 'app',
            })
        ).toBe('gitlab/group/team/app')
    })

    it('falls back to the repository url', () => {
        expect(browserProfileRepoKey({ repoUrl: 'https://github.com/Acme/web.git' })).toBe(
            'github/acme/web'
        )
        expect(browserProfileRepoKey({ githubRepoUrl: 'https://github.com/acme/api' })).toBe(
            'github/acme/api'
        )
    })

    it('uses one shared key for a session with no repository, or a bad one', () => {
        expect(browserProfileRepoKey({})).toBe(NO_REPO_PROFILE_KEY)
        expect(browserProfileRepoKey({ repoUrl: 'not a url' })).toBe(NO_REPO_PROFILE_KEY)
        expect(browserProfileRepoKey({ githubRepoOwner: '..', githubRepoName: 'x' })).toBe(
            NO_REPO_PROFILE_KEY
        )
    })

    it('shows owner/name and keeps every profile under the user prefix', () => {
        expect(browserProfileRepoLabel('github/acme/web')).toBe('acme/web')
        expect(browserProfileRepoLabel(NO_REPO_PROFILE_KEY)).toBeNull()
        expect(browserProfileFileKey('u1', 'github/acme/web')).toBe(
            'users/u1/browser-profiles/github/acme/web.tar.gz'
        )
        expect(browserProfileFileKey('u1', 'none').startsWith(browserProfilePrefix('u1'))).toBe(
            true
        )
    })
})
