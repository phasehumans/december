#!/usr/bin/env bun
import { existsSync } from 'fs'
import { rm, cp } from 'fs/promises'
import path from 'path'

import plugin from 'bun-plugin-tailwind'
import dotenv from 'dotenv'

import { writeDocsIndex } from './scripts/gen-docs-index'

const rootDir = path.resolve(process.cwd(), '../../')
const envFile = process.env.NODE_ENV === 'production' ? '.env.production' : '.env'
dotenv.config({ path: path.join(rootDir, envFile) })
dotenv.config({ path: path.join(rootDir, '.env') })

if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`
🏗️  Bun Build Script

Usage: bun run build.ts [options]

Common Options:
  --outdir <path>          Output directory (default: "dist")
  --minify                 Enable minification (or --minify.whitespace, --minify.syntax, etc)
  --sourcemap <type>      Sourcemap type: none|linked|inline|external
  --target <target>        Build target: browser|bun|node
  --format <format>        Output format: esm|cjs|iife
  --splitting              Enable code splitting
  --packages <type>        Package handling: bundle|external
  --public-path <path>     Public path for assets
  --env <mode>             Environment handling: inline|disable|prefix*
  --conditions <list>      Package.json export conditions (comma separated)
  --external <list>        External packages (comma separated)
  --banner <text>          Add banner text to output
  --footer <text>          Add footer text to output
  --define <obj>           Define global constants (e.g. --define.VERSION=1.0.0)
  --help, -h               Show this help message

Example:
  bun run build.ts --outdir=dist --minify --sourcemap=linked --external=react,react-dom
`)
    process.exit(0)
}

const toCamelCase = (str: string): string =>
    str.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

const parseValue = (value: string): any => {
    if (value === 'true') return true
    if (value === 'false') return false

    if (/^\d+$/.test(value)) return parseInt(value, 10)
    if (/^\d*\.\d+$/.test(value)) return parseFloat(value)

    if (value.includes(',')) return value.split(',').map((v) => v.trim())

    return value
}

function parseArgs(): Partial<Bun.BuildConfig> {
    const config: Partial<Bun.BuildConfig> & Record<string, unknown> = {}
    const args = process.argv.slice(2)

    for (let i = 0; i < args.length; i++) {
        const arg = args[i]
        if (arg === undefined) continue
        if (!arg.startsWith('--')) continue

        if (arg.startsWith('--no-')) {
            const key = toCamelCase(arg.slice(5))
            config[key] = false
            continue
        }

        if (!arg.includes('=') && (i === args.length - 1 || args[i + 1]?.startsWith('--'))) {
            const key = toCamelCase(arg.slice(2))
            config[key] = true
            continue
        }

        let key: string
        let value: string

        if (arg.includes('=')) {
            ;[key, value] = arg.slice(2).split('=', 2) as [string, string]
        } else {
            key = arg.slice(2)
            value = args[++i] ?? ''
        }

        key = toCamelCase(key)

        if (key.includes('.')) {
            const [parentKey, childKey] = key.split('.')
            if (!parentKey || !childKey) continue

            const parent = (config[parentKey] ||= {}) as Record<string, unknown>
            parent[childKey] = parseValue(value)
        } else {
            config[key] = parseValue(value)
        }
    }

    return config
}

const formatFileSize = (bytes: number): string => {
    const units = ['B', 'KB', 'MB', 'GB']
    let size = bytes
    let unitIndex = 0

    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024
        unitIndex++
    }

    return `${size.toFixed(2)} ${units[unitIndex]}`
}

console.log('\n🚀 Starting build process...\n')

const cliConfig = parseArgs()
const outdir = cliConfig.outdir || path.join(process.cwd(), 'dist')

if (existsSync(outdir)) {
    console.log(`🗑️ Cleaning previous build at ${outdir}`)
    await rm(outdir, { recursive: true, force: true })
}

const start = performance.now()

await writeDocsIndex()

const entrypoints = [...new Bun.Glob('**.html').scanSync('src')]
    .map((a) => path.resolve('src', a))
    .filter((dir) => !dir.includes('node_modules'))
console.log(
    `📄 Found ${entrypoints.length} HTML ${entrypoints.length === 1 ? 'file' : 'files'} to process\n`
)

const result = await Bun.build({
    entrypoints,
    outdir,
    publicPath: (cliConfig.publicPath as string) || '/',
    plugins: [plugin],
    minify: true,
    target: 'browser',
    splitting: true,
    sourcemap: 'linked',
    define: {
        'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production'),
        'process.env.WEB_URL': JSON.stringify(
            process.env.WEB_URL ||
                (process.env.NODE_ENV === 'production'
                    ? 'https://trydecember.com'
                    : 'http://localhost:2000')
        ),
        'process.env.APP_URL': JSON.stringify(
            process.env.APP_URL ||
                (process.env.NODE_ENV === 'production'
                    ? 'https://app.trydecember.com'
                    : 'http://localhost:3000')
        ),
        'process.env.SERVER_URL': JSON.stringify(
            process.env.SERVER_URL ||
                (process.env.NODE_ENV === 'production'
                    ? 'https://api.trydecember.com'
                    : 'http://localhost:4000')
        ),
        // the attachment limits (packages/shared/src/attachments.ts); empty means the default
        'process.env.ATTACHMENT_MAX_FILES': JSON.stringify(process.env.ATTACHMENT_MAX_FILES || ''),
        'process.env.ATTACHMENT_MAX_MB': JSON.stringify(process.env.ATTACHMENT_MAX_MB || ''),
        'process.env.ATTACHMENT_SESSION_MAX_MB': JSON.stringify(
            process.env.ATTACHMENT_SESSION_MAX_MB || ''
        ),
        'process.env.GITHUB_CLIENT_ID': JSON.stringify(
            process.env.PUBLIC_GITHUB_CLIENT_ID ||
                process.env.GITHUB_CLIENT_ID ||
                'Iv23liFEvEZntQIz6Enc'
        ),
        'process.env.GOOGLE_CLIENT_ID': JSON.stringify(
            process.env.PUBLIC_GOOGLE_CLIENT_ID ||
                process.env.GOOGLE_CLIENT_ID ||
                '762203307362-qg77ln4ci9eldv3i0q1smv804epsbhk0.apps.googleusercontent.com'
        ),
    },
    ...cliConfig,
})

// B7: the html names only the entry script; the chunks it imports were found one round trip
// later (and their imports one more). list every chunk of the first load as a modulepreload, so
// the browser fetches them all at once
const addModulePreloads = async (htmlPath: string, entryChunk: string | undefined) => {
    let html = await Bun.file(htmlPath).text()
    let entry = html.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1]
    if (!entry) return
    // Bun 1.3.14 can write another chunk's name into the html's script (seen when a page that
    // is a lazy route was also loaded lazily from a second place): the app then never starts
    if (entryChunk && entry !== entryChunk) {
        console.warn(
            `⚠️  index.html named ${entry} as its script; the entry is ${entryChunk}. Fixed.`
        )
        html = html.replace(`src="${entry}"`, `src="${entryChunk}"`)
        entry = entryChunk
    }
    const seen = new Set<string>()
    const queue = [entry]
    while (queue.length > 0) {
        const chunk = queue.shift()!
        if (seen.has(chunk)) continue
        seen.add(chunk)
        const file = Bun.file(path.join(outdir, chunk))
        if (!(await file.exists())) continue
        const code = await file.text()
        for (const match of code.matchAll(/(?:from|import)\s*"(\/chunk-[a-z0-9]+\.js)"/g)) {
            queue.push(match[1]!)
        }
    }
    seen.delete(entry)
    const links = [...seen]
        .map((href) => `<link rel="modulepreload" crossorigin href="${href}">`)
        .join('')
    await Bun.write(htmlPath, html.replace('</head>', `${links}</head>`))
}

const entryOutput = result.outputs.find(
    (output) => output.kind === 'entry-point' && output.path.endsWith('.js')
)
const entryChunk = entryOutput ? `/${path.relative(outdir, entryOutput.path)}` : undefined
for (const output of result.outputs) {
    if (output.path.endsWith('.html')) await addModulePreloads(output.path, entryChunk)
}

const assetsDir = path.resolve('assets')
if (existsSync(assetsDir)) {
    await cp(assetsDir, path.join(outdir, 'assets'), { recursive: true })
}

// the push service worker must sit at the site root to control every page (#636)
const pushWorkerPath = path.resolve('assets', 'push-sw.js')
if (existsSync(pushWorkerPath)) {
    await Bun.write(path.join(outdir, 'push-sw.js'), Bun.file(pushWorkerPath))
}

// the web app manifest (install on a phone or desktop), at the site root like the worker
const manifestPath = path.resolve('assets', 'manifest.webmanifest')
if (existsSync(manifestPath)) {
    await Bun.write(path.join(outdir, 'manifest.webmanifest'), Bun.file(manifestPath))
    const htmlPath = path.join(outdir, 'index.html')
    const html = await Bun.file(htmlPath).text()
    await Bun.write(
        htmlPath,
        html.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest"></head>')
    )
}

const robotsPath = path.resolve('assets', 'robots.txt')
if (existsSync(robotsPath)) {
    await Bun.write(path.join(outdir, 'robots.txt'), Bun.file(robotsPath))
}

const faviconPath = path.resolve('assets', 'favicon.ico')
if (existsSync(faviconPath)) {
    await Bun.write(path.join(outdir, 'favicon.ico'), Bun.file(faviconPath))
}

const redirectsPath = path.resolve('assets', '_redirects')
if (existsSync(redirectsPath)) {
    await Bun.write(path.join(outdir, '_redirects'), Bun.file(redirectsPath))
}

const headersPath = path.resolve('assets', '_headers')
if (existsSync(headersPath)) {
    await Bun.write(path.join(outdir, '_headers'), Bun.file(headersPath))
}

const end = performance.now()

const outputTable = result.outputs.map((output) => ({
    File: path.relative(process.cwd(), output.path),
    Type: output.kind,
    Size: formatFileSize(output.size),
}))

console.table(outputTable)
const buildTime = (end - start).toFixed(2)

console.log(`\n✅ Build completed in ${buildTime}ms\n`)
