import { spawnSync } from 'node:child_process'
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SCREEN_SIZE_LIMITS } from '@december/shared'
import { afterAll, describe, expect, it } from 'bun:test'

const SCRIPT = join(import.meta.dir, '../../sandbox-template/files/bin/december-screen')
const source = readFileSync(SCRIPT, 'utf8')

/** the body of one shell function of the script */
const functionBody = (name: string) => {
    const start = source.indexOf(`\n${name}() {\n`)
    expect(start).toBeGreaterThan(-1)
    return source.slice(start, source.indexOf('\n}\n', start))
}

describe('december-screen: what live means (RN6)', () => {
    it('live is Xvnc and websockify, never the task bar or the window manager', () => {
        const body = functionBody('is_live')
        expect(body).toContain('alive xvnc && alive websockify')
        expect(body).not.toContain('panel')
        expect(body).not.toContain('wm')
        expect(body).not.toContain('desktop')
    })

    it('the in-place restart never stops the screen or writes its secrets', () => {
        const body = `${functionBody('heal')}\n${functionBody('heal_desktop')}`
        for (const name of ['wm', 'desktop', 'panel']) expect(body).toContain(`heal ${name} `)
        for (const banned of ['stop_all', 'Xvnc', 'websockify ', 'vncpasswd', 'write_tokens']) {
            expect(body).not.toContain(banned)
        }
    })
})

describe('december-screen: a screen to watch (IN3-A, RC2-A)', () => {
    it('Xvnc takes no keys, pointer or clipboard from a VNC client and sends no clipboard', () => {
        const body = functionBody('start')
        const xvnc = body.slice(
            body.indexOf('launch xvnc Xvnc'),
            body.indexOf('wait_for 100 xdpyinfo')
        )
        for (const flag of [
            '-AcceptKeyEvents=0',
            '-AcceptPointerEvents=0',
            '-AcceptCutText=0',
            '-SendCutText=0',
            '-AcceptSetDesktopSize=0',
        ]) {
            expect(xvnc).toContain(flag)
        }
    })

    it('the root window gets the arrow pointer once the X screen is up', () => {
        const body = functionBody('start')
        const arrow = body.indexOf('xsetroot -cursor_name left_ptr')
        expect(arrow).toBeGreaterThan(body.indexOf('wait_for 100 xdpyinfo'))
        expect(arrow).toBeLessThan(body.indexOf('launch wm xfwm4'))
    })
})

// ZM1-C: the smallest screen is 800 x 500 (before: 1024 x 640), the largest 1600 x 1200
describe('december-screen: the sizes it takes (ZM1-C)', () => {
    const allowed = (size: string) =>
        spawnSync('bash', [
            '-c',
            `${functionBody('allowed_size')}\n}\nallowed_size "$1"`,
            'x',
            size,
        ]).status === 0

    it.skipIf(spawnSync('sh', ['-c', 'command -v bash']).status !== 0)(
        'takes multiples of 8 from 800 x 500 to 1600 x 1200',
        () => {
            for (const size of ['800x504', '824x648', '1024x640', '1024x768', '1600x1200']) {
                expect(allowed(size)).toBe(true)
            }
            for (const size of [
                '792x600',
                '800x496',
                // 500 is no multiple of 8: the first height is 504
                '800x500',
                '1608x800',
                '1280x1208',
                '1284x800',
                '80x50',
                '',
            ]) {
                expect(allowed(size)).toBe(false)
            }
        }
    )

    it('says the same limits in its usage text as the shared limits', () => {
        const { minWidth, maxWidth, minHeight, maxHeight, step } = SCREEN_SIZE_LIMITS
        expect(source).toContain(
            `(W ${minWidth}-${maxWidth}, H ${minHeight}-${maxHeight}, multiples of ${step})`
        )
        expect(source).toContain(`any W ${minWidth}..${maxWidth}, H ${minHeight}..${maxHeight}`)
        const body = functionBody('allowed_size')
        expect(body).toContain(`[ "$w" -ge ${minWidth} ] && [ "$w" -le ${maxWidth} ]`)
        expect(body).toContain(`[ "$h" -ge ${minHeight} ] && [ "$h" -le ${maxHeight} ]`)
        // the start size stays 1024 x 768
        expect(source).toContain('WIDTH=1024\nHEIGHT=768')
    })
})

// the real script with its run folder moved, and small programs in place of the desktop's
const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0
const canRun =
    process.platform === 'linux' &&
    process.getuid?.() !== 0 &&
    ['bash', 'flock', 'setsid', 'pgrep'].every(has)

describe.skipIf(!canRun)('december-screen status with a dead task bar (RN6)', () => {
    const root = mkdtempSync(join(tmpdir(), 'december-screen-test-'))
    const runDir = join(root, 'run')
    const binDir = join(root, 'bin')
    const script = join(root, 'december-screen')
    const started: number[] = []

    mkdirSync(join(runDir, 'log'), { recursive: true })
    mkdirSync(binDir)
    writeFileSync(script, source.replace('RUN_DIR=/tmp/december-screen', `RUN_DIR=${runDir}`), {
        mode: 0o755,
    })
    writeFileSync(join(runDir, 'env'), 'export DISPLAY=:0\n')
    const fake = (name: string, body: string) => {
        writeFileSync(join(binDir, name), `#!/bin/sh\n${body}\n`)
        chmodSync(join(binDir, name), 0o755)
    }
    // a task bar, a desktop and a window manager that only stay up
    for (const name of ['xfce4-panel', 'december-desktop', 'xfwm4']) fake(name, 'exec sleep 60')
    fake('wmctrl', 'exit 0')
    // nothing of the desktop runs under another pid
    fake('pgrep', 'exit 1')
    // would be a full restart: the test fails when one of these runs
    for (const name of ['Xvnc', 'websockify', 'vncpasswd', 'pkill']) {
        fake(name, `echo ${name} >>${join(root, 'restarted')}`)
    }

    const pidOf = (name: string) => Number(readFileSync(join(runDir, `${name}.pid`), 'utf8'))
    const setPid = (name: string, pid: number) =>
        writeFileSync(join(runDir, `${name}.pid`), `${pid}\n`)
    const isAlive = (pid: number) => {
        try {
            process.kill(pid, 0)
            return true
        } catch {
            // Intentionally swallowed: no such process
            return false
        }
    }
    /** the pid of a program that has ended */
    const deadPid = () => {
        const pid = spawnSync('sh', ['-c', 'echo $$']).stdout.toString().trim()
        return Number(pid)
    }
    const status = () =>
        spawnSync('bash', [script, 'status'], {
            env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
            timeout: 20_000,
        })

    afterAll(() => {
        for (const pid of started) {
            try {
                process.kill(pid)
            } catch {
                // Intentionally swallowed: it ended by itself
            }
        }
        rmSync(root, { recursive: true, force: true })
    })

    it('stays live and starts only the task bar again', () => {
        // this test process stands in for Xvnc, websockify, the window manager and the desktop
        for (const name of ['xvnc', 'websockify', 'wm', 'desktop']) setPid(name, process.pid)
        const dead = deadPid()
        expect(isAlive(dead)).toBe(false)
        setPid('panel', dead)

        const result = status()
        expect(result.stdout.toString()).toBe('live\n')
        expect(result.status).toBe(0)

        const panel = pidOf('panel')
        started.push(panel)
        expect(panel).not.toBe(dead)
        expect(isAlive(panel)).toBe(true)
        // the rest was not touched
        for (const name of ['xvnc', 'websockify', 'wm', 'desktop']) {
            expect(pidOf(name)).toBe(process.pid)
        }
        expect(existsSync(join(root, 'restarted'))).toBe(false)
        expect(readFileSync(join(runDir, 'log', 'heal.log'), 'utf8')).toContain(
            'started panel again'
        )

        // a second look starts nothing more
        expect(status().stdout.toString()).toBe('live\n')
        expect(pidOf('panel')).toBe(panel)
    })

    it('a dead window manager starts again alone too', () => {
        const dead = deadPid()
        setPid('wm', dead)
        expect(status().stdout.toString()).toBe('live\n')
        const wm = pidOf('wm')
        started.push(wm)
        expect(wm).not.toBe(dead)
        expect(isAlive(wm)).toBe(true)
        expect(pidOf('xvnc')).toBe(process.pid)
        expect(existsSync(join(root, 'restarted'))).toBe(false)
    })

    it('off when Xvnc is dead, and nothing is started', () => {
        const panel = pidOf('panel')
        setPid('xvnc', deadPid())
        expect(status().stdout.toString()).toBe('off\n')
        expect(pidOf('panel')).toBe(panel)
        expect(existsSync(join(root, 'restarted'))).toBe(false)
    })
})
