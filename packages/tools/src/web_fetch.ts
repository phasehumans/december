import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'

import { isInternalAddress, Tool, ToolExecuteContext } from '@december/shared'
import { Type, type Static } from '@sinclair/typebox'

import { fetchAtAddress, type PinnedRequest } from './mcp/guarded-fetch'

/** the most one call returns: the page text and the lines around it */
export const WEB_FETCH_MAX_BYTES = 50 * 1024
/** a page larger than this is not downloaded */
export const WEB_FETCH_MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024
export const WEB_FETCH_TIMEOUT_MS = 20_000
const MAX_REDIRECTS = 5
// room for the last line, which says how much of the page is left
const FOOTER_RESERVE_BYTES = 200

const webFetchSchema = Type.Object({
    url: Type.String({ description: 'The http or https URL of the page to read.' }),
    start: Type.Optional(
        Type.Integer({
            minimum: 0,
            description:
                'Character offset to continue a long page from. Use the value the last result gave.',
        })
    ),
})

export type WebFetchInput = Static<typeof webFetchSchema>

export type WebFetchResolver = (hostname: string) => Promise<string[]>

export interface WebFetchDeps {
    /** every address of a host name; the default asks the system resolver */
    resolve?: WebFetchResolver
    /** sends one request to a checked address; the default is `fetchAtAddress` */
    send?: (request: PinnedRequest) => Promise<Response>
    timeoutMs?: number
}

/** a request the tool did not send, or an answer it did not take: the message is the result */
class WebFetchRefusal extends Error {}

const blockedAddress = (host: string, redirected: boolean) =>
    new WebFetchRefusal(
        `blocked address. ${redirected ? `The page redirects to ${host}, which` : `${host}`} is a private or local address, ` +
            'and a cloud session reads public pages only. For a server in the sandbox, use bash (curl) or the browser tool.'
    )

/**
 * True when the session's tools run in this process's own environment: a terminal
 * session on the user's machine, where localhost is the user's dev server. The tools get
 * no flag for this, so it asks the session's environment for a value that only this
 * process holds. The cloud adapter never reads the worker's environment, so a cloud
 * session is never local, and a wrong answer can only be "not local": the block stays on.
 */
export const isLocalSession = (context: ToolExecuteContext): boolean => {
    const key = `DECEMBER_LOCAL_SESSION_PROBE_${process.pid}`
    const before = process.env[key]
    const probe = randomUUID()
    process.env[key] = probe
    try {
        return context.operations?.env?.get?.(key) === probe
    } catch {
        // Intentionally swallowed: an environment that cannot be read is not this machine's
        return false
    } finally {
        if (before === undefined) delete process.env[key]
        else process.env[key] = before
    }
}

const resolveWithSystem: WebFetchResolver = async (hostname) => {
    const answers = await lookup(hostname, { all: true, verbatim: true })
    return answers.map((answer) => answer.address)
}

const isIpLiteral = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')

const REQUEST_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (compatible; December/1.0; +https://trydecember.com)',
    // some docs sites answer with markdown when it is asked for first
    Accept: 'text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.9, text/plain;q=0.8, application/json;q=0.8, */*;q=0.1',
    'Accept-Language': 'en',
}

/** rejects when the signal aborts, also for a promise that does not watch the signal */
const withAbort = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
    if (signal.aborted) return Promise.reject(new Error('aborted'))
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new Error('aborted'))
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
    })
}

const dropBody = async (response: Response) => {
    await response.body?.cancel?.().catch(() => {
        // Intentionally swallowed: the answer is dropped anyway
    })
}

/**
 * One request, with no redirect followed. In a cloud session the request runs in the
 * worker, so the host must be public: its name is resolved, every address is checked,
 * and the request goes to the checked address (a second dns answer cannot move it).
 */
const sendOnce = async (data: {
    url: URL
    guard: boolean
    redirected: boolean
    signal: AbortSignal
    deps: WebFetchDeps
}): Promise<Response> => {
    const { url, guard, redirected, signal, deps } = data
    const init: RequestInit = {
        method: 'GET',
        headers: REQUEST_HEADERS,
        redirect: 'manual',
        signal,
    }
    if (!guard) return withAbort(fetch(url.href, init), signal)

    // "localhost." is the same host as "localhost": the dot at the end is dropped first
    const host = url.hostname
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '')
    if (isIpLiteral(host)) {
        if (isInternalAddress(host)) throw blockedAddress(host, redirected)
        // no name to resolve, so no second dns answer either
        return withAbort(fetch(url.href, init), signal)
    }
    if (host === 'localhost' || host.endsWith('.localhost')) {
        throw blockedAddress(host, redirected)
    }

    let addresses: string[]
    try {
        addresses = await withAbort((deps.resolve ?? resolveWithSystem)(host), signal)
    } catch (error) {
        if (signal.aborted) throw error
        // a name with no answer is reported below
        addresses = []
    }
    if (addresses.length === 0) {
        throw new WebFetchRefusal(`the server ${host} was not found (the name did not resolve).`)
    }
    // one internal address among the answers refuses the whole name
    if (addresses.some((address) => isInternalAddress(address))) {
        throw blockedAddress(host, redirected)
    }
    // every address is public: ipv4 first, a worker often has no ipv6 route
    const address = addresses.find((candidate) => !candidate.includes(':')) ?? addresses[0]!
    return withAbort((deps.send ?? fetchAtAddress)({ url, address, init }), signal)
}

const fetchFollowingRedirects = async (data: {
    url: URL
    guard: boolean
    signal: AbortSignal
    deps: WebFetchDeps
}): Promise<{ response: Response; url: URL }> => {
    let url = data.url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const response = await sendOnce({ ...data, url, redirected: hop > 0 })
        const location =
            response.status >= 300 && response.status < 400
                ? response.headers?.get?.('location')
                : null
        if (!location) return { response, url }

        await dropBody(response)
        let next: URL
        try {
            next = new URL(location, url)
        } catch {
            throw new WebFetchRefusal(`the page redirects to a URL that is not valid: ${location}`)
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
            throw new WebFetchRefusal(
                `the page redirects to a ${next.protocol} URL, and web_fetch reads http and https only.`
            )
        }
        url = next
    }
    throw new WebFetchRefusal(`too many redirects (more than ${MAX_REDIRECTS}).`)
}

const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} bytes`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const tooLarge = (size: number | null) =>
    new WebFetchRefusal(
        `too large. The page is ${size === null ? 'more than' : `${formatSize(size)}, over`} the ${formatSize(WEB_FETCH_MAX_DOWNLOAD_BYTES)} limit. ` +
            'Download it with bash (curl -L -o <file> <url>) and read the part you need.'
    )

const readBody = async (response: Response, signal: AbortSignal): Promise<Uint8Array> => {
    const reader = response.body?.getReader?.()
    if (!reader) {
        const bytes = new Uint8Array(await withAbort(response.arrayBuffer(), signal))
        if (bytes.byteLength > WEB_FETCH_MAX_DOWNLOAD_BYTES) throw tooLarge(bytes.byteLength)
        return bytes
    }
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
        const { done, value } = await withAbort(reader.read(), signal)
        if (done) break
        size += value.byteLength
        if (size > WEB_FETCH_MAX_DOWNLOAD_BYTES) {
            await reader.cancel().catch(() => {
                // Intentionally swallowed: the rest of the page is not wanted
            })
            throw tooLarge(null)
        }
        chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return bytes
}

type ContentKind = 'html' | 'text' | 'binary' | 'unknown'

const TEXT_APPLICATION =
    /^application\/(?:json|xml|javascript|ecmascript|x-javascript|x-ndjson|ndjson|yaml|x-yaml|toml|x-sh|sql|graphql|x-www-form-urlencoded|[\w.-]+\+(?:json|xml|yaml))$/

const kindOf = (mime: string): ContentKind => {
    if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html'
    if (mime.startsWith('text/') || TEXT_APPLICATION.test(mime)) return 'text'
    // no type, or the type servers give a file they know nothing about: the bytes decide
    if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
        return 'unknown'
    }
    return 'binary'
}

/** true when the first bytes are not text: a NUL byte, or bytes that are not utf-8 */
const looksBinary = (bytes: Uint8Array): boolean => {
    const sample = bytes.subarray(0, 4096)
    if (sample.includes(0)) return true
    try {
        // stream: a character cut at the end of the sample is not an error
        new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true })
        return false
    } catch {
        // Intentionally swallowed: bytes that are not utf-8 are reported as binary
        return true
    }
}

// the runtime decodes more charsets than its types list (shift_jis, gbk, euc-kr)
const decoderFor = (charset: string) =>
    new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0])

const decodeBody = (bytes: Uint8Array, contentType: string, html: boolean): string => {
    let charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1]
    if (!charset && html) {
        // the page may name its own charset in a meta tag near the top
        const head = decoderFor('latin1').decode(bytes.subarray(0, 2048))
        charset = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]
    }
    try {
        return decoderFor(charset || 'utf-8').decode(bytes)
    } catch {
        // Intentionally swallowed: a charset name the runtime does not know reads as utf-8
        return new TextDecoder('utf-8').decode(bytes)
    }
}

/* html to text */

interface DomNode {
    type: string
    name?: string
    data?: string
    attribs?: Record<string, string>
    children?: DomNode[]
}

interface TextOut {
    text: string
    /** line breaks owed before the next text */
    pendingBreaks: number
    /** a space owed between two pieces of text on one line */
    pendingSpace: boolean
    /** starts every new line: the indent of a list item, the mark of a quote */
    indent: string
    /** starts the first line of a list item, in place of the indent */
    bullet: string | null
}

interface RenderContext {
    $: any
    base: string
    listDepth: number
}

const newOut = (): TextOut => ({
    text: '',
    pendingBreaks: 0,
    pendingSpace: false,
    indent: '',
    bullet: null,
})

const breakLine = (out: TextOut, lines: number) => {
    out.pendingSpace = false
    // a list item owes its own line already: its first block must not push the bullet down
    if (out.bullet !== null) return
    if (out.text.length > 0) out.pendingBreaks = Math.max(out.pendingBreaks, lines)
}

const write = (out: TextOut, text: string) => {
    if (out.text.length === 0 || out.pendingBreaks > 0) {
        if (out.text.length > 0) out.text += '\n'.repeat(out.pendingBreaks)
        out.text += out.bullet ?? out.indent
        out.bullet = null
    } else if (out.pendingSpace) {
        out.text += ' '
    }
    out.pendingBreaks = 0
    out.pendingSpace = false
    out.text += text
}

const writeInline = (out: TextOut, raw: string) => {
    const flat = raw.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ')
    const body = flat.trim()
    if (flat.startsWith(' ')) out.pendingSpace = true
    if (!body) return
    write(out, body)
    if (flat.endsWith(' ')) out.pendingSpace = true
}

// removed before the text is read: code, styles, navigation, controls and hidden parts
const NOISE =
    'script, style, noscript, template, svg, canvas, iframe, object, embed, nav, [role="navigation"], [aria-hidden="true"], [hidden], dialog, button, select, input, textarea, link, meta'

const BLOCKS = new Set([
    'address',
    'article',
    'aside',
    'caption',
    'center',
    'dd',
    'details',
    'div',
    'dl',
    'dt',
    'fieldset',
    'figcaption',
    'figure',
    'footer',
    'form',
    'header',
    'li',
    'main',
    'section',
    'summary',
    'td',
    'th',
    'tr',
])

const SKIPPED = new Set(['head', 'title', 'img', 'picture', 'video', 'audio', 'source', 'track'])

const withoutHash = (href: string) => href.replace(/#.*$/, '')

/** the absolute http url of a link, or null for a link that leads nowhere new */
const linkTarget = (href: string | undefined, base: string): string | null => {
    const raw = (href ?? '').trim()
    if (!raw || raw.startsWith('#')) return null
    try {
        const url = new URL(raw, base)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
        // a link to another part of this same page says nothing new
        if (url.hash && withoutHash(url.href) === withoutHash(base)) return null
        return url.href
    } catch {
        // Intentionally swallowed: a link that is not a url is shown as its text only
        return null
    }
}

const renderChildren = (node: DomNode, out: TextOut, context: RenderContext) => {
    for (const child of node.children ?? []) renderNode(child, out, context)
}

/** the text of a node on one line: a heading, the words of a link, a table cell */
const inlineText = (node: DomNode, context: RenderContext): string => {
    const out = newOut()
    renderChildren(node, out, context)
    return out.text.replace(/\s+/g, ' ').trim()
}

const renderNode = (node: DomNode, out: TextOut, context: RenderContext): void => {
    if (node.type === 'text') {
        writeInline(out, node.data ?? '')
        return
    }
    if (node.type !== 'tag') return
    const name = (node.name ?? '').toLowerCase()
    if (SKIPPED.has(name)) return

    const heading = /^h([1-6])$/.exec(name)
    if (heading) {
        const text = inlineText(node, context)
        if (!text) return
        breakLine(out, 2)
        write(out, `${'#'.repeat(Number(heading[1]))} ${text}`)
        breakLine(out, 2)
        return
    }

    switch (name) {
        case 'br':
            breakLine(out, 1)
            return
        case 'hr':
            breakLine(out, 2)
            write(out, '---')
            breakLine(out, 2)
            return
        case 'pre': {
            const $pre = context.$(node)
            $pre.find('br').replaceWith('\n')
            const code = String($pre.text())
                .replace(/\r\n?/g, '\n')
                .replace(/^\n+|\s+$/g, '')
            if (!code) return
            const classes = `${node.attribs?.class ?? ''} ${$pre.find('code').first().attr('class') ?? ''}`
            const language = /(?:language|lang)-([\w+#.-]+)/.exec(classes)?.[1] ?? ''
            breakLine(out, 2)
            write(out, `\`\`\`${language}`)
            // code keeps its own spaces and line breaks
            for (const line of code.split('\n')) out.text += `\n${out.indent}${line}`
            out.text += `\n${out.indent}\`\`\``
            breakLine(out, 2)
            return
        }
        case 'code':
        case 'kbd':
        case 'samp': {
            const text = String(context.$(node).text()).replace(/\s+/g, ' ').trim()
            if (text) write(out, `\`${text}\``)
            return
        }
        case 'a': {
            const label = inlineText(node, context)
            if (!label) return
            // the "#" or pilcrow beside a heading is a link to the heading itself
            if (node.attribs?.href?.trim().startsWith('#') && !/[\p{L}\p{N}]/u.test(label)) return
            const href = linkTarget(node.attribs?.href, context.base)
            const bare = href?.replace(/^https?:\/\//, '').replace(/\/$/, '')
            if (!href) write(out, label)
            else if (label === href || label === bare) write(out, href)
            else write(out, `${label} (${href})`)
            return
        }
        case 'ul':
        case 'ol': {
            let number = Number(node.attribs?.start) || 1
            breakLine(out, context.listDepth > 0 ? 1 : 2)
            for (const child of node.children ?? []) {
                if (child.type !== 'tag' || (child.name ?? '').toLowerCase() !== 'li') {
                    if (child.type === 'tag') renderNode(child, out, context)
                    continue
                }
                const marker = name === 'ol' ? `${number++}. ` : '- '
                const indent = out.indent
                breakLine(out, 1)
                out.bullet = indent + marker
                out.indent = indent + ' '.repeat(marker.length)
                context.listDepth++
                renderChildren(child, out, context)
                context.listDepth--
                out.indent = indent
                out.bullet = null
                breakLine(out, 1)
            }
            breakLine(out, context.listDepth > 0 ? 1 : 2)
            return
        }
        case 'table': {
            const $table = context.$(node)
            breakLine(out, 2)
            const caption = $table.children('caption').get(0) as DomNode | undefined
            const captionText = caption ? inlineText(caption, context) : ''
            if (captionText) write(out, captionText)
            for (const row of $table.find('tr').toArray() as DomNode[]) {
                // the rows of a table inside this one belong to their own cell
                if (context.$(row).closest('table').get(0) !== node) continue
                const cells = (context.$(row).children('th, td').toArray() as DomNode[]).map(
                    (cell) => inlineText(cell, context)
                )
                if (!cells.some(Boolean)) continue
                breakLine(out, 1)
                write(out, cells.join(' | '))
            }
            breakLine(out, 2)
            return
        }
        case 'blockquote': {
            const indent = out.indent
            breakLine(out, 2)
            out.indent = `${indent}> `
            renderChildren(node, out, context)
            out.indent = indent
            breakLine(out, 2)
            return
        }
        default: {
            const gap = name === 'p' ? 2 : BLOCKS.has(name) ? 1 : 0
            if (gap) breakLine(out, gap)
            renderChildren(node, out, context)
            if (gap) breakLine(out, gap)
        }
    }
}

/**
 * The readable text of an html page: headings as "# text", links as "text (url)", lists,
 * code blocks in fences, table rows as "cell | cell". Scripts, styles, navigation and
 * form controls are dropped. When the page marks one main part, only that part is read.
 */
export const htmlToText = async (
    html: string,
    pageUrl: string
): Promise<{ title: string; text: string }> => {
    const cheerio = await import('cheerio')
    const $ = cheerio.load(html)
    const title = $('title').first().text().replace(/\s+/g, ' ').trim()
    const base = linkTarget($('base[href]').first().attr('href'), pageUrl) ?? pageUrl

    $(NOISE).remove()
    // a footer or a side column of the site is noise; inside the article it is content
    $('footer, aside').each((_, element) => {
        if ($(element).closest('main, article').length === 0) $(element).remove()
    })

    const mains = $('main, [role="main"]')
    const root =
        mains.length === 1 && mains.text().trim().length >= 200
            ? mains.get(0)
            : ($('body').get(0) ?? $.root().get(0))

    const out = newOut()
    if (root) renderChildren(root as unknown as DomNode, out, { $, base, listDepth: 0 })
    return { title, text: out.text.trim() }
}

/* the result */

/** the longest start of `text` that fits in `maxBytes`, cut on a character border */
const fitToBytes = (text: string, maxBytes: number): string => {
    if (maxBytes <= 0) return ''
    if (text.length * 3 <= maxBytes) return text
    const { read } = new TextEncoder().encodeInto(text.slice(0, maxBytes), new Uint8Array(maxBytes))
    return text.slice(0, read)
}

/** one part of a long text, with a last line that says how to read the next part */
export const sliceForResult = (data: { text: string; start: number; header: string }): string => {
    const { text, start, header } = data
    const total = text.length
    const budget = WEB_FETCH_MAX_BYTES - Buffer.byteLength(header, 'utf8') - FOOTER_RESERVE_BYTES
    let part = fitToBytes(text.slice(start), budget)
    // a cut is moved back to the end of a line when one is near
    if (start + part.length < total) {
        const lineEnd = part.lastIndexOf('\n')
        if (lineEnd > part.length * 0.8) part = part.slice(0, lineEnd + 1)
    }
    const end = start + part.length
    const left = total - end
    let footer = ''
    if (left > 0) {
        footer = `\n\n[${left} characters left of ${total}. Call web_fetch with start=${end} to read on.]`
    } else if (start > 0) {
        footer = `\n\n[End of the page: ${total} characters.]`
    }
    return `${header}${part.replace(/\s+$/, '')}${footer}`
}

const failed = (reason: string) => `web_fetch failed: ${reason}`

export const createWebFetchTool = (deps: WebFetchDeps = {}): Tool<WebFetchInput> => ({
    name: 'web_fetch',
    description:
        'Reads one web page and returns its text. HTML becomes readable text (headings, links as "text (url)", code blocks, tables); JSON, plain text and markdown come as they are. ' +
        'Use it to read a search result, a docs page, a raw file or an API answer. ' +
        'One call returns at most 50 KB: a longer page ends with a line that gives the `start` value to read on. ' +
        'It runs no JavaScript and has no login: use browser for a page that needs one. ' +
        'Local and private addresses (localhost) work in a terminal session only.',
    inputSchema: webFetchSchema,
    execute: async (input, context: ToolExecuteContext) => {
        const rawUrl = typeof input?.url === 'string' ? input.url.trim() : ''
        const start = Math.max(0, Math.floor(Number(input?.start) || 0))

        let url: URL
        try {
            url = new URL(rawUrl)
        } catch {
            // Intentionally swallowed: text that is not a url is reported as the result
            return failed(`"${rawUrl}" is not a valid URL. Give the full URL, with https://.`)
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return failed(`web_fetch reads http and https URLs only, not ${url.protocol}`)
        }
        if (url.username || url.password) {
            return failed('the URL holds a user name or password. Give the URL without them.')
        }

        const timeoutMs = deps.timeoutMs ?? WEB_FETCH_TIMEOUT_MS
        const controller = new AbortController()
        let timedOut = false
        const timer = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, timeoutMs)
        const onStop = () => controller.abort()
        if (context.signal?.aborted) controller.abort()
        context.signal?.addEventListener('abort', onStop, { once: true })

        try {
            const { response, url: finalUrl } = await fetchFollowingRedirects({
                url,
                guard: !isLocalSession(context),
                signal: controller.signal,
                deps,
            })

            if (response.status < 200 || response.status >= 300) {
                await dropBody(response)
                const refused = response.status === 403 || response.status === 429
                return failed(
                    `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''} for ${finalUrl.href}` +
                        (refused
                            ? '. The site may refuse automated requests: try the browser tool.'
                            : '')
                )
            }

            const contentType = response.headers?.get?.('content-type') ?? ''
            const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase()
            const lengthHeader = response.headers?.get?.('content-length')
            const declaredSize =
                lengthHeader && /^\d+$/.test(lengthHeader.trim()) ? Number(lengthHeader) : null
            let kind = kindOf(mime)

            const notText = (size: number | null) =>
                failed(
                    `not a text page. ${finalUrl.href} is ${mime || 'a file with no content type'} (${size === null ? 'size not given' : formatSize(size)}), and web_fetch reads text only. ` +
                        'To get the file, download it with bash (curl -L -o <file> <url>).'
                )

            if (kind === 'binary') {
                await dropBody(response)
                return notText(declaredSize)
            }
            if (declaredSize !== null && declaredSize > WEB_FETCH_MAX_DOWNLOAD_BYTES) {
                await dropBody(response)
                throw tooLarge(declaredSize)
            }

            const bytes = await readBody(response, controller.signal)
            if (kind === 'unknown') {
                if (looksBinary(bytes)) return notText(bytes.byteLength)
                const top = decoderFor('latin1').decode(bytes.subarray(0, 512))
                kind = /^\s*(?:<!doctype html|<html[\s>])/i.test(top) ? 'html' : 'text'
            }

            const raw = decodeBody(bytes, contentType, kind === 'html')
            let title = ''
            let text = raw.replace(/\r\n?/g, '\n')
            if (kind === 'html') ({ title, text } = await htmlToText(raw, finalUrl.href))

            if (!text.trim()) {
                return failed(
                    kind === 'html'
                        ? `${finalUrl.href} has no readable text. The page may be drawn by JavaScript: try the browser tool.`
                        : `${finalUrl.href} is empty.`
                )
            }
            if (start >= text.length) {
                return failed(
                    `start=${start} is past the end of the page (${text.length} characters).`
                )
            }

            const redirected = finalUrl.href !== url.href
            const header =
                `URL: ${finalUrl.href}${redirected ? ` (redirected from ${url.href})` : ''}\n` +
                (title ? `Title: ${title}\n` : '') +
                `Type: ${mime || (kind === 'html' ? 'text/html' : 'text/plain')}\n\n`
            return sliceForResult({ text, start, header })
        } catch (error: any) {
            if (timedOut) {
                return failed(`timed out after ${Math.round(timeoutMs / 1000)} s (${url.href}).`)
            }
            if (context.signal?.aborted) return failed('stopped before the page arrived.')
            if (error instanceof WebFetchRefusal) return failed(error.message)
            return failed(`could not reach ${url.href}: ${error?.message || String(error)}`)
        } finally {
            clearTimeout(timer)
            context.signal?.removeEventListener('abort', onStop)
        }
    },
})

export const WebFetchTool: Tool<WebFetchInput> = createWebFetchTool()
