import axios, { AxiosError } from 'axios'
import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { getRandomIP } from '../helpers'

describe('POST /api/v1/auth/google when Google does not sign in', () => {
    const before = { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }
    let postSpy: ReturnType<typeof spyOn> | undefined

    afterEach(() => {
        postSpy?.mockRestore()
        env.GOOGLE_CLIENT_ID = before.id
        env.GOOGLE_CLIENT_SECRET = before.secret
    })

    const signInWhenGoogleFailsWith = (error: AxiosError) => {
        env.GOOGLE_CLIENT_ID = 'test-client'
        env.GOOGLE_CLIENT_SECRET = 'test-secret'
        postSpy = spyOn(axios, 'post').mockRejectedValue(error)
        return request(app)
            .post('/api/v1/auth/google')
            .set('x-forwarded-for', getRandomIP())
            .send({ code: 'test-code' })
    }

    it('gives up after a time limit and says that Google cannot be reached', async () => {
        const res = await signInWhenGoogleFailsWith(
            new AxiosError('timeout of 8000ms exceeded', 'ECONNABORTED')
        )

        expect(res.status).toBe(502)
        expect(res.body.message).toBe("December can't reach Google. Try again.")
        expect(postSpy?.mock.calls[0]?.[2]).toEqual({ timeout: 8000 })
    })

    it('a code that Google refuses is a failed sign-in', async () => {
        const refused = new AxiosError('bad request', 'ERR_BAD_REQUEST')
        refused.response = { status: 400, data: { error: 'invalid_grant' } } as never

        const res = await signInWhenGoogleFailsWith(refused)

        expect(res.status).toBe(400)
        expect(res.body.message).toBe('Google sign-in failed. Try again.')
    })
})
