import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'bun:test'

import { BROWSER_RUNNER_SCRIPT } from '../../src/browser-runner-script'
import { parseBrowserWarm } from '../../src/screen.service'

/**
 * IN2-B: the runner's warm step, run for real with node against a fake playwright whose kept
 * browser is already there (no daemon starts). A warmed browser on a blank page waits
 * minimised; the next step on the screen shows its window again.
 */
const FAKE_PLAYWRIGHT = `
import fs from 'node:fs'
const log = (line) => fs.appendFileSync(process.env.FAKE_LOG, line + '\\n')
const state = { window: process.env.FAKE_WINDOW || 'maximized' }
const page = {
    on: () => undefined,
    url: () => process.env.FAKE_URL || 'about:blank',
    title: async () => '',
    isClosed: () => false,
    context: () => context,
}
const session = {
    send: async (method, params) => {
        log('send ' + method + (params ? ' ' + JSON.stringify(params.bounds) : ''))
        if (method === 'Browser.getWindowForTarget') return { windowId: 7, bounds: { windowState: state.window } }
        return {}
    },
    detach: async () => undefined,
}
const context = { pages: () => [page], newCDPSession: async () => session, newPage: async () => page }
export const chromium = {
    connectOverCDP: async () => ({ contexts: () => [context] }),
}
`

const dirs: string[] = []

afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const runRunner = (data: { params: Record<string, unknown>; env?: Record<string, string> }) => {
    const { params, env = {} } = data
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-warm-'))
    dirs.push(dir)
    const logPath = path.join(dir, 'log.txt')
    fs.writeFileSync(logPath, '')
    const pkg = path.join(dir, 'node_modules', 'playwright')
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(
        path.join(pkg, 'package.json'),
        JSON.stringify({ name: 'playwright', type: 'module', main: 'index.js' })
    )
    fs.writeFileSync(path.join(pkg, 'index.js'), FAKE_PLAYWRIGHT)
    const script = path.join(dir, 'runner.mjs')
    fs.writeFileSync(script, BROWSER_RUNNER_SCRIPT)
    const run = spawnSync('node', [script, JSON.stringify(params)], {
        env: { ...process.env, FAKE_LOG: logPath, DISPLAY: '', ...env },
        encoding: 'utf8',
        timeout: 20_000,
    })
    const sends = fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean)
    return { stdout: run.stdout, sends }
}

// the warm step asks the DevTools port first: a browser that runs there is left as it is
const devToolsUp = async () =>
    fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(500) }).then(
        () => true,
        () => false
    )

describe('the warm step of the kept browser (IN2-B)', () => {
    it('starts the browser and minimises a blank window on the screen', async () => {
        if (await devToolsUp()) return
        const { stdout, sends } = runRunner({
            params: { action: 'warm' },
            env: { DISPLAY: ':0' },
        })
        expect(parseBrowserWarm(stdout)).toEqual({ ok: true, started: true, minimised: true })
        expect(sends).toEqual([
            'send Browser.getWindowForTarget',
            'send Browser.setWindowBounds {"windowState":"minimized"}',
        ])
    })

    it('leaves a page the agent opened, and a browser with no screen', async () => {
        if (await devToolsUp()) return
        const used = runRunner({
            params: { action: 'warm' },
            env: { DISPLAY: ':0', FAKE_URL: 'http://localhost:3000/' },
        })
        expect(parseBrowserWarm(used.stdout)).toEqual({ ok: true, started: true, minimised: false })
        expect(used.sends).toEqual([])

        const headless = runRunner({ params: { action: 'warm' } })
        expect(parseBrowserWarm(headless.stdout).minimised).toBe(false)
        expect(headless.sends).toEqual([])
    })

    it('a step on the screen shows a minimised window again, filling the screen', () => {
        const { stdout, sends } = runRunner({
            params: { action: 'get_console_errors' },
            env: { DISPLAY: ':0', FAKE_WINDOW: 'minimized' },
        })
        expect(stdout).toContain('"success":true')
        expect(sends).toEqual([
            'send Browser.getWindowForTarget',
            'send Browser.setWindowBounds {"windowState":"normal"}',
            'send Browser.setWindowBounds {"windowState":"maximized"}',
        ])

        // a window that shows already, or a step with no screen, is left as it is
        const shown = runRunner({
            params: { action: 'get_console_errors' },
            env: { DISPLAY: ':0' },
        })
        expect(shown.sends).toEqual(['send Browser.getWindowForTarget'])
        expect(
            runRunner({
                params: { action: 'get_console_errors' },
                env: { FAKE_WINDOW: 'minimized' },
            }).sends
        ).toEqual([])
    })
})
