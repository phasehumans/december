import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

import { useAppStore } from '../src/app/store'
import { openChatDraft, useChatDraft } from '../src/features/chat/lib/chatDraft'

// W4-A: unsent text is kept for each session

const type = (text: string) => useChatDraft.getState().setDraft(text)
const box = () => useChatDraft.getState().draft

beforeEach(() => {
    localStorage.clear()
    type('')
    useAppStore.setState({ isAuthenticated: true })
})
afterEach(() => {
    localStorage.clear()
    type('')
    useAppStore.setState({ isAuthenticated: false })
})

describe('chat draft', () => {
    test('each session gets its own text back', () => {
        let close = openChatDraft('a')
        type('also use the system theme')
        close()
        expect(box()).toBe('')

        close = openChatDraft('b')
        expect(box()).toBe('')
        type('text for b')
        close()

        close = openChatDraft('a')
        expect(box()).toBe('also use the system theme')
        close()
    })

    test('a page that goes away saves the text first', () => {
        const close = openChatDraft('a')
        type('half a sentence')
        window.dispatchEvent(new Event('pagehide'))
        expect(localStorage.getItem('december:chat-drafts')).toContain('half a sentence')
        close()
    })

    test('sent text does not come back', () => {
        let close = openChatDraft('a')
        type('fix it')
        close()
        close = openChatDraft('a')
        type('')
        close()
        close = openChatDraft('a')
        expect(box()).toBe('')
        close()
    })

    test('text typed before a new session has an id stays, and is saved', () => {
        type('typed early')
        const close = openChatDraft('new')
        expect(box()).toBe('typed early')
        close()
        expect(localStorage.getItem('december:chat-drafts')).toContain('typed early')
    })

    test('nothing is written after sign out', () => {
        const close = openChatDraft('a')
        type('private')
        useAppStore.setState({ isAuthenticated: false })
        localStorage.clear()
        close()
        expect(localStorage.getItem('december:chat-drafts')).toBeNull()
    })

    test('a broken saved value is an empty box', () => {
        localStorage.setItem('december:chat-drafts', '{oops')
        const close = openChatDraft('a')
        expect(box()).toBe('')
        close()
    })

    test('the session and secret chips are kept with the text', () => {
        const chips = { sessions: [{ id: 's2', label: 'login fix' }], secrets: ['STRIPE_KEY'] }
        // picked before the new session has an id, and with no text
        useChatDraft.getState().setMentions(chips)
        let close = openChatDraft('a')
        expect(useChatDraft.getState().mentions).toEqual(chips)
        close()
        expect(useChatDraft.getState().mentions).toEqual({ sessions: [], secrets: [] })

        close = openChatDraft('b')
        expect(useChatDraft.getState().mentions).toEqual({ sessions: [], secrets: [] })
        close()

        close = openChatDraft('a')
        expect(useChatDraft.getState().mentions).toEqual(chips)
        // sent: they do not come back
        useChatDraft.getState().setMentions({ sessions: [], secrets: [] })
        close()
        expect(localStorage.getItem('december:chat-drafts')).toBe('[]')
    })
})
