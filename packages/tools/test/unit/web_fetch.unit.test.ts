import { afterEach, describe, expect, test } from 'bun:test'

import {
    createWebFetchTool,
    htmlToText,
    isLocalSession,
    WEB_FETCH_MAX_BYTES,
    WEB_FETCH_MAX_DOWNLOAD_BYTES,
    WebFetchTool,
} from '../../src/web_fetch'
import { createMockContext } from '../mock-context'

import type { PinnedRequest } from '../../src/mcp/guarded-fetch'
import type { ToolExecuteContext } from '@december/shared'

const PUBLIC_ADDRESS = '93.184.216.34'

/** a cloud session: its environment never reads this process's environment */
const cloudContext = (): ToolExecuteContext => createMockContext()

/** a terminal session: the tools read the environment of this very process */
const terminalContext = (): ToolExecuteContext => {
    const context = createMockContext()
    context.operations.env.get = (key: string) => process.env[key]
    return context
}

const html = (body: string, init: ResponseInit = {}) =>
    new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' }, ...init })

/** a tool whose names all resolve to a public address and whose requests go to `answer` */
const toolWith = (
    answer: (request: PinnedRequest) => Response | Promise<Response>,
    options: { addresses?: string[]; timeoutMs?: number } = {}
) => {
    const sent: PinnedRequest[] = []
    const resolved: string[] = []
    const tool = createWebFetchTool({
        resolve: async (hostname) => {
            resolved.push(hostname)
            return options.addresses ?? [PUBLIC_ADDRESS]
        },
        send: async (request) => {
            sent.push(request)
            return answer(request)
        },
        timeoutMs: options.timeoutMs,
    })
    return { tool, sent, resolved }
}

const text = (result: unknown) => String(result)

describe('web_fetch', () => {
    const originalFetch = globalThis.fetch
    const fetched: string[] = []

    /** every direct fetch (no pinned address) is recorded and answered with `answer` */
    const mockFetch = (answer: (url: string) => Response | Promise<Response>) => {
        globalThis.fetch = (async (input: unknown) => {
            const url = String(input)
            fetched.push(url)
            return answer(url)
        }) as unknown as typeof fetch
    }

    afterEach(() => {
        globalThis.fetch = originalFetch
        fetched.length = 0
    })

    test('has the name, the url input and the optional start input', () => {
        expect(WebFetchTool.name).toBe('web_fetch')
        expect(WebFetchTool.inputSchema.required).toEqual(['url'])
        expect(Object.keys(WebFetchTool.inputSchema.properties)).toEqual(['url', 'start'])
        expect(WebFetchTool.description).toContain('50 KB')
    })

    describe('reading a page', () => {
        test('turns html into readable text and drops scripts, styles and navigation', async () => {
            const page = `<!doctype html><html><head><title>Install guide</title>
                <style>body { color: red }</style><script>window.secret = 1</script></head>
                <body><nav><a href="/">Home</a></nav>
                <h1>Install</h1>
                <p>Read <a href="/docs/cli">the CLI guide</a> first.</p>
                <pre><code class="language-bash">npm install acme
  acme init</code></pre>
                <table><tr><th>Name</th><th>Version</th></tr><tr><td>acme</td><td>2.0</td></tr></table>
                <footer>Copyright Acme</footer></body></html>`
            const { tool, sent } = toolWith(() => html(page))

            const result = text(
                await tool.execute({ url: 'https://acme.dev/docs/install' }, cloudContext())
            )

            expect(result).toStartWith(
                'URL: https://acme.dev/docs/install\nTitle: Install guide\nType: text/html\n\n'
            )
            expect(result).toContain('# Install')
            expect(result).toContain('Read the CLI guide (https://acme.dev/docs/cli) first.')
            expect(result).toContain('```bash\nnpm install acme\n  acme init\n```')
            expect(result).toContain('Name | Version\nacme | 2.0')
            expect(result).not.toContain('window.secret')
            expect(result).not.toContain('color: red')
            expect(result).not.toContain('Home')
            expect(result).not.toContain('Copyright')
            // a short page has no line about a next part
            expect(result).not.toContain('start=')
            expect(sent).toHaveLength(1)
        })

        test('passes json through as it is', async () => {
            const body = '{"name":"acme","versions":["1.0","2.0"]}'
            const { tool } = toolWith(
                () => new Response(body, { headers: { 'content-type': 'application/json' } })
            )
            const result = text(
                await tool.execute({ url: 'https://registry.example.com/acme' }, cloudContext())
            )
            expect(result).toBe(
                `URL: https://registry.example.com/acme\nType: application/json\n\n${body}`
            )
        })

        test('passes plain text and markdown through, also with a vendor json type', async () => {
            for (const type of [
                'text/plain',
                'text/markdown; charset=utf-8',
                'application/vnd.api+json',
            ]) {
                const { tool } = toolWith(
                    () =>
                        new Response('# Title\r\n\r\n<b>not html</b>', {
                            headers: { 'content-type': type },
                        })
                )
                const result = text(
                    await tool.execute({ url: 'https://example.com/a' }, cloudContext())
                )
                expect(result).toEndWith('# Title\n\n<b>not html</b>')
            }
        })

        test('reads the charset of the page', async () => {
            const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]) // "café" in iso-8859-1
            const { tool } = toolWith(
                () =>
                    new Response(latin1, {
                        headers: { 'content-type': 'text/plain; charset=iso-8859-1' },
                    })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/a' }, cloudContext())
            )
            expect(result).toEndWith('café')
        })

        test('a file with no known type is read when its bytes are text', async () => {
            const { tool } = toolWith(
                () =>
                    new Response('plain notes', {
                        headers: { 'content-type': 'application/octet-stream' },
                    })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/notes' }, cloudContext())
            )
            expect(result).toEndWith('plain notes')
        })

        test('says so when an html page has no text of its own', async () => {
            const { tool } = toolWith(() =>
                html('<html><body><div id="root"></div><script>render()</script></body></html>')
            )
            const result = text(
                await tool.execute({ url: 'https://app.example.com/' }, cloudContext())
            )
            expect(result).toContain('web_fetch failed:')
            expect(result).toContain('no readable text')
            expect(result).toContain('browser tool')
        })
    })

    describe('what it refuses to read', () => {
        test('a binary type, with the type and the size, and without reading the body', async () => {
            let bodyRead = false
            const { tool } = toolWith(() => {
                const response = new Response('x', {
                    headers: { 'content-type': 'image/png', 'content-length': '2048' },
                })
                response.arrayBuffer = async () => {
                    bodyRead = true
                    return new ArrayBuffer(0)
                }
                return response
            })
            const result = text(
                await tool.execute({ url: 'https://example.com/logo.png' }, cloudContext())
            )
            expect(result).toContain('web_fetch failed: not a text page.')
            expect(result).toContain('https://example.com/logo.png is image/png (2.0 KB)')
            expect(result).toContain('curl')
            expect(bodyRead).toBe(false)
        })

        test('a pdf with no size given', async () => {
            const { tool } = toolWith(
                () =>
                    new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
                        headers: { 'content-type': 'application/pdf' },
                    })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/a.pdf' }, cloudContext())
            )
            expect(result).toContain('is application/pdf (')
            expect(result).toContain('web_fetch reads text only')
        })

        test('a file with no known type whose bytes are not text', async () => {
            const { tool } = toolWith(
                () =>
                    new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]), {
                        headers: { 'content-type': 'application/octet-stream' },
                    })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/a.zip' }, cloudContext())
            )
            expect(result).toContain('web_fetch failed: not a text page.')
            expect(result).toContain('application/octet-stream (6 bytes)')
        })

        test('a scheme that is not http or https, a bad url, a url with a password', async () => {
            const { tool, sent } = toolWith(() => html('<p>never</p>'))
            const context = cloudContext()

            expect(text(await tool.execute({ url: 'file:///etc/passwd' }, context))).toBe(
                'web_fetch failed: web_fetch reads http and https URLs only, not file:'
            )
            expect(text(await tool.execute({ url: 'ftp://example.com/a.txt' }, context))).toContain(
                'http and https URLs only, not ftp:'
            )
            expect(text(await tool.execute({ url: 'javascript:alert(1)' }, context))).toContain(
                'http and https URLs only'
            )
            expect(text(await tool.execute({ url: 'not a url' }, context))).toContain(
                'is not a valid URL'
            )
            expect(text(await tool.execute({ url: '' }, context))).toContain('is not a valid URL')
            expect(
                text(await tool.execute({ url: 'https://user:secret@example.com/' }, context))
            ).toContain('user name or password')
            expect(sent).toEqual([])
        })

        test('an http error, with the status code', async () => {
            const missing = toolWith(
                () => new Response('gone', { status: 404, statusText: 'Not Found' })
            )
            expect(
                text(await missing.tool.execute({ url: 'https://example.com/x' }, cloudContext()))
            ).toBe('web_fetch failed: HTTP 404 Not Found for https://example.com/x')

            const refused = toolWith(() => new Response('no bots', { status: 403 }))
            const result = text(
                await refused.tool.execute({ url: 'https://example.com/x' }, cloudContext())
            )
            expect(result).toContain('HTTP 403')
            expect(result).toContain('browser tool')
        })

        test('a page that is too large by its declared size', async () => {
            const { tool } = toolWith(() =>
                html('<p>small body</p>', {
                    headers: {
                        'content-type': 'text/html',
                        'content-length': String(WEB_FETCH_MAX_DOWNLOAD_BYTES + 1),
                    },
                })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/big' }, cloudContext())
            )
            expect(result).toContain('web_fetch failed: too large.')
            expect(result).toContain('5.0 MB')
            expect(result).toContain('curl')
        })

        test('a page that is too large as it arrives, with no size given', async () => {
            const megabyte = new Uint8Array(1024 * 1024).fill(0x61)
            let chunksSent = 0
            const { tool } = toolWith(
                () =>
                    new Response(
                        new ReadableStream<Uint8Array>({
                            pull(controller) {
                                chunksSent++
                                controller.enqueue(megabyte)
                            },
                        }),
                        { headers: { 'content-type': 'text/plain' } }
                    )
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/log' }, cloudContext())
            )
            expect(result).toContain(
                'web_fetch failed: too large. The page is more than the 5.0 MB limit'
            )
            // the download stops at the limit: it does not read the stream to its end
            expect(chunksSent).toBeLessThan(10)
        })

        test('a timeout', async () => {
            const { tool } = toolWith(() => new Promise<Response>(() => {}), { timeoutMs: 30 })
            const startedAt = Date.now()
            const result = text(
                await tool.execute({ url: 'https://slow.example.com/' }, cloudContext())
            )
            expect(result).toBe(
                'web_fetch failed: timed out after 0 s (https://slow.example.com/).'
            )
            expect(Date.now() - startedAt).toBeLessThan(2000)
        })

        test('a timeout while the body arrives', async () => {
            const { tool } = toolWith(
                () =>
                    new Response(new ReadableStream<Uint8Array>({ start() {} }), {
                        headers: { 'content-type': 'text/plain' },
                    }),
                { timeoutMs: 30 }
            )
            const result = text(
                await tool.execute({ url: 'https://slow.example.com/' }, cloudContext())
            )
            expect(result).toContain('timed out after')
        })

        test('stops when the run is stopped', async () => {
            const { tool } = toolWith(() => new Promise<Response>(() => {}))
            const controller = new AbortController()
            const context = { ...cloudContext(), signal: controller.signal }
            const pending = tool.execute({ url: 'https://slow.example.com/' }, context)
            controller.abort()
            expect(text(await pending)).toBe('web_fetch failed: stopped before the page arrived.')
        })

        test('a network error is reported in plain words', async () => {
            const { tool } = toolWith(() => {
                throw new Error('connection refused')
            })
            const result = text(
                await tool.execute({ url: 'https://down.example.com/' }, cloudContext())
            )
            expect(result).toBe(
                'web_fetch failed: could not reach https://down.example.com/: connection refused'
            )
        })
    })

    describe('redirects', () => {
        test('follows a redirect and says where the page came from', async () => {
            const { tool, sent, resolved } = toolWith((request) =>
                request.url.pathname === '/old'
                    ? new Response(null, {
                          status: 301,
                          headers: { location: 'https://www.example.com/new' },
                      })
                    : html('<title>New home</title><p>Moved here.</p>')
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/old' }, cloudContext())
            )

            expect(result).toStartWith(
                'URL: https://www.example.com/new (redirected from https://example.com/old)\nTitle: New home\n'
            )
            expect(result).toContain('Moved here.')
            // every hop is resolved and checked again
            expect(resolved).toEqual(['example.com', 'www.example.com'])
            expect(sent.map((request) => request.init.redirect)).toEqual(['manual', 'manual'])
        })

        test('follows a relative redirect', async () => {
            const { tool, sent } = toolWith((request) =>
                request.url.pathname === '/a'
                    ? new Response(null, { status: 302, headers: { location: '../b?x=1' } })
                    : new Response('landed', { headers: { 'content-type': 'text/plain' } })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/a' }, cloudContext())
            )
            expect(result).toContain(
                'URL: https://example.com/b?x=1 (redirected from https://example.com/a)'
            )
            expect(sent.map((request) => request.url.href)).toEqual([
                'https://example.com/a',
                'https://example.com/b?x=1',
            ])
        })

        test('a redirect to a private address is blocked and not sent', async () => {
            for (const location of [
                'http://169.254.169.254/latest/meta-data/',
                'http://localhost:6379/',
                'http://10.0.0.8/admin',
                'http://[::1]/',
            ]) {
                mockFetch(() => html('<p>internal</p>'))
                const { tool, sent } = toolWith(
                    () => new Response(null, { status: 302, headers: { location } })
                )
                const result = text(
                    await tool.execute({ url: 'https://example.com/go' }, cloudContext())
                )
                expect(result).toContain('web_fetch failed: blocked address. The page redirects to')
                expect(result).not.toContain('internal')
                expect(sent).toHaveLength(1)
                expect(fetched).toEqual([])
            }
        })

        test('a redirect to a name that resolves to a private address is blocked', async () => {
            const sent: PinnedRequest[] = []
            const tool = createWebFetchTool({
                resolve: async (hostname) =>
                    hostname === 'rebind.example.net' ? ['127.0.0.1'] : [PUBLIC_ADDRESS],
                send: async (request) => {
                    sent.push(request)
                    return new Response(null, {
                        status: 307,
                        headers: { location: 'https://rebind.example.net/' },
                    })
                },
            })
            const result = text(await tool.execute({ url: 'https://example.com/' }, cloudContext()))
            expect(result).toContain('blocked address. The page redirects to rebind.example.net')
            expect(sent).toHaveLength(1)
        })

        test('a redirect to another scheme is refused', async () => {
            const { tool } = toolWith(
                () =>
                    new Response(null, { status: 302, headers: { location: 'file:///etc/passwd' } })
            )
            const result = text(await tool.execute({ url: 'https://example.com/' }, cloudContext()))
            expect(result).toContain('the page redirects to a file: URL')
        })

        test('gives up after too many redirects', async () => {
            let hops = 0
            const { tool } = toolWith(
                () => new Response(null, { status: 302, headers: { location: `/loop/${++hops}` } })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/loop' }, cloudContext())
            )
            expect(result).toBe('web_fetch failed: too many redirects (more than 5).')
            expect(hops).toBe(6)
        })
    })

    describe('a long page', () => {
        // many short lines with characters of 1, 2 and 3 bytes
        const longText = Array.from(
            { length: 6000 },
            (_, index) => `line ${index}: plain text, café, 日本語`
        ).join('\n')
        const answer = () =>
            new Response(longText, { headers: { 'content-type': 'text/plain; charset=utf-8' } })

        test('returns at most 50 KB and a last line that says how to read on', async () => {
            const { tool } = toolWith(answer)
            const result = text(
                await tool.execute({ url: 'https://example.com/long' }, cloudContext())
            )

            expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(WEB_FETCH_MAX_BYTES)
            expect(Buffer.byteLength(result, 'utf8')).toBeGreaterThan(WEB_FETCH_MAX_BYTES * 0.7)
            const lastLine = result.split('\n').pop()!
            const match =
                /^\[(\d+) characters left of (\d+)\. Call web_fetch with start=(\d+) to read on\.\]$/.exec(
                    lastLine
                )
            expect(match).not.toBeNull()
            const [, left, total, start] = match!.map(Number)
            expect(total).toBe(longText.length)
            expect(left! + start!).toBe(total!)
            // the cut is at the end of a line
            expect(longText[start! - 1]).toBe('\n')
        })

        test('`start` continues the page, and the parts add up to the whole page', async () => {
            const { tool } = toolWith(answer)
            const body = (result: string) =>
                result.slice(result.indexOf('\n\n') + 2).replace(/\n\n\[[^\n]*\]$/, '')

            const parts: string[] = []
            let start = 0
            let calls = 0
            for (;;) {
                const result = text(
                    await tool.execute({ url: 'https://example.com/long', start }, cloudContext())
                )
                expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(WEB_FETCH_MAX_BYTES)
                parts.push(body(result))
                calls++
                const next = /Call web_fetch with start=(\d+) to read on\.\]$/.exec(result)
                if (!next) {
                    expect(result).toEndWith(`[End of the page: ${longText.length} characters.]`)
                    break
                }
                expect(Number(next[1])).toBeGreaterThan(start)
                start = Number(next[1])
                expect(calls).toBeLessThan(20)
            }
            expect(calls).toBeGreaterThan(2)
            // each part ends on a line break, which the result does not show twice
            expect(parts.join('\n')).toBe(longText)
        })

        test('a `start` past the end is an error', async () => {
            const { tool } = toolWith(answer)
            const result = text(
                await tool.execute(
                    { url: 'https://example.com/long', start: longText.length + 5 },
                    cloudContext()
                )
            )
            expect(result).toBe(
                `web_fetch failed: start=${longText.length + 5} is past the end of the page (${longText.length} characters).`
            )
        })

        test('one very long line is cut on a character border', async () => {
            const oneLine = '日'.repeat(40_000) // 120 KB of 3-byte characters, no line break
            const { tool } = toolWith(
                () =>
                    new Response(oneLine, {
                        headers: { 'content-type': 'text/plain; charset=utf-8' },
                    })
            )
            const result = text(
                await tool.execute({ url: 'https://example.com/line' }, cloudContext())
            )
            expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(WEB_FETCH_MAX_BYTES)
            expect(result).not.toContain('\ufffd')
            expect(result).toMatch(/Call web_fetch with start=\d+ to read on\.\]$/)
        })
    })

    describe('private and local addresses in a cloud session', () => {
        const blocked: Array<[string, string]> = [
            ['loopback', 'http://127.0.0.1:8080/'],
            ['loopback, short form', 'http://127.1/'],
            ['loopback, as a number', 'http://2130706433/'],
            ['loopback, in hex', 'http://0x7f.0.0.1/'],
            ['this host', 'http://0.0.0.0/'],
            ['private 10/8', 'http://10.1.2.3/'],
            ['private 172.16/12, first', 'http://172.16.0.1/'],
            ['private 172.16/12, last', 'http://172.31.255.255/'],
            ['private 192.168/16', 'http://192.168.1.10/'],
            ['link-local, cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
            ['carrier nat 100.64/10', 'http://100.64.0.1/'],
            ['ipv6 loopback', 'http://[::1]:3000/'],
            ['ipv6 link-local', 'http://[fe80::1]/'],
            ['ipv6 unique-local', 'http://[fd00::1]/'],
            ['ipv4 inside ipv6', 'http://[::ffff:127.0.0.1]/'],
            ['metadata inside ipv6', 'http://[::ffff:a9fe:a9fe]/'],
            ['localhost', 'http://localhost:3000/'],
            ['localhost with a dot', 'http://localhost./'],
            ['a name under localhost', 'http://app.localhost/'],
        ]

        for (const [name, url] of blocked) {
            test(`blocks ${name} (${url}) and sends nothing`, async () => {
                mockFetch(() => html('<p>internal</p>'))
                const { tool, sent, resolved } = toolWith(() => html('<p>internal</p>'))
                const result = text(await tool.execute({ url }, cloudContext()))
                expect(result).toStartWith('web_fetch failed: blocked address.')
                expect(result).toContain('private or local address')
                expect(result).toContain('bash (curl) or the browser tool')
                expect(sent).toEqual([])
                expect(fetched).toEqual([])
                // an address or a localhost name is never asked of dns
                expect(resolved).toEqual([])
            })
        }

        test('blocks a public name that resolves to an internal address', async () => {
            for (const address of [
                '127.0.0.1',
                '10.0.0.5',
                '172.20.1.1',
                '192.168.0.9',
                '169.254.169.254',
                '::1',
                'fe80::1',
                'fd12::1',
            ]) {
                const { tool, sent } = toolWith(() => html('<p>internal</p>'), {
                    addresses: [address],
                })
                const result = text(
                    await tool.execute({ url: 'https://innocent.example.com/' }, cloudContext())
                )
                expect(result).toStartWith(
                    'web_fetch failed: blocked address. innocent.example.com is'
                )
                expect(sent).toEqual([])
            }
        })

        test('blocks the name when one of its addresses is internal', async () => {
            const { tool, sent } = toolWith(() => html('<p>internal</p>'), {
                addresses: [PUBLIC_ADDRESS, '10.0.0.5'],
            })
            const result = text(
                await tool.execute({ url: 'https://mixed.example.com/' }, cloudContext())
            )
            expect(result).toContain('blocked address')
            expect(sent).toEqual([])
        })

        test('a name with no address is reported, not fetched', async () => {
            const { tool, sent } = toolWith(() => html('<p>never</p>'), { addresses: [] })
            const result = text(
                await tool.execute({ url: 'https://nowhere.example.com/' }, cloudContext())
            )
            expect(result).toBe(
                'web_fetch failed: the server nowhere.example.com was not found (the name did not resolve).'
            )
            expect(sent).toEqual([])
        })

        test('sends the request to the address that was checked, ipv4 first', async () => {
            const { tool, sent } = toolWith(() => html('<p>public page</p>'), {
                addresses: ['2606:2800:220:1:248:1893:25c8:1946', PUBLIC_ADDRESS],
            })
            mockFetch(() => html('<p>not pinned</p>'))
            const result = text(
                await tool.execute({ url: 'https://example.com/page' }, cloudContext())
            )
            expect(result).toContain('public page')
            expect(sent).toHaveLength(1)
            expect(sent[0]!.address).toBe(PUBLIC_ADDRESS)
            expect(sent[0]!.url.href).toBe('https://example.com/page')
            // the direct fetch (which would resolve the name a second time) is not used
            expect(fetched).toEqual([])
        })

        test('reads a public address given as a number', async () => {
            mockFetch(
                () => new Response('by address', { headers: { 'content-type': 'text/plain' } })
            )
            const { tool, resolved } = toolWith(() => html('<p>never</p>'))
            const result = text(
                await tool.execute({ url: `http://${PUBLIC_ADDRESS}/` }, cloudContext())
            )
            expect(result).toEndWith('by address')
            expect(fetched).toEqual([`http://${PUBLIC_ADDRESS}/`])
            expect(resolved).toEqual([])
        })
    })

    describe('a terminal session on the user machine', () => {
        test('reads the dev server on localhost and a private address', async () => {
            for (const url of [
                'http://localhost:3000/health',
                'http://127.0.0.1:5173/',
                'http://192.168.1.20/status',
                'http://[::1]:8080/',
            ]) {
                fetched.length = 0
                mockFetch(
                    () =>
                        new Response('{"ok":true}', {
                            headers: { 'content-type': 'application/json' },
                        })
                )
                const { tool, sent, resolved } = toolWith(() => html('<p>never</p>'))
                const result = text(await tool.execute({ url }, terminalContext()))
                expect(result).toEndWith('{"ok":true}')
                expect(fetched).toEqual([url])
                // no address check and no pinned request on the user's own machine
                expect(resolved).toEqual([])
                expect(sent).toEqual([])
            }
        })

        test('follows a redirect to localhost', async () => {
            mockFetch((url) =>
                url === 'https://example.com/dev'
                    ? new Response(null, {
                          status: 302,
                          headers: { location: 'http://localhost:3000/' },
                      })
                    : html('<h1>Dev server</h1>')
            )
            const result = text(
                await WebFetchTool.execute({ url: 'https://example.com/dev' }, terminalContext())
            )
            expect(result).toContain(
                'URL: http://localhost:3000/ (redirected from https://example.com/dev)'
            )
            expect(result).toContain('# Dev server')
        })
    })

    describe('isLocalSession', () => {
        test('is true only when the session reads the environment of this process', () => {
            expect(isLocalSession(terminalContext())).toBe(true)
            expect(isLocalSession(cloudContext())).toBe(false)
        })

        test('is false for an environment of another machine, also one that looks alike', () => {
            const other = createMockContext()
            const sandboxEnv: Record<string, string | undefined> = {
                ...process.env,
                HOME: '/home/user',
            }
            other.operations.env.get = (key: string) => sandboxEnv[key]
            expect(isLocalSession(other)).toBe(false)

            const constant = createMockContext()
            constant.operations.env.get = () => 'yes'
            expect(isLocalSession(constant)).toBe(false)
        })

        test('is false when the environment cannot be read', () => {
            const broken = createMockContext()
            broken.operations.env.get = () => {
                throw new Error('sandbox is gone')
            }
            expect(isLocalSession(broken)).toBe(false)
            expect(isLocalSession({ operations: {} } as unknown as ToolExecuteContext)).toBe(false)
        })

        test('leaves nothing in the environment of the process', () => {
            const before = Object.keys(process.env).sort()
            isLocalSession(terminalContext())
            isLocalSession(cloudContext())
            expect(Object.keys(process.env).sort()).toEqual(before)
        })
    })

    describe('htmlToText', () => {
        test('keeps headings, lists, quotes and links, and drops the heading anchors', async () => {
            const { title, text: body } = await htmlToText(
                `<html><head><title>  Notes
                   page </title></head><body>
                <h2>Setup <a href="#setup">#</a></h2>
                <ul><li>One</li><li><p>Two</p><ul><li>Nested</li></ul></li></ul>
                <ol start="3"><li>Third</li><li>Fourth</li></ol>
                <blockquote><p>Quoted</p></blockquote>
                <p>Second<br>line &amp; <code>code</code> and <a href="https://example.org/">example.org</a>
                   and <a href="mailto:a@b.c">mail us</a> and <a href="#top">back to top</a>.</p>
                <button>Copy</button><img src="x.png" alt="pic">
                </body></html>`,
                'https://acme.dev/docs/'
            )
            expect(title).toBe('Notes page')
            expect(body).toContain('## Setup\n')
            expect(body).toContain('- One\n- Two')
            expect(body).toContain('  - Nested')
            expect(body).toContain('3. Third\n4. Fourth')
            expect(body).toContain('> Quoted')
            expect(body).toContain(
                'Second\nline & `code` and https://example.org/ and mail us and back to top.'
            )
            expect(body).not.toContain('Copy')
            expect(body).not.toContain('pic')
        })

        test('reads only the main part when the page marks one', async () => {
            const article = 'Real content of the article. '.repeat(12)
            const { text: body } = await htmlToText(
                `<body><header>Site name</header><aside>Table of contents</aside>
                 <main><h1>Article</h1><p>${article}</p><aside>A note inside the article</aside></main>
                 <div class="cookie">We use cookies</div><footer>Legal</footer></body>`,
                'https://example.com/'
            )
            expect(body).toStartWith('# Article')
            expect(body).toContain('Real content of the article.')
            expect(body).toContain('A note inside the article')
            expect(body).not.toContain('Site name')
            expect(body).not.toContain('Table of contents')
            expect(body).not.toContain('cookies')
            expect(body).not.toContain('Legal')
        })

        test('resolves links against the base of the page', async () => {
            const { text: body } = await htmlToText(
                '<head><base href="https://cdn.example.com/v2/"></head><body><a href="guide.html">Guide</a></body>',
                'https://example.com/docs/index.html'
            )
            expect(body).toBe('Guide (https://cdn.example.com/v2/guide.html)')
        })
    })
})

// no mock here: the tool's own fetch against a server of this test on 127.0.0.1
describe('web_fetch over a real local server', () => {
    const servers: Array<{ stop: (force?: boolean) => unknown }> = []

    afterEach(() => {
        for (const server of servers.splice(0)) server.stop(true)
    })

    const startServer = () => {
        const seen: Array<{ path: string; headers: Record<string, string> }> = []
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: (request) => {
                const { pathname } = new URL(request.url)
                seen.push({
                    path: pathname,
                    headers: Object.fromEntries(request.headers.entries()),
                })
                if (pathname === '/') {
                    return new Response(null, { status: 302, headers: { Location: '/page' } })
                }
                if (pathname === '/page') {
                    const encoder = new TextEncoder()
                    const parts = [
                        '<html><head><title>Dev',
                        ' server</title></head><body>',
                        '<h1>It works</h1><p>Port page.</p></body></html>',
                    ]
                    return new Response(
                        new ReadableStream<Uint8Array>({
                            start(controller) {
                                for (const part of parts) controller.enqueue(encoder.encode(part))
                                controller.close()
                            },
                        }),
                        { headers: { 'content-type': 'text/html; charset=utf-8' } }
                    )
                }
                return new Response('missing', { status: 404 })
            },
        })
        servers.push(server)
        return { origin: `http://127.0.0.1:${server.port}`, seen }
    }

    test('a terminal session reads it, follows its redirect and sends no credentials', async () => {
        const { origin, seen } = startServer()
        const result = String(await WebFetchTool.execute({ url: `${origin}/` }, terminalContext()))

        expect(result).toBe(
            `URL: ${origin}/page (redirected from ${origin}/)\nTitle: Dev server\nType: text/html\n\n# It works\n\nPort page.`
        )
        expect(seen.map((request) => request.path)).toEqual(['/', '/page'])
        for (const request of seen) {
            expect(request.headers['user-agent']).toContain('December')
            expect(request.headers.accept).toContain('text/html')
            expect(request.headers.authorization).toBeUndefined()
            expect(request.headers.cookie).toBeUndefined()
        }
    })

    test('a terminal session gets the status of a page that is not there', async () => {
        const { origin } = startServer()
        const result = String(
            await WebFetchTool.execute({ url: `${origin}/nope` }, terminalContext())
        )
        expect(result).toBe(`web_fetch failed: HTTP 404 Not Found for ${origin}/nope`)
    })

    test('a cloud session is refused, and the server gets no request', async () => {
        const { origin, seen } = startServer()
        const result = String(await WebFetchTool.execute({ url: `${origin}/page` }, cloudContext()))
        expect(result).toStartWith(
            'web_fetch failed: blocked address. 127.0.0.1 is a private or local address'
        )
        expect(seen).toEqual([])
    })
})
