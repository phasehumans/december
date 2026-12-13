import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { screenKeys } from '@december/shared'
import { afterEach, describe, expect, it, mock } from 'bun:test'

import { BROWSER_DAEMON_SCRIPT, BROWSER_RUNNER_SCRIPT } from '../../src/browser-runner-script'
import { RemotePlatformAdapter } from '../../src/remote-operations'

/**
 * The kept browser's daemon, run for real with node against a fake playwright and a fake
 * sudo: the DevTools port is closed to the outside before Chromium opens it (E2B forwards
 * every loopback port), and downloads go to ~/Downloads with their own names.
 */
const FAKE_PLAYWRIGHT = `
import fs from 'node:fs'
import path from 'node:path'
const log = (line) => fs.appendFileSync(process.env.FAKE_LOG, line + '\\n')
const handlers = {}
const emit = (event, params) => (handlers[event] || []).forEach((handler) => handler(params))
// Chromium's part of a download: the file under its id, then the events
const fakeDownloads = (dir) => {
    JSON.parse(process.env.FAKE_DOWNLOADS || '[]').forEach((name, i) => {
        const guid = 'guid-' + i
        emit('Browser.downloadWillBegin', { guid, suggestedFilename: name })
        fs.writeFileSync(path.join(dir, guid), 'new ' + i)
        emit('Browser.downloadProgress', { guid, state: name === 'cancel.bin' ? 'canceled' : 'completed' })
    })
    log('downloads done')
}
const session = {
    on: (event, handler) => { (handlers[event] = handlers[event] || []).push(handler) },
    send: async (method, params) => {
        log('send ' + method + ' ' + JSON.stringify(params))
        if (method === 'Browser.setDownloadBehavior') fakeDownloads(params.downloadPath)
    },
}
const page = { on: () => undefined }
export const chromium = {
    launchPersistentContext: async (dir, options) => {
        log('launch ' + JSON.stringify({ headless: options.headless, args: options.args }))
        return {
            pages: () => [page],
            on: () => undefined,
            newPage: async () => page,
            browser: () => ({ newBrowserCDPSession: async () => session }),
            newCDPSession: async () => session,
        }
    },
}
`

const children: Array<ReturnType<typeof spawn>> = []
const dirs: string[] = []

afterEach(() => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** runs the daemon until `until` is in the log, or it ends; returns the log and the exit */
const runDaemon = async (data: {
    sudoExit: number
    until: string
    downloads?: string[]
    before?: (downloadsDir: string) => void
}) => {
    const { sudoExit, until, downloads = [], before } = data
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-daemon-'))
    dirs.push(dir)
    const downloadsDir = path.join(dir, 'Downloads')
    fs.mkdirSync(downloadsDir)
    before?.(downloadsDir)
    const logPath = path.join(dir, 'log.txt')
    fs.writeFileSync(logPath, '')
    fs.mkdirSync(path.join(dir, 'bin'))
    fs.writeFileSync(
        path.join(dir, 'bin', 'sudo'),
        `#!/bin/sh\necho "sudo $*" >> "$FAKE_LOG"\nexit ${sudoExit}\n`,
        { mode: 0o755 }
    )
    const pkg = path.join(dir, 'node_modules', 'playwright')
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(
        path.join(pkg, 'package.json'),
        JSON.stringify({ name: 'playwright', type: 'module', main: 'index.js' })
    )
    fs.writeFileSync(path.join(pkg, 'index.js'), FAKE_PLAYWRIGHT)
    const script = path.join(dir, 'daemon.mjs')
    fs.writeFileSync(script, BROWSER_DAEMON_SCRIPT)
    // no daemon of an earlier test holds the lock
    fs.rmSync('/tmp/december-browser-daemon.pid', { force: true })

    let stderr = ''
    const child = spawn('node', [script], {
        env: {
            ...process.env,
            PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
            FAKE_LOG: logPath,
            FAKE_DOWNLOADS: JSON.stringify(downloads),
            DECEMBER_DOWNLOADS_DIR: downloadsDir,
            DISPLAY: '',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
    })
    children.push(child)
    child.stderr?.on('data', (chunk) => {
        stderr += String(chunk)
    })
    let exitCode: number | null = null
    child.on('exit', (code) => {
        exitCode = code
    })
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
        if (fs.readFileSync(logPath, 'utf8').includes(until) || exitCode !== null) break
        await new Promise((resolve) => setTimeout(resolve, 50))
    }
    // the exit of a daemon that gives up comes right after its last line
    await new Promise((resolve) => setTimeout(resolve, 150))
    return {
        log: fs.readFileSync(logPath, 'utf8').trim().split('\n'),
        stderr,
        exitCode,
        downloadsDir,
    }
}

describe('the browser daemon (task L)', () => {
    it('closes the DevTools port to the outside before Chromium opens it', async () => {
        const { log } = await runDaemon({ sudoExit: 0, until: 'send ' })
        expect(log[0]).toBe(
            'sudo -n sh -c iptables -w -C INPUT ! -i lo -p tcp --dport 9222 -j REJECT --reject-with tcp-reset 2>/dev/null || iptables -w -I INPUT ! -i lo -p tcp --dport 9222 -j REJECT --reject-with tcp-reset'
        )
        expect(log[1]).toStartWith('launch ')
        expect(log[1]).toContain('--remote-debugging-port=9222')
    })

    it('saves downloads in ~/Downloads with their own names, never over a file', async () => {
        const { log, downloadsDir } = await runDaemon({
            sudoExit: 0,
            until: 'downloads done',
            downloads: ['report.csv', 'report.csv', 'meeting notes.txt', '.env', 'cancel.bin', ''],
            before: (dir) => fs.writeFileSync(path.join(dir, 'report.csv'), 'mine'),
        })
        // Chromium writes under the download's id in a folder of ours, events on
        expect(log[2]).toBe(
            'send Browser.setDownloadBehavior {"behavior":"allowAndName","downloadPath":"/tmp/december-downloads","eventsEnabled":true}'
        )
        const read = (name: string) => fs.readFileSync(path.join(downloadsDir, name), 'utf8')
        expect(fs.readdirSync(downloadsDir).sort()).toEqual([
            '_env',
            'download',
            'meeting notes.txt',
            'report (1).csv',
            'report (2).csv',
            'report.csv',
        ])
        expect(read('report.csv')).toBe('mine')
        expect(read('report (1).csv')).toBe('new 0')
        expect(read('report (2).csv')).toBe('new 1')
        // the canceled one and the moved ones leave nothing behind
        for (const guid of ['guid-0', 'guid-1', 'guid-2', 'guid-4']) {
            expect(fs.existsSync(path.join('/tmp/december-downloads', guid))).toBe(false)
        }
    })

    it('opens no DevTools port when it cannot close it (fail closed)', async () => {
        const { log, stderr, exitCode } = await runDaemon({ sudoExit: 1, until: 'launch ' })
        expect(log.some((line) => line.startsWith('launch '))).toBe(false)
        expect(stderr).toContain('the DevTools port could not be closed to the outside')
        expect(exitCode).toBe(0)
        expect(fs.existsSync('/tmp/december-browser-daemon.pid')).toBe(false)
    })

    it('the runner keeps the daemon download setting, and waits only for a live daemon', () => {
        // Playwright would put its own download folder over the daemon's while a step runs
        expect(BROWSER_RUNNER_SCRIPT.match(/connectOverCDP\(CDP_URL, \{[^}]*\}\)/g)).toEqual([
            'connectOverCDP(CDP_URL, { timeout: 3000, noDefaults: true })',
            'connectOverCDP(CDP_URL, { timeout: 2000, noDefaults: true })',
        ])
        expect(BROWSER_RUNNER_SCRIPT).toContain('if (!otherDaemonRuns(child.pid)) triesLeft')
    })
})

describe('browser_action starts the kept browser on a live screen (task L)', () => {
    const SESSION = 'sess-daemon-display'
    const ok = 'DECEMBER_BROWSER_RESULT:{"success":true,"action":"click","output":"ok"}\n'
    const liveState = JSON.stringify({ status: 'live', sandboxId: 'sbx', at: 1 })

    const fakeRedis = (values: Record<string, string> = {}) => ({
        values,
        get: mock(async (key: string) => values[key] ?? null),
        getdel: mock(async (key: string) => {
            const value = values[key] ?? null
            delete values[key]
            return value
        }),
        set: mock(async () => 'OK'),
        rpush: mock(async () => 1),
        expire: mock(async () => 1),
        lpop: mock(async () => null),
        publish: mock(async () => 1),
    })

    const runnerCommands = (exec: ReturnType<typeof mock>) =>
        exec.mock.calls
            .map((call) => String(call[0]))
            .filter((command) =>
                /^(DISPLAY=:0 )?node \/tmp\/december-browser-runner\.mjs /.test(command)
            )

    const adapterWith = (options: {
        redis: ReturnType<typeof fakeRedis>
        ensureScreen?: () => Promise<unknown>
    }) => {
        const adapter = new RemotePlatformAdapter('vm-display', {
            sessionId: SESSION,
            redisClient: options.redis,
            ...(options.ensureScreen ? { ensureScreen: options.ensureScreen } : {}),
        })
        const exec = mock(async () => ({ exitCode: 0, output: ok }))
        adapter.bash.exec = exec as any
        return { adapter, exec }
    }

    it('a live screen: the runner (and so the daemon it starts) has DISPLAY=:0', async () => {
        const redis = fakeRedis({ [screenKeys.state(SESSION)]: liveState })
        const { adapter, exec } = adapterWith({ redis, ensureScreen: async () => undefined })
        await adapter.browser.action!({ action: 'click', selector: '#a' })
        await adapter.browser.navigate('http://localhost:3000')
        const commands = runnerCommands(exec)
        expect(commands.length).toBe(2)
        for (const command of commands) {
            expect(command).toStartWith('DISPLAY=:0 node /tmp/december-browser-runner.mjs ')
        }
    })

    it('a screen that starts for the step counts as live', async () => {
        const { adapter, exec } = adapterWith({
            redis: fakeRedis(),
            ensureScreen: async () => ({ status: 'live' }),
        })
        await adapter.browser.action!({ action: 'click', selector: '#a' })
        expect(runnerCommands(exec)[0]).toStartWith('DISPLAY=:0 node ')
    })

    it('no screen (it cannot start, or the template has none): headless, no DISPLAY', async () => {
        const failing = adapterWith({
            redis: fakeRedis(),
            ensureScreen: async () => {
                throw new Error('this computer has no screen')
            },
        })
        await failing.adapter.browser.action!({ action: 'click', selector: '#a' })
        await failing.adapter.browser.action!({ action: 'click', selector: '#b' })
        for (const command of runnerCommands(failing.exec)) {
            expect(command).toStartWith('node /tmp/december-browser-runner.mjs ')
        }

        // no ensureScreen (no screen in this run): a live state alone does not add DISPLAY
        const plain = adapterWith({ redis: fakeRedis({ [screenKeys.state(SESSION)]: liveState }) })
        await plain.adapter.browser.navigate('http://localhost:3000')
        expect(runnerCommands(plain.exec)[0]).toStartWith('node /tmp/december-browser-runner.mjs ')
    })
})
