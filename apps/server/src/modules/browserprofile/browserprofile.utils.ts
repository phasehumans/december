import {
    BROWSER_PROFILE_COOKIES_FILE,
    BROWSER_PROFILE_DIR,
    browserProfileRepoLabel,
} from '@december/shared'

import type {
    BrowserProfileState,
    ProfileStateOf,
    ReadStreamBytes,
    SaveScriptOutcome,
} from './browserprofile.types'

/**
 * The scripts of "Keep logins" (DV2-B). They run in the session sandbox with the paths in
 * env vars, print one marker line and exit 0. Nothing of the profile is printed: logins
 * are secrets.
 */

const PROFILE_MARKER = 'DECEMBER_PROFILE:'

/** where the save script leaves the tar for the server to read; a new name for each save */
export const profileTarPath = (id: string) => `/tmp/december-profile-${id}.tar.gz`

/**
 * Reads the cookies the running Chromium holds (also the session cookies, which Chromium
 * never writes to disk) through the DevTools port, with the playwright of the sandbox, and
 * writes them into the profile (600). The browser daemon adds them back when it starts.
 */
const COOKIE_DUMP_SCRIPT = String.raw`import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const out = process.argv[2]
const root = execSync('npm root -g', { encoding: 'utf8', timeout: 5000 }).trim()
const mod = await import(pathToFileURL(path.join(root, 'playwright', 'index.mjs')).href)
const lib = mod && mod.chromium ? mod : mod.default
const browser = await lib.chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 5000, noDefaults: true })
const context = browser.contexts()[0]
const cookies = context ? await context.cookies() : []
fs.writeFileSync(out, JSON.stringify(cookies), { mode: 0o600 })
process.exit(0)
`

// caches and lock files: big, rebuilt by Chromium, and a lock of another machine would
// make Chromium think the profile is in use
const TAR_EXCLUDES = [
    'Cache',
    'Code Cache',
    'GPUCache',
    'GrShaderCache',
    'GraphiteDawnCache',
    'ShaderCache',
    'DawnGraphiteCache',
    'DawnWebGPUCache',
    'CacheStorage',
    'ScriptCache',
    'Crashpad',
    'Singleton*',
    'component_crx_cache',
    'extensions_crx_cache',
    'BrowserMetrics*',
    'optimization_guide_model_store',
    'Safe Browsing',
    'segmentation_platform',
    '*.tmp',
]

/**
 * Packs the Chromium profile into $OUT (tar.gz, 600). With the browser running, its
 * cookies are written into the profile first. `none` when there is no profile yet.
 */
export const SAVE_PROFILE_SCRIPT = [
    `PROFILE=${BROWSER_PROFILE_DIR}`,
    'umask 077',
    'rm -f "$OUT"',
    `if [ ! -d "$PROFILE/Default" ]; then echo '${PROFILE_MARKER}none'; exit 0; fi`,
    `COOKIES="$PROFILE/${BROWSER_PROFILE_COOKIES_FILE}"`,
    'rm -f "$COOKIES"',
    'if curl -s -m 2 -o /dev/null http://127.0.0.1:9222/json/version 2>/dev/null; then',
    '  DUMP=$(mktemp /tmp/december-cookie-dump-XXXXXX.mjs)',
    `  cat > "$DUMP" <<'DECEMBER_JS'`,
    COOKIE_DUMP_SCRIPT.trimEnd(),
    'DECEMBER_JS',
    '  timeout 20 node "$DUMP" "$COOKIES" >/dev/null 2>&1 || rm -f "$COOKIES"',
    '  rm -f "$DUMP"',
    // Chromium writes local storage to disk a few seconds after a page sets it
    '  sleep 6',
    'fi',
    // a live profile changes while it is read: those warnings are not failures
    `tar -czf "$OUT" -C "$PROFILE" --warning=no-file-changed --warning=no-file-removed --ignore-failed-read ${TAR_EXCLUDES.map((name) => `--exclude='${name}'`).join(' ')} . >/dev/null 2>&1`,
    'CODE=$?',
    'rm -f "$COOKIES"',
    `if [ "$CODE" -gt 1 ] || [ ! -s "$OUT" ]; then rm -f "$OUT"; echo '${PROFILE_MARKER}failed'; exit 0; fi`,
    `echo "${PROFILE_MARKER}ok $(stat -c %s "$OUT")"`,
    'exit 0',
].join('\n')

/** removes the tar the save left; run after the server read it (or gave up) */
export const REMOVE_TAR_SCRIPT = 'rm -f "$OUT"; exit 0'

export const parseSaveOutput = (output: string): SaveScriptOutcome => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(PROFILE_MARKER))
    const value = line?.slice(PROFILE_MARKER.length) ?? ''
    if (value === 'none') return { kind: 'none' }
    const match = /^ok (\d+)$/.exec(value)
    if (match) return { kind: 'ok', sizeBytes: Number(match[1]) }
    return { kind: 'failed' }
}

/** all bytes of a stream, or null once there are more than maxBytes */
export const readStreamBytes = async (data: ReadStreamBytes): Promise<Uint8Array | null> => {
    const { stream, maxBytes } = data
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > maxBytes) {
            await reader.cancel().catch((error: unknown) => {
                console.warn('[BrowserProfile] could not cancel the profile stream:', error)
            })
            return null
        }
        chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return bytes
}

export const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

/** the state the routes answer with, from the repoKey and the kept row (if any) */
export const toProfileState = (data: ProfileStateOf): BrowserProfileState => {
    const { repoKey, row } = data
    return {
        saved: Boolean(row),
        savedAt: row ? row.savedAt.toISOString() : null,
        sizeBytes: row ? row.sizeBytes : null,
        repo: browserProfileRepoLabel(repoKey),
    }
}
