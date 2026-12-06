import { describe, expect, test } from 'bun:test'

import { useAppStore } from '../src/app/store'
import { tidyStreamingMarkdown } from '../src/features/chat/lib/streamingMarkdown'

import type { Message } from '../src/features/chat/types'

describe('tidyStreamingMarkdown', () => {
    test('closes bold that is still being written, right after the last word', () => {
        expect(tidyStreamingMarkdown('the **main poin')).toBe('the **main poin**')
        expect(tidyStreamingMarkdown('the **main ')).toBe('the **main**')
    })

    test('holds back a mark with nothing after it yet', () => {
        expect(tidyStreamingMarkdown('the **')).toBe('the ')
        expect(tidyStreamingMarkdown('run `')).toBe('run ')
    })

    test('closes inline code that is still being written', () => {
        expect(tidyStreamingMarkdown('run `bun te')).toBe('run `bun te`')
    })

    test('stars inside inline code do not count as bold', () => {
        expect(tidyStreamingMarkdown('use `a ** b` here')).toBe('use `a ** b` here')
    })

    test('a lone list or heading marker line is held back', () => {
        expect(tidyStreamingMarkdown('Steps:\n-')).toBe('Steps:')
        expect(tidyStreamingMarkdown('Steps:\n1.')).toBe('Steps:')
        expect(tidyStreamingMarkdown('Intro\n\n##')).toBe('Intro\n')
    })

    test('an open code fence is left alone', () => {
        const text = 'see:\n```ts\nconst a = `x'
        expect(tidyStreamingMarkdown(text)).toBe(text)
    })

    test('complete text is unchanged', () => {
        const text = '**Done.** Added `limit` to:\n- a\n- b'
        expect(tidyStreamingMarkdown(text)).toBe(text)
    })
})

describe('stream updates that change nothing', () => {
    const assistant: Message = {
        id: 'a1',
        role: 'assistant',
        content: '',
        status: 'building',
        blocks: [{ type: 'text', content: 'hi' }],
    }

    test('the same status again keeps the messages list', () => {
        useAppStore.setState({ messages: [assistant] })
        const before = useAppStore.getState().messages
        useAppStore.getState().setAssistantStatus('a1', 'building')
        expect(useAppStore.getState().messages).toBe(before)
    })

    test('a new status still changes the message', () => {
        useAppStore.setState({ messages: [assistant] })
        useAppStore.getState().setAssistantStatus('a1', 'done')
        expect(useAppStore.getState().messages[0]!.status).toBe('done')
    })

    test('the same generation phase again wakes no subscriber', () => {
        useAppStore.setState({ generationPhase: 'building' })
        let calls = 0
        const stop = useAppStore.subscribe(() => calls++)
        useAppStore.getState().setGenerationPhase('building')
        stop()
        expect(calls).toBe(0)
    })
})
