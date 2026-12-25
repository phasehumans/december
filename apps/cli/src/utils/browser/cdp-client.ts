import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { pageLabelOf } from './typed-secret'

export interface CdpOptions {
    chromePath: string
    headless?: boolean
    timeoutMs?: number
    /** how long click and type wait for their element */
    elementTimeoutMs?: number
}

export interface CdpNavigateResult {
    text: string
    consoleErrors: string[]
    networkErrors: string[]
}

/** a `$NAME` from the environment of the user: its value is typed, and only its name is shown */
export interface TypedSecret {
    name: string
    /** the site the user saw in the question: the value goes to no other one */
    page?: string
}

export interface CdpActionResult {
    success: boolean
    output: string
    screenshotPath?: string
    screenshotBase64?: string
    consoleErrors?: string[]
    networkErrors?: string[]
    error?: string
}

const ELEMENT_TIMEOUT_MS = 10_000
const ELEMENT_POLL_MS = 100
const MAX_SHOWN_VALUE_CHARS = 200

/** a CSS selector, else the text of a button, or the name, id or placeholder of a field */
const FIND_ELEMENT = `
    function(sel, action) {
        var el = null;
        try {
            el = document.querySelector(sel);
        } catch (e) {
            // not a CSS selector ("Save & close"): it is a text
        }
        if (el && action === 'type' && el.tagName === 'LABEL' && el.control) return el.control;
        if (el) return el;
        if (action === 'click') {
            var buttons = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]'));
            return buttons.find(function(b) {
                return (b.textContent || b.value || '').trim().toLowerCase() === sel.trim().toLowerCase();
            }) || null;
        }
        var inputs = Array.from(document.querySelectorAll('input, textarea, select'));
        return inputs.find(function(i) {
            return i.name === sel || i.id === sel || i.placeholder === sel;
        }) || null;
    }
`

/** what the element is, and its value now. The value of a password never leaves the page */
const READ_ELEMENT = `
    function(typed) {
        var tag = this.tagName;
        var type = tag === 'INPUT' ? this.type : '';
        var kind = 'none';
        if (this.isContentEditable) kind = 'editable';
        else if (tag === 'TEXTAREA') kind = 'text';
        else if (tag === 'SELECT') kind = 'select';
        else if (tag === 'INPUT') {
            if (['date', 'time', 'month', 'week', 'datetime-local', 'color', 'range'].indexOf(type) !== -1) kind = 'set';
            else if (['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file'].indexOf(type) === -1) kind = 'text';
        }
        var secret = type === 'password' ||
            /passw(or)?d/i.test([this.name, this.id, this.autocomplete].join(' '));
        var value = kind === 'none' ? '' : kind === 'editable' ? this.innerText : this.value;
        var same = function(a, b) {
            var clean = function(t) { return String(t).replace(/\\r\\n?/g, '\\n').replace(/\\u00a0/g, ' ').trim(); };
            return clean(a) === clean(b);
        };
        return {
            tagName: tag,
            type: type,
            kind: kind,
            connected: this.isConnected,
            disabled: this.matches(':disabled'),
            readOnly: Boolean(this.readOnly),
            secret: secret,
            empty: value === '',
            isTyped: typeof typed === 'string' && same(value, typed),
            value: secret ? undefined : value
        };
    }
`

/** focus the field and select its text, so the typed text replaces it */
const FOCUS_AND_SELECT = `
    function() {
        this.scrollIntoView({ behavior: 'instant', block: 'center' });
        this.focus();
        if (this.isContentEditable) {
            var range = document.createRange();
            range.selectNodeContents(this);
            var selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        } else {
            this.select();
        }
    }
`

/**
 * A select and a date field take no typed text. The value goes in through the setter of the
 * browser: React wraps the one of the element and misses the change.
 */
const SET_VALUE = `
    function(text) {
        var value = text;
        if (this.tagName === 'SELECT') {
            var wanted = text.trim().toLowerCase();
            var options = Array.from(this.options);
            var option = options.find(function(o) { return o.value === text; }) ||
                options.find(function(o) { return o.text.trim().toLowerCase() === wanted; });
            if (!option) return { options: options.slice(0, 20).map(function(o) { return o.text.trim(); }) };
            value = option.value;
        }
        this.focus();
        var proto = this.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(this, value);
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return { value: value };
    }
`

interface ElementState {
    tagName: string
    type: string
    kind: 'text' | 'editable' | 'select' | 'set' | 'none'
    connected: boolean
    disabled: boolean
    readOnly: boolean
    /** a password field: `value` is not set */
    secret: boolean
    empty: boolean
    /** the value is the text that was typed */
    isTyped: boolean
    value?: string
}

export class CdpBrowserSession {
    private chromeProc: ChildProcess | null = null
    private ws: WebSocket | null = null
    private nextId = 1
    private pendingCommands = new Map<
        number,
        { resolve: (val: any) => void; reject: (err: any) => void }
    >()
    private sessionId: string | null = null
    private tmpProfileDir: string | null = null
    private mainFrameId: string | null = null
    private pageUrl: string | undefined

    public consoleErrors: string[] = []
    public networkErrors: string[] = []
    private isLoaded = false

    constructor(private options: CdpOptions) {}

    public async launch(): Promise<void> {
        this.tmpProfileDir = path.join(
            os.tmpdir(),
            `december-chrome-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        )
        await fs.mkdir(this.tmpProfileDir, { recursive: true })

        const isHeadless =
            this.options.headless ??
            (process.env.DECEMBER_HEADED !== '1' && process.env.HEADED !== '1')

        const args = [
            ...(isHeadless ? ['--headless=new'] : []),
            '--disable-gpu',
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--remote-debugging-port=0',
            '--hide-scrollbars',
            '--window-size=1280,800',
            `--user-data-dir=${this.tmpProfileDir}`,
            'about:blank',
        ]

        const proc = spawn(this.options.chromePath, args, {
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        this.chromeProc = proc

        // Wait for DevTools listening on ws://...
        const wsUrl = await new Promise<string>((resolve, reject) => {
            let buffer = ''
            const timeout = setTimeout(() => {
                reject(new Error('Timeout waiting for Chrome DevTools WebSocket URL.'))
            }, this.options.timeoutMs || 15000)

            const onData = (chunk: Buffer) => {
                buffer += chunk.toString()
                const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/)
                if (match && match[1]) {
                    clearTimeout(timeout)
                    proc.stderr?.off('data', onData)
                    resolve(match[1])
                }
            }

            proc.stderr?.on('data', onData)
            ;(proc as any).on('error', (err: any) => {
                clearTimeout(timeout)
                reject(err)
            })
            ;(proc as any).on('exit', (code: any) => {
                clearTimeout(timeout)
                reject(new Error(`Chrome exited prematurely with code ${code}.`))
            })
        })

        // Connect WebSocket
        await this.connectWs(wsUrl)

        // Create and attach to target
        const createTargetRes = await this.sendCommand('Target.createTarget', {
            url: 'about:blank',
        })
        const targetId = createTargetRes.targetId

        const attachRes = await this.sendCommand('Target.attachToTarget', {
            targetId,
            flatten: true,
        })
        this.sessionId = attachRes.sessionId

        // Enable domains
        await this.sendSessionCommand('Page.enable')
        await this.sendSessionCommand('Runtime.enable')
        await this.sendSessionCommand('Network.enable')
    }

    private async connectWs(wsUrl: string): Promise<void> {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(wsUrl)
            this.ws = ws

            ws.onopen = () => resolve()
            ws.onerror = (err) => reject(err)

            ws.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data.toString())

                    // Handle command response
                    if (typeof msg.id === 'number') {
                        const pending = this.pendingCommands.get(msg.id)
                        if (pending) {
                            this.pendingCommands.delete(msg.id)
                            if (msg.error) {
                                pending.reject(new Error(msg.error.message || 'CDP Error'))
                            } else {
                                pending.resolve(msg.result)
                            }
                        }
                        return
                    }

                    // Handle events
                    this.handleEvent(msg)
                } catch {
                    // Intentionally swallowed: invalid json from websocket
                }
            }
        })
    }

    private handleEvent(msg: any): void {
        const method = msg.method

        if (method === 'Page.loadEventFired' || method === 'Page.domContentEventFired') {
            this.isLoaded = true
        } else if (method === 'Page.frameNavigated' && !msg.params?.frame?.parentId) {
            this.mainFrameId = msg.params?.frame?.id ?? null
            this.pageUrl = msg.params?.frame?.url
        } else if (
            method === 'Page.navigatedWithinDocument' &&
            msg.params?.frameId === this.mainFrameId
        ) {
            this.pageUrl = msg.params?.url
        } else if (method === 'Runtime.exceptionThrown') {
            const details = msg.params?.exceptionDetails
            const desc =
                details?.exception?.description || details?.text || 'Unknown runtime exception'
            this.consoleErrors.push(`Exception: ${desc}`)
        } else if (method === 'Runtime.consoleAPICalled') {
            const type = msg.params?.type
            if (type === 'error' || type === 'warning') {
                const args = (msg.params?.args || [])
                    .map((a: any) => a.value ?? a.description ?? '')
                    .join(' ')
                this.consoleErrors.push(`[console.${type}] ${args}`)
            }
        } else if (method === 'Network.responseReceived') {
            const res = msg.params?.response
            if (res && typeof res.status === 'number' && res.status >= 400) {
                this.networkErrors.push(`HTTP ${res.status} ${res.statusText || ''} - ${res.url}`)
            }
        } else if (method === 'Network.loadingFailed') {
            const err = msg.params
            if (err) {
                this.networkErrors.push(
                    `Network failure: ${err.errorText || 'Unknown error'} (${err.type || 'request'})`
                )
            }
        }
    }

    private sendCommand(method: string, params?: Record<string, any>): Promise<any> {
        return new Promise((resolve, reject) => {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                return reject(new Error('WebSocket is not open'))
            }
            const id = this.nextId++
            this.pendingCommands.set(id, { resolve, reject })
            this.ws.send(JSON.stringify({ id, method, params }))
        })
    }

    private sendSessionCommand(method: string, params?: Record<string, any>): Promise<any> {
        return new Promise((resolve, reject) => {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                return reject(new Error('WebSocket is not open'))
            }
            const id = this.nextId++
            this.pendingCommands.set(id, { resolve, reject })
            const payload: any = { id, method, params }
            if (this.sessionId) {
                payload.sessionId = this.sessionId
            }
            this.ws.send(JSON.stringify(payload))
        })
    }

    public async navigate(url: string, timeoutMs = 12000): Promise<CdpNavigateResult> {
        this.consoleErrors = []
        this.networkErrors = []
        this.isLoaded = false

        await this.sendSessionCommand('Page.navigate', { url })

        // Wait for page load or timeout
        const startTime = Date.now()
        while (!this.isLoaded && Date.now() - startTime < timeoutMs) {
            await new Promise((r) => setTimeout(r, 100))
        }

        // Wait a brief moment for any deferred client-side React/Vite rendering
        await new Promise((r) => setTimeout(r, 300))

        // Extract rendered text
        const evalRes = await this.sendSessionCommand('Runtime.evaluate', {
            expression:
                '(function() { return document.body ? (document.body.innerText || document.documentElement.innerText || "") : ""; })()',
            returnByValue: true,
        })

        const text = evalRes?.result?.value || ''

        return {
            text: text.trim(),
            consoleErrors: [...this.consoleErrors],
            networkErrors: [...this.networkErrors],
        }
    }

    /** the site of the page now, as far as the browser has said it */
    public pageLabel(): string | undefined {
        return pageLabelOf(this.pageUrl)
    }

    private result(outcome: { output: string } | { error: string }): CdpActionResult {
        return {
            success: 'output' in outcome,
            output: '',
            ...outcome,
            consoleErrors: [...this.consoleErrors],
            networkErrors: [...this.networkErrors],
        }
    }

    /** the handle of the element in the page, or undefined when it is not there */
    private async findElement(
        selector: string,
        action: 'click' | 'type'
    ): Promise<string | undefined> {
        const res = await this.sendSessionCommand('Runtime.evaluate', {
            expression: `(${FIND_ELEMENT})(${JSON.stringify(selector)}, ${JSON.stringify(action)})`,
        })
        return res?.result?.objectId
    }

    /** runs a function of the page with the element as `this` */
    private async callOn<T>(objectId: string, source: string, ...args: unknown[]): Promise<T> {
        const res = await this.sendSessionCommand('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: source,
            arguments: args.map((value) => ({ value })),
            returnByValue: true,
            userGesture: true,
        })
        if (res?.exceptionDetails) {
            const { exception, text } = res.exceptionDetails
            throw new Error(exception?.description || text || 'The page threw an error.')
        }
        return res?.result?.value
    }

    /** waits until the element is there and can be used: an app shows it after its data loads */
    private async waitForElement(
        selector: string,
        action: 'click' | 'type'
    ): Promise<{ objectId: string; state: ElementState } | { error: string }> {
        const timeoutMs = this.options.elementTimeoutMs ?? ELEMENT_TIMEOUT_MS
        const deadline = Date.now() + timeoutMs
        let problem = ''
        do {
            try {
                const objectId = await this.findElement(selector, action)
                problem = 'Could not find element matching'
                if (objectId) {
                    const state = await this.callOn<ElementState>(objectId, READ_ELEMENT)
                    if (state.disabled) problem = 'The element is disabled'
                    else if (action === 'type' && state.readOnly) problem = 'The field is read-only'
                    else return { objectId, state }
                }
            } catch (err) {
                // the page loads a new document: the element can be in that one
                if (this.ws?.readyState !== WebSocket.OPEN) throw err
            }
            await new Promise((r) => setTimeout(r, ELEMENT_POLL_MS))
        } while (Date.now() < deadline)
        return {
            error: `${problem || 'Could not find element matching'}: ${selector} (waited ${Math.round(timeoutMs / 1000)} s)`,
        }
    }

    public async click(selector: string): Promise<CdpActionResult> {
        const target = await this.waitForElement(selector, 'click')
        if ('error' in target) return this.result(target)

        const clicked = await this.callOn<{ tagName: string; text: string }>(
            target.objectId,
            `function() {
                this.scrollIntoView({ behavior: 'instant', block: 'center' });
                var clicked = { tagName: this.tagName, text: (this.textContent || '').trim().slice(0, 50) };
                this.click();
                return clicked;
            }`
        )

        // Wait 300ms for DOM reactions or navigation
        await new Promise((r) => setTimeout(r, 300))

        return this.result({
            output: `Clicked <${clicked.tagName}>: "${clicked.text || selector}"`,
        })
    }

    /**
     * Types as a user does: the browser itself puts the text in the focused field, so React
     * and other frameworks see the change. The result says what the field has after that.
     * With `typedSecret`, `text` is the value of that name: no result and no error shows it.
     */
    public async type(
        selector: string,
        text: string,
        typedSecret?: TypedSecret
    ): Promise<CdpActionResult> {
        const target = await this.waitForElement(selector, 'type')
        if ('error' in target) return this.result(target)
        const { objectId, state } = target
        const field = `<${state.tagName}> (${selector})`
        const ref = typedSecret ? `$${typedSecret.name}` : ''

        if (typedSecret) {
            if (state.kind !== 'text' && state.kind !== 'editable') {
                return this.result({
                    error: `${field} is no text field. ${ref} goes only into a text field, so it was not typed.`,
                })
            }
            // the element can be in a page that loaded while the user read the question
            const page = pageLabelOf(
                await this.callOn<string>(objectId, 'function() { return location.href; }')
            )
            if (typedSecret.page && page !== typedSecret.page) {
                return this.result({
                    error: `The page is now ${page}, not ${typedSecret.page}, so ${ref} was not typed.`,
                })
            }
        }

        if (state.kind === 'none') {
            return this.result({
                error: `${field} is no text field${state.type ? ` (type="${state.type}")` : ''}. Use click for a checkbox, a radio button or a button.`,
            })
        }

        // what the field must have at the end: the value of a select is not its label
        let wanted = text
        if (state.kind === 'select' || state.kind === 'set') {
            const set = await this.callOn<{ value?: string; options?: string[] }>(
                objectId,
                SET_VALUE,
                text
            )
            if (set.value === undefined) {
                return this.result({
                    error: `${field} has no option "${text}". Options: ${(set.options ?? []).join(', ')}`,
                })
            }
            wanted = set.value
        } else {
            // a window that is behind another one gets no key input without this
            await this.sendSessionCommand('Emulation.setFocusEmulationEnabled', {
                enabled: true,
            }).catch(() => {
                // Intentionally swallowed: an old Chrome has no such command
            })
            await this.callOn(objectId, FOCUS_AND_SELECT)
            // the browser types into the element that has the focus. A page can move the
            // focus to another field: the value of a name must not go there
            if (
                typedSecret &&
                !(await this.callOn<boolean>(
                    objectId,
                    'function() { return this.getRootNode().activeElement === this; }'
                ))
            ) {
                return this.result({
                    error: `${field} did not keep the focus, so ${ref} was not typed.`,
                })
            }
            if (text) {
                await this.sendSessionCommand('Input.insertText', { text })
            } else if (!state.empty) {
                const key = {
                    key: 'Backspace',
                    code: 'Backspace',
                    windowsVirtualKeyCode: 8,
                }
                await this.sendSessionCommand('Input.dispatchKeyEvent', {
                    type: 'rawKeyDown',
                    ...key,
                })
                await this.sendSessionCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
            }
            // a browser sends "change" when the field loses focus, and click does not move it
            await this.callOn(
                objectId,
                `function() { this.dispatchEvent(new Event('change', { bubbles: true })); }`
            )
        }

        // the page can put its own value back, or draw a new field in place of this one
        await new Promise((r) => setTimeout(r, 100))
        let after = await this.callOn<ElementState>(objectId, READ_ELEMENT, wanted)
        if (!after.connected) {
            const newId = await this.findElement(selector, 'type')
            if (newId) after = await this.callOn<ElementState>(newId, READ_ELEMENT, wanted)
        }

        if (typedSecret) {
            if (after.isTyped) {
                return this.result({
                    output: `Typed ${ref} into ${field}. The field has the value of ${ref} (the value is not shown).`,
                })
            }
            // nothing of the value is there: the field is empty, or has its old text
            if (after.empty || (after.value !== undefined && after.value === state.value)) {
                return this.result({
                    error: `${field} did not keep the value of ${ref}.${after.empty ? ' It is empty.' : ''}`,
                })
            }
            return this.result({
                output: `Typed ${ref} into ${field}, but the field has another text than the value of ${ref} (the text is not shown).`,
            })
        }

        const secret = state.secret || after.secret
        const shown = secret ? undefined : (after.value ?? '').slice(0, MAX_SHOWN_VALUE_CHARS)
        if (after.isTyped) {
            return this.result({
                output:
                    shown === undefined
                        ? `Typed into ${field}. The field has the typed text (a password is not shown).`
                        : `Typed into ${field}. The field now has: "${shown}"`,
            })
        }
        // nothing the user typed is there: the same value as before, or none
        if (after.empty || (!secret && after.value === state.value)) {
            const hint = state.kind === 'set' ? ' Use a value such as 2026-01-31 or 13:45.' : ''
            return this.result({
                error: `${field} did not keep the text. ${shown ? `It still has: "${shown}"` : after.empty ? 'It is empty.' : ''}${hint}`.trim(),
            })
        }
        return this.result({
            output:
                shown === undefined
                    ? `Typed into ${field}, but the field has another text than the typed one (a password is not shown).`
                    : `Typed into ${field}, but the page changed the text. The field now has: "${shown}"`,
        })
    }

    public async screenshot(fullPage = false, outputPath?: string): Promise<CdpActionResult> {
        const params: any = { format: 'png' }
        if (fullPage) {
            params.captureBeyondViewport = true
        }

        const res = await this.sendSessionCommand('Page.captureScreenshot', params)
        const base64Data = res?.data
        if (!base64Data) {
            return {
                success: false,
                output: '',
                error: 'Failed to capture screenshot data from Chrome.',
            }
        }

        const targetFile =
            outputPath ||
            path.join(
                os.tmpdir(),
                `december-screenshot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`
            )

        await fs.writeFile(targetFile, Buffer.from(base64Data, 'base64'))

        return {
            success: true,
            // the picture is not sent with every screenshot: the model opens the file when it must see it
            output: 'Screenshot captured. To see it, open the saved file with view_image.',
            screenshotPath: targetFile,
            screenshotBase64: base64Data,
            consoleErrors: [...this.consoleErrors],
            networkErrors: [...this.networkErrors],
        }
    }

    public async getConsoleErrors(): Promise<{
        consoleErrors: string[]
        networkErrors: string[]
    }> {
        return {
            consoleErrors: [...this.consoleErrors],
            networkErrors: [...this.networkErrors],
        }
    }

    public async close(): Promise<void> {
        if (this.ws) {
            try {
                this.ws.close()
            } catch {
                // Intentionally swallowed: cleanup on close
            }
            this.ws = null
        }

        if (this.chromeProc) {
            try {
                this.chromeProc.kill('SIGTERM')
                setTimeout(() => {
                    if (this.chromeProc && !this.chromeProc.killed) {
                        this.chromeProc.kill('SIGKILL')
                    }
                }, 1000)
            } catch {
                // Intentionally swallowed: cleanup on close
            }
            this.chromeProc = null
        }

        if (this.tmpProfileDir) {
            try {
                await fs.rm(this.tmpProfileDir, { recursive: true, force: true })
            } catch {
                // Intentionally swallowed: cleanup on close
            }
            this.tmpProfileDir = null
        }
    }
}
