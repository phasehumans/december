import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import {
    createLocalBashOperations,
    getCommandShell,
    killProcessGroup,
} from '../../src/bash-operations'

// T1: the bash tool ran /bin/sh, which is dash on Ubuntu and Debian. These run real
// commands through the shell this machine resolves; they need bash to mean anything.
const hasBash = getCommandShell()?.name === 'bash'

const isAlive = (pid: number): boolean => {
    try {
        process.kill(pid, 0)
        return true
    } catch {
        // Intentionally swallowed: ESRCH means the process (or group) is gone
        return false
    }
}

const waitUntil = async (check: () => boolean, timeoutMs = 3_000): Promise<boolean> => {
    const end = performance.now() + timeoutMs
    while (performance.now() < end) {
        if (check()) return true
        await new Promise((r) => setTimeout(r, 20))
    }
    return check()
}

// Windows: no process groups and other paths. multi-line-command.integration.test.ts has its checks
const isWindows = process.platform === 'win32'

describe.skipIf(!hasBash)('the bash tool runs bash', () => {
    let dir: string
    const ops = createLocalBashOperations()
    const run = (command: string, env?: NodeJS.ProcessEnv) =>
        ops.exec(command, dir, { onData: () => {}, env })

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-shell-'))
        fs.writeFileSync(path.join(dir, 'x'), 'here\n')
        fs.writeFileSync(path.join(dir, 'vars.sh'), 'GREETING=hello\n')
    })

    afterAll(() => {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    test('[[ ]] works', async () => {
        const res = await run('[[ -f x ]] && echo yes')
        expect(res).toEqual({ exitCode: 0, output: 'yes\n' })
    })

    test('set -o pipefail works', async () => {
        const res = await run('set -o pipefail; false | true; echo "status $?"')
        expect(res).toEqual({ exitCode: 0, output: 'status 1\n' })
    })

    test('source works', async () => {
        const res = await run('source ./vars.sh && echo "$GREETING"')
        expect(res).toEqual({ exitCode: 0, output: 'hello\n' })
    })

    test.skipIf(isWindows)(
        'the old /bin/sh path is kept for a machine with no shell found',
        async () => {
            const sh = createLocalBashOperations({ shell: null })
            const res = await sh.exec('echo plain', dir, { onData: () => {} })
            expect(res).toEqual({ exitCode: 0, output: 'plain\n' })
        }
    )

    test.skipIf(isWindows)(
        'runs in the given cwd with the given env, and is not a login shell',
        async () => {
            const res = await run(
                'pwd; echo "$MARK"; shopt -q login_shell && echo login || echo plain',
                {
                    ...process.env,
                    MARK: 'from-env',
                }
            )
            expect(res.exitCode).toBe(0)
            const [cwd, mark, kind] = res.output.trim().split('\n')
            expect(fs.realpathSync(cwd!)).toBe(fs.realpathSync(dir))
            expect(mark).toBe('from-env')
            expect(kind).toBe('plain')
        }
    )

    test('a failing command keeps its exit code and its stderr', async () => {
        const res = await run('echo oops >&2; exit 7')
        expect(res).toEqual({ exitCode: 7, output: 'oops\n' })
    })

    test.skipIf(isWindows)('an abort stops the whole process group', async () => {
        const pidFile = path.join(dir, 'group.pid')
        const controller = new AbortController()
        // the shell and two children: all three share the group the shell leads
        const pending = ops.exec(`echo $$ > ${pidFile}; sleep 30 & sleep 30 & wait`, dir, {
            onData: () => {},
            signal: controller.signal,
        })
        expect(await waitUntil(() => fs.existsSync(pidFile) && fs.statSync(pidFile).size > 0)).toBe(
            true
        )
        const pid = Number(fs.readFileSync(pidFile, 'utf8').trim())
        expect(isAlive(-pid)).toBe(true)

        controller.abort()
        await expect(pending).rejects.toThrow('aborted')
        expect(await waitUntil(() => !isAlive(-pid))).toBe(true)
    })

    test.skipIf(isWindows)('killProcessGroup stops a command and what it started', async () => {
        const pidFile = path.join(dir, 'kill.pid')
        const pending = ops
            .exec(`echo $$ > ${pidFile}; sleep 30 & sleep 30 & wait`, dir, { onData: () => {} })
            .catch(() => null)
        expect(await waitUntil(() => fs.existsSync(pidFile) && fs.statSync(pidFile).size > 0)).toBe(
            true
        )
        const pid = Number(fs.readFileSync(pidFile, 'utf8').trim())

        killProcessGroup(pid)
        await pending
        expect(await waitUntil(() => !isAlive(-pid))).toBe(true)
    })
})
