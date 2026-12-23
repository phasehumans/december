import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import {
    cloneRepo,
    COMPLETE_HISTORY_COMMAND,
    SHALLOW_CLONE_DEPTH,
    updateRepoCommand,
} from '../../src/repo-clone'
import {
    DETECT_INSTALL_COMMAND,
    installCommandsFor,
    projectCommandsOf,
    runSetupCommands,
    setupFailedNote,
    setupKey,
} from '../../src/repo-setup'
import {
    needsSnapshot,
    SNAPSHOT_FRESH_MS,
    SNAPSHOT_MAX_AGE_MS,
    SNAPSHOT_TIDY_COMMAND,
    usableSnapshot,
} from '../../src/repo-snapshot'
import { percentile, RUN_TIMING_KEY, runTiming } from '../../src/run-timing'
import { startWarmComputer, takeWarmComputer } from '../../src/warm-computer'

import type { RepoSetup } from '../../src/repo-setup'

/** F0, F3, F7, F8, F9: the parts of a faster start, against real git repos on this disk */

let dir = ''
const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const bash = (cwd: string, command: string) =>
    spawnSync('bash', ['-c', command], { cwd, encoding: 'utf8' })
const commit = (cwd: string, file: string, text: string) => {
    writeFileSync(path.join(cwd, file), text)
    git(cwd, 'add', '-A')
    git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t.dev', 'commit', '-qm', `change ${file}`)
}

beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'december-start-'))
    const origin = path.join(dir, 'origin')
    mkdirSync(origin)
    git(origin, 'init', '-q', '-b', 'main')
    for (let i = 0; i < SHALLOW_CLONE_DEPTH + 5; i++) commit(origin, 'a.txt', `v${i}`)
    writeFileSync(path.join(origin, '.gitignore'), 'node_modules/\n')
    commit(origin, 'package-lock.json', '{}')
    git(origin, 'branch', 'other')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('short clone (F3)', () => {
    it('asks for the newest commits only when told to', async () => {
        const calls: string[] = []
        const sandbox = {
            commands: {
                run: async (cmd: string) => {
                    calls.push(cmd)
                    return { exitCode: 0, stdout: 'main\n' }
                },
            },
        }
        await cloneRepo({
            sandbox,
            cloneUrl: 'https://github.com/acme/web.git',
            repoLabel: 'acme/web',
            branch: 'main',
            envs: {},
            shallow: true,
        })
        expect(calls[0]).toBe(
            `git clone --depth ${SHALLOW_CLONE_DEPTH} -b 'main' -- 'https://github.com/acme/web.git' /workspace`
        )
    })

    it('gets the full history and every branch afterwards', () => {
        const url = `file://${dir}/origin`
        git(dir, 'clone', '-q', '--depth', String(SHALLOW_CLONE_DEPTH), url, 'work')
        const work = path.join(dir, 'work')
        expect(git(work, 'rev-parse', '--is-shallow-repository')).toBe('true')

        expect(bash(work, COMPLETE_HISTORY_COMMAND).status).toBe(0)
        expect(git(work, 'rev-parse', '--is-shallow-repository')).toBe('false')
        expect(git(work, 'rev-list', '--count', 'HEAD')).toBe(
            git(path.join(dir, 'origin'), 'rev-list', '--count', 'HEAD')
        )
        expect(git(work, 'branch', '-r')).toContain('origin/other')
        // a second time, on the complete repo, changes nothing and does not fail
        expect(bash(work, COMPLETE_HISTORY_COMMAND).status).toBe(0)
    })
})

describe('updating a kept copy (F8)', () => {
    const work = () => path.join(dir, 'work')
    const update = (branch?: string) =>
        bash(work(), updateRepoCommand({ cloneUrl: `file://${dir}/origin`, branch }))

    beforeEach(() => {
        git(dir, 'clone', '-q', `file://${dir}/origin`, 'work')
        mkdirSync(path.join(work(), 'node_modules'))
        writeFileSync(path.join(work(), 'node_modules/kept.js'), '1')
    })

    it('goes to the newest commit, and keeps the packages', () => {
        commit(path.join(dir, 'origin'), 'a.txt', 'newest')
        const result = update('main')
        expect(result.stderr).toBe('')
        expect(result.stdout.trim()).toBe('REPO_UPDATED main')
        expect(readFileSync(path.join(work(), 'a.txt'), 'utf8')).toBe('newest')
        expect(existsSync(path.join(work(), 'node_modules/kept.js'))).toBe(true)
        expect(git(work(), 'status', '--porcelain')).toBe('')
    })

    it('says when the packages changed', () => {
        commit(path.join(dir, 'origin'), 'package-lock.json', '{"v":2}')
        expect(update('main').stdout).toContain('REPO_LOCKFILES_CHANGED')
    })

    it('finds the default branch by itself, and takes another branch when asked', () => {
        expect(update().stdout.trim()).toBe('REPO_UPDATED main')
        expect(update('other').stdout.trim()).toBe('REPO_UPDATED other')
    })

    it('fails when the user can no longer read the repository', () => {
        const result = bash(
            work(),
            updateRepoCommand({ cloneUrl: `file://${dir}/gone`, branch: 'main' })
        )
        expect(result.status).not.toBe(0)
        expect(result.stdout).not.toContain('REPO_UPDATED')
    })
})

describe('setup commands (F7)', () => {
    const localSandbox = (ran: string[]) => ({
        commands: {
            run: async (cmd: string) => {
                ran.push(cmd)
                const result = bash(dir, cmd)
                if (result.status) {
                    throw Object.assign(new Error(`exit status ${result.status}`), result)
                }
                return { exitCode: 0, stdout: result.stdout }
            },
        },
    })

    it('runs in order and stops at the first that fails, with its output', async () => {
        const ran: string[] = []
        const result = await runSetupCommands({
            sandbox: localSandbox(ran),
            commands: ['true', 'echo no such package >&2; exit 3', 'echo never'],
        })
        expect(ran).toHaveLength(2)
        expect(result.ok).toBe(false)
        expect(result.failed?.output).toBe('no such package')
    })

    it('runs nothing after a stop', async () => {
        const ran: string[] = []
        const stop = new AbortController()
        stop.abort()
        const sandbox = localSandbox(ran)
        const result = await runSetupCommands({ sandbox, commands: ['true'], signal: stop.signal })
        expect(result.ok).toBe(false)
        expect(ran).toEqual([])
    })

    it('reads the install from the lockfile', () => {
        expect(bash(path.join(dir, 'origin'), DETECT_INSTALL_COMMAND).stdout.trim()).toBe('npm ci')
        expect(bash(dir, DETECT_INSTALL_COMMAND).stdout.trim()).toBe('')
    })

    describe('.december/setup.sh (#692)', () => {
        const repoWith = (name: string, script: string) => {
            const repo = path.join(dir, name)
            mkdirSync(path.join(repo, '.december'), { recursive: true })
            writeFileSync(path.join(repo, 'package-lock.json'), '{}')
            writeFileSync(path.join(repo, '.december/setup.sh'), script)
            return {
                repo,
                sandbox: {
                    commands: {
                        run: async (cmd: string) => {
                            const result = bash(repo, cmd)
                            if (result.status) {
                                throw Object.assign(new Error('exit'), result)
                            }
                            return { exitCode: 0, stdout: result.stdout }
                        },
                    },
                },
            }
        }

        it('comes after the saved commands and before the lockfile, and runs', async () => {
            const { repo, sandbox } = repoWith('scripted', 'echo ready > made.txt\n')
            expect(await installCommandsFor({ sandbox, saved: ['make'] })).toEqual(['make'])
            const commands = await installCommandsFor({ sandbox, saved: [] })
            expect(commands).toEqual(['bash .december/setup.sh'])
            expect(await runSetupCommands({ sandbox, commands })).toEqual({ ok: true })
            expect(readFileSync(path.join(repo, 'made.txt'), 'utf8')).toBe('ready\n')
        })

        it('tells the agent the end of the output when it fails', async () => {
            const { sandbox } = repoWith('broken', 'echo no database >&2\nexit 4\n')
            const commands = await installCommandsFor({ sandbox, saved: [] })
            const result = await runSetupCommands({ sandbox, commands })
            expect(result.ok).toBe(false)
            const note = setupFailedNote(result.failed!)
            expect(note).toContain('bash .december/setup.sh')
            expect(note).toContain('no database')
        })

        it('makes a kept copy run the setup again when it changes', () => {
            expect(updateRepoCommand({ cloneUrl: 'x' })).toContain("'.december/setup.sh'")
        })
    })
})

describe('kept images (F8)', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    const template = 'december-dev'
    const setup = (over: Partial<RepoSetup> = {}): RepoSetup => ({
        commands: ['bun install'],
        testCommand: null,
        lintCommand: null,
        typecheckCommand: null,
        devCommand: null,
        snapshotId: 'image-1',
        snapshotKey: setupKey({ template, commands: ['bun install'] }),
        snapshotAt: new Date(now - 1000),
        ...over,
    })

    it('is used only for the same template and commands, and only for a week', () => {
        expect(usableSnapshot({ setup: setup(), template, now })).toEqual({
            snapshotId: 'image-1',
        })
        expect(usableSnapshot({ setup: setup(), template: 'other', now })).toBeNull()
        expect(usableSnapshot({ setup: setup({ commands: ['npm ci'] }), template, now })).toBeNull()
        const old = setup({ snapshotAt: new Date(now - SNAPSHOT_MAX_AGE_MS - 1) })
        expect(usableSnapshot({ setup: old, template, now })).toBeNull()
    })

    it('is made for saved commands or from the second session on, and again after a day', () => {
        expect(needsSnapshot({ setup: null, template, sessions: 1, now })).toBe(false)
        expect(needsSnapshot({ setup: null, template, sessions: 2, now })).toBe(true)
        const unmade = setup({ snapshotId: null })
        expect(needsSnapshot({ setup: unmade, template, sessions: 1, now })).toBe(true)
        expect(needsSnapshot({ setup: setup(), template, sessions: 5, now })).toBe(false)
        const old = setup({ snapshotAt: new Date(now - SNAPSHOT_FRESH_MS - 1) })
        expect(needsSnapshot({ setup: old, template, sessions: 5, now })).toBe(true)
    })

    it('gives the agent the saved commands and never the image', () => {
        expect(projectCommandsOf(setup({ testCommand: 'bun test' }))).toEqual({
            setup: 'bun install',
            test: 'bun test',
        })
        expect(projectCommandsOf(setup({ commands: [] }))).toBeUndefined()
    })
})

/** the few redis commands of the warm computer, with the two scripts */
const fakeRedis = () => {
    const values = new Map<string, string>()
    return {
        values,
        get: async (key: string) => values.get(key) ?? null,
        set: async (key: string, value: string, ...args: unknown[]) => {
            if (args.includes('NX') && values.has(key)) return null
            values.set(key, value)
            return 'OK'
        },
        eval: async (script: string, _keys: number, key: string, mine: string, next?: string) => {
            if (values.get(key) !== mine) return 0
            if (script.includes('"del"')) values.delete(key)
            else values.set(key, next!)
            return script.includes('"del"') ? 1 : 'OK'
        },
    }
}

describe('warm computer (F9)', () => {
    const request = {
        userId: 'u1',
        repoUrl: 'https://github.com/acme/web',
        gitProvider: 'GITHUB' as const,
        branch: 'main',
    }
    const computer = {
        sandboxId: 'sb-1',
        hasInstall: true,
        lockfilesChanged: false,
        branch: 'main',
        readAt: 1,
    }
    const base = { request, template: 't', hasRoom: async () => true }

    it('is taken by one session only', async () => {
        const redis = fakeRedis()
        expect(await startWarmComputer({ ...base, redis, make: async () => computer })).toBe(
            'READY'
        )
        const taken = await Promise.all([
            takeWarmComputer({ request, redis }),
            takeWarmComputer({ request, redis }),
        ])
        expect(taken.filter(Boolean)).toEqual([computer])
    })

    it('waits for a redis connection that is still opening', async () => {
        const store = fakeRedis()
        const refusing = () => {
            const listeners = new Map<string, () => void>()
            const client = {
                ...store,
                status: 'connecting',
                once: (event: string, run: () => void) => listeners.set(event, run),
                off: (event: string) => listeners.delete(event),
            }
            for (const name of ['get', 'set', 'eval'] as const) {
                client[name] = (async (...args: any[]) => {
                    if (client.status !== 'ready') throw new Error("Stream isn't writeable")
                    return (store[name] as any)(...args)
                }) as any
            }
            setTimeout(() => {
                client.status = 'ready'
                listeners.get('ready')?.()
            }, 5)
            return client
        }
        const make = async () => computer
        expect(await startWarmComputer({ ...base, redis: refusing(), make })).toBe('READY')
        expect(await takeWarmComputer({ request, redis: refusing() })).toEqual(computer)
    })

    it('is never given to another user or another repository', async () => {
        const redis = fakeRedis()
        await startWarmComputer({ ...base, redis, make: async () => computer })
        const otherUser = { ...request, userId: 'u2' }
        const otherRepo = { ...request, repoUrl: 'https://github.com/acme/api' }
        expect(await takeWarmComputer({ request: otherUser, redis })).toBeNull()
        expect(await takeWarmComputer({ request: otherRepo, redis })).toBeNull()
        expect(redis.values.size).toBe(1)
    })

    it('is waited for while it starts', async () => {
        const redis = fakeRedis()
        let finish = (_: typeof computer) => {}
        const make = () => new Promise<typeof computer>((resolve) => (finish = resolve))
        const started = startWarmComputer({ ...base, redis, make })
        // the job came first: it holds the place before the session looks
        while (redis.values.size === 0) await Promise.resolve()
        const taken = takeWarmComputer({
            request,
            redis,
            sleep: async () => {
                finish(computer)
                await started
            },
        })
        expect(await taken).toEqual(computer)
    })

    it('is stopped when the session gave up waiting, and when nobody came', async () => {
        const redis = fakeRedis()
        const killed: string[] = []
        const kill = async (id: string) => void killed.push(id)
        const late = await startWarmComputer({
            ...base,
            redis,
            kill,
            make: async () => {
                expect(await takeWarmComputer({ request, redis, waitMs: 0 })).toBeNull()
                return computer
            },
        })
        expect(late).toBe('FAILED')
        expect(killed).toEqual(['sb-1'])

        await startWarmComputer({ ...base, redis, kill, make: async () => computer, keepMs: 5 })
        await new Promise((resolve) => setTimeout(resolve, 40))
        expect(killed).toEqual(['sb-1', 'sb-1'])
        expect(redis.values.size).toBe(0)
    })

    it('a start that failed leaves the place free, and a full account starts none', async () => {
        const redis = fakeRedis()
        const make = async () => {
            throw new Error('no')
        }
        expect(await startWarmComputer({ ...base, redis, make })).toBe('FAILED')
        expect(redis.values.size).toBe(0)
        const full = { ...base, redis, make, hasRoom: async () => false }
        expect(await startWarmComputer(full)).toBe('SKIPPED')
    })
})

describe('run timing (F0)', () => {
    it('counts tools that ran together once, and keeps names and numbers only', async () => {
        const lines: string[] = []
        const redis = {
            lpush: async (key: string, value: string) => lines.push(`${key} ${value}`),
            ltrim: async () => 'OK',
        }
        let clock = Date.now()
        runTiming.start({ sessionId: 's1' })
        runTiming.setSource('s1', 'snapshot')
        await runTiming.step('s1', 'computer', async () => 1)
        const watch = runTiming.watch('s1', () => clock)
        const at = (ms: number, event: unknown) => {
            clock += ms
            watch(event)
        }
        at(0, { type: 'TurnStart' })
        at(100, { type: 'ToolCallStart', toolCall: { id: 'a', input: 'cat secret' } })
        at(0, { type: 'ToolCallStart', toolCall: { id: 'b' } })
        at(50, { type: 'ToolCallResult', result: { toolCallId: 'a' } })
        at(50, { type: 'ToolCallResult', result: { toolCallId: 'b' } })
        at(0, { type: 'TurnEnd' })
        const timing = await runTiming.finish({ sessionId: 's1', redis })
        expect(timing).toMatchObject({
            source: 'snapshot',
            modelMs: 100,
            modelTurns: 1,
            toolMs: 100,
            toolCalls: 2,
        })
        expect(lines[0]).toStartWith(RUN_TIMING_KEY)
        expect(lines[0]).not.toContain('secret')
        expect(await runTiming.finish({ sessionId: 's1', redis })).toBeNull()
    })

    it('gives the middle and the slow end of a list', () => {
        expect(percentile([3, 1, 2], 0.5)).toBe(2)
        expect(percentile([], 0.9)).toBeNull()
    })
})

describe('kept image tidy', () => {
    // a session from the image skips the setup, so files the setup made must stay
    it('resets tracked files but keeps the untracked files the setup made', () => {
        expect(SNAPSHOT_TIDY_COMMAND).toContain('git reset -q --hard')
        expect(SNAPSHOT_TIDY_COMMAND).not.toContain('git clean')
        expect(SNAPSHOT_TIDY_COMMAND).toContain('>> .git/info/exclude')
    })
})
