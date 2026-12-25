import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { CdpBrowserSession } from '../../src/utils/browser/cdp-client'
import { findSystemChrome } from '../../src/utils/browser/detector'

/**
 * #706: forms in a real Chrome. DECEMBER_ENABLE_TEST_BROWSER=1 turns the test on, and
 * CHROME_PATH names the browser. The page does what React does with a controlled field: it
 * hides its own setter over `value`, so a value that a script sets is not a change, and
 * after each input event it writes its state back.
 */
const chromePath =
    process.env.DECEMBER_ENABLE_TEST_BROWSER === '1' ? await findSystemChrome() : null

const PAGE = `<!doctype html>
<input id="name" value="old"><input id="password" type="password">
<textarea name="bio"></textarea><input placeholder="Phone">
<input id="frozen" value="frozen"><input id="date" type="date">
<select id="plan"><option value="free">Free plan</option><option value="pro">Pro plan</option></select>
<div id="note" contenteditable>first</div>
<input id="thief"><input id="trap" onfocus="document.getElementById('thief').focus()">
<script>
const state = {}
const clean = {
    Phone: (v) => v.replace(/\\D/g, '').replace(/^(\\d{3})(\\d+)/, '($1) $2'),
    frozen: () => 'frozen',
}
for (const el of document.querySelectorAll('input, textarea, select')) {
    const key = el.id || el.name || el.placeholder
    const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')
    let tracked = own.get.call(el)
    state[key] = tracked
    Object.defineProperty(el, 'value', {
        configurable: true,
        get: () => own.get.call(el),
        set: (v) => { tracked = String(v); own.set.call(el, v) },
    })
    el.addEventListener('input', () => {
        const now = own.get.call(el)
        if (now === tracked) return
        state[key] = clean[key] ? clean[key](now) : now
        el.value = state[key]
    })
}
setTimeout(() => {
    const button = document.createElement('button')
    button.textContent = 'Save & close'
    button.onclick = () => { state.saved = true }
    document.body.append(button)
}, 1000)
</script>`

describe.skipIf(!chromePath)('a form in a real Chrome', () => {
    let session: CdpBrowserSession
    let server: ReturnType<typeof Bun.serve>
    const state = async (key: string) => {
        const res = await (session as any).sendSessionCommand('Runtime.evaluate', {
            expression: `state[${JSON.stringify(key)}]`,
            returnByValue: true,
        })
        return res.result.value
    }

    beforeAll(async () => {
        server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }),
        })
        session = new CdpBrowserSession({ chromePath: chromePath!, headless: true })
        await session.launch()
        await session.navigate(`http://127.0.0.1:${server.port}/`)
    }, 60_000)
    afterAll(async () => {
        await session?.close()
        await server?.stop(true)
    })

    test('waits for a button that shows late, and finds it by a text that is no selector', async () => {
        const res = await session.click('Save & close')
        expect(res.error).toBeUndefined()
        expect(await state('saved')).toBe(true)
    }, 30_000)

    test.each([
        ['#name', 'hello', 'name'],
        ['bio', 'one\ntwo नमस्ते 🐎', 'bio'],
        ['#date', '2026-12-25', 'date'],
        ['#name', '', 'name'],
    ])('the state of the page gets the text: %s', async (selector, text, key) => {
        const res = await session.type(selector, text)
        expect(res.output).toContain(`The field now has: "${text}"`)
        expect(await state(key)).toBe(text)
    })

    test('a select takes its label or its value', async () => {
        expect((await session.type('#plan', 'Pro plan')).success).toBe(true)
        expect(await state('plan')).toBe('pro')
        expect((await session.type('#plan', 'gold')).error).toContain(
            'Options: Free plan, Pro plan'
        )
    })

    test('contenteditable text is replaced', async () => {
        expect((await session.type('#note', 'second')).output).toContain('"second"')
    })

    test('the result says what the page made of the text', async () => {
        expect((await session.type('Phone', '5551234')).output).toContain(
            'the page changed the text. The field now has: "(555) 1234"'
        )
        const frozen = await session.type('#frozen', 'thaw')
        expect(frozen.success).toBe(false)
        expect(frozen.error).toContain('It still has: "frozen"')
    })

    test('a password reaches the page and not the result', async () => {
        const res = await session.type('#password', 'hunter2-secret')
        expect(res.success).toBe(true)
        expect(JSON.stringify(res)).not.toContain('hunter2')
        expect(await state('password')).toBe('hunter2-secret')
    })

    test('the value of a name goes into its field, and only the name is shown (#706)', async () => {
        const origin = `http://127.0.0.1:${server.port}`
        // the site for the question comes from the events of the browser
        expect(session.pageLabel()).toBe(origin)
        const secret = { name: 'TEST_LOGIN_PASSWORD', page: origin }
        const value = 'S3cret/value of-the+test'

        const res = await session.type('#name', value, secret)
        expect(res.output).toBe(
            'Typed $TEST_LOGIN_PASSWORD into <INPUT> (#name). The field has the value of $TEST_LOGIN_PASSWORD (the value is not shown).'
        )
        expect(await state('name')).toBe(value)

        // a field that formats its value: the new text can hold a part of the value
        const phone = await session.type('Phone', '5559876', secret)
        expect(phone.output).toContain('has another text than the value of $TEST_LOGIN_PASSWORD')
        expect(phone.output).not.toContain('555')

        // a field that gives the focus to another one: the browser would type there
        const trap = await session.type('#trap', value, secret)
        expect(trap.error).toBe(
            '<INPUT> (#trap) did not keep the focus, so $TEST_LOGIN_PASSWORD was not typed.'
        )
        expect(await state('thief')).toBe('')

        // the user said yes for another site
        const moved = await session.type('bio', value, {
            ...secret,
            page: 'https://other.example',
        })
        expect(moved.error).toBe(
            `The page is now ${origin}, not https://other.example, so $TEST_LOGIN_PASSWORD was not typed.`
        )
        expect(await state('bio')).not.toBe(value)

        const select = await session.type('#plan', value, secret)
        expect(select.error).toContain('goes only into a text field')

        for (const result of [res, phone, trap, moved, select]) {
            expect(JSON.stringify(result)).not.toContain(value)
        }
    }, 30_000)
})
