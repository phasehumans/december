import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'

import type { Message } from '../src/features/chat/types'
import type { BackendMessage } from '../src/features/sessions/api/session'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom, else onChange never fires
const { render, screen, cleanup, act } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { useAppStore } = await import('../src/app/store')
const { ChatThread } = await import('../src/features/chat/components/ChatThread')
const { getSharedSocket } = await import('../src/features/generation/api/generation')
const { groupChatRows, noticeTextOf } = await import('../src/features/chat/lib/turnItems')
const { appendChatNotice, chatNoticeOfEvent } = await import('../src/features/chat/lib/chatNotices')
const { mapBackendMessageToUIMessage } = await import('../src/features/chat/utils')

const SESSION = 'sess-notices'

const savedNotice = (id: string, text: string, kind = 'screen_restart'): BackendMessage => ({
    id,
    role: 'SYSTEM',
    content: 'The user restarted Chromium.',
    blocks: [{ type: 'notice', kind, text }],
    status: 'done',
    sequence: 5,
    createdAt: '2026-12-13T10:05:00.000Z',
    updatedAt: '2026-12-13T10:05:00.000Z',
})

const user = (id: string): Message => ({ id, role: 'user', content: 'try it' })
const assistant = (id: string, text: string): Message => ({
    id,
    role: 'assistant',
    content: text,
    status: 'done',
    blocks: [{ type: 'text', content: text }],
})

beforeEach(() => {
    useAppStore.setState({ messages: [], activeProjectId: SESSION, isProjectOpening: false })
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', {
        get: () => true,
        set: () => {},
        configurable: true,
    })
    socket.emit = (() => socket) as any
})

afterEach(() => {
    cleanup()
})

describe('notice rows in the chat', () => {
    test('a SYSTEM message with a notice block is its own row, in time order; one without keeps today', () => {
        const notice = mapBackendMessageToUIMessage(
            savedNotice('n1', 'You put notes.pdf on the Desktop', 'screen_file')
        )
        const plainSystem: Message = { id: 'sys', role: 'system', content: 'Old system text' }
        const rows = groupChatRows([
            user('u1'),
            assistant('a1', 'first'),
            notice,
            assistant('a2', 'second'),
            plainSystem,
        ])
        expect(rows.map((row) => row.type)).toEqual(['user', 'turn', 'notice', 'turn'])
        expect(rows[2]).toMatchObject({ type: 'notice', text: 'You put notes.pdf on the Desktop' })
        // the plain SYSTEM message stays in the turn, as before
        const last = rows[3]!
        expect(last.type === 'turn' && last.messages.map((m) => m.id)).toEqual(['a2', 'sys'])
        expect(noticeTextOf(plainSystem)).toBeNull()
    })

    test('ChatNotice events: this session only, with a saved message', () => {
        const message = savedNotice('n2', 'You restarted Chromium')
        expect(
            chatNoticeOfEvent(SESSION, { type: 'ChatNotice', sessionId: SESSION, message })
        ).toEqual(message)
        expect(
            chatNoticeOfEvent(
                SESSION,
                JSON.stringify({ type: 'ChatNotice', sessionId: SESSION, message })
            )
        ).toEqual(message)
        expect(
            chatNoticeOfEvent(SESSION, { type: 'ChatNotice', sessionId: 'other', message })
        ).toBeNull()
        expect(chatNoticeOfEvent(SESSION, { type: 'ChatNotice', sessionId: SESSION })).toBeNull()
        expect(chatNoticeOfEvent(SESSION, { type: 'ScreenStatus', sessionId: SESSION })).toBeNull()
    })

    test('a notice is added once, and only to the open session', () => {
        const saved = savedNotice('n3', 'You used the computer · 4 min', 'screen_control')
        useAppStore.setState({ messages: [mapBackendMessageToUIMessage(saved)] })
        // the saved list has it already
        expect(appendChatNotice(SESSION, saved)).toBe(false)
        const next = savedNotice('n4', 'You restarted the screen')
        expect(appendChatNotice(SESSION, next)).toBe(true)
        expect(appendChatNotice(SESSION, next)).toBe(false)
        expect(useAppStore.getState().messages.map((m) => m.id)).toEqual(['n3', 'n4'])
        expect(appendChatNotice('other', savedNotice('n5', 'You restarted Chromium'))).toBe(false)
    })

    test('the chat draws saved and live notices as quiet lines, each once', () => {
        useAppStore.setState({
            messages: [
                user('u1'),
                assistant('a1', 'Started the app.'),
                mapBackendMessageToUIMessage(
                    savedNotice('n6', 'You put notes.pdf on the Desktop', 'screen_file')
                ),
            ],
        })
        const Thread = () => {
            const messages = useAppStore((state) => state.messages)
            return (
                <ChatThread
                    mode="mobile"
                    messages={messages}
                    onPromptSubmit={() => {}}
                    onBack={() => {}}
                    isGenerating={false}
                    executionTime={0}
                    editPrompt=""
                    setEditPrompt={() => {}}
                    handleApplyEdit={() => {}}
                    isApplyingEdit={false}
                    isCollapsed={false}
                    projectId={SESSION}
                />
            )
        }
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <Thread />
                </MemoryRouter>
            </QueryClientProvider>
        )
        expect(screen.getAllByTestId('chat-notice').map((row) => row.textContent)).toEqual([
            'You put notes.pdf on the Desktop',
        ])

        const event = {
            type: 'ChatNotice',
            sessionId: SESSION,
            message: savedNotice('n7', 'You restarted Chromium'),
        }
        const socket = getSharedSocket()
        act(() => {
            for (const listener of [...socket.listeners('agent_event')]) {
                ;(listener as any)(event)
                ;(listener as any)(event)
                ;(listener as any)({ ...event, sessionId: 'other' })
            }
        })
        expect(screen.getAllByTestId('chat-notice').map((row) => row.textContent)).toEqual([
            'You put notes.pdf on the Desktop',
            'You restarted Chromium',
        ])
    })
})
