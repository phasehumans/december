import { describe, expect, it } from 'bun:test'

import {
    RESTORE_PROFILE_SCRIPT,
    parseRestoreOutput,
    restoreBrowserProfile,
} from '../../src/browser-profile'

import type { BrowserProfileStore } from '../../src/browser-profile'

const TAR = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3])

const fakeSandbox = (answer = 'DECEMBER_PROFILE_RESTORE:ok\n') => {
    const writes: Array<{ path: string; size: number }> = []
    const runs: Array<{ command: string; envs?: Record<string, string> }> = []
    return {
        writes,
        runs,
        files: {
            write: async (path: string, data: ArrayBuffer) => {
                writes.push({ path, size: data.byteLength })
            },
        },
        commands: {
            run: async (command: string, options: { envs?: Record<string, string> }) => {
                runs.push({ command, envs: options.envs })
                return { exitCode: 0, stdout: answer, stderr: '' }
            },
        },
    }
}

const store = (overrides: Partial<BrowserProfileStore> = {}): BrowserProfileStore => ({
    findSession: async () => ({
        userId: 'u1',
        gitProvider: 'GITHUB',
        githubRepoOwner: 'Acme',
        githubRepoName: 'web',
    }),
    findProfile: async ({ userId, repoKey }) =>
        userId === 'u1' && repoKey === 'github/acme/web'
            ? {
                  fileKey: 'users/u1/browser-profiles/github/acme/web.tar.gz',
                  sizeBytes: TAR.byteLength,
              }
            : null,
    load: async () => TAR,
    ...overrides,
})

describe('restoreBrowserProfile (DV2-B)', () => {
    it('writes the kept profile into the sandbox and unpacks it', async () => {
        const sandbox = fakeSandbox()
        expect(await restoreBrowserProfile({ sandbox, sessionId: 's1', store: store() })).toBe('ok')
        expect(sandbox.writes).toHaveLength(1)
        expect(sandbox.writes[0]?.size).toBe(TAR.byteLength)
        expect(sandbox.writes[0]?.path).toMatch(
            /^\/tmp\/december-profile-restore-[0-9a-f-]+\.tar\.gz$/
        )
        expect(sandbox.runs[0]?.command).toBe(RESTORE_PROFILE_SCRIPT)
        // the path goes in an env var
        expect(sandbox.runs[0]?.envs).toEqual({ TAR: sandbox.writes[0]?.path as string })
    })

    it('does nothing when no profile is kept for this repository', async () => {
        const sandbox = fakeSandbox()
        const other = store({
            findSession: async () => ({
                userId: 'u1',
                githubRepoOwner: 'acme',
                githubRepoName: 'api',
            }),
        })
        expect(await restoreBrowserProfile({ sandbox, sessionId: 's1', store: other })).toBe('none')
        expect(sandbox.writes).toHaveLength(0)
        expect(sandbox.runs).toHaveLength(0)
    })

    it('never throws: a store error or a missing object is a failed restore', async () => {
        const sandbox = fakeSandbox()
        const broken = store({
            findProfile: async () => {
                throw new Error('db down')
            },
        })
        expect(await restoreBrowserProfile({ sandbox, sessionId: 's1', store: broken })).toBe(
            'failed'
        )
        const missing = store({ load: async () => null })
        expect(await restoreBrowserProfile({ sandbox, sessionId: 's1', store: missing })).toBe(
            'failed'
        )
        expect(sandbox.writes).toHaveLength(0)
    })

    it('keeps a profile that is in use', async () => {
        const sandbox = fakeSandbox('DECEMBER_PROFILE_RESTORE:kept\n')
        expect(await restoreBrowserProfile({ sandbox, sessionId: 's1', store: store() })).toBe(
            'kept'
        )
    })

    it('reads the marker line', () => {
        expect(parseRestoreOutput('DECEMBER_PROFILE_RESTORE:ok')).toBe('ok')
        expect(parseRestoreOutput('DECEMBER_PROFILE_RESTORE:kept')).toBe('kept')
        expect(parseRestoreOutput('DECEMBER_PROFILE_RESTORE:failed')).toBe('failed')
        expect(parseRestoreOutput('')).toBe('failed')
    })

    it('never replaces a profile in use and unpacks into a private folder', () => {
        expect(RESTORE_PROFILE_SCRIPT).toContain('if [ -d "$PROFILE/Default" ]')
        expect(RESTORE_PROFILE_SCRIPT).toContain('chmod 700 "$PROFILE"')
        expect(RESTORE_PROFILE_SCRIPT).toContain('rm -f "$TAR"')
    })
})
