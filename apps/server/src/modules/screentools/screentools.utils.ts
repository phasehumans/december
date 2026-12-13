import type { OpenOutcome, RestartOutcome, RestartTarget, SizeOutcome } from './screentools.types'

/**
 * The scripts of the Computer tab's ⋯ menu. Each one runs in the session sandbox with its
 * values in env vars (never in the command text), prints one marker line and exits 0, so
 * a failure is an answer and not a thrown CommandExitError.
 */

/** the clipboard text sent back is cut at this many bytes (DT8-A) */
export const CLIPBOARD_MAX_BYTES = 100 * 1024

const RESTART_MARKER = 'DECEMBER_RESTART:'
const SIZE_MARKER = 'DECEMBER_SIZE:'
const CLIPBOARD_MARKER = 'DECEMBER_CLIPBOARD'
const NO_CLIPBOARD_MARKER = 'DECEMBER_NO_CLIPBOARD'
const SHOT_MARKER = 'DECEMBER_SCREENSHOT:'
const OPEN_MARKER = 'DECEMBER_OPEN:'

// the brackets (and the split lock path) keep pkill from matching the shell that runs
// this script: its own command line holds the script text
export const RESTART_CHROMIUM_SCRIPT = [
    "LOCK=/tmp/december-browser-'daemon.pid'",
    'PID=$(cat "$LOCK" 2>/dev/null)',
    'if [ -n "$PID" ]; then kill "$PID" 2>/dev/null; fi',
    "pkill -f -- '--remote-debugging-port=922[2]' 2>/dev/null",
    'sleep 1',
    "pkill -9 -f -- '--remote-debugging-port=922[2]' 2>/dev/null",
    "pkill -f -- 'december-browser-daemo[n][.]mjs' 2>/dev/null",
    'rm -f "$LOCK"',
    // on a live screen Chromium opens again (headed); else the next browser step starts it
    'if command -v december-open >/dev/null 2>&1 && [ "$(december-screen status 2>/dev/null)" = live ]; then',
    '  DISPLAY=:0 nohup december-open chromium >/dev/null 2>&1 &',
    'fi',
    `echo ${RESTART_MARKER}ok`,
].join('\n')

export const RESTART_SCREEN_SCRIPT = [
    `if ! command -v december-screen >/dev/null 2>&1 || [ ! -s "$PASS_FILE" ]; then echo ${RESTART_MARKER}off; exit 0; fi`,
    'december-screen stop >/dev/null 2>&1',
    'if [ -n "$SCREEN_TZ" ]; then december-screen start --tz "$SCREEN_TZ" >/dev/null 2>&1; else december-screen start >/dev/null 2>&1; fi',
    `if [ $? -eq 0 ]; then echo ${RESTART_MARKER}ok; else echo ${RESTART_MARKER}failed; fi`,
].join('\n')

export const CLIPBOARD_SCRIPT = [
    `if ! command -v xclip >/dev/null 2>&1; then echo ${NO_CLIPBOARD_MARKER}; exit 0; fi`,
    `echo ${CLIPBOARD_MARKER}`,
    `DISPLAY=:0 timeout 5 xclip -o -selection clipboard 2>/dev/null | head -c ${CLIPBOARD_MAX_BYTES}`,
    'exit 0',
].join('\n')

/**
 * The template's `december-screen size <W>x<H> --source <tab|user>` (Xvnc takes any size
 * as a RandR mode, SZ1-C). Exit 2 is a size it does not know (an older template knows only
 * 1024x768 and 1280x800): not available. On a screen without it, plain xrandr; stock Xvfb
 * lists only the mode it started with, so there the size is not available.
 */
export const SCREEN_SIZE_SCRIPT = [
    'if command -v december-screen >/dev/null 2>&1; then',
    '  december-screen size "$SIZE" --source "$SOURCE" >/dev/null 2>&1',
    '  RC=$?',
    `  if [ $RC -eq 0 ]; then echo ${SIZE_MARKER}ok; elif [ $RC -eq 2 ]; then echo ${SIZE_MARKER}none; else echo ${SIZE_MARKER}failed; fi`,
    '  exit 0',
    'fi',
    `if command -v xrandr >/dev/null 2>&1 && DISPLAY=:0 xrandr -s "$SIZE" >/dev/null 2>&1; then echo ${SIZE_MARKER}ok; else echo ${SIZE_MARKER}none; fi`,
].join('\n')

/** opens http://localhost:$PORT in the screen's Chromium, the agent's own browser (CT6-C) */
export const OPEN_PORT_SCRIPT = [
    `if ! command -v december-open >/dev/null 2>&1; then echo ${OPEN_MARKER}none; exit 0; fi`,
    `if DISPLAY=:0 timeout 30 december-open chromium "http://localhost:$PORT" >/dev/null 2>&1; then echo ${OPEN_MARKER}ok; else echo ${OPEN_MARKER}failed; fi`,
].join('\n')

/** where an HTML artifact is written in the sandbox to open it on the screen (ONE1-B) */
export const ARTIFACT_OPEN_DIR = '/home/user/.december/artifacts'

/** opens $URL (a file:// address of an artifact) in the screen's Chromium (ONE1-B) */
export const OPEN_FILE_SCRIPT = [
    `if ! command -v december-open >/dev/null 2>&1; then echo ${OPEN_MARKER}none; exit 0; fi`,
    `if DISPLAY=:0 timeout 30 december-open chromium "$URL" >/dev/null 2>&1; then echo ${OPEN_MARKER}ok; else echo ${OPEN_MARKER}failed; fi`,
].join('\n')

/** an artifact the agent shared as a web page */
export const isHtmlArtifact = (data: { name: string; contentType: string }): boolean => {
    const { name, contentType } = data
    const base = contentType.split(';')[0]!.trim().toLowerCase()
    return base === 'text/html' || /\.html?$/i.test(name)
}

/** the sandbox path of an artifact opened on the screen: a safe name that ends in .html */
export const artifactOpenPath = (data: { artifactId: string; safeName: string }): string => {
    const { artifactId, safeName } = data
    const name = /\.html?$/i.test(safeName) ? safeName : `${safeName}.html`
    return `${ARTIFACT_OPEN_DIR}/${artifactId}/${name}`
}

/** the file:// address of a sandbox path, each part encoded */
export const toFileUrl = (path: string): string =>
    `file://${path.split('/').map(encodeURIComponent).join('/')}`

export const SCREENSHOT_SCRIPT = [
    'SHOT=$(mktemp /tmp/december-screen-shot-XXXXXX.jpg)',
    `if DISPLAY=:0 timeout 15 import -window root -quality 85 "jpeg:$SHOT" >/dev/null 2>&1; then printf '${SHOT_MARKER}'; base64 -w 0 "$SHOT"; echo; fi`,
    'rm -f "$SHOT"',
    'exit 0',
].join('\n')

const markerValue = (output: string, marker: string): string | null => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(marker))
    return line === undefined ? null : line.slice(marker.length)
}

export const parseRestartOutput = (output: string): RestartOutcome => {
    const value = markerValue(output, RESTART_MARKER)
    return value === 'ok' || value === 'off' ? value : 'failed'
}

export const parseSizeOutput = (output: string): SizeOutcome => {
    const value = markerValue(output, SIZE_MARKER)
    return value === 'ok' || value === 'none' ? value : 'failed'
}

export const parseOpenOutput = (output: string): OpenOutcome => {
    const value = markerValue(output, OPEN_MARKER)
    return value === 'ok' || value === 'none' ? value : 'failed'
}

/** the clipboard text, '' when empty, or null when the computer has no xclip */
export const parseClipboardOutput = (output: string): string | null => {
    if (output.startsWith(NO_CLIPBOARD_MARKER)) return null
    const start = output.indexOf(`${CLIPBOARD_MARKER}\n`)
    if (start === -1) return null
    const text = output.slice(start + CLIPBOARD_MARKER.length + 1)
    const bytes = Buffer.from(text, 'utf8')
    if (bytes.byteLength <= CLIPBOARD_MAX_BYTES) return text
    // cut on a whole character
    return bytes.subarray(0, CLIPBOARD_MAX_BYTES).toString('utf8').replace(/�+$/, '')
}

/** the JPEG bytes of SCREENSHOT_SCRIPT, or null when no picture was taken */
export const parseScreenshotOutput = (output: string): Uint8Array | null => {
    const value = markerValue(output, SHOT_MARKER)
    if (!value) return null
    const bytes = new Uint8Array(Buffer.from(value, 'base64'))
    return bytes.byteLength > 0 ? bytes : null
}

const pad = (value: number) => String(value).padStart(2, '0')

/** `screenshot-20261213-140502.jpg`, the time in UTC (the worker names them the same way) */
export const screenshotFileName = (at: Date): string => {
    const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`
    const time = `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`
    return `screenshot-${date}-${time}.jpg`
}

/** the chat row of a restart: what the web shows and what the agent reads */
export const restartNotice = (target: RestartTarget): { text: string; content: string } =>
    target === 'chromium'
        ? {
              text: 'You restarted Chromium',
              content:
                  'The user restarted Chromium on the computer. Its open pages were closed: take a screenshot before acting on the screen.',
          }
        : {
              text: 'You restarted the screen',
              content:
                  'The user restarted the screen of the computer. Its open windows were closed: take a screenshot before acting on the screen.',
          }
