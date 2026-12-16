/**
 * Builds packages/providers/src/model-metadata.json from models.dev (MIT, github.com/sst/models.dev).
 *
 * December reads which models exist from each user's own key (D1). This file only adds the details
 * a provider's model list does not carry: a proper name, the context window, tool support,
 * reasoning support, image input, whether the model is deprecated, the day it came out and
 * its reasoning levels.
 *
 *   bun scripts/sync-model-metadata.ts            # download models.dev and write the file
 *   bun scripts/sync-model-metadata.ts --from DIR # use a models.dev checkout instead
 *   bun scripts/sync-model-metadata.ts --out FILE # write FILE, not the bundled file
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { $ } from 'bun'

export const OUTPUT_FILE = path.resolve(
    import.meta.dir,
    '../packages/providers/src/model-metadata.json'
)

/** the bundled file must stay small: the cli binary targets under 2 MB */
const MAX_BYTES = 260 * 1024
/** remote daily file ceiling (matches model-details-remote.ts) */
const REMOTE_MAX_BYTES = 1024 * 1024

/**
 * december provider id -> models.dev provider folders, first match wins.
 * the folders follow the endpoint december calls (china vs international, coding plans).
 */
export const PROVIDER_SOURCES: Record<string, string[]> = {
    abacus: ['abacus'],
    ai21: ['ai21'],
    anthropic: ['anthropic'],
    antigravity: ['cloudcode', 'google'],
    arcee: ['arcee'],
    cerebras: ['cerebras'],
    codex: ['openai-codex', 'openai'],
    cohere: ['cohere'],
    copilot: ['github-copilot'],
    dashscope: ['alibaba-cn', 'alibaba'],
    deepinfra: ['deepinfra'],
    deepseek: ['deepseek'],
    fireworks: ['fireworks-ai'],
    google: ['google'],
    groq: ['groq'],
    huggingface: ['huggingface'],
    inception: ['inception'],
    kimi: ['kimi-code-plan-cn'],
    'kimi-code-plan-cn': ['kimi-code-plan-cn'],
    'kimi-code-plan-global': ['kimi-code-plan-global'],
    meta: ['meta'],
    minimax: ['minimax'],
    mistral: ['mistral'],
    moonshot: ['moonshotai'],
    morph: ['morph'],
    nebius: ['nebius'],
    'novita-ai': ['novita-ai'],
    nvidia: ['nvidia'],
    openai: ['openai'],
    openrouter: ['openrouter'],
    perplexity: ['perplexity'],
    'perplexity-agent': ['perplexity-agent'],
    sakana: ['sakana'],
    sambanova: ['sambanova'],
    sarvam: ['sarvam'],
    siliconflow: ['siliconflow-cn'],
    'siliconflow-intl': ['siliconflow'],
    stepfun: ['stepfun'],
    'tencent-tokenhub': ['tencent-tokenhub'],
    thinkingmachines: ['thinkingmachines'],
    together: ['togetherai'],
    upstage: ['upstage'],
    volcengine: ['volcengine'],
    'wafer.ai': ['wafer.ai'],
    watsonx: ['watsonx'],
    xai: ['xai'],
    xiaomi: ['xiaomi'],
    zai: ['zai-coding-plan', 'zai'],
}

/** flag bits in each entry */
export const FLAG = { toolsYes: 1, toolsNo: 2, reasoning: 4, deprecated: 8, imageIn: 16 } as const

/** bits of the reasoning levels of a model (0 = models.dev lists none) */
export const LEVEL_BIT: Record<string, number> = { low: 1, medium: 2, high: 4, xhigh: 8, max: 16 }

/**
 * [name, context window (0 = unknown), flags, release day (yyyy-mm-dd), reasoning levels].
 * The last two are left out when models.dev does not state them.
 */
export type MetadataEntry =
    | [string, number, number]
    | [string, number, number, string]
    | [string, number, number, string, number]

const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface ModelMetadataFile {
    source: string
    generated: string
    providers: Record<string, Record<string, MetadataEntry>>
}

const CHAT_APIS = ['chat-completions', 'messages', 'responses']

function tomlFiles(dir: string): string[] {
    const out: string[] = []
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) out.push(...tomlFiles(full))
        else if (name.endsWith('.toml')) out.push(full)
    }
    return out
}

function readToml(file: string): any {
    try {
        return Bun.TOML.parse(readFileSync(file, 'utf8'))
    } catch {
        // Intentionally swallowed: one malformed upstream file must not stop the sync
        return undefined
    }
}

const supported = (cap: unknown): boolean | undefined => {
    if (typeof cap === 'boolean') return cap
    if (cap && typeof cap === 'object' && typeof (cap as any).supported === 'boolean') {
        return (cap as any).supported
    }
    return undefined
}

/** a provider model file overrides its base model (models/<lab>/<id>.toml) field by field */
function merged(model: any, base: any) {
    const pick = <T>(...values: T[]) => values.find((v) => v !== undefined && v !== null)
    return {
        name: pick(model?.name, base?.name) as string | undefined,
        context: pick(model?.limit?.context, base?.limit?.context) as number | undefined,
        tools: pick(supported(model?.capabilities?.tools), supported(base?.capabilities?.tools)),
        reasoning: pick(
            supported(model?.capabilities?.reasoning),
            supported(base?.capabilities?.reasoning)
        ),
        input: pick(model?.modalities?.input, base?.modalities?.input) as string[] | undefined,
        output: pick(model?.modalities?.output, base?.modalities?.output) as string[] | undefined,
        apis: model?.api ? Object.keys(model.api) : undefined,
        released: pick(model?.release_date, base?.release_date) as unknown,
        effort: pick(
            model?.capabilities?.reasoning?.effort,
            base?.capabilities?.reasoning?.effort
        ) as unknown,
        deprecated: model?.status === 'deprecated' || base?.status === 'deprecated',
    }
}

/** reads a models.dev checkout and keeps chat models of the providers december supports */
export function buildModelMetadata(root: string, generated: string): ModelMetadataFile {
    const baseCache = new Map<string, any>()
    const base = (ref: unknown) => {
        if (typeof ref !== 'string' || !ref.includes('/')) return undefined
        if (!baseCache.has(ref))
            baseCache.set(ref, readToml(path.join(root, 'models', `${ref}.toml`)))
        return baseCache.get(ref)
    }

    const providers: ModelMetadataFile['providers'] = {}
    for (const [provider, folders] of Object.entries(PROVIDER_SOURCES)) {
        const entries: Record<string, MetadataEntry> = {}
        // every candidate folder adds the models it knows; the first folder wins per model
        for (const folder of folders) {
            const modelsDir = path.join(root, 'providers', folder, 'models')
            try {
                if (!statSync(modelsDir).isDirectory()) continue
            } catch {
                // Intentionally swallowed: a missing folder means the next candidate is tried
                continue
            }
            for (const file of tomlFiles(modelsDir)) {
                const id = path.relative(modelsDir, file).slice(0, -'.toml'.length).toLowerCase()
                if (entries[id]) continue
                const model = readToml(file)
                if (!model) continue
                const m = merged(model, base(model.base_model))
                // chat models only: text out, and a chat api when the file lists apis at all
                if (m.output && !m.output.includes('text')) continue
                if (m.apis && m.apis.length > 0 && !m.apis.some((a) => CHAT_APIS.includes(a)))
                    continue
                let flags = 0
                if (m.tools === true) flags |= FLAG.toolsYes
                if (m.tools === false) flags |= FLAG.toolsNo
                if (m.reasoning === true) flags |= FLAG.reasoning
                if (m.deprecated) flags |= FLAG.deprecated
                // models.dev lists "image" or the image types ("image/png", "image/jpeg")
                if (m.input?.some((type) => type === 'image' || type.startsWith('image/')))
                    flags |= FLAG.imageIn
                // toml reads a bare date as a Date, a quoted one as a string
                const released =
                    m.released instanceof Date
                        ? m.released.toISOString().slice(0, 10)
                        : typeof m.released === 'string'
                          ? m.released.slice(0, 10)
                          : ''
                const added = DAY.test(released) ? released : ''
                const levels = Array.isArray(m.effort)
                    ? m.effort.reduce(
                          (mask: number, level: unknown) =>
                              mask | (LEVEL_BIT[String(level).toLowerCase()] || 0),
                          0
                      )
                    : 0
                const head: [string, number, number] = [m.name || '', Number(m.context) || 0, flags]
                entries[id] = levels ? [...head, added, levels] : added ? [...head, added] : head
            }
        }
        if (Object.keys(entries).length > 0) providers[provider] = entries
    }
    return { source: 'models.dev (MIT, github.com/sst/models.dev)', generated, providers }
}

/**
 * Checks a built model metadata file before publishing: entry shapes, size limit,
 * provider count >= 80% of the bundled file, and (when a previous file is given)
 * no provider lost more than 20% of its models in one day.
 */
export function validateModelMetadata(
    candidateText: string,
    bundled: ModelMetadataFile,
    previous?: ModelMetadataFile
): { ok: true; data: ModelMetadataFile } | { ok: false; reason: string } {
    if (candidateText.length > REMOTE_MAX_BYTES) {
        return {
            ok: false,
            reason: `file is ${candidateText.length} bytes (limit ${REMOTE_MAX_BYTES})`,
        }
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(candidateText)
    } catch {
        return { ok: false, reason: 'invalid JSON' }
    }
    if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'not an object' }
    const data = parsed as ModelMetadataFile
    if (typeof data.generated !== 'string' || !DAY.test(data.generated)) {
        return { ok: false, reason: 'missing or invalid generated date' }
    }
    if (!data.providers || typeof data.providers !== 'object') {
        return { ok: false, reason: 'missing providers object' }
    }
    const providerEntries = Object.entries(data.providers)
    const minProviders = Math.floor(Object.keys(bundled.providers).length * 0.8)
    if (providerEntries.length < minProviders) {
        return {
            ok: false,
            reason: `too few providers: ${providerEntries.length} < ${minProviders}`,
        }
    }
    for (const [provider, entries] of providerEntries) {
        if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
            return { ok: false, reason: `provider ${provider} is not a map` }
        }
        for (const [id, entry] of Object.entries(entries)) {
            if (
                !Array.isArray(entry) ||
                entry.length < 3 ||
                entry.length > 5 ||
                typeof entry[0] !== 'string' ||
                typeof entry[1] !== 'number' ||
                !Number.isFinite(entry[1]) ||
                entry[1] < 0 ||
                typeof entry[2] !== 'number' ||
                !Number.isInteger(entry[2]) ||
                entry[2] < 0
            ) {
                return { ok: false, reason: `bad entry shape for ${provider}/${id}` }
            }
            if (entry[3] !== undefined && (typeof entry[3] !== 'string' || !DAY.test(entry[3]))) {
                return { ok: false, reason: `bad release day for ${provider}/${id}` }
            }
            if (
                entry[4] !== undefined &&
                (typeof entry[4] !== 'number' || !Number.isInteger(entry[4]) || entry[4] < 0)
            ) {
                return { ok: false, reason: `bad level mask for ${provider}/${id}` }
            }
        }
    }
    if (data.generated < bundled.generated) {
        return {
            ok: false,
            reason: `older than bundled (${data.generated} < ${bundled.generated})`,
        }
    }
    if (previous) {
        if (data.generated < previous.generated) {
            return {
                ok: false,
                reason: `older than previous (${data.generated} < ${previous.generated})`,
            }
        }
        for (const [provider, oldEntries] of Object.entries(previous.providers)) {
            const oldCount = Object.keys(oldEntries).length
            const newCount = Object.keys(data.providers[provider] || {}).length
            if (oldCount > 0 && newCount < Math.floor(oldCount * 0.8)) {
                return {
                    ok: false,
                    reason: `${provider} lost too many models (${newCount} < 80% of ${oldCount})`,
                }
            }
        }
    }
    return { ok: true, data }
}

async function main() {
    const args = process.argv.slice(2)
    const checkIdx = args.indexOf('--check')
    if (checkIdx >= 0) {
        const checkFile = path.resolve(args[checkIdx + 1])
        const prevIdx = args.indexOf('--prev')
        const prevFile = prevIdx >= 0 ? path.resolve(args[prevIdx + 1]) : ''
        const bundled = JSON.parse(readFileSync(OUTPUT_FILE, 'utf8')) as ModelMetadataFile
        const previous =
            prevFile && statSync(prevFile, { throwIfNoEntry: false })?.isFile()
                ? (JSON.parse(readFileSync(prevFile, 'utf8')) as ModelMetadataFile)
                : undefined
        const result = validateModelMetadata(readFileSync(checkFile, 'utf8'), bundled, previous)
        if (!result.ok) {
            console.error(`metadata check failed: ${result.reason}`)
            process.exit(1)
        }
        console.log(
            `metadata check passed (${Object.keys(result.data.providers).length} providers, ${result.data.generated})`
        )
        return
    }
    const fromIdx = args.indexOf('--from')
    // --out FILE: write there and leave the bundled file as it is (the daily publish)
    const outIdx = args.indexOf('--out')
    const outFile = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : OUTPUT_FILE
    let root = fromIdx >= 0 ? path.resolve(args[fromIdx + 1]) : ''
    let tmp = ''
    if (!root) {
        tmp = mkdtempSync(path.join(os.tmpdir(), 'models-dev-'))
        const branch = 'dev'
        console.log(`downloading models.dev (${branch})...`)
        await $`curl -sL --fail -m 120 https://codeload.github.com/sst/models.dev/tar.gz/refs/heads/${branch} | tar -xz -C ${tmp} --strip-components=1`
        root = tmp
    }
    try {
        const data = buildModelMetadata(root, new Date().toISOString().slice(0, 10))
        const text = JSON.stringify(data) + '\n'
        const budget = outIdx >= 0 ? REMOTE_MAX_BYTES : MAX_BYTES
        if (text.length > budget) {
            throw new Error(
                `model metadata is ${text.length} bytes, over the ${budget} byte budget`
            )
        }
        writeFileSync(outFile, text)
        const counts = Object.entries(data.providers).map(
            ([p, e]) => `${p} ${Object.keys(e).length}`
        )
        console.log(`wrote ${path.relative(process.cwd(), outFile)} (${text.length} bytes)`)
        console.log(counts.join(', '))
    } finally {
        if (tmp) rmSync(tmp, { recursive: true, force: true })
    }
}

if (import.meta.main) await main()
