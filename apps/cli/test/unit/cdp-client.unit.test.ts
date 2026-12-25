import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, test, beforeAll, afterAll } from 'bun:test'

import { CdpBrowserSession } from '../../src/utils/browser/cdp-client'

// Windows: the fake Chrome is a sh script
const isWindows = process.platform === 'win32'

describe('CdpBrowserSession (Unit)', () => {
    let mockWsServer: any
    let serverPort: number
    let mockChromeScript: string
    let tempDir: string
    /** the field of the fake page: tests change it, and the fake browser types into it */
    const page = {
        polls: 0,
        appearsAfter: 0,
        type: 'text',
        value: '',
        keeps: true,
        focused: true,
        href: 'http://localhost:3000/login?next=1',
        /** what the page adds to a typed text (a field that formats its value) */
        adds: '',
    }
    const sent: string[] = []
    /** every text the browser was told to type */
    const typed: string[] = []

    beforeAll(async () => {
        tempDir = path.join(
            os.tmpdir(),
            `december-cdp-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        )
        await fs.mkdir(tempDir, { recursive: true })

        // 1. Start Mock CDP WebSocket Server using Bun.serve
        mockWsServer = Bun.serve({
            port: 0,
            fetch(req, server) {
                if (server.upgrade(req)) return
                return new Response('Mock CDP')
            },
            websocket: {
                message(ws, rawMsg) {
                    try {
                        const msg = JSON.parse(rawMsg.toString())
                        const { id, method, params } = msg
                        sent.push(method)

                        if (method === 'Target.createTarget') {
                            ws.send(JSON.stringify({ id, result: { targetId: 'mock-target-1' } }))
                        } else if (method === 'Target.attachToTarget') {
                            ws.send(JSON.stringify({ id, result: { sessionId: 'mock-session-1' } }))
                        } else if (
                            method === 'Page.enable' ||
                            method === 'Runtime.enable' ||
                            method === 'Network.enable'
                        ) {
                            ws.send(JSON.stringify({ id, result: {} }))
                        } else if (method === 'Page.navigate') {
                            ws.send(JSON.stringify({ id, result: { frameId: 'frame-1' } }))

                            // Emit CDP events for load, exceptions, console errors, and network errors
                            ws.send(
                                JSON.stringify({
                                    method: 'Page.loadEventFired',
                                    params: { timestamp: Date.now() },
                                })
                            )
                            ws.send(
                                JSON.stringify({
                                    method: 'Runtime.exceptionThrown',
                                    params: {
                                        exceptionDetails: {
                                            exception: {
                                                description:
                                                    'TypeError: Cannot read properties of undefined',
                                            },
                                        },
                                    },
                                })
                            )
                            ws.send(
                                JSON.stringify({
                                    method: 'Runtime.consoleAPICalled',
                                    params: {
                                        type: 'error',
                                        args: [{ value: 'Failed to load user profile' }],
                                    },
                                })
                            )
                            ws.send(
                                JSON.stringify({
                                    method: 'Network.responseReceived',
                                    params: {
                                        response: {
                                            status: 500,
                                            statusText: 'Internal Server Error',
                                            url: 'http://localhost/api/me',
                                        },
                                    },
                                })
                            )
                        } else if (method === 'Runtime.evaluate') {
                            const expr = params?.expression || ''
                            if (expr.includes('innerText')) {
                                ws.send(
                                    JSON.stringify({
                                        id,
                                        result: {
                                            result: { value: 'Mock Rendered Client Page Content' },
                                        },
                                    })
                                )
                            } else {
                                // the search for an element: a handle, or null
                                const found = page.polls++ >= page.appearsAfter
                                ws.send(
                                    JSON.stringify({
                                        id,
                                        result: {
                                            result: found
                                                ? { type: 'object', objectId: 'el-1' }
                                                : { type: 'object', subtype: 'null', value: null },
                                        },
                                    })
                                )
                            }
                        } else if (method === 'Runtime.callFunctionOn') {
                            const source = params.functionDeclaration as string
                            let value: unknown = null
                            if (source.includes('isTyped')) {
                                const secret = page.type === 'password'
                                value = {
                                    tagName: 'INPUT',
                                    type: page.type,
                                    kind:
                                        page.type === 'checkbox'
                                            ? 'none'
                                            : page.type === 'date'
                                              ? 'set'
                                              : 'text',
                                    connected: true,
                                    disabled: false,
                                    readOnly: false,
                                    secret,
                                    empty: page.value === '',
                                    isTyped: params.arguments[0]?.value === page.value,
                                    value: secret ? undefined : page.value,
                                }
                            } else if (source.includes('.click()')) {
                                value = { tagName: 'BUTTON', text: 'Submit Button' }
                            } else if (source.includes('location.href')) {
                                value = page.href
                            } else if (source.includes('activeElement')) {
                                value = page.focused
                            }
                            ws.send(JSON.stringify({ id, result: { result: { value } } }))
                        } else if (method === 'Input.insertText') {
                            typed.push(params.text)
                            if (page.keeps) page.value = params.text + page.adds
                            ws.send(JSON.stringify({ id, result: {} }))
                        } else if (method === 'Page.captureScreenshot') {
                            const mockPngBase64 = Buffer.from('fake-png-screenshot-bytes').toString(
                                'base64'
                            )
                            ws.send(JSON.stringify({ id, result: { data: mockPngBase64 } }))
                        } else {
                            ws.send(JSON.stringify({ id, result: {} }))
                        }
                    } catch {
                        // Intentionally swallowed: test mock error
                    }
                },
            },
        })

        serverPort = mockWsServer.port

        // 2. Create mock chrome executable script that announces the WebSocket port
        mockChromeScript = path.join(tempDir, 'mock-chrome.sh')
        const scriptContent = `#!/bin/sh\necho "DevTools listening on ws://127.0.0.1:${serverPort}/devtools/browser/mock" >&2\nexec sleep 120\n`
        await fs.writeFile(mockChromeScript, scriptContent, { mode: 0o755 })
    })

    afterAll(async () => {
        if (mockWsServer) {
            mockWsServer.stop()
        }
        try {
            await fs.rm(tempDir, { recursive: true, force: true })
        } catch {
            // Intentionally swallowed: cleanup test dir
        }
    })

    test.skipIf(isWindows)(
        'launches session, connects via WebSocket, and attaches to target',
        async () => {
            const session = new CdpBrowserSession({
                chromePath: mockChromeScript,
                timeoutMs: 5000,
            })

            await session.launch()

            // Verify navigation and captured events
            const nav = await session.navigate('http://localhost:3000', 3000)
            expect(nav.text).toBe('Mock Rendered Client Page Content')
            expect(nav.consoleErrors.length).toBeGreaterThan(0)
            expect(nav.consoleErrors[0]).toContain('Cannot read properties of undefined')
            expect(nav.consoleErrors[1]).toContain('Failed to load user profile')
            expect(nav.networkErrors.length).toBeGreaterThan(0)
            expect(nav.networkErrors[0]).toContain('HTTP 500 Internal Server Error')

            // Verify click action
            const clickRes = await session.click('button#submit')
            expect(clickRes.success).toBe(true)
            expect(clickRes.output).toContain('Clicked <BUTTON>')

            // Verify type action
            const typeRes = await session.type('input#name', 'Test User')
            expect(typeRes.success).toBe(true)
            expect(typeRes.output).toBe(
                'Typed into <INPUT> (input#name). The field now has: "Test User"'
            )
            // the browser puts the text in: a value set by a script is not seen by React
            expect(sent).toContain('Input.insertText')

            // Verify screenshot action
            const shotRes = await session.screenshot(false)
            expect(shotRes.success).toBe(true)
            expect(shotRes.screenshotPath).toBeDefined()
            // the model gets the file name, and is told how to see the picture
            expect(shotRes.output).toContain('open the saved file with view_image')
            expect(path.basename(shotRes.screenshotPath!)).toMatch(
                /^december-screenshot-[\w-]+\.png$/
            )
            expect(shotRes.screenshotBase64).toBeDefined()
            if (shotRes.screenshotPath) {
                const exists = await fs
                    .stat(shotRes.screenshotPath)
                    .then(() => true)
                    .catch(() => false)
                expect(exists).toBe(true)
                await fs.rm(shotRes.screenshotPath, { force: true })
            }

            // Verify getConsoleErrors
            const errors = await session.getConsoleErrors()
            expect(errors.consoleErrors.length).toBe(2)
            expect(errors.networkErrors.length).toBe(1)

            // Close session cleanly
            await session.close()
        }
    )

    test.skipIf(isWindows)('click and type wait for the element (#706)', async () => {
        const session = new CdpBrowserSession({
            chromePath: mockChromeScript,
            elementTimeoutMs: 700,
        })
        await session.launch()
        Object.assign(page, { polls: 0, appearsAfter: 3, type: 'text', value: '', keeps: true })
        expect((await session.click('#late')).success).toBe(true)
        expect(page.polls).toBe(4)
        page.polls = 0
        expect((await session.type('#late', 'hi')).success).toBe(true)

        page.appearsAfter = Infinity
        for (const missing of [await session.click('#no'), await session.type('#no', 'x')]) {
            expect(missing.success).toBe(false)
            expect(missing.error).toStartWith('Could not find element matching: #no (waited')
        }
        await session.close()
    })

    test.skipIf(isWindows)('says what the field has, but never a password (#706)', async () => {
        const session = new CdpBrowserSession({ chromePath: mockChromeScript })
        await session.launch()
        Object.assign(page, { appearsAfter: 0, type: 'text', value: 'old', keeps: false })
        const refused = await session.type('#name', 'new')
        expect(refused.success).toBe(false)
        expect(refused.error).toBe('<INPUT> (#name) did not keep the text. It still has: "old"')

        Object.assign(page, { type: 'password', value: '', keeps: true })
        const secret = await session.type('#pw', 'hunter2-secret')
        expect(secret.success).toBe(true)
        expect(JSON.stringify(secret)).not.toContain('hunter2')

        Object.assign(page, { type: 'checkbox' })
        const checkbox = await session.type('#check', 'x')
        expect(checkbox.success).toBe(false)
        expect(checkbox.error).toContain('Use click')
        await session.close()
    })

    test.skipIf(isWindows)(
        'types the value of a name, and shows only the name (#706)',
        async () => {
            const session = new CdpBrowserSession({ chromePath: mockChromeScript })
            await session.launch()
            const value = 'S3cret-value-9'
            const secret = { name: 'TEST_LOGIN_PASSWORD', page: 'http://localhost:3000' }
            const reset = (change: Partial<typeof page> = {}) => {
                typed.length = 0
                Object.assign(page, { appearsAfter: 0, type: 'text', value: '', keeps: true })
                Object.assign(page, {
                    focused: true,
                    href: 'http://localhost:3000/login',
                    adds: '',
                })
                Object.assign(page, change)
            }

            // a normal text field shows its value for a normal text, but not for a name
            reset()
            const done = await session.type('#user', value, secret)
            expect(typed).toEqual([value])
            expect(done.success).toBe(true)
            expect(done.output).toBe(
                'Typed $TEST_LOGIN_PASSWORD into <INPUT> (#user). The field has the value of $TEST_LOGIN_PASSWORD (the value is not shown).'
            )

            // the page changed the text: the new text can hold a part of the value
            reset({ adds: '!' })
            const changed = await session.type('#user', value, secret)
            expect(changed.output).toContain('has another text than the value')

            reset({ keeps: false })
            const empty = await session.type('#user', value, secret)
            expect(empty.error).toBe(
                '<INPUT> (#user) did not keep the value of $TEST_LOGIN_PASSWORD. It is empty.'
            )

            // the focus went to another field: the browser would type there
            reset({ focused: false })
            const noFocus = await session.type('#user', value, secret)
            expect(noFocus.error).toBe(
                '<INPUT> (#user) did not keep the focus, so $TEST_LOGIN_PASSWORD was not typed.'
            )
            expect(typed).toEqual([])

            // another site than the one in the question
            reset({ href: 'https://other.example/login' })
            const moved = await session.type('#user', value, secret)
            expect(moved.error).toBe(
                'The page is now https://other.example, not http://localhost:3000, so $TEST_LOGIN_PASSWORD was not typed.'
            )
            expect(typed).toEqual([])

            // a date field takes a set value, not typed text
            reset({ type: 'date' })
            const date = await session.type('#day', value, secret)
            expect(date.error).toContain('goes only into a text field')
            expect(typed).toEqual([])

            for (const result of [done, changed, empty, noFocus, moved, date]) {
                expect(JSON.stringify(result)).not.toContain(value)
            }
            await session.close()
        }
    )
})
