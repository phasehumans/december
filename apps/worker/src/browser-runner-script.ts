/**
 * The scripts of the agent's browser, written into the sandbox and run there with node.
 *
 * One Chromium is kept open per sandbox (B5): the daemon starts it with the DevTools port
 * on 127.0.0.1 only, and every browser step connects to it, so a sign-in or a typed value
 * stays between steps. The screencast script sends frames of the same browser to the
 * worker on stdout while someone looks at the Computer tab (CV-B). The DevTools port never
 * leaves the sandbox.
 *
 * The scripts are plain JavaScript in String.raw: no backticks and no "${" inside them.
 */

export const BROWSER_DAEMON_PATH = '/tmp/december-browser-daemon.mjs'
export const BROWSER_RUNNER_PATH = '/tmp/december-browser-runner.mjs'
export const SCREENCAST_SCRIPT_PATH = '/tmp/december-screencast.mjs'

/** a line of the screencast script with one frame */
export const SCREEN_FRAME_MARKER = 'DECEMBER_FRAME:'
/** a line of the screencast script when there is no browser to show */
export const SCREEN_IDLE_LINE = 'DECEMBER_SCREEN:idle'

// finds playwright: next to the script, in the project, in NODE_PATH, or in the global root
const LOAD_PLAYWRIGHT = String.raw`
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

async function loadPlaywright() {
    for (const name of ['playwright', 'playwright-core']) {
        try {
            const mod = await import(name)
            if (mod && mod.chromium) return mod
        } catch {
            // Intentionally swallowed: not next to the script, the other places come next
        }
    }
    const roots = ['/workspace/node_modules']
    for (const entry of (process.env.NODE_PATH || '').split(':')) {
        if (entry) roots.push(entry)
    }
    try {
        roots.push(execSync('npm root -g', { encoding: 'utf8', timeout: 5000 }).trim())
    } catch {
        // Intentionally swallowed: no npm in this sandbox
    }
    for (const root of roots) {
        for (const name of ['playwright', 'playwright-core']) {
            const entry = path.join(root, name, 'index.mjs')
            if (!fs.existsSync(entry)) continue
            try {
                const mod = await import(pathToFileURL(entry).href)
                const lib = mod && (mod.chromium ? mod : mod.default)
                if (lib && lib.chromium) return lib
            } catch {
                // Intentionally swallowed: a broken install, the next one is tried
            }
        }
    }
    return null
}
`

export const BROWSER_DAEMON_SCRIPT =
    String.raw`#!/usr/bin/env node
` +
    LOAD_PLAYWRIGHT +
    String.raw`
const LOCK_PATH = '/tmp/december-browser-daemon.pid'
const ERRORS_PATH = '/tmp/december-browser-errors.json'
const PROFILE_DIR = '/tmp/december-chrome-profile'
const MAX_ERRORS = 50

// one daemon per sandbox: a live one keeps the lock
try {
    const pid = Number(fs.readFileSync(LOCK_PATH, 'utf8'))
    if (pid && pid !== process.pid) {
        try {
            process.kill(pid, 0)
            process.exit(0)
        } catch {
            // Intentionally swallowed: the old daemon is gone, this one takes over
        }
    }
} catch {
    // Intentionally swallowed: no lock yet
}
fs.writeFileSync(LOCK_PATH, String(process.pid))

const consoleErrors = []
const networkErrors = []
let writeTimer = null
function saveErrors() {
    if (writeTimer) return
    writeTimer = setTimeout(() => {
        writeTimer = null
        try {
            fs.writeFileSync(
                ERRORS_PATH,
                JSON.stringify({ consoleErrors: consoleErrors.slice(-MAX_ERRORS), networkErrors: networkErrors.slice(-MAX_ERRORS), at: Date.now() })
            )
        } catch {
            // Intentionally swallowed: the next error writes the file again
        }
    }, 200)
}
function keep(list, text) {
    list.push(String(text).slice(0, 500))
    if (list.length > MAX_ERRORS) list.splice(0, list.length - MAX_ERRORS)
    saveErrors()
}
function watch(page) {
    page.on('console', (msg) => {
        if (msg.type() === 'error') keep(consoleErrors, msg.text())
    })
    page.on('pageerror', (err) => keep(consoleErrors, err.message || String(err)))
    page.on('requestfailed', (req) => {
        const failure = req.failure()
        keep(networkErrors, req.method() + ' ' + req.url() + ' - ' + ((failure && failure.errorText) || 'Failed'))
    })
    page.on('response', (res) => {
        if (res.status() >= 400) keep(networkErrors, 'HTTP ' + res.status() + ' ' + res.request().method() + ' ' + res.url())
    })
}

function leave() {
    try {
        if (Number(fs.readFileSync(LOCK_PATH, 'utf8')) === process.pid) fs.unlinkSync(LOCK_PATH)
    } catch {
        // Intentionally swallowed: the lock is gone already
    }
    process.exit(0)
}

const playwright = await loadPlaywright()
if (!playwright) leave()

const context = await playwright.chromium.launchPersistentContext(PROFILE_DIR, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--window-size=1280,800',
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=9222',
    ],
})
for (const page of context.pages()) watch(page)
context.on('page', watch)
if (context.pages().length === 0) await context.newPage()
context.on('close', leave)
process.on('SIGTERM', leave)
setInterval(() => {
    // keeps the daemon alive; the browser lives as long as it does
}, 60 * 60 * 1000)
`

export const BROWSER_RUNNER_SCRIPT =
    String.raw`#!/usr/bin/env node
` +
    LOAD_PLAYWRIGHT +
    String.raw`
import { spawn } from 'node:child_process'

const CDP_URL = 'http://127.0.0.1:9222'
const DAEMON_PATH = '/tmp/december-browser-daemon.mjs'
const ERRORS_PATH = '/tmp/december-browser-errors.json'
const SCREENSHOT_DIR = '/workspace/.december/screenshots'

// the line is written in full before the process ends: a pipe is written later
function finish(result) {
    return new Promise((resolve) => {
        process.stdout.write('DECEMBER_BROWSER_RESULT:' + JSON.stringify(result) + '\n', () => resolve())
    })
}

const rawInput = process.argv[2]
if (!rawInput) {
    await finish({ error: 'No input provided to browser runner' })
    process.exit(0)
}

let params
try {
    params = JSON.parse(rawInput)
} catch (e) {
    await finish({ error: 'Invalid JSON input: ' + e.message })
    process.exit(0)
}

const { action, url, selector, text, fullPage } = params
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** the kept browser: connects to the daemon, and starts it when it does not run */
async function connectKeptBrowser(playwright) {
    try {
        return await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 3000 })
    } catch {
        // Intentionally swallowed: no daemon yet, it starts below
    }
    if (!fs.existsSync(DAEMON_PATH)) return null
    try {
        const child = spawn(process.execPath, [DAEMON_PATH], { detached: true, stdio: 'ignore' })
        child.unref()
    } catch {
        return null
    }
    for (let i = 0; i < 40; i++) {
        await sleep(500)
        try {
            return await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 2000 })
        } catch {
            // Intentionally swallowed: the browser is still starting
        }
    }
    return null
}

function sameUrl(a, b) {
    try {
        const left = new URL(a)
        const right = new URL(b)
        return left.href.replace(/\/$/, '') === right.href.replace(/\/$/, '')
    } catch {
        return a === b
    }
}

async function shoot(page, prefix) {
    try {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    } catch {
        // Intentionally swallowed: the picture is still sent without the file
    }
    const screenshotPath = path.join(SCREENSHOT_DIR, prefix + '-' + Date.now() + '.jpg')
    try {
        const buf = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: Boolean(fullPage) })
        try {
            fs.writeFileSync(screenshotPath, buf)
        } catch {
            // Intentionally swallowed: the picture is still sent without the file
        }
        return { screenshotPath, screenshotBase64: 'data:image/jpeg;base64,' + buf.toString('base64') }
    } catch {
        return { screenshotPath: '', screenshotBase64: '' }
    }
}

/** a short name of the element: its label, its text or its placeholder */
async function targetLabel(page, sel) {
    try {
        const handle = await page.$(sel)
        if (!handle) return ''
        const label = await handle.evaluate((el) =>
            (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || el.id || '')
                .replace(/\s+/g, ' ')
                .trim()
        )
        return String(label || '').slice(0, 40)
    } catch {
        return ''
    }
}

async function runOnPage(page, consoleErrors, networkErrors, kept) {
    const goIfNeeded = async () => {
        if (url && !sameUrl(page.url(), url)) {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {
                // Intentionally swallowed: the action reports what it finds
            })
        }
    }
    const settle = () =>
        page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {
            // Intentionally swallowed: a page that keeps loading is shown as it is
        })
    const pageInfo = async () => ({
        url: page.url(),
        title: await page.title().catch(() => ''),
    })

    if (action === 'navigate') {
        if (!url) throw new Error('Action navigate requires a url')
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
        const pageText = await page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '')
        const shot = await shoot(page, 'screenshot')
        return { success: true, action, ...(await pageInfo()), text: pageText, ...shot, consoleErrors, networkErrors }
    }

    if (action === 'click') {
        if (!selector) throw new Error('Action click requires a selector')
        await goIfNeeded()
        const label = await targetLabel(page, selector)
        await page.click(selector, { timeout: 10000 })
        await settle()
        const shot = await shoot(page, 'screenshot-click')
        return {
            success: true,
            action,
            ...(await pageInfo()),
            targetLabel: label,
            output: 'Clicked element "' + selector + '" successfully.',
            ...shot,
            consoleErrors,
            networkErrors,
        }
    }

    if (action === 'type') {
        if (!selector) throw new Error('Action type requires a selector')
        await goIfNeeded()
        const label = await targetLabel(page, selector)
        await page.fill(selector, text || '', { timeout: 10000 })
        const shot = await shoot(page, 'screenshot-type')
        return {
            success: true,
            action,
            ...(await pageInfo()),
            targetLabel: label,
            output: 'Typed "' + (text || '') + '" into element "' + selector + '" successfully.',
            ...shot,
            consoleErrors,
            networkErrors,
        }
    }

    if (action === 'screenshot') {
        await goIfNeeded()
        const shot = await shoot(page, 'screenshot')
        return {
            success: true,
            action,
            ...(await pageInfo()),
            output: 'Screenshot captured and saved to ' + shot.screenshotPath,
            ...shot,
            consoleErrors,
            networkErrors,
        }
    }

    if (action === 'get_console_errors') {
        await goIfNeeded()
        // the kept browser collects errors all the time: the daemon writes them down
        if (kept && !url) {
            try {
                const saved = JSON.parse(fs.readFileSync(ERRORS_PATH, 'utf8'))
                consoleErrors.push(...(saved.consoleErrors || []))
                networkErrors.push(...(saved.networkErrors || []))
            } catch {
                // Intentionally swallowed: no error was written yet
            }
        } else {
            await sleep(1000)
        }
        return {
            success: true,
            action,
            ...(await pageInfo()),
            output:
                consoleErrors.length > 0 || networkErrors.length > 0
                    ? 'Captured ' + consoleErrors.length + ' console error(s) and ' + networkErrors.length + ' network error(s).'
                    : 'No console or network errors detected.',
            consoleErrors,
            networkErrors,
        }
    }

    throw new Error('Unknown browser action: ' + action)
}

function collectErrors(page, consoleErrors, networkErrors) {
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => consoleErrors.push(err.message || String(err)))
    page.on('requestfailed', (req) => {
        const failure = req.failure()
        networkErrors.push(req.method() + ' ' + req.url() + ' - ' + ((failure && failure.errorText) || 'Failed'))
    })
    page.on('response', (res) => {
        if (res.status() >= 400) networkErrors.push('HTTP ' + res.status() + ' ' + res.request().method() + ' ' + res.url())
    })
}

async function run() {
    const playwright = await loadPlaywright()

    if (playwright && playwright.chromium) {
        const consoleErrors = []
        const networkErrors = []

        // the kept browser first (B5): the page, its sign-ins and its fields stay
        const kept = await connectKeptBrowser(playwright)
        if (kept) {
            const context = kept.contexts()[0] || (await kept.newContext({ viewport: { width: 1280, height: 800 } }))
            const open = context.pages().filter((p) => !p.isClosed())
            const page = open[open.length - 1] || (await context.newPage())
            collectErrors(page, consoleErrors, networkErrors)
            // never closed: the process ends and the connection with it, the browser stays
            return runOnPage(page, consoleErrors, networkErrors, true)
        }

        // no kept browser: a browser for this step only
        try {
            const browser = await playwright.chromium.launch({
                headless: true,
                args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
            })
            const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
            const page = await context.newPage()
            collectErrors(page, consoleErrors, networkErrors)
            try {
                return await runOnPage(page, consoleErrors, networkErrors, false)
            } finally {
                await browser.close().catch(() => {
                    // Intentionally swallowed: the process ends anyway
                })
            }
        } catch {
            // Intentionally swallowed: Playwright launch/runtime error; proceeding to static fallback
        }
    }

    // Static Fallback using Node native fetch
    const targetUrl = url || 'http://localhost:3000'
    const consoleErrors = []
    const networkErrors = []
    let cleanText = ''
    let title = ''

    if (action === 'navigate' || action === 'get_console_errors' || action === 'screenshot') {
        try {
            const res = await fetch(targetUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DecemberAgent/1.0)' },
            })
            const html = await res.text()
            if (!res.ok) {
                networkErrors.push('HTTP ' + res.status + ' - ' + targetUrl)
            }
            const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)
            if (titleMatch) title = titleMatch[1].trim()

            cleanText = html
                .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
        } catch (err) {
            networkErrors.push('Network request failed: ' + err.message)
        }
    }

    if (action === 'get_console_errors') {
        return {
            success: true,
            action: 'get_console_errors',
            output:
                networkErrors.length > 0
                    ? 'Captured ' + networkErrors.length + ' network error(s).'
                    : 'No console or network errors detected.',
            consoleErrors,
            networkErrors,
        }
    }

    // no browser: no picture either
    if (action === 'screenshot') {
        return {
            success: false,
            action: 'screenshot',
            error: 'No browser in this sandbox: the picture could not be taken.',
            consoleErrors,
            networkErrors,
        }
    }

    if (action === 'click' || action === 'type') {
        return {
            success: false,
            action,
            error: 'No browser in this sandbox: "' + action + '" needs one.',
            consoleErrors: [],
            networkErrors: [],
        }
    }

    return {
        success: true,
        action: 'navigate',
        url: targetUrl,
        title,
        text: cleanText,
        consoleErrors,
        networkErrors,
    }
}

run()
    .then((result) => finish(result))
    .catch((err) =>
        finish({
            success: false,
            action: action || 'unknown',
            error: err.message || String(err),
            consoleErrors: [],
            networkErrors: [err.message || String(err)],
        })
    )
    // the connection to the kept browser keeps node running: end it here
    .finally(() => process.exit(0))
`

export const SCREENCAST_SCRIPT =
    String.raw`#!/usr/bin/env node
` +
    LOAD_PLAYWRIGHT +
    String.raw`
const CDP_URL = 'http://127.0.0.1:9222'
const MAX_MS = Number(process.argv[2]) || 10 * 60 * 1000
// about 4 frames a second at most
const FRAME_GAP_MS = 250
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const startedAt = Date.now()

function say(line, then) {
    process.stdout.write(line + '\n', then)
}
// the process ends once the line is out; nothing after it runs
function sayIdleAndEnd() {
    say('DECEMBER_SCREEN:idle', () => process.exit(0))
    return new Promise(() => {
        // never settles: the exit above ends the process
    })
}
function frame(data, width, height) {
    say('DECEMBER_FRAME:' + JSON.stringify({ data, width, height, at: Date.now() }))
}

setTimeout(() => process.exit(0), MAX_MS).unref()

const playwright = await loadPlaywright()
if (!playwright) await sayIdleAndEnd()

// waits for the kept browser: the agent may open it later
let browser = null
let saidIdle = false
while (!browser && Date.now() - startedAt < MAX_MS) {
    try {
        browser = await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 2000 })
    } catch {
        if (!saidIdle) {
            say('DECEMBER_SCREEN:idle')
            saidIdle = true
        }
        await sleep(2000)
    }
}
if (!browser) process.exit(0)
browser.on('disconnected', sayIdleAndEnd)

const context = browser.contexts()[0]
if (!context) await sayIdleAndEnd()

let current = null
let client = null
let lastAt = 0

function newestPage() {
    const open = context.pages().filter((p) => !p.isClosed())
    return open[open.length - 1] || null
}

async function follow(page) {
    if (!page || page === current) return
    if (client) {
        await client.send('Page.stopScreencast').catch(() => {
            // Intentionally swallowed: the old page may be closed
        })
        await client.detach().catch(() => {
            // Intentionally swallowed: the old page may be closed
        })
    }
    current = page
    client = await context.newCDPSession(page)
    client.on('Page.screencastFrame', (event) => {
        client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {
            // Intentionally swallowed: the page went away
        })
        const now = Date.now()
        if (now - lastAt < FRAME_GAP_MS) return
        lastAt = now
        frame(event.data, event.metadata.deviceWidth, event.metadata.deviceHeight)
    })
    await client.send('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: 1024, maxHeight: 1024 })
    // a page that does not change sends no frame: one picture now
    try {
        const size = page.viewportSize() || { width: 1280, height: 800 }
        const scale = Math.min(1, 1024 / size.width)
        const shot = await client.send('Page.captureScreenshot', {
            format: 'jpeg',
            quality: 55,
            clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
        })
        lastAt = Date.now()
        frame(shot.data, size.width, size.height)
    } catch {
        // Intentionally swallowed: the screencast frames follow
    }
}

await follow(newestPage())
setInterval(() => {
    follow(newestPage()).catch(() => {
        // Intentionally swallowed: tried again on the next tick
    })
}, 1000)
`
