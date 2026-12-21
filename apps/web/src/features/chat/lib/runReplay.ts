import type { Message } from '@/features/chat/types'

/**
 * S2-A: the number of the newest run event the saved replies hold, or 0 when none has one. A
 * chat that follows a run asks the server for the events after it, so the turn in progress
 * shows at once and nothing is shown twice.
 */
export const lastStreamSeq = (messages: Message[]): number => {
    let last = 0
    for (const message of messages) {
        if (typeof message.streamSeq === 'number' && message.streamSeq > last) {
            last = message.streamSeq
        }
    }
    return last
}
