import { describe, expect, it } from 'bun:test'

import { isPaidHost } from '../../../../test/no-paid-calls'

describe('isPaidHost', () => {
    it('matches the paid hosts and their subdomains', () => {
        for (const host of [
            'api.anthropic.com',
            'anthropic.com',
            'api.openai.com',
            'generativelanguage.googleapis.com',
            'openrouter.ai',
            'api.e2b.dev',
            'abc123.e2b.app',
            'api.resend.com',
            'api.razorpay.com',
        ]) {
            expect(isPaidHost(host)).toBe(true)
        }
    })

    it('lets local and look-alike hosts through', () => {
        for (const host of [
            'localhost',
            '127.0.0.1',
            'notanthropic.com',
            'models.dev',
            'github.com',
        ]) {
            expect(isPaidHost(host)).toBe(false)
        }
    })
})
