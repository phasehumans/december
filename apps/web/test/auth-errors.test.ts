import { describe, expect, test } from 'bun:test'

import { GENERIC_ERROR, NETWORK_ERROR, getAuthErrorMessage } from '../src/features/auth/authErrors'
import { ApiError } from '../src/shared/api/client'

describe('getAuthErrorMessage', () => {
    test('a server message written for people is shown as it is', () => {
        const error = new ApiError('Wrong email or password.', 401)
        expect(getAuthErrorMessage(error)).toBe('Wrong email or password.')
    })

    test('field errors from the server checks are joined', () => {
        const error = new ApiError('validation failed', 400, {
            email: ['Enter a valid email address.'],
            password: ['Password needs at least 8 characters.'],
        })
        expect(getAuthErrorMessage(error)).toBe(
            'Enter a valid email address. Password needs at least 8 characters.'
        )
    })

    test('a crash or a proxy page gets the plain line', () => {
        expect(getAuthErrorMessage(new ApiError('internal server error', 500))).toBe(GENERIC_ERROR)
        expect(getAuthErrorMessage(new ApiError('Request failed with status 502', 502))).toBe(
            GENERIC_ERROR
        )
    })

    test('a request that got no answer says the server cannot be reached', () => {
        expect(getAuthErrorMessage(new TypeError('Failed to fetch'))).toBe(NETWORK_ERROR)
        expect(getAuthErrorMessage(new TypeError('Load failed'))).toBe(NETWORK_ERROR)
    })

    test('a rate limit keeps its own message', () => {
        const error = new ApiError('Too many sign-in attempts. Try again in 15 minutes.', 429)
        expect(getAuthErrorMessage(error)).toBe(
            'Too many sign-in attempts. Try again in 15 minutes.'
        )
    })
})
