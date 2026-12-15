import { describe, expect, it, mock } from 'bun:test'

import { RemotePlatformAdapter } from '../../src/remote-operations'

describe('RemotePlatformAdapter Browser Automation Bridge (Ticket #591 - Seam 1)', () => {
    it('should navigate to URL, parse browser result, and publish viewport update to Redis', async () => {
        const publishedEvents: Array<{ channel: string; message: string }> = []
        const cachedKeys: Record<string, string> = {}

        const mockRedis = {
            publish: mock(async (channel: string, message: string) => {
                publishedEvents.push({ channel, message })
                return 1
            }),
            set: mock(async (key: string, val: string) => {
                cachedKeys[key] = val
                return 'OK'
            }),
        }

        const adapter = new RemotePlatformAdapter('mock-vm-browser-1', {
            sessionId: 'sess-browser-101',
            redisClient: mockRedis,
        })

        // Mock bash.exec to return simulated browser runner JSON output
        const simulatedResult = {
            success: true,
            action: 'navigate',
            url: 'http://localhost:3000/dashboard',
            title: 'December Workspace',
            text: 'Welcome to December Fullstack App',
            screenshotPath: '/workspace/.december/screenshots/screenshot-1.png',
            screenshotBase64: 'data:image/png;base64,mockPngBase64Data',
            consoleErrors: ['Uncaught ReferenceError: foo is not defined'],
            networkErrors: ['HTTP 404 GET /api/missing-asset'],
        }

        adapter.bash.exec = mock(async (cmd: string) => {
            if (cmd.includes('december-browser-runner.mjs')) {
                return {
                    exitCode: 0,
                    output: `Some node logs\nDECEMBER_BROWSER_RESULT:${JSON.stringify(simulatedResult)}\n`,
                }
            }
            return { exitCode: 0, output: '' }
        }) as any

        const navResult = await adapter.browser.navigate('http://localhost:3000/dashboard')

        expect(navResult.text).toBe('Welcome to December Fullstack App')
        expect(navResult.consoleErrors).toEqual(['Uncaught ReferenceError: foo is not defined'])
        expect(navResult.networkErrors).toEqual(['HTTP 404 GET /api/missing-asset'])

        // Verify Redis publication
        expect(publishedEvents.length).toBe(1)
        expect(publishedEvents[0].channel).toBe('session_events:sess-browser-101')
        const parsedEvent = JSON.parse(publishedEvents[0].message)
        expect(parsedEvent.type).toBe('BrowserViewportUpdate')
        expect(parsedEvent.url).toBe('http://localhost:3000/dashboard')
        expect(parsedEvent.screenshot).toBe('data:image/png;base64,mockPngBase64Data')
        expect(parsedEvent.consoleErrors.length).toBe(1)

        // Verify Redis cache
        expect(cachedKeys['session_desktop_viewport:sess-browser-101']).toBeDefined()
        const cachedViewport = JSON.parse(cachedKeys['session_desktop_viewport:sess-browser-101'])
        expect(cachedViewport.url).toBe('http://localhost:3000/dashboard')
    })

    it('should execute interactive browser actions like click, type, screenshot and get_console_errors', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-browser-2', {
            sessionId: 'sess-browser-102',
        })

        const actionResponses: Record<string, any> = {
            click: {
                success: true,
                action: 'click',
                output: 'Clicked element "button#login" successfully.',
                screenshotBase64: 'data:image/png;base64,clickedScreenshot',
            },
            type: {
                success: true,
                action: 'type',
                output: 'Typed "user@example.com" into element "input#email" successfully.',
                screenshotBase64: 'data:image/png;base64,typedScreenshot',
            },
            screenshot: {
                success: true,
                action: 'screenshot',
                output: 'Screenshot captured and saved to /workspace/.december/screenshots/shot.png',
                screenshotPath: '/workspace/.december/screenshots/shot.png',
                screenshotBase64: 'data:image/png;base64,fullPageScreenshot',
            },
            get_console_errors: {
                success: true,
                action: 'get_console_errors',
                output: 'No console or network errors detected.',
                consoleErrors: [],
                networkErrors: [],
            },
        }

        adapter.bash.exec = mock(async (cmd: string) => {
            for (const [actionName, mockResp] of Object.entries(actionResponses)) {
                if (cmd.includes(`"action":"${actionName}"`)) {
                    return {
                        exitCode: 0,
                        output: `DECEMBER_BROWSER_RESULT:${JSON.stringify(mockResp)}`,
                    }
                }
            }
            return { exitCode: 0, output: '' }
        }) as any

        const clickRes = await adapter.browser.action!({
            action: 'click',
            selector: 'button#login',
        })
        expect(clickRes.success).toBe(true)
        expect(clickRes.output).toContain('Clicked element "button#login"')
        expect(clickRes.screenshotBase64).toBe('data:image/png;base64,clickedScreenshot')

        const typeRes = await adapter.browser.action!({
            action: 'type',
            selector: 'input#email',
            text: 'user@example.com',
        })
        expect(typeRes.success).toBe(true)
        expect(typeRes.output).toContain('Typed "user@example.com"')

        const screenRes = await adapter.browser.action!({
            action: 'screenshot',
            fullPage: true,
        })
        expect(screenRes.success).toBe(true)
        expect(screenRes.screenshotPath).toBe('/workspace/.december/screenshots/shot.png')

        const errRes = await adapter.browser.action!({
            action: 'get_console_errors',
        })
        expect(errRes.success).toBe(true)
        expect(errRes.consoleErrors).toEqual([])
    })

    it('should handle unparseable output gracefully with sensible fallbacks without throwing', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-browser-3')

        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'Raw stdout without marker',
        })) as any

        const navResult = await adapter.browser.navigate('http://localhost:3000/fallback')
        expect(navResult.text).toBe('Raw stdout without marker')
        expect(navResult.consoleErrors).toEqual([])

        const actionResult = await adapter.browser.action!({
            action: 'click',
            selector: '.btn',
        })
        expect(actionResult.success).toBe(true)
        expect(actionResult.output).toBe('Raw stdout without marker')

        // Close should not throw
        await adapter.browser.close!()
    })
    it('keeps each step for the step strip, with a short label (CV-B)', async () => {
        const lists = new Map<string, string[]>()
        const keys = new Map<string, string>()
        const published: Array<{ channel: string; message: string }> = []
        const mockRedis = {
            publish: async (channel: string, message: string) => {
                published.push({ channel, message })
                return 1
            },
            set: async (key: string, value: string) => {
                keys.set(key, value)
                return 'OK'
            },
            rpush: async (key: string, value: string) => {
                const list = lists.get(key) ?? []
                list.push(value)
                lists.set(key, list)
                return list.length
            },
            expire: async () => 1,
        }
        const adapter = new RemotePlatformAdapter('mock-vm-browser-4', {
            sessionId: 'sess-browser-104',
            redisClient: mockRedis,
        })
        const installs: string[] = []
        adapter.bash.exec = mock(async (cmd: string) => {
            if (cmd.includes('base64 -d >')) {
                installs.push(cmd)
                return { exitCode: 0, output: '' }
            }
            return {
                exitCode: 0,
                output: `DECEMBER_BROWSER_RESULT:${JSON.stringify({
                    success: true,
                    action: 'click',
                    url: 'http://localhost:3000/login',
                    title: 'Login',
                    targetLabel: 'Sign in',
                    screenshotBase64: 'data:image/jpeg;base64,abc',
                })}`,
            }
        }) as any

        await adapter.browser.action!({ action: 'click', selector: 'button#go' })

        // the daemon and the runner are both written once
        expect(installs.some((cmd) => cmd.includes('december-browser-daemon.mjs'))).toBe(true)
        expect(installs.some((cmd) => cmd.includes('december-browser-runner.mjs'))).toBe(true)

        const event = JSON.parse(published[0]!.message)
        expect(event.label).toBe('Clicked Sign in')
        expect(typeof event.stepId).toBe('string')
        const steps = lists.get('session_browser_steps:sess-browser-104')!
        expect(JSON.parse(steps[0]!)).toMatchObject({
            id: event.stepId,
            action: 'click',
            label: 'Clicked Sign in',
            url: 'http://localhost:3000/login',
            title: 'Login',
        })
        expect(keys.get(`session_browser_step_shot:sess-browser-104:${event.stepId}`)).toBe(
            'data:image/jpeg;base64,abc'
        )
    })

    it('gives the step and its event the tool call id, and never sends it to the browser', async () => {
        const lists = new Map<string, string[]>()
        const published: Array<{ channel: string; message: string }> = []
        const adapter = new RemotePlatformAdapter('mock-vm-browser-5', {
            sessionId: 'sess-browser-105',
            redisClient: {
                publish: async (channel: string, message: string) => {
                    published.push({ channel, message })
                    return 1
                },
                set: async () => 'OK',
                rpush: async (key: string, value: string) => {
                    const list = lists.get(key) ?? []
                    list.push(value)
                    lists.set(key, list)
                    return list.length
                },
                expire: async () => 1,
            },
        })
        const runs: string[] = []
        adapter.bash.exec = mock(async (cmd: string) => {
            if (cmd.includes('base64 -d >')) return { exitCode: 0, output: '' }
            runs.push(cmd)
            return {
                exitCode: 0,
                output: `DECEMBER_BROWSER_RESULT:${JSON.stringify({
                    success: true,
                    action: 'screenshot',
                    url: 'http://localhost:3000/',
                    title: 'Home',
                    screenshotBase64: 'data:image/jpeg;base64,/9j/4AAQ',
                })}`,
            }
        }) as any

        await adapter.browser.action!({ action: 'screenshot', toolCallId: 'toolu_42' })

        expect(runs).toHaveLength(1)
        expect(runs[0]).not.toContain('toolu_42')
        const event = JSON.parse(
            published.find((item) => JSON.parse(item.message).type === 'BrowserViewportUpdate')!
                .message
        )
        expect(event).toMatchObject({ toolCallId: 'toolu_42', hasPicture: true })
        const steps = lists.get('session_browser_steps:sess-browser-105')!
        expect(JSON.parse(steps[0]!)).toMatchObject({ id: event.stepId, toolCallId: 'toolu_42' })
    })

    it('gives a typed secret value back as its $NAME (SG1-B)', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-secret', {
            secretEnvs: { TEST_LOGIN_PASSWORD: 'hunter22!' },
        })
        adapter.bash.exec = mock(async (cmd: string) => {
            if (cmd.includes('december-browser-runner.mjs')) {
                const result = {
                    success: true,
                    action: 'type',
                    output: 'Typed "hunter22!" into element "#pw" successfully.',
                    consoleErrors: [],
                    networkErrors: [],
                }
                return {
                    exitCode: 0,
                    output: `DECEMBER_BROWSER_RESULT:${JSON.stringify(result)}\n`,
                }
            }
            return { exitCode: 0, output: '' }
        }) as any
        const result = await adapter.browser.action!({
            action: 'type',
            selector: '#pw',
            text: 'hunter22!',
        })
        expect(result.output).toBe('Typed "$TEST_LOGIN_PASSWORD" into element "#pw" successfully.')
    })
})
