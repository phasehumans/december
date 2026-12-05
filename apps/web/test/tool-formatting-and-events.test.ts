import { describe, it, expect, beforeEach } from 'bun:test'

import { useAppStore } from '../src/app/store'
import { parseDiffChunks } from '../src/features/preview/utils/diffParser'

import type { Message } from '../src/features/chat/types'

describe('Ticket #389 & #390: Compaction and Interrupts', () => {
    beforeEach(() => {
        useAppStore.setState({
            messages: [],
            expandCommands: true,
        })
    })

    describe('Compaction and Interrupt Blocks', () => {
        it('appends compaction block to assistant message', () => {
            const msgId = 'test-msg-compaction'
            const msg: Message = { id: msgId, role: 'assistant', content: '', blocks: [] }
            useAppStore.getState().setMessages([msg])

            useAppStore.getState().addCompactionBlock(msgId, 'Previous conversation summarized.')

            const state = useAppStore.getState()
            expect(state.messages[0].blocks).toHaveLength(1)
            expect(state.messages[0].blocks![0]).toEqual({
                type: 'compaction',
                summary: 'Previous conversation summarized.',
            })
        })

        it('appends interrupt block to assistant message', () => {
            const msgId = 'test-msg-interrupt'
            const msg: Message = { id: msgId, role: 'assistant', content: '', blocks: [] }
            useAppStore.getState().setMessages([msg])

            useAppStore.getState().addInterruptBlock(msgId)

            const state = useAppStore.getState()
            expect(state.messages[0].blocks).toHaveLength(1)
            expect(state.messages[0].blocks![0]).toEqual({
                type: 'interrupt',
            })
        })
    })

    describe('Ticket #391: Diff Parser and Changes Workspace Aggregator', () => {
        it('parses target and replacement content into unified diff lines', () => {
            const target = 'const a = 1\nconst b = 2'
            const replacement = 'const a = 1\nconst b = 3\nconst c = 4'

            const diff = parseDiffChunks(target, replacement)
            expect(diff).toContain('-const a = 1')
            expect(diff).toContain('+const a = 1')
            expect(diff).toContain('-const b = 2')
            expect(diff).toContain('+const b = 3')
            expect(diff).toContain('+const c = 4')
        })
    })
})
