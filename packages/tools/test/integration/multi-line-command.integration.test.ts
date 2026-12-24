import fs from 'node:fs'
import os from 'node:os'

import { describe, expect, test } from 'bun:test'

import {
    createLocalBashOperations,
    getCommandShell,
    resolveCommandShell,
} from '../../src/bash-operations'

// #694: cmd.exe ran the first line only, with exit code 0. These run real commands in the
// shell of this machine, on Windows too
const run = (command: string, shell = getCommandShell()) =>
    createLocalBashOperations({ shell }).exec(command, os.tmpdir(), { onData: () => {} })

const lines = (output: string) => output.trim().split(/\r?\n/)

describe('a command with more than one line (#694)', () => {
    test('runs every line', async () => {
        const res = await run('echo one\necho "two  words"\necho three')
        expect(res.exitCode).toBe(0)
        expect(lines(res.output)).toEqual(['one', 'two  words', 'three'])
    })

    test('gives the exit code of the last line', async () => {
        const res = await run('echo one\nexit 3')
        expect(lines(res.output)).toEqual(['one'])
        expect(res.exitCode).toBe(3)
    })

    test.skipIf(getCommandShell()?.name !== 'bash')('finds ls, head and grep', async () => {
        const res = await run('ls / | head -1 | grep -c .\nprintf "a\\nb\\n" | grep b')
        expect(res).toEqual({ exitCode: 0, output: '1\nb\n' })
    })

    // on Windows taskkill stopped the shell only: a dev server went on after a stop
    test.skipIf(getCommandShell()?.name !== 'bash')(
        'a stop ends what it started',
        async () => {
            const controller = new AbortController()
            let output = ''
            const stopped = createLocalBashOperations()
                .exec('sleep 20 &\necho $!\nbash -c "echo \\$\\$; sleep 21; true"', os.tmpdir(), {
                    signal: controller.signal,
                    onData: (chunk) => {
                        output += chunk
                        if (lines(output).length === 2) controller.abort()
                    },
                })
                .catch((error) => error.message)
            expect(await stopped).toBe('aborted')
            const pids = lines(output)
            expect(pids).toHaveLength(2)
            const left = await run(
                `for i in $(seq 40); do kill -0 ${pids.join(' ')} 2>/dev/null || break; sleep 0.1; done\n` +
                    `for pid in ${pids.join(' ')}; do kill -0 $pid 2>/dev/null && echo $pid; done; true`
            )
            expect(left.output).toBe('')
        },
        15_000
    )

    // only Windows has PowerShell as the shell of a machine without Git Bash
    describe.skipIf(process.platform !== 'win32')('PowerShell', () => {
        const powershell = resolveCommandShell({
            env: { SystemRoot: process.env.SystemRoot },
            isExecutable: (file) => file.endsWith('powershell.exe') && fs.existsSync(file),
        })

        test('runs every line and keeps the exit code of a program', async () => {
            expect(powershell?.name).toBe('powershell')
            const ok = await run('echo one\necho "two  words"', powershell)
            expect(ok.exitCode).toBe(0)
            expect(lines(ok.output)).toEqual(['one', 'two  words'])
            expect((await run('echo one\ncmd /c exit 7', powershell)).exitCode).toBe(7)
            expect((await run('Get-Item C:\\no-such-file', powershell)).exitCode).toBe(1)
        })
    })
})
