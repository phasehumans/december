import { describe, expect, it } from 'bun:test'

import { newestSentence } from '../../src/utils/thought'

describe('newestSentence', () => {
    it('is empty until a sentence is complete, never half of one (C1)', () => {
        expect(newestSentence('')).toBe('')
        expect(newestSentence('The')).toBe('')
        expect(newestSentence('The token is read too')).toBe('')
        expect(newestSentence('The token is read too early. Now')).toBe(
            'The token is read too early'
        )
        expect(newestSentence('The token is read too early\nNow')).toBe(
            'The token is read too early'
        )
    })

    it('keeps file names whole, also when the text stops at their dot (E1)', () => {
        const first = 'The test is slow. Look at session.'
        expect(newestSentence(first)).toBe('The test is slow')
        expect(newestSentence(`${first}ts to see where it loads. `)).toBe(
            'Look at session.ts to see where it loads'
        )
        expect(newestSentence('Use a cache, e.g. redis or v1.2 of it. ')).toBe(
            'Use a cache, e.g. redis or v1.2 of it'
        )
    })

    it('takes the last sentence at the end of the text once it has stopped', () => {
        const text = 'The fix is in place. Run the auth tests.'
        expect(newestSentence(text)).toBe('The fix is in place')
        expect(newestSentence(text, true)).toBe('Run the auth tests')
        expect(newestSentence('The fix is in place. Run the', true)).toBe('The fix is in place')
    })

    it('shows a heading until the first sentence after it is complete (E2)', () => {
        expect(newestSentence('**Checking the ses')).toBe('')
        expect(newestSentence('## Checking the ses')).toBe('')
        expect(newestSentence('**Checking the session**')).toBe('Checking the session')
        expect(newestSentence('## Checking the session\n\nThe token')).toBe('Checking the session')
        expect(newestSentence('**Checking the session**\n\nThe token is early. ')).toBe(
            'The token is early'
        )
    })

    it('removes markdown marks, skips code and very short pieces', () => {
        expect(newestSentence('- Read `session.ts` **first**\n')).toBe('Read session.ts first')
        expect(newestSentence('2. Run the tests\n')).toBe('Run the tests')
        expect(newestSentence('Look at this code:\n```ts\nconst a = 1\nfoo.bar()\n')).toBe(
            'Look at this code'
        )
        expect(newestSentence('The token is early. Right. ')).toBe('The token is early')
        expect(newestSentence('Is the token stale? ')).toBe('Is the token stale?')
        expect(newestSentence('令牌读取得太早了。现在')).toBe('令牌读取得太早了')
    })
})
