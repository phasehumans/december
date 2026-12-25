/**
 * The scripts of the agent's browser, written into the sandbox and run there with node.
 *
 * One Chromium is kept open per sandbox (B5): the daemon starts it with the DevTools port
 * on 127.0.0.1 only, and every browser step connects to it, so a sign-in or a typed value
 * stays between steps. The screencast script sends frames of the same browser to the
 * worker on stdout while someone looks at the Computer tab (CV-B). The DevTools port never
 * leaves the sandbox: E2B would forward it to the sandbox's public address, so the daemon
 * closes it to everything but the loopback (iptables) before Chromium opens it.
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
// the Computer tab lists this folder (RC6-A): downloads keep their own names in it
const DOWNLOADS_DIR = process.env.DECEMBER_DOWNLOADS_DIR || '/home/user/Downloads'
const DEVTOOLS_PORT = 9222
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

// E2B forwards every port bound to 127.0.0.1 to the sandbox's public address (envd runs
// socat on the network interface), so the DevTools port is closed to everything but the
// loopback before Chromium opens it. When it cannot be closed there is no kept browser:
// the runner then uses a browser for each step.
function closeDevToolsPort() {
    const rule = 'INPUT ! -i lo -p tcp --dport ' + DEVTOOLS_PORT + ' -j REJECT --reject-with tcp-reset'
    try {
        execSync('sudo -n sh -c ' + JSON.stringify('iptables -w -C ' + rule + ' 2>/dev/null || iptables -w -I ' + rule), {
            stdio: 'ignore',
            timeout: 15000,
        })
        return true
    } catch {
        return false
    }
}
if (!closeDevToolsPort()) {
    process.stderr.write('december-browser-daemon: the DevTools port could not be closed to the outside\n')
    leave()
}

const playwright = await loadPlaywright()
if (!playwright) leave()

// started with DISPLAY (december-open chromium, the Computer screen): a headed window that
// fills the screen, without the "controlled by automated software" bar, and (AP1) without the
// "Chrome for Testing ... only for automated testing" and "unsupported flag" bars
const headed = Boolean(process.env.DISPLAY)
const context = await playwright.chromium.launchPersistentContext(PROFILE_DIR, {
    headless: !headed,
    viewport: headed ? null : { width: 1280, height: 800 },
    ignoreDefaultArgs: headed ? ['--enable-automation'] : [],
    args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-infobars',
        // a kept browser that died shows no "Restore pages?" bubble on its next start
        '--hide-crash-restore-bubble',
        headed ? '--start-maximized' : '--window-size=1280,800',
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=' + DEVTOOLS_PORT,
    ],
})
// "Keep logins" (DV2-B): a kept profile brings the cookies Chromium held in memory (also
// the session cookies, which its Cookies file never has). They are added once, then the
// file goes; the values are never printed
const KEPT_COOKIES_PATH = path.join(PROFILE_DIR, 'december-cookies.json')
if (fs.existsSync(KEPT_COOKIES_PATH)) {
    let kept = []
    try {
        kept = JSON.parse(fs.readFileSync(KEPT_COOKIES_PATH, 'utf8'))
    } catch {
        process.stderr.write('december-browser-daemon: the kept cookies could not be read\n')
    }
    fs.rmSync(KEPT_COOKIES_PATH, { force: true })
    if (Array.isArray(kept) && kept.length > 0) {
        try {
            await context.addCookies(kept)
        } catch {
            // one bad cookie fails the whole list: add them one by one
            for (const cookie of kept) {
                await context.addCookies([cookie]).catch(() => {
                    // Intentionally swallowed: a cookie Chromium refuses is left out
                })
            }
        }
    }
}
for (const page of context.pages()) watch(page)
context.on('page', watch)
if (context.pages().length === 0) await context.newPage()

// downloads (the agent's or the user's) end in ~/Downloads with their own names. Chromium
// writes each one under its id in a folder of ours, and a finished one moves to the first
// free name ("report.csv", "report (1).csv", ...), so a download never overwrites a file
// and a half-written one is never listed. Playwright would keep them under random names in
// a folder of its own. The setting lasts while this session is open: the life of the daemon.
const STAGING_DIR = '/tmp/december-downloads'
const downloadNames = new Map()
function safeDownloadName(name) {
    const base = path
        .basename(String(name || ''))
        .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
        .replace(/^\.+/, '_')
        .slice(0, 200)
    return base || 'download'
}
function freeDownloadNames(name) {
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    const names = [name]
    for (let i = 1; i < 100; i++) names.push(stem + ' (' + i + ')' + ext)
    return names
}
function finishDownload(guid) {
    const from = path.join(STAGING_DIR, path.basename(guid))
    const name = safeDownloadName(downloadNames.get(guid))
    downloadNames.delete(guid)
    for (const candidate of freeDownloadNames(name)) {
        const to = path.join(DOWNLOADS_DIR, candidate)
        try {
            // a link (or an exclusive copy) never replaces a file that is there
            try {
                fs.linkSync(from, to)
            } catch (err) {
                if (!err || err.code !== 'EXDEV') throw err
                fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
            }
            fs.rmSync(from, { force: true })
            return
        } catch (err) {
            if (!err || err.code !== 'EEXIST') {
                process.stderr.write('december-browser-daemon: could not keep a download: ' + ((err && err.message) || err) + '\n')
                return
            }
        }
    }
}
let downloadSession = null
try {
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true })
    fs.mkdirSync(STAGING_DIR, { recursive: true, mode: 0o700 })
} catch {
    // Intentionally swallowed: Chromium makes the folder on the first download
}
try {
    const browser = context.browser()
    downloadSession = browser ? await browser.newBrowserCDPSession() : await context.newCDPSession(context.pages()[0])
    downloadSession.on('Browser.downloadWillBegin', (event) => downloadNames.set(event.guid, event.suggestedFilename))
    downloadSession.on('Browser.downloadProgress', (event) => {
        if (event.state === 'completed') finishDownload(event.guid)
        if (event.state === 'canceled') {
            downloadNames.delete(event.guid)
            fs.rmSync(path.join(STAGING_DIR, path.basename(event.guid)), { force: true })
        }
    })
    await downloadSession.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: STAGING_DIR, eventsEnabled: true })
} catch (err) {
    process.stderr.write('december-browser-daemon: downloads stay in the default folder: ' + ((err && err.message) || err) + '\n')
}
context.on('close', leave)
process.on('SIGTERM', leave)
setInterval(() => {
    // keeps the daemon alive; the browser lives as long as it does
}, 60 * 60 * 1000)
`

/**
 * Where an element's middle is on the X screen (the December pointer of the Computer tab,
 * RC2-A), for a browser_action step on a headed Chromium on the screen (DISPLAY set): the
 * window's place, its frame (side border, and the tab strip and address bar on top), then
 * the point in the page. Null in a headless browser or with no DISPLAY. Read before the
 * action, while the element is still there. Part of the runner; the tests run it alone.
 */
export const SCREEN_POINT_SOURCE = String.raw`
async function screenPointOf(page, sel, display) {
    if (!display || !sel) return null
    try {
        const box = await page.locator(sel).first().boundingBox({ timeout: 2000 })
        if (!box) return null
        const win = await page.evaluate(() => ({
            headless: /HeadlessChrome/.test(navigator.userAgent),
            sx: window.screenX,
            sy: window.screenY,
            ow: window.outerWidth,
            oh: window.outerHeight,
            iw: window.innerWidth,
            ih: window.innerHeight,
            dpr: window.devicePixelRatio || 1,
        }))
        if (!win || win.headless) return null
        const side = Math.max(0, Math.round((win.ow - win.iw * win.dpr) / 2))
        const top = Math.max(0, win.oh - win.ih * win.dpr - side)
        const x = Math.round(win.sx + side + (box.x + box.width / 2) * win.dpr)
        const y = Math.round(win.sy + top + (box.y + box.height / 2) * win.dpr)
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null
        return { x, y }
    } catch {
        // Intentionally swallowed: a step with no point keeps the pointer where it was
        return null
    }
}
`

/**
 * The wait before a picture (#681): a click often starts a short CSS transition, and a
 * picture taken in the middle of it shows neither the old page nor the new one. Waits until
 * the transitions and animations that run now have ended, and those that start after them,
 * but never longer than `capMs`. One that never ends (a spinner) is not waited for, and a
 * page with nothing in motion adds no wait. Part of the runner; the tests run it alone.
 */
export const SETTLE_SOURCE = String.raw`
const SETTLE_CAP_MS = 500

async function settle(page, capMs = SETTLE_CAP_MS) {
    let timer
    // the page's own clock can stand still (a busy page): the runner has a limit too
    const limit = new Promise((resolve) => {
        timer = setTimeout(resolve, capMs + 250)
    })
    const settled = page
        .evaluate(async (cap) => {
            const end = performance.now() + cap
            const inMotion = () =>
                document
                    .getAnimations()
                    .filter((a) => a.playState === 'running' && a.effect && Number.isFinite(a.effect.getComputedTiming().endTime))
            for (let moving = inMotion(); moving.length > 0; moving = inMotion()) {
                const left = end - performance.now()
                if (left <= 0) return
                await Promise.race([
                    Promise.allSettled(moving.map((a) => a.finished)),
                    new Promise((resolve) => setTimeout(resolve, left)),
                ])
            }
        }, capMs)
        .catch(() => {
            // Intentionally swallowed: the page moved on or has no such API, the picture is taken now
        })
    await Promise.race([settled, limit])
    clearTimeout(timer)
}
`

export const BROWSER_RUNNER_SCRIPT =
    String.raw`#!/usr/bin/env node
` +
    LOAD_PLAYWRIGHT +
    SCREEN_POINT_SOURCE +
    SETTLE_SOURCE +
    String.raw`
import { spawn } from 'node:child_process'

const CDP_URL = 'http://127.0.0.1:9222'
const DAEMON_PATH = '/tmp/december-browser-daemon.mjs'
const LOCK_PATH = '/tmp/december-browser-daemon.pid'
const ERRORS_PATH = '/tmp/december-browser-errors.json'
// outside the repo, so screenshots never show in git status, Changes or a commit
const SCREENSHOT_DIR = '/home/user/.december/screenshots'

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

/** another daemon holds the lock: it may still be starting its browser */
function otherDaemonRuns(ownPid) {
    try {
        const pid = Number(fs.readFileSync(LOCK_PATH, 'utf8'))
        if (!pid || pid === ownPid) return false
        process.kill(pid, 0)
        return true
    } catch {
        // Intentionally swallowed: no lock, or its daemon is gone
        return false
    }
}

/**
 * The kept browser: connects to the daemon, and starts it when it does not run.
 * noDefaults: Playwright would send its own download setting (random names in a folder of
 * its own) over the daemon's ~/Downloads one while this step is connected.
 */
async function connectKeptBrowser(playwright) {
    try {
        return await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 3000, noDefaults: true })
    } catch {
        // Intentionally swallowed: no daemon yet, it starts below
    }
    if (!fs.existsSync(DAEMON_PATH)) return null
    // a daemon that ends at once with no other daemon running (it could not close the
    // DevTools port) gets a few more tries, not the whole wait
    let triesLeft = 40
    try {
        const child = spawn(process.execPath, [DAEMON_PATH], { detached: true, stdio: 'ignore' })
        child.on('exit', () => {
            if (!otherDaemonRuns(child.pid)) triesLeft = Math.min(triesLeft, 4)
        })
        child.unref()
    } catch {
        return null
    }
    while (triesLeft-- > 0) {
        await sleep(500)
        try {
            return await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 2000, noDefaults: true })
        } catch {
            // Intentionally swallowed: the browser is still starting
        }
    }
    return null
}

// the kept browser's window on the screen, through its DevTools. A headless browser has a
// window too: nothing is changed there
async function windowOf(page) {
    const session = await page.context().newCDPSession(page)
    const { windowId, bounds } = await session.send('Browser.getWindowForTarget')
    return { session, windowId, state: bounds && bounds.windowState }
}

function detach(session) {
    return session.detach().catch(() => {
        // Intentionally swallowed: the process ends and the session with it
    })
}

/** IN2-B: a warmed browser waits minimised, so the screen shows the desktop */
async function minimiseWindow(page) {
    try {
        const { session, windowId } = await windowOf(page)
        await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } })
        await detach(session)
        return true
    } catch {
        // Intentionally swallowed: the browser stays as it opened
        return false
    }
}

/** a minimised window (a warmed browser) fills the screen again before a step on it */
async function showWindow(page) {
    try {
        const { session, windowId, state } = await windowOf(page)
        if (state === 'minimized') {
            await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
            await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } })
        }
        await detach(session)
    } catch {
        // Intentionally swallowed: the step runs on the window as it is
    }
}

/**
 * IN2-B: the first start of a new session opens the kept browser at once, so the agent's
 * first browser step does not wait for it. Only a browser this step started, on a blank
 * page, is minimised: one the agent already uses stays as it is.
 */
async function warm(playwright) {
    if (!playwright || !playwright.chromium) return { success: false, action, error: 'No browser in this sandbox.' }
    const running = await fetch(CDP_URL + '/json/version', { signal: AbortSignal.timeout(2000) }).then(
        (res) => res.ok,
        () => false
    )
    if (running) return { success: true, action, started: false, minimised: false }
    const kept = await connectKeptBrowser(playwright)
    if (!kept) return { success: false, action, error: 'The browser did not start.' }
    const context = kept.contexts()[0]
    const pages = context ? context.pages().filter((p) => !p.isClosed()) : []
    const blank = pages.length > 0 && pages.every((p) => p.url() === 'about:blank' || p.url().startsWith('chrome://'))
    const minimised = blank && Boolean(process.env.DISPLAY) ? await minimiseWindow(pages[pages.length - 1]) : false
    return { success: true, action, started: true, minimised }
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
        await settle(page)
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
        const screenPoint = await screenPointOf(page, selector, process.env.DISPLAY)
        await page.click(selector, { timeout: 10000 })
        await settle()
        const shot = await shoot(page, 'screenshot-click')
        return {
            success: true,
            action,
            ...(await pageInfo()),
            targetLabel: label,
            ...(screenPoint ? { screenPoint } : {}),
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
        const screenPoint = await screenPointOf(page, selector, process.env.DISPLAY)
        // SG1-B: a text that is only "$NAME" types the secret from this sandbox's environment,
        // so its value is never in the step, the chat or a log (the result names $NAME)
        const secretRef = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec((text || '').trim())
        const secretName = secretRef ? secretRef[1] || secretRef[2] : null
        if (secretName && !process.env[secretName]) throw new Error('$' + secretName + ' is not set in this sandbox.')
        await page.fill(selector, secretName ? process.env[secretName] : text || '', { timeout: 10000 })
        const shot = await shoot(page, 'screenshot-type')
        return {
            success: true,
            action,
            ...(await pageInfo()),
            targetLabel: label,
            ...(screenPoint ? { screenPoint } : {}),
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
    if (action === 'warm') return warm(playwright)

    if (playwright && playwright.chromium) {
        const consoleErrors = []
        const networkErrors = []

        // the kept browser first (B5): the page, its sign-ins and its fields stay
        const kept = await connectKeptBrowser(playwright)
        if (kept) {
            const context = kept.contexts()[0] || (await kept.newContext({ viewport: { width: 1280, height: 800 } }))
            const open = context.pages().filter((p) => !p.isClosed())
            const page = open[open.length - 1] || (await context.newPage())
            if (process.env.DISPLAY) await showWindow(page)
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
        browser = await playwright.chromium.connectOverCDP(CDP_URL, { timeout: 2000, noDefaults: true })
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
