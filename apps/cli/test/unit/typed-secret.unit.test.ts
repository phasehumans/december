import { BrowserActionTool } from '@december/tools'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { browserRunner } from '../../src/utils/browser/browser-runner'
import {
    maskTypedSecrets,
    pageLabelOf,
    typedSecretProblem,
} from '../../src/utils/browser/typed-secret'
import { guardToolCall } from '../../src/utils/tool-guard'

const VALUE = 'Pa55-word/of the+test'

/** a browser session that records what it was told to type */
const fakeSession = () => {
    const session = {
        typed: [] as Array<{ selector: string; text: string; secret?: unknown }>,
        consoleErrors: [] as string[],
        networkErrors: [] as string[],
        failWith: undefined as string | undefined,
        pageLabel: () => 'http://localhost:3000',
        type: async (selector: string, text: string, secret?: { name: string }) => {
            session.typed.push({ selector, text, secret })
            if (session.failWith) throw new Error(session.failWith)
            return {
                success: true,
                output: secret ? `Typed $${secret.name}` : `The field now has: "${text}"`,
                consoleErrors: [...session.consoleErrors],
                networkErrors: [...session.networkErrors],
            }
        },
        click: async () => ({
            success: true,
            output: 'Clicked',
            consoleErrors: [...session.consoleErrors],
            networkErrors: [...session.networkErrors],
        }),
        navigate: async () => ({
            text: `Signed in. Your password is ${VALUE}`,
            consoleErrors: [],
            networkErrors: [],
        }),
        close: async () => {},
    }
    return session
}

describe('a $NAME typed by the browser of the terminal (#706)', () => {
    let session: ReturnType<typeof fakeSession>
    const saved = { ...process.env }

    beforeEach(() => {
        session = fakeSession()
        ;(browserRunner as any).activeSession = session
        ;(browserRunner as any).typedSecrets.clear()
        browserRunner.expectSecretPage(undefined)
        delete process.env.TEST_LOGIN_PASSWORD
    })
    afterEach(() => {
        ;(browserRunner as any).activeSession = null
        ;(browserRunner as any).typedSecrets.clear()
        for (const name of ['TEST_LOGIN_PASSWORD', 'OPENAI_API_KEY', 'MY_SERVICE_API_KEY']) {
            if (saved[name] === undefined) delete process.env[name]
            else process.env[name] = saved[name]
        }
    })

    const type = (text: string) =>
        browserRunner.action({ action: 'type', selector: '#password', text })

    test('the value comes from the environment at the moment of typing', async () => {
        const params = {
            action: 'type' as const,
            selector: '#password',
            text: '$TEST_LOGIN_PASSWORD',
        }
        // set after the call was made: nothing reads the value before the browser types
        process.env.TEST_LOGIN_PASSWORD = VALUE
        browserRunner.expectSecretPage('http://localhost:3000')
        const result = await browserRunner.action(params)

        expect(session.typed).toEqual([
            {
                selector: '#password',
                text: VALUE,
                secret: { name: 'TEST_LOGIN_PASSWORD', page: 'http://localhost:3000' },
            },
        ])
        expect(result.success).toBe(true)
        expect(result.output).toBe('Typed $TEST_LOGIN_PASSWORD')
        expect(JSON.stringify(result)).not.toContain(VALUE)
        expect(params.text).toBe('$TEST_LOGIN_PASSWORD')
        // the site of a question is for one typing only
        await type('${TEST_LOGIN_PASSWORD}')
        expect(session.typed[1]!.secret).toEqual({ name: 'TEST_LOGIN_PASSWORD', page: undefined })
    })

    test('a name that is not set types nothing and says which name', async () => {
        for (const value of [undefined, '']) {
            if (value === undefined) delete process.env.TEST_LOGIN_PASSWORD
            else process.env.TEST_LOGIN_PASSWORD = value
            const result = await type('$TEST_LOGIN_PASSWORD')
            expect(result.success).toBe(false)
            expect(result.error).toBe(
                '$TEST_LOGIN_PASSWORD is not set in your environment. Nothing was typed.'
            )
        }
        expect(session.typed).toEqual([])
    })

    test('a text with a dollar sign that is no name stays as it is', async () => {
        process.env.TEST_LOGIN_PASSWORD = VALUE
        for (const text of [
            '$5',
            '$19.99',
            'pay $TEST_LOGIN_PASSWORD now',
            '$TEST_LOGIN_PASSWORD!',
        ]) {
            const result = await type(text)
            expect(result.output).toBe(`The field now has: "${text}"`)
        }
        expect(session.typed.map((call) => call.text)).toEqual([
            '$5',
            '$19.99',
            'pay $TEST_LOGIN_PASSWORD now',
            '$TEST_LOGIN_PASSWORD!',
        ])
        expect(session.typed.every((call) => call.secret === undefined)).toBe(true)
    })

    test('a key of a provider and a system name are never typed', async () => {
        process.env.OPENAI_API_KEY = 'sk-test-not-a-real-key'
        process.env.MY_SERVICE_API_KEY = 'key-test-not-real'
        for (const name of [
            'OPENAI_API_KEY',
            'MY_SERVICE_API_KEY',
            'GITHUB_TOKEN',
            'DECEMBER_TOKEN',
            'AWS_SECRET_ACCESS_KEY',
            'NPM_TOKEN',
            'JWT_SECRET',
            'stripe_secret_key',
        ]) {
            expect(typedSecretProblem(name)).toContain('does not type it into a page')
            const result = await type(`$${name}`)
            expect(result.success).toBe(false)
            expect(result.error).toContain(`$${name} is`)
        }
        for (const name of ['PATH', 'HOME', 'LD_PRELOAD']) {
            expect(typedSecretProblem(name)).toContain('is a system name')
            expect((await type(`$${name}`)).success).toBe(false)
        }
        expect(session.typed).toEqual([])
        expect(typedSecretProblem('TEST_LOGIN_PASSWORD')).toBeUndefined()
        expect(typedSecretProblem('APP_ADMIN_PW')).toBeUndefined()
        expect(typedSecretProblem('TEST_LOGIN_EMAIL')).toBeUndefined()
        expect(typedSecretProblem('TEST_LOGIN_TOTP')).toBeUndefined()
        // not the end of the name: a keyboard is no key
        expect(typedSecretProblem('KEYBOARD_LAYOUT')).toBeUndefined()

        // the guard blocks it before a question, in every mode
        const guarded = guardToolCall(
            {
                name: 'browser_action',
                input: JSON.stringify({ action: 'type', selector: '#q', text: '$OPENAI_API_KEY' }),
            },
            { cwd: process.cwd() }
        )
        expect(guarded.blocked).toContain(
            '$OPENAI_API_KEY is a key, a token or a secret by its name'
        )
    })

    test('what the page prints later shows the name, not the value', async () => {
        process.env.TEST_LOGIN_PASSWORD = VALUE
        session.consoleErrors.push(`[console.error] wrong password: ${VALUE}`)
        session.networkErrors.push(
            `HTTP 401 Unauthorized - http://localhost:3000/login?pw=${encodeURIComponent(VALUE)}`
        )
        const results = [
            await type('$TEST_LOGIN_PASSWORD'),
            await browserRunner.action({ action: 'click', selector: 'Sign in' }),
            await browserRunner.action({ action: 'navigate', url: 'http://localhost:3000/me' }),
            await browserRunner.navigate('http://localhost:3000/me'),
        ]
        for (const result of results) expect(JSON.stringify(result)).not.toContain(VALUE)
        expect(JSON.stringify(results)).not.toContain(encodeURIComponent(VALUE))
        expect(results[0]!.consoleErrors).toEqual([
            '[console.error] wrong password: $TEST_LOGIN_PASSWORD',
        ])
        expect(results[1]!.networkErrors![0]).toEndWith('/login?pw=$TEST_LOGIN_PASSWORD')
        expect(results[2]!.text).toBe('Signed in. Your password is $TEST_LOGIN_PASSWORD')
    })

    test('an error of the browser does not show the value', async () => {
        process.env.TEST_LOGIN_PASSWORD = VALUE
        session.failWith = `Cannot insert text "${VALUE}"`
        const result = await type('$TEST_LOGIN_PASSWORD')
        expect(result.success).toBe(false)
        expect(result.error).toBe('Cannot insert text "$TEST_LOGIN_PASSWORD"')
    })

    test('the tool gives the model the name, and its input stays as the model sent it', async () => {
        process.env.TEST_LOGIN_PASSWORD = VALUE
        const input = {
            action: 'type' as const,
            selector: '#password',
            text: '$TEST_LOGIN_PASSWORD',
        }
        const out = await BrowserActionTool.execute(input, {
            operations: {
                browser: { navigate: browserRunner.navigate, action: browserRunner.action },
            },
        } as any)
        expect(out).toBe('Typed $TEST_LOGIN_PASSWORD')
        expect(JSON.stringify(input)).not.toContain(VALUE)
        expect(session.typed[0]!.text).toBe(VALUE)
    })

    test('the question names the variable, the field and the site', () => {
        const { call, classification } = guardToolCall(
            {
                name: 'browser_action',
                // a "page" of the model does not count: the site comes from the browser
                input: JSON.stringify({
                    action: 'type',
                    selector: '#password',
                    text: '$TEST_LOGIN_PASSWORD',
                    page: 'http://localhost:3000',
                }),
            },
            { cwd: process.cwd(), browserPage: 'https://other.example' }
        )
        expect(classification.secretEnvName).toBe('TEST_LOGIN_PASSWORD')
        expect((call.input as any).page).toBe('https://other.example')
    })

    test('helpers: the site of a page, and a value in the form of a URL', () => {
        expect(pageLabelOf('http://localhost:3000/login?x=1#top')).toBe('http://localhost:3000')
        expect(pageLabelOf('file:///home/me/page.html?x=1')).toBe('file:///home/me/page.html')
        expect(pageLabelOf(undefined)).toBeUndefined()
        const typed = new Map([['PW', 'a b/c+d']])
        expect(maskTypedSecrets('x a b/c+d y a%20b%2Fc%2Bd', typed)).toBe('x $PW y $PW')
    })
})
