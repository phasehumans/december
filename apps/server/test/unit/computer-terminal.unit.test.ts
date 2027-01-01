import { describe, expect, it } from 'bun:test'

import { parseBrowserSteps, toTerminalStatus } from '../../src/modules/session/session.utils'
import {
    FILE_LIST_LIMIT,
    TASKS_COMMAND,
    TASKS_PARENTS_MARKER,
    TASKS_PORTS_MARKER,
    buildStopTaskCommand,
    parseFilesOutput,
    parseListeningPorts,
    parseOpenPorts,
    parseTasksOutput,
} from '../../src/modules/sessioncommand/sessioncommand.utils'
import { WORKER_STREAM_PATTERNS, toSocketDelivery } from '../../src/shared/socket-delivery'

// the Computer, Terminal, Files and Processes tabs (computer and terminal review, 2026-12-06)
describe('worker streams to sockets', () => {
    const id = 'sess-1'

    it('sends the terminal status to the terminal room', () => {
        expect(
            toSocketDelivery(
                'session_terminal_status:*',
                `session_terminal_status:${id}`,
                JSON.stringify({ status: 'paused' })
            )
        ).toEqual({
            to: `session_terminal:${id}`,
            event: 'TERMINAL_STATUS',
            payload: { sessionId: id, status: 'paused' },
        })
    })

    it('sends the old output only to the socket that opened the terminal (B4)', () => {
        expect(
            toSocketDelivery(
                'session_terminal_replay:*',
                `session_terminal_replay:${id}`,
                JSON.stringify({ socketId: 'sock-9', data: '$ ls\r\n' })
            )
        ).toEqual({
            to: 'sock-9',
            event: 'TERMINAL_DATA',
            payload: { sessionId: id, shellId: 's1', data: '$ ls\r\n', replay: true },
        })
    })

    it('sends frames and the screen status to the screen room', () => {
        const frame = toSocketDelivery(
            'session_screen_frame:*',
            `session_screen_frame:${id}`,
            JSON.stringify({ data: 'abc', width: 1024, height: 640, at: 5 })
        )
        expect(frame).toEqual({
            to: `session_screen:${id}`,
            event: 'SCREEN_FRAME',
            payload: { sessionId: id, data: 'abc', width: 1024, height: 640, at: 5 },
        })
        expect(
            toSocketDelivery(
                'session_screen_status:*',
                `session_screen_status:${id}`,
                JSON.stringify({ status: 'live' })
            )?.payload
        ).toEqual({ sessionId: id, status: 'live' })
    })

    it('drops broken and unknown messages', () => {
        expect(
            toSocketDelivery('session_screen_frame:*', `session_screen_frame:${id}`, 'not json')
        ).toBeNull()
        expect(
            toSocketDelivery(
                'session_terminal_replay:*',
                `session_terminal_replay:${id}`,
                JSON.stringify({ data: 'no socket' })
            )
        ).toBeNull()
        expect(
            toSocketDelivery('session_screen_frame:*', 'session_screen_frame:', '{"data":"x"}')
        ).toBeNull()
        expect(toSocketDelivery('other:*', `other:${id}`, '{}')).toBeNull()
        expect(WORKER_STREAM_PATTERNS).toContain('session_terminal_replay:*')
    })
})

describe('terminal status from the saved state (B2)', () => {
    it('says what the terminal can do', () => {
        expect(toTerminalStatus({ vmId: null, sandboxStatus: 'RUNNING' })).toBe('none')
        expect(toTerminalStatus({ vmId: 'vm', sandboxStatus: 'RUNNING' })).toBe('ready')
        expect(toTerminalStatus({ vmId: 'vm', sandboxStatus: 'STARTING' })).toBe('starting')
        expect(toTerminalStatus({ vmId: 'vm', sandboxStatus: 'PAUSED' })).toBe('paused')
        expect(toTerminalStatus({ vmId: 'vm', sandboxStatus: 'STOPPED' })).toBe('none')
        expect(toTerminalStatus({ vmId: 'vm', sandboxStatus: null })).toBe('none')
    })
})

describe('browser steps', () => {
    it('reads the saved steps, newest last, at most ten', () => {
        const rows = Array.from({ length: 12 }, (_, i) =>
            JSON.stringify({ id: `s${i}`, action: 'click', label: `Clicked ${i}`, url: 'u', at: i })
        )
        rows.splice(3, 0, 'broken', JSON.stringify({ label: 'no id' }))
        const steps = parseBrowserSteps(rows)
        expect(steps).toHaveLength(10)
        expect(steps[0]?.id).toBe('s2')
        expect(steps[9]).toEqual({
            id: 's11',
            action: 'click',
            label: 'Clicked 11',
            url: 'u',
            title: '',
            at: 11,
            toolCallId: null,
            x: null,
            y: null,
            hasPicture: true,
        })
    })

    it('reads the tool call, the pointer and the picture flag of a computer step', () => {
        const [step] = parseBrowserSteps([
            JSON.stringify({
                id: 'c1',
                action: 'computer_left_click',
                label: 'Clicked at 4, 5',
                url: '',
                title: '',
                at: 1,
                toolCallId: 'call-9',
                x: 4,
                y: 5,
                hasPicture: false,
            }),
        ])
        expect(step).toMatchObject({ toolCallId: 'call-9', x: 4, y: 5, hasPicture: false })
    })
})

describe('processes with their ports', () => {
    const ss = [
        'LISTEN 0      511          *:3000      *:*    users:(("node",pid=340,fd=19))',
        'LISTEN 0      4096   127.0.0.1:5432  0.0.0.0:*  users:(("postgres",pid=88,fd=5),("postgres",pid=89,fd=5))',
        'LISTEN 0      511       [::]:3000     [::]:*  users:(("node",pid=340,fd=20))',
        'LISTEN 0      511    0.0.0.0:9229   0.0.0.0:*  users:(("node",pid=340,fd=21))',
        'garbage line',
    ].join('\n')

    it('reads the listening ports of each process', () => {
        const ports = parseListeningPorts(ss)
        expect(ports.get(340)).toEqual([3000, 9229])
        expect(ports.get(88)).toEqual([5432])
        expect(ports.get(89)).toEqual([5432])
    })

    it('lists what the agent started, with its ports, not the machine or this command', () => {
        const stdout = [
            '    1     900 /sbin/init',
            '   12     890 /usr/bin/envd',
            '  340     120 node server.js',
            '  350       0 /bin/bash -l -c ' + TASKS_COMMAND,
            '  351       0 ps -eo pid=,etimes=,args= --sort=start_time',
            TASKS_PORTS_MARKER,
            ss,
        ].join('\n')
        expect(parseTasksOutput(stdout)).toEqual([
            { pid: 340, elapsedSeconds: 120, command: 'node server.js', ports: [3000, 9229] },
        ])
    })

    it('gives every open port, also of a process it can not name', () => {
        const stdout = [
            '  340     120 node server.js',
            TASKS_PORTS_MARKER,
            ss,
            'LISTEN 0 511 [::]:3000 [::]:* users:(("node",pid=340,fd=20))',
            'LISTEN 0 128 0.0.0.0:8080 0.0.0.0:*',
            TASKS_PARENTS_MARKER,
            '  340     1',
        ].join('\n')
        expect(parseOpenPorts(stdout)).toEqual([3000, 5432, 8080, 9229])
        expect(parseOpenPorts('  340     120 node server.js')).toEqual([])
    })

    it('reads an output with no port part', () => {
        expect(parseTasksOutput('  340     120 node server.js')).toEqual([
            { pid: 340, elapsedSeconds: 120, command: 'node server.js', ports: [] },
        ])
    })

    it('stops a process and its children, gently first', () => {
        const command = buildStopTaskCommand(340)
        expect(command).toContain('pkill -TERM -P 340')
        expect(command).toContain('kill -TERM 340')
        expect(command).toContain('kill -KILL 340')
        expect(command.indexOf('-TERM')).toBeLessThan(command.indexOf('-KILL'))
    })
})

describe('files of the machine', () => {
    it('sorts the paths and leaves out blanks and parents', () => {
        expect(parseFilesOutput('src/b.ts\n./README.md\n\nsrc/a.ts\n../x\nsrc/a.ts\n')).toEqual({
            files: ['README.md', 'src/a.ts', 'src/b.ts'],
            ignored: [],
            truncated: false,
            branch: null,
        })
    })

    it('says when the list was cut', () => {
        const lines = Array.from({ length: FILE_LIST_LIMIT + 1 }, (_, i) => `f${i}.ts`).join('\n')
        const result = parseFilesOutput(lines)
        expect(result.truncated).toBe(true)
        expect(result.files).toHaveLength(FILE_LIST_LIMIT)
    })
})
