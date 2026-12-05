import { afterEach, describe, expect, it } from 'bun:test'

import { envInt } from '../../src/env-number'

const KEY = 'DECEMBER_TEST_ENV_INT'

describe('envInt', () => {
    afterEach(() => {
        delete process.env[KEY]
    })

    it('reads a whole number above zero', () => {
        process.env[KEY] = '2500'
        expect(envInt(KEY, 10)).toBe(2500)
    })

    it('falls back when the key is missing, empty or not a whole number above zero', () => {
        expect(envInt(KEY, 10)).toBe(10)
        for (const value of ['', '  ', 'abc', '0', '-5', '1.5']) {
            process.env[KEY] = value
            expect(envInt(KEY, 10)).toBe(10)
        }
    })
})
