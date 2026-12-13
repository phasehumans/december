import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'bun:test'

import {
    TASKS_COMMAND,
    TASKS_PARENTS_MARKER,
    TASKS_PORTS_MARKER,
    TASK_LOG_MAX_BYTES,
    buildTaskLogCommand,
    parseTaskLogOutput,
    parseTasksOutput,
} from '../../src/modules/sessioncommand/sessioncommand.utils'
import {
    readTerminalShellId,
    terminalShellChannel,
    toSocketDelivery,
    toTerminalDataDelivery,
} from '../../src/shared/socket-delivery'

// the Terminal review (computer and artifacts review, 2026-12-13): TM2-B shells, TM3-B processes
describe('shells over the socket (TM2-B)', () => {
    it('reads a shell id: Shell 1 when none, null when it is not s1 to s4', () => {
        expect(readTerminalShellId(undefined)).toBe('s1')
        expect(readTerminalShellId('s4')).toBe('s4')
        expect(readTerminalShellId('s5')).toBeNull()
        expect(readTerminalShellId('s1:x')).toBeNull()
        expect(readTerminalShellId(2)).toBeNull()
    })

    it('Shell 1 keeps the channel of before; the others add their id', () => {
        expect(terminalShellChannel('session_terminal_input', 'a', 's1')).toBe(
            'session_terminal_input:a'
        )
        expect(terminalShellChannel('session_terminal_input', 'a', 's3')).toBe(
            'session_terminal_input:a:s3'
        )
    })

    it('live output goes to the terminal room with its shell', () => {
        expect(toTerminalDataDelivery('session_terminal_data:a', 'hi')).toEqual({
            to: 'session_terminal:a',
            event: 'TERMINAL_DATA',
            payload: { sessionId: 'a', shellId: 's1', data: 'hi' },
        })
        expect(toTerminalDataDelivery('session_terminal_data:a:s2', 'yo')?.payload).toEqual({
            sessionId: 'a',
            shellId: 's2',
            data: 'yo',
        })
        expect(toTerminalDataDelivery('session_terminal_data:a:s9', 'x')).toBeNull()
        expect(toTerminalDataDelivery('session_terminal_data:a:s2:x', 'x')).toBeNull()
        expect(toTerminalDataDelivery('session_terminal_data:', 'x')).toBeNull()
    })

    it('the shell list keeps good rows only; a replay names its shell', () => {
        const list = toSocketDelivery(
            'session_terminal_shells:*',
            'session_terminal_shells:a',
            JSON.stringify({
                shells: [{ id: 's1', name: 'Shell 1' }, { id: 's7', name: 'x' }, { id: 's2' }],
            })
        )
        expect(list).toEqual({
            to: 'session_terminal:a',
            event: 'TERMINAL_SHELLS',
            payload: { sessionId: 'a', shells: [{ id: 's1', name: 'Shell 1' }] },
        })
        expect(
            toSocketDelivery(
                'session_terminal_replay:*',
                'session_terminal_replay:a',
                JSON.stringify({ socketId: 'k', data: 'old', shellId: 'bad' })
            )
        ).toBeNull()
    })
})

describe('background processes (TM3-B)', () => {
    it('the process list says the parent of each process', () => {
        expect(TASKS_COMMAND).toContain('ps -eo pid=,ppid=')
        const stdout = [
            '  340     120 bun run dev',
            '  341     119 node vite.js',
            TASKS_PORTS_MARKER,
            'LISTEN 0 511 *:3000 *:* users:(("node",pid=341,fd=19))',
            TASKS_PARENTS_MARKER,
            '  340   200',
            '  341   340',
        ].join('\n')
        expect(parseTasksOutput(stdout)).toEqual([
            { pid: 340, elapsedSeconds: 120, command: 'bun run dev', ports: [], parentPid: 200 },
            {
                pid: 341,
                elapsedSeconds: 119,
                command: 'node vite.js',
                ports: [3000],
                parentPid: 340,
            },
        ])
    })

    it('a log read takes only a whole number for the pid and the offset', () => {
        const command = buildTaskLogCommand(42.9, 7.5)
        expect(command).toContain('p=42;')
        expect(command).toContain('o=7\n')
        expect(buildTaskLogCommand(42)).toContain('o=-1\n')
    })

    it('reads the file a process writes to, from an offset, and a hands-daemon op', () => {
        const dir = mkdtempSync(join(tmpdir(), 'december-task-log-'))
        const log = join(dir, 'dev.log')
        const run = (pid: number, offset?: number) =>
            parseTaskLogOutput(
                spawnSync('bash', ['-c', buildTaskLogCommand(pid, offset)], {
                    encoding: 'utf8',
                    env: { ...process.env, DECEMBER_OPS_DIR: join(dir, 'ops') },
                }).stdout
            )
        try {
            // a writer that opened the file
            const lines = 'VITE ready\n  Local: http://localhost:3000/\n'
            writeFileSync(log, lines)
            const sleeper = Bun.spawnSync(['bash', '-c', `exec sleep 20 >> '${log}' & echo $!`])
            const sleeperPid = Number(sleeper.stdout.toString().trim())

            const first = run(sleeperPid)
            expect(first).toEqual({
                available: true,
                running: true,
                start: 0,
                offset: lines.length,
                data: lines,
            })
            expect(run(sleeperPid, first.offset)).toEqual({
                ...first,
                start: lines.length,
                data: '',
            })
            expect(run(sleeperPid, 11).data).toBe('  Local: http://localhost:3000/\n')
            // the file got shorter (a new run): from the start again
            expect(run(sleeperPid, 10_000).start).toBe(0)

            // more than 64 KB: the last 64 KB
            writeFileSync(log, 'x'.repeat(TASK_LOG_MAX_BYTES + 10))
            const big = run(sleeperPid)
            expect(big.start).toBe(10)
            expect(big.data.length).toBe(TASK_LOG_MAX_BYTES)

            // a hands-daemon op: its meta file names the pid
            const ops = join(dir, 'ops')
            spawnSync('mkdir', ['-p', ops])
            const quiet = Bun.spawnSync(['bash', '-c', 'exec sleep 20 > /dev/null & echo $!'])
            const quietPid = Number(quiet.stdout.toString().trim())
            expect(run(quietPid)).toEqual({
                available: false,
                running: true,
                start: 0,
                offset: 0,
                data: '',
            })
            writeFileSync(
                join(ops, 'op_1.meta.json'),
                JSON.stringify({ opId: 'op_1', command: 'x', cwd: '/', pid: quietPid })
            )
            writeFileSync(join(ops, 'op_1.log'), 'from the op\n')
            expect(run(quietPid).data).toBe('from the op\n')

            process.kill(sleeperPid)
            process.kill(quietPid)
            expect(run(999_999)).toEqual({
                available: false,
                running: false,
                start: 0,
                offset: 0,
                data: '',
            })
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })
})
