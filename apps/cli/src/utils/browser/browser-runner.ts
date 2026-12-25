import { secretRefName } from '@december/shared'

import { CdpBrowserSession } from './cdp-client'
import { findSystemChrome } from './detector'
import { maskTypedSecrets, typedSecretProblem } from './typed-secret'

import type {
    BrowserActionInput,
    BrowserActionResult,
    BrowserNavigateResult,
} from '@december/shared'

class BrowserRunner {
    private activeSession: CdpBrowserSession | null = null
    private cleanupRegistered = false
    /** the values typed by name in this process: a later result shows the name in their place */
    private typedSecrets = new Map<string, string>()
    /** the site in the last question about a typed `$NAME` */
    private secretPage: string | undefined

    private registerCleanup(): void {
        if (this.cleanupRegistered) return
        this.cleanupRegistered = true

        const cleanup = () => {
            if (this.activeSession) {
                this.activeSession.close().catch(() => {
                    // Intentionally swallowed: process exit cleanup
                })
                this.activeSession = null
            }
        }

        process.once('exit', cleanup)
        process.once('SIGINT', cleanup)
        process.once('SIGTERM', cleanup)
    }

    public async getSession(): Promise<CdpBrowserSession | null> {
        if (this.activeSession) {
            return this.activeSession
        }

        const isTest =
            process.env.NODE_ENV === 'test' ||
            Boolean(process.env.BUN_TEST) ||
            Boolean(process.env.VITEST)

        if (isTest && process.env.DECEMBER_ENABLE_TEST_BROWSER !== '1') {
            return null
        }

        const chromePath = await findSystemChrome()
        if (!chromePath) {
            return null
        }

        try {
            const { loadConfig } = await import('../../config')
            const config = await loadConfig().catch(() => null)

            const hasDisplay =
                process.platform !== 'linux' ||
                Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)

            const isExplicitHeaded =
                process.env.HEADED === '1' || process.env.DECEMBER_HEADED === '1'

            const isExplicitHeadless =
                process.env.HEADED === '0' || process.env.DECEMBER_HEADED === '0'

            const isVisible =
                !isExplicitHeadless &&
                (isExplicitHeaded || (!isTest && hasDisplay && config?.browserVisible !== false))

            const session = new CdpBrowserSession({
                chromePath,
                headless: !isVisible,
            })
            await session.launch()
            this.activeSession = session
            this.registerCleanup()
            return session
        } catch {
            // Intentionally swallowed: fallback to null if launch failed
            return null
        }
    }

    public async staticFallbackFetch(url: string): Promise<BrowserNavigateResult> {
        try {
            const res = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (compatible; DecemberAgent/1.0)',
                },
            })
            const html = await res.text()

            if (!res.ok) {
                return {
                    text: '',
                    error: `HTTP Error (${res.status}): ${html}`,
                    networkErrors: [`HTTP ${res.status} - ${url}`],
                }
            }

            const cleanText = html
                .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()

            const notice =
                '\n\n[Note: Local Chrome/Chromium not detected. Displaying static HTML text. Install Chrome or Chromium for client-side JavaScript rendering and interactive actions.]'

            return {
                text: cleanText + notice,
                consoleErrors: [],
                networkErrors: [],
            }
        } catch (err: any) {
            return {
                text: '',
                error: err.message,
                networkErrors: [`Network request failed: ${err.message}`],
            }
        }
    }

    public navigate = async (url: string): Promise<BrowserNavigateResult> => {
        const session = await this.getSession()
        if (session) {
            try {
                return this.masked(await session.navigate(url))
            } catch {
                // Intentionally swallowed: fallback to static fetch if navigation throws in CDP
            }
        }

        return this.staticFallbackFetch(url)
    }

    /** the site of the page in the browser now, for the question about a typed `$NAME` */
    public pageLabel(): string | undefined {
        return this.activeSession?.pageLabel()
    }

    /** the site the user saw in the question: the next typed `$NAME` goes to no other one */
    public expectSecretPage(page: string | undefined): void {
        this.secretPage = page
    }

    /** a page can print a typed value (console, failed request, its own text): show the name */
    private masked<T extends object>(result: T): T {
        if (this.typedSecrets.size === 0) return result
        const mask = (value: unknown): unknown =>
            typeof value === 'string'
                ? maskTypedSecrets(value, this.typedSecrets)
                : Array.isArray(value)
                  ? value.map(mask)
                  : value
        const copy: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(result)) {
            // a picture is not text
            copy[key] = key === 'screenshotBase64' ? value : mask(value)
        }
        return copy as T
    }

    public action = async (params: BrowserActionInput): Promise<BrowserActionResult> => {
        try {
            return this.masked(await this.run(params))
        } catch (err: any) {
            // the error of a browser command can hold its text
            return this.masked({
                success: false,
                action: params.action,
                error: String(err?.message ?? err),
            })
        }
    }

    private run = async (params: BrowserActionInput): Promise<BrowserActionResult> => {
        const { action, url, selector, text, fullPage } = params

        // Action: navigate
        if (action === 'navigate') {
            if (!url) {
                return {
                    success: false,
                    action: 'navigate',
                    error: 'Action "navigate" requires a valid "url" parameter.',
                }
            }
            const navResult = await this.navigate(url)
            if (navResult.error) {
                return {
                    success: false,
                    action: 'navigate',
                    error: navResult.error,
                    networkErrors: navResult.networkErrors,
                }
            }
            return {
                success: true,
                action: 'navigate',
                text: navResult.text,
                consoleErrors: navResult.consoleErrors,
                networkErrors: navResult.networkErrors,
            }
        }

        // Action: get_console_errors
        if (action === 'get_console_errors') {
            if (this.activeSession) {
                const errors = await this.activeSession.getConsoleErrors()
                const count = errors.consoleErrors.length + errors.networkErrors.length
                return {
                    success: true,
                    action: 'get_console_errors',
                    output:
                        count > 0
                            ? `Captured ${errors.consoleErrors.length} console error(s) and ${errors.networkErrors.length} network error(s).`
                            : 'No console or network errors detected.',
                    consoleErrors: errors.consoleErrors,
                    networkErrors: errors.networkErrors,
                }
            }
            return {
                success: true,
                action: 'get_console_errors',
                output: 'No active browser session running.',
            }
        }

        // Actions requiring Chrome: click, type, screenshot
        const session = await this.getSession()
        if (!session) {
            return {
                success: false,
                action,
                error: `Interactive browser action "${action}" requires Google Chrome or Chromium. Please install Chrome or Chromium, or set the CHROME_PATH environment variable.`,
            }
        }

        switch (action) {
            case 'click': {
                if (!selector) {
                    return {
                        success: false,
                        action: 'click',
                        error: 'Action "click" requires a "selector" parameter.',
                    }
                }
                const res = await session.click(selector)
                return {
                    success: res.success,
                    action: 'click',
                    output: res.output,
                    error: res.error,
                    consoleErrors: res.consoleErrors,
                    networkErrors: res.networkErrors,
                }
            }
            case 'type': {
                if (!selector) {
                    return {
                        success: false,
                        action: 'type',
                        error: 'Action "type" requires a "selector" parameter.',
                    }
                }
                // "$NAME" alone: the value comes from the environment of the user now, at the
                // moment of typing. It is not in the call, the result or the saved session
                const secretName = secretRefName(text || '')
                let res
                if (secretName) {
                    const page = this.secretPage
                    this.secretPage = undefined
                    const value = process.env[secretName]
                    const problem =
                        typedSecretProblem(secretName) ??
                        (value ? undefined : `$${secretName} is not set in your environment.`)
                    if (problem || !value) {
                        return {
                            success: false,
                            action: 'type',
                            error: `${problem} Nothing was typed.`,
                        }
                    }
                    this.typedSecrets.set(secretName, value)
                    res = await session.type(selector, value, { name: secretName, page })
                } else {
                    res = await session.type(selector, text || '')
                }
                return {
                    success: res.success,
                    action: 'type',
                    output: res.output,
                    error: res.error,
                    consoleErrors: res.consoleErrors,
                    networkErrors: res.networkErrors,
                }
            }
            case 'screenshot': {
                const res = await session.screenshot(Boolean(fullPage))
                return {
                    success: res.success,
                    action: 'screenshot',
                    output: res.output,
                    screenshotPath: res.screenshotPath,
                    screenshotBase64: res.screenshotBase64,
                    error: res.error,
                    consoleErrors: res.consoleErrors,
                    networkErrors: res.networkErrors,
                }
            }
            default:
                return {
                    success: false,
                    action,
                    error: `Unsupported browser action: ${action}`,
                }
        }
    }

    public close = async (): Promise<void> => {
        if (this.activeSession) {
            await this.activeSession.close()
            this.activeSession = null
        }
    }
}

export const browserRunner = new BrowserRunner()
