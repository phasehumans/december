import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const html = readFileSync(join(import.meta.dir, '../src/index.html'), 'utf-8')
const loaderHtml = html.match(/<div class="initial-loader">[\s\S]*?<\/div>/)?.[0] ?? ''
const retryScript = html.match(/<script data-start-retry>([\s\S]*?)<\/script>/)?.[1] ?? ''

/** runs the script of the page with a timer the test fires by hand */
const runScript = () => {
    const timers: { run: () => void; ms: number }[] = []
    const fakeTimeout = (run: () => void, ms: number) => timers.push({ run, ms })
    new Function('setTimeout', retryScript)(fakeTimeout)
    return timers
}

afterEach(() => {
    document.body.innerHTML = ''
})

describe('W4: the start logo on a bad network', () => {
    test('the loader holds a hidden Try again button under the logo', () => {
        document.body.innerHTML = `<div id="root">${loaderHtml}</div>`
        const retry = document.querySelector<HTMLButtonElement>('.initial-loader-retry')
        expect(retry?.textContent).toBe('Try again')
        expect(retry?.hidden).toBe(true)
    })

    test('after 20 seconds with the loader still there, the button shows', () => {
        document.body.innerHTML = `<div id="root">${loaderHtml}</div>`
        const timers = runScript()
        expect(timers.map((timer) => timer.ms)).toEqual([20000])
        const retry = document.querySelector<HTMLButtonElement>('.initial-loader-retry')!
        expect(retry.hidden).toBe(true)
        timers[0]!.run()
        expect(retry.hidden).toBe(false)
        expect(typeof retry.onclick).toBe('function')
    })

    test('the app drew in time: the timer finds no loader and does nothing', () => {
        document.body.innerHTML = `<div id="root">${loaderHtml}</div>`
        const timers = runScript()
        document.getElementById('root')!.innerHTML = '<main>the app</main>'
        expect(() => timers[0]!.run()).not.toThrow()
        expect(document.querySelector('.initial-loader-retry')).toBeNull()
    })
})
