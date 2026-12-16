import {
    applyModelDetails,
    bundledProviderCount,
    isModelDetailsFile,
    modelDetailsDate,
} from './model-metadata.ts'

/**
 * The daily model details. A job in the December repository builds the details from
 * models.dev each day and publishes one small file on the `models-data` branch. The terminal,
 * the server and the worker read it, so a model that came out today has its name, release
 * day, tool support and reasoning levels without a new release of December.
 *
 * The file holds details only. It never holds a provider address or anything that is run:
 * provider base URLs stay in reviewed code. A file with a wrong shape, a file that is older
 * than the details in use, or a file that lost many providers is refused.
 */
export const MODEL_DETAILS_URL =
    'https://raw.githubusercontent.com/phasehumans/december/models-data/model-metadata.json'

/** the file is read again when the last check is older than this */
export const MODEL_DETAILS_CHECK_MS = 6 * 60 * 60 * 1000
const MAX_BYTES = 1024 * 1024
const TIMEOUT_MS = 8000

/** set to 1 to keep the details this release ships with */
export const MODEL_DETAILS_OFF_ENV = 'DECEMBER_NO_MODEL_UPDATES'

export type ModelDetailsResult =
    | 'used'
    | 'bad_shape'
    | 'not_newer'
    | 'too_few_providers'
    | 'too_large'
    | 'not_reachable'
    | 'off'

/**
 * Checks a details file and takes it in place of the details in use. `minProviders` is the
 * guard against a broken build: a file with far fewer providers than the bundled one is
 * refused whole.
 */
export function takeModelDetails(
    file: unknown,
    minProviders: number = Math.floor(bundledProviderCount() * 0.8)
): ModelDetailsResult {
    if (!isModelDetailsFile(file)) return 'bad_shape'
    if (Object.keys(file.providers).length < minProviders) return 'too_few_providers'
    return applyModelDetails(file)
}

/** reads the daily file and takes it when it passes the guards. Never throws */
export async function fetchModelDetails(
    options: { fetchFn?: typeof fetch; minProviders?: number; url?: string } = {}
): Promise<{ result: ModelDetailsResult; file?: unknown }> {
    if (process.env[MODEL_DETAILS_OFF_ENV] === '1') return { result: 'off' }
    const fetchFn = options.fetchFn || fetch
    try {
        const res = await fetchFn(options.url || MODEL_DETAILS_URL, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!res.ok) return { result: 'not_reachable' }
        const text = await res.text()
        if (text.length > MAX_BYTES) return { result: 'too_large' }
        const file: unknown = JSON.parse(text)
        return { result: takeModelDetails(file, options.minProviders), file }
    } catch {
        // Intentionally swallowed: no network or a damaged file, the details in use stay
        return { result: 'not_reachable' }
    }
}

/**
 * For a long-running process (the server, the worker): reads the daily file now and then
 * every 6 hours. Returns the function that stops it.
 */
export function watchModelDetails(options: { minProviders?: number } = {}): () => void {
    const check = () => {
        void fetchModelDetails(options).then(({ result }) => {
            if (result === 'used') {
                console.log(`[models] model details updated to ${modelDetailsDate()}`)
            }
        })
    }
    check()
    const timer = setInterval(check, MODEL_DETAILS_CHECK_MS)
    timer.unref?.()
    return () => clearInterval(timer)
}
