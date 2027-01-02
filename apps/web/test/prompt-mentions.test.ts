import { describe, expect, it } from 'bun:test'

import { splitMentions, withMentions } from '../src/features/chat/lib/promptMentions'

describe('sessions and secrets of a sent prompt', () => {
    it('go as lines after the text, and come back from it', () => {
        const sent = withMentions('do the same for sign up', {
            sessions: ['Fix login redirect loop', 'old api'],
            secrets: ['STRIPE_KEY'],
        })
        expect(sent).toBe(
            'do the same for sign up\n\n@session:Fix login redirect loop\n@session:old api\n@secret:STRIPE_KEY'
        )
        expect(splitMentions(sent)).toEqual({
            text: 'do the same for sign up',
            sessions: ['Fix login redirect loop', 'old api'],
            secrets: ['STRIPE_KEY'],
        })
    })

    it('leaves a prompt with nothing attached as it is', () => {
        expect(withMentions(' two\n\nlines ', { sessions: [], secrets: [] })).toBe(' two\n\nlines ')
        expect(splitMentions('two\n\nlines').text).toBe('two\n\nlines')
    })

    it('keeps a mention inside the text as text (messages sent before the chips)', () => {
        for (const content of [
            '@session:Fix login redirect loop do the same for sign up',
            'use @secret:STRIPE_KEY here',
            'one line\n@secret:STRIPE_KEY',
        ]) {
            expect(splitMentions(content)).toEqual({ text: content, sessions: [], secrets: [] })
        }
    })

    it('can go with no text: the box reads its own lines back as chips', () => {
        const sent = withMentions(' ', { sessions: ['login fix'], secrets: ['STRIPE_KEY'] })
        expect(sent).toBe('@session:login fix\n@secret:STRIPE_KEY')
        expect(splitMentions(sent).text).toBe(sent)
        expect(splitMentions(sent, { fromBox: true })).toEqual({
            text: '',
            sessions: ['login fix'],
            secrets: ['STRIPE_KEY'],
        })
    })
})
