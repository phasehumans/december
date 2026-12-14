import { describe, expect, it } from 'bun:test'

import { gitAuthEnv, resolveUserAppToken, toRepoPath } from '../../src/git-remote'
import { RepoCloneError, cloneFailureReason, cloneRepo, scrubGitOutput } from '../../src/repo-clone'

/**
 * S1, S3, R4 of the repo and git review: the computer clones with a token of the user's own
 * GitHub App install, the token never lands in .git/config, and a failed clone stops the
 * run with a card that says why.
 */

type Call = { cmd: string; envs?: Record<string, string> }

const fakeSandbox = (answers: Array<{ exitCode?: number; stdout?: string; stderr?: string }>) => {
    const calls: Call[] = []
    let i = 0
    return {
        calls,
        sandbox: {
            commands: {
                run: async (cmd: string, opts?: { envs?: Record<string, string> }) => {
                    calls.push({ cmd, envs: opts?.envs })
                    return answers[i++] ?? { exitCode: 0, stdout: '' }
                },
            },
        },
    }
}

describe('gitAuthEnv', () => {
    it('puts a github token in a header for one command', () => {
        const envs = gitAuthEnv({ token: 'ghs_abc', provider: 'GITHUB' })
        expect(envs.GIT_TERMINAL_PROMPT).toBe('0')
        expect(envs.GIT_CONFIG_COUNT).toBe('1')
        expect(envs.GIT_CONFIG_KEY_0).toBe('http.extraHeader')
        const basic = Buffer.from('x-access-token:ghs_abc').toString('base64')
        expect(envs.GIT_CONFIG_VALUE_0).toBe(`Authorization: Basic ${basic}`)
    })

    it('uses oauth2 as the user on gitlab', () => {
        const envs = gitAuthEnv({ token: 'glpat', provider: 'GITLAB' })
        const basic = Buffer.from('oauth2:glpat').toString('base64')
        expect(envs.GIT_CONFIG_VALUE_0).toBe(`Authorization: Basic ${basic}`)
    })

    it('with no token only stops git from asking for a password', () => {
        expect(gitAuthEnv({ token: null, provider: 'GITHUB' })).toEqual({
            GIT_TERMINAL_PROMPT: '0',
        })
    })
})

describe('toRepoPath', () => {
    it('reads owner/name from a github url', () => {
        expect(toRepoPath({ repoUrl: 'https://github.com/acme/web.git', provider: 'GITHUB' })).toBe(
            'acme/web'
        )
    })

    it('gives null with no url', () => {
        expect(toRepoPath({ repoUrl: null, provider: 'GITHUB' })).toBeNull()
    })
})

describe('resolveUserAppToken', () => {
    const deps = (
        over: Partial<Parameters<typeof resolveUserAppToken>[0]['deps'] & object> = {}
    ) => ({
        findInstallationId: async () => '42',
        userOwnsInstallation: async () => true,
        mintToken: async ({
            installationId,
            repoName,
        }: {
            installationId: string
            repoName: string
        }) => `tok-${installationId}-${repoName}`,
        ...over,
    })

    it('mints a token for one repo of the user own install', async () => {
        const token = await resolveUserAppToken({
            userId: 'u1',
            repoPath: 'acme/web',
            deps: deps(),
        })
        expect(token).toBe('tok-42-web')
    })

    it('refuses an install that belongs to someone else', async () => {
        const token = await resolveUserAppToken({
            userId: 'u1',
            repoPath: 'other/secret',
            deps: deps({ userOwnsInstallation: async () => false }),
        })
        expect(token).toBeNull()
    })

    it('gives null when the app is not on the repo', async () => {
        const token = await resolveUserAppToken({
            userId: 'u1',
            repoPath: 'acme/web',
            deps: deps({ findInstallationId: async () => null }),
        })
        expect(token).toBeNull()
    })

    it('gives null when github does not answer', async () => {
        const token = await resolveUserAppToken({
            userId: 'u1',
            repoPath: 'acme/web',
            deps: deps({
                findInstallationId: async () => {
                    throw new Error('network down')
                },
            }),
        })
        expect(token).toBeNull()
    })

    it('gives null with no app key', async () => {
        expect(
            await resolveUserAppToken({ userId: 'u1', repoPath: 'acme/web', deps: null })
        ).toBeNull()
    })
})

describe('cloneFailureReason', () => {
    it('names a missing branch', () => {
        const output =
            'warning: Could not find remote branch release-2 to clone.\nfatal: Remote branch release-2 not found in upstream origin'
        expect(cloneFailureReason({ output, branch: 'release-2' })).toBe(
            'Branch "release-2" does not exist.'
        )
    })

    it('says the repo cannot be seen on a refused or missing repo', () => {
        expect(
            cloneFailureReason({
                output: 'remote: Repository not found.\nfatal: repository not found',
            })
        ).toBe("December can't see this repository.")
        expect(
            cloneFailureReason({
                output: "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
            })
        ).toBe("December can't see this repository.")
    })

    it('falls back to the last git line as a sentence', () => {
        expect(cloneFailureReason({ output: 'fatal: destination path exists' })).toBe(
            'Destination path exists.'
        )
    })
})

describe('scrubGitOutput', () => {
    it('removes the user:token part of urls and the token', () => {
        const out = scrubGitOutput(
            "fatal: unable to access 'https://x-access-token:ghs_secret@github.com/a/b.git/' ghs_secret",
            'ghs_secret'
        )
        expect(out).not.toContain('ghs_secret')
        expect(out).toContain('https://github.com/a/b.git/')
    })
})

describe('cloneRepo', () => {
    const envs = gitAuthEnv({ token: 'ghs_abc', provider: 'GITHUB' })

    it('clones a plain url with the token in the envs and gives the branch', async () => {
        const { sandbox, calls } = fakeSandbox([
            { exitCode: 0 },
            { exitCode: 0, stdout: 'master\n' },
        ])
        const result = await cloneRepo({
            sandbox,
            cloneUrl: 'https://github.com/acme/web.git',
            repoLabel: 'acme/web',
            envs,
            token: 'ghs_abc',
        })
        expect(result.branch).toBe('master')
        expect(calls[0].cmd).toBe("git clone -- 'https://github.com/acme/web.git' /workspace")
        expect(calls[0].cmd).not.toContain('ghs_abc')
        expect(calls[0].envs).toEqual(envs)
    })

    it('throws the card words when the branch does not exist, with no fallback clone', async () => {
        const { sandbox, calls } = fakeSandbox([
            {
                exitCode: 128,
                stderr: 'fatal: Remote branch release-2 not found in upstream origin',
            },
        ])
        const error = await cloneRepo({
            sandbox,
            cloneUrl: 'https://github.com/acme/web.git',
            repoLabel: 'acme/web',
            branch: 'release-2',
            envs,
        }).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(RepoCloneError)
        expect((error as RepoCloneError).code).toBe('REPO_CLONE_FAILED')
        expect((error as RepoCloneError).message).toBe(
            'Could not clone acme/web. Branch "release-2" does not exist.'
        )
        expect(calls).toHaveLength(1)
    })

    it('reads the output the e2b sdk puts on a thrown error', async () => {
        const sandbox = {
            commands: {
                run: async () => {
                    throw Object.assign(new Error('exit status 128'), {
                        stderr: 'remote: Repository not found.',
                    })
                },
            },
        }
        const error = await cloneRepo({
            sandbox,
            cloneUrl: 'https://github.com/acme/private.git',
            repoLabel: 'acme/private',
            envs,
        }).catch((e: unknown) => e)
        expect((error as Error).message).toBe(
            "Could not clone acme/private. December can't see this repository."
        )
    })

    it('tries once more from an empty folder after a network failure', async () => {
        const { sandbox, calls } = fakeSandbox([
            { exitCode: 128, stderr: 'fatal: early EOF' },
            { exitCode: 0 },
            { exitCode: 0 },
            { exitCode: 0, stdout: 'main\n' },
        ])
        const result = await cloneRepo({
            sandbox,
            cloneUrl: 'https://github.com/acme/web.git',
            repoLabel: 'acme/web',
            branch: 'main',
            envs,
        })
        expect(result.branch).toBe('main')
        expect(calls.map((c) => c.cmd.split(' ')[0] + ' ' + c.cmd.split(' ')[1])).toEqual([
            'git clone',
            'find /workspace',
            'git clone',
            'git symbolic-ref',
        ])
    })
})
