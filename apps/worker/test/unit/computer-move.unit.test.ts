import { describe, expect, it } from 'bun:test'

import {
    COMPUTER_OS_ID,
    MOVE_ARCHIVE_MAX_BYTES,
    OS_ID_COMMAND,
    PACK_WORKSPACE_SCRIPT,
    REMOVE_ARCHIVE_COMMAND,
    UNPACK_WORKSPACE_SCRIPT,
    moveToNewComputer,
    needsMove,
    parseOsId,
    parsePackOutput,
    parseUnpackOutput,
    readOsId,
} from '../../src/computer-move'

import type { ComputerMoveDeps, MoveSandbox } from '../../src/computer-move'

const ARCHIVE = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4])

type Run = { command: string; envs?: Record<string, string> }

/** a sandbox that answers each script with the output given for it */
const fakeSandbox = (
    answers: {
        os?: string
        pack?: string
        unpack?: string
        read?: () => Promise<Uint8Array>
        write?: () => Promise<unknown>
    } = {}
) => {
    const runs: Run[] = []
    const writes: Array<{ path: string; size: number }> = []
    const reads: string[] = []
    const sandbox = {
        runs,
        writes,
        reads,
        commands: {
            run: async (command: string, options?: { envs?: Record<string, string> }) => {
                runs.push({ command, envs: options?.envs })
                if (command === OS_ID_COMMAND) return { exitCode: 0, stdout: answers.os ?? '' }
                if (command === PACK_WORKSPACE_SCRIPT) {
                    return { exitCode: 0, stdout: answers.pack ?? '' }
                }
                if (command === UNPACK_WORKSPACE_SCRIPT) {
                    return { exitCode: 0, stdout: answers.unpack ?? '' }
                }
                return { exitCode: 0, stdout: '' }
            },
        },
        files: {
            read: async (path: string) => {
                reads.push(path)
                return answers.read ? answers.read() : ARCHIVE
            },
            write: async (path: string, data: ArrayBuffer) => {
                writes.push({ path, size: data.byteLength })
                if (answers.write) await answers.write()
            },
        },
    }
    return sandbox
}

const commandsOf = (sandbox: { runs: Run[] }) => sandbox.runs.map((run) => run.command)

/** the deps of a move, and what was done with them */
const fakeDeps = (
    options: {
        fresh?: ReturnType<typeof fakeSandbox>
        startFails?: boolean
        pointFailsFor?: string
    } = {}
) => {
    const fresh = options.fresh ?? fakeSandbox({ unpack: 'DECEMBER_MOVE_UNPACK:ok\n' })
    const log: string[] = []
    const events: Array<Record<string, unknown>> = []
    const deps: ComputerMoveDeps = {
        startNew: async () => {
            log.push('start')
            if (options.startFails) throw new Error('no computer')
            return { sandboxId: 'new-box', sandbox: fresh as MoveSandbox }
        },
        pointSessionAt: async (sandboxId) => {
            log.push(`point:${sandboxId}`)
            return sandboxId !== options.pointFailsFor
        },
        stop: async ({ sandboxId }) => {
            log.push(`stop:${sandboxId}`)
        },
        publish: async (event) => {
            events.push(event)
        },
    }
    return { deps, fresh, log, events }
}

const debianBox = (answers: Parameters<typeof fakeSandbox>[0] = {}) =>
    fakeSandbox({ os: 'debian\n', pack: `DECEMBER_MOVE_PACK:${ARCHIVE.byteLength}\n`, ...answers })

describe('parseOsId', () => {
    it('reads the ID with or without quotes', () => {
        expect(parseOsId('debian\n')).toBe('debian')
        expect(parseOsId('"ubuntu"\n')).toBe('ubuntu')
        expect(parseOsId("'Ubuntu'")).toBe('ubuntu')
        expect(parseOsId('\n  rhel \n')).toBe('rhel')
    })

    it('is null for no output or a value that is not an ID', () => {
        expect(parseOsId('')).toBeNull()
        expect(parseOsId('\n\n')).toBeNull()
        expect(parseOsId('two words')).toBeNull()
        expect(parseOsId('$(rm)')).toBeNull()
    })
})

describe('needsMove', () => {
    it('moves a computer of another system only', () => {
        expect(COMPUTER_OS_ID).toBe('ubuntu')
        expect(needsMove('debian')).toBe(true)
        expect(needsMove('ubuntu')).toBe(false)
        // a system that could not be read is no reason to move
        expect(needsMove(null)).toBe(false)
    })
})

describe('the scripts', () => {
    it('reads the ID from /etc/os-release', () => {
        expect(OS_ID_COMMAND).toContain('/etc/os-release')
        expect(OS_ID_COMMAND).toContain('^ID=')
    })

    it('packs /workspace without node_modules into $TAR and prints its size', () => {
        expect(PACK_WORKSPACE_SCRIPT).toContain('--exclude=node_modules')
        expect(PACK_WORKSPACE_SCRIPT).toContain('-C /workspace .')
        expect(PACK_WORKSPACE_SCRIPT).toContain('"$TAR"')
        expect(PACK_WORKSPACE_SCRIPT).toContain('stat -c %s "$TAR"')
        // tar's 1 (a file changed while read) is still a good archive
        expect(PACK_WORKSPACE_SCRIPT).toContain('[ "$CODE" -gt 1 ]')
    })

    it("empties /workspace before it unpacks, and keeps the files the user's", () => {
        const lines = UNPACK_WORKSPACE_SCRIPT.split('\n')
        const empty = lines.findIndex((line) => line.startsWith('find /workspace -mindepth 1'))
        const unpack = lines.findIndex((line) => line.startsWith('tar -xzf "$TAR" -C /workspace'))
        expect(empty).toBeGreaterThanOrEqual(0)
        expect(unpack).toBeGreaterThan(empty)
        expect(UNPACK_WORKSPACE_SCRIPT).toContain('--no-same-owner')
        expect(UNPACK_WORKSPACE_SCRIPT).not.toContain('sudo')
        expect(UNPACK_WORKSPACE_SCRIPT).toContain('rm -f "$TAR"')
    })

    it('reads the outputs of the scripts', () => {
        expect(parsePackOutput('DECEMBER_MOVE_PACK:1234\n')).toBe(1234)
        expect(parsePackOutput('noise\nDECEMBER_MOVE_PACK:9\n')).toBe(9)
        expect(parsePackOutput('DECEMBER_MOVE_PACK:failed\n')).toBeNull()
        expect(parsePackOutput('DECEMBER_MOVE_PACK:0\n')).toBeNull()
        expect(parsePackOutput('')).toBeNull()
        expect(parseUnpackOutput('DECEMBER_MOVE_UNPACK:ok\n')).toBe(true)
        expect(parseUnpackOutput('DECEMBER_MOVE_UNPACK:failed\n')).toBe(false)
        expect(parseUnpackOutput('')).toBe(false)
    })
})

describe('readOsId', () => {
    it('is null when the command throws with no output', async () => {
        const sandbox: MoveSandbox = {
            commands: {
                run: async () => {
                    throw new Error('exit 1')
                },
            },
        }
        expect(await readOsId(sandbox)).toBeNull()
    })

    it('keeps `this` of the commands object', async () => {
        const commands = {
            answer: 'ubuntu\n',
            async run(this: { answer: string }) {
                return { exitCode: 0, stdout: this.answer }
            },
        }
        expect(await readOsId({ commands } as unknown as MoveSandbox)).toBe('ubuntu')
    })
})

describe('moveToNewComputer (DB1-B)', () => {
    it('does nothing on an Ubuntu computer', async () => {
        const old = fakeSandbox({ os: 'ubuntu\n' })
        const { deps, log, events } = fakeDeps()
        const moved = await moveToNewComputer({
            sessionId: 's1',
            oldSandbox: old,
            oldSandboxId: 'old-box',
            deps,
        })
        expect(moved).toBeNull()
        expect(commandsOf(old)).toEqual([OS_ID_COMMAND])
        expect(log).toEqual([])
        expect(events).toEqual([])
    })

    it('does nothing when the system cannot be read', async () => {
        const old = fakeSandbox({ os: '' })
        const { deps, log } = fakeDeps()
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(log).toEqual([])
    })

    it('moves the files of a Debian computer, then stops the old one', async () => {
        const old = debianBox()
        const { deps, fresh, log, events } = fakeDeps()
        const moved = await moveToNewComputer({
            sessionId: 's1',
            oldSandbox: old,
            oldSandboxId: 'old-box',
            deps,
        })
        expect(moved).toEqual({ sandboxId: 'new-box' })

        // packed in the old computer, read, and its archive removed there
        const tar = old.runs.find((run) => run.command === PACK_WORKSPACE_SCRIPT)?.envs?.TAR
        expect(tar).toMatch(/^\/tmp\/december-move-[0-9a-f-]+\.tar\.gz$/)
        expect(old.reads).toEqual([tar as string])
        expect(commandsOf(old)).toEqual([
            OS_ID_COMMAND,
            PACK_WORKSPACE_SCRIPT,
            REMOVE_ARCHIVE_COMMAND,
        ])

        // written into the new computer and unpacked there
        expect(fresh.writes).toEqual([{ path: tar as string, size: ARCHIVE.byteLength }])
        expect(fresh.runs).toEqual([
            { command: UNPACK_WORKSPACE_SCRIPT, envs: { TAR: tar as string } },
        ])

        // the session stays on the old computer until the files are in the new one, and
        // the old computer stops last
        expect(log).toEqual(['start', 'point:old-box', 'point:new-box', 'stop:old-box'])
        expect(events.map((event) => [event.state, event.label])).toEqual([
            ['running', 'Moving to a new computer'],
            ['done', 'Moved to a new computer'],
        ])
    })

    it('keeps the old computer when the packed workspace is too big', async () => {
        const old = debianBox({ pack: `DECEMBER_MOVE_PACK:${MOVE_ARCHIVE_MAX_BYTES + 1}\n` })
        const { deps, log, events } = fakeDeps()
        const moved = await moveToNewComputer({
            sessionId: 's1',
            oldSandbox: old,
            oldSandboxId: 'old-box',
            deps,
        })
        expect(moved).toBeNull()
        expect(old.reads).toEqual([])
        expect(commandsOf(old)).toContain(REMOVE_ARCHIVE_COMMAND)
        expect(log).toEqual([])
        expect(events.at(-1)?.label).toBe('Started computer')
    })

    it('takes the cap it is given', async () => {
        const old = debianBox()
        const { deps, log } = fakeDeps()
        const moved = await moveToNewComputer({
            sessionId: 's1',
            oldSandbox: old,
            oldSandboxId: 'old-box',
            deps,
            maxBytes: ARCHIVE.byteLength - 1,
        })
        expect(moved).toBeNull()
        expect(log).toEqual([])
    })

    it('keeps the old computer when the pack fails', async () => {
        const old = debianBox({ pack: 'DECEMBER_MOVE_PACK:failed\n' })
        const { deps, log } = fakeDeps()
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(log).toEqual([])
    })

    it('keeps the old computer when the archive cannot be read, or is short', async () => {
        const unreadable = debianBox({
            read: async () => {
                throw new Error('timeout')
            },
        })
        const first = fakeDeps()
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: unreadable,
                oldSandboxId: 'old-box',
                deps: first.deps,
            })
        ).toBeNull()
        expect(first.log).toEqual([])
        expect(commandsOf(unreadable)).toContain(REMOVE_ARCHIVE_COMMAND)

        const short = debianBox({ read: async () => ARCHIVE.slice(0, 3) })
        const second = fakeDeps()
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: short,
                oldSandboxId: 'old-box',
                deps: second.deps,
            })
        ).toBeNull()
        expect(second.log).toEqual([])
    })

    it('keeps the old computer when no new computer starts', async () => {
        const old = debianBox()
        const { deps, log } = fakeDeps({ startFails: true })
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(log).toEqual(['start'])
    })

    it('stops the new computer, never the old one, when the unpack fails', async () => {
        const old = debianBox()
        const { deps, log } = fakeDeps({
            fresh: fakeSandbox({ unpack: 'DECEMBER_MOVE_UNPACK:failed\n' }),
        })
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(log).toEqual(['start', 'point:old-box', 'stop:new-box'])
    })

    it('stops the new computer when the archive cannot be written into it', async () => {
        const old = debianBox()
        const fresh = fakeSandbox({
            unpack: 'DECEMBER_MOVE_UNPACK:ok\n',
            write: async () => {
                throw new Error('upload failed')
            },
        })
        const { deps, log } = fakeDeps({ fresh })
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(fresh.runs).toEqual([])
        expect(log).toEqual(['start', 'point:old-box', 'stop:new-box'])
    })

    it('stops the new computer when the session cannot point back at the old one', async () => {
        const old = debianBox()
        const { deps, fresh, log } = fakeDeps({ pointFailsFor: 'old-box' })
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(fresh.writes).toEqual([])
        expect(log).toEqual(['start', 'point:old-box', 'stop:new-box'])
    })

    it('keeps the old computer when the session cannot point at the new one', async () => {
        const old = debianBox()
        const { deps, log } = fakeDeps({ pointFailsFor: 'new-box' })
        expect(
            await moveToNewComputer({
                sessionId: 's1',
                oldSandbox: old,
                oldSandboxId: 'old-box',
                deps,
            })
        ).toBeNull()
        expect(log).toEqual(['start', 'point:old-box', 'point:new-box', 'stop:new-box'])
    })
})
