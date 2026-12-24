import { isTurnStart } from '../renderer/views/message-line-cache'

import { classifyTool, cleanCommandText, parseToolInput, toolCommandText } from './tool-kind'

import type { MessageItem } from '../renderer/views/message-list-view'

/** Shorter than this away, the chat needs no recap (C4) */
export const AWAY_RECAP_MS = 3 * 60_000

function minutes(ms: number): string {
    const m = Math.floor(ms / 60_000)
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/**
 * One line on what happened while the window was not in focus: "Away 14m · bun test passed ·
 * a question for you". It holds only facts of the last turn, with no model call. Empty when
 * nothing needs the user: the turn ended before they left, or it still runs.
 */
export function awayRecap(input: {
    messages: MessageItem[]
    leftAt: number
    now: number
    /** When the last turn ended, 0 when none has */
    turnEndedAt: number
    isStreaming: boolean
    /** An approval, question or plan waits for an answer */
    waiting: boolean
}): string {
    const { messages, leftAt, now, turnEndedAt, isStreaming, waiting } = input
    if (now - leftAt < AWAY_RECAP_MS) return ''
    const endedWhileAway = !isStreaming && turnEndedAt >= leftAt
    if (!waiting && !endedWhileAway) return ''

    let start = messages.length
    while (start > 0 && !isTurnStart(messages[start - 1])) start--
    const turn = messages.slice(start)
    const facts = [`Away ${minutes(now - leftAt)}`]

    const command = turn.findLast(
        (m) =>
            m.toolCall &&
            m.toolCall.status !== 'running' &&
            classifyTool(m.toolCall.name, m.toolCall.command) === 'command'
    )?.toolCall
    if (command) {
        const text = cleanCommandText(
            toolCommandText(parseToolInput(command.input), command.command)
        ).split('\n')[0]!
        const failed =
            command.status === 'error' ||
            /^Command failed with exit code/m.test(command.output || '')
        const name = text.length > 32 ? `${text.slice(0, 31)}…` : text
        if (name) facts.push(`${name} ${failed ? 'failed' : 'passed'}`)
    }

    const last = turn[turn.length - 1]
    if (waiting) facts.push('waits for your answer')
    else if (turn.some((m) => m.role === 'error')) facts.push('stopped on an error')
    else {
        const reply = turn.findLast((m) => m.role === 'assistant')?.content?.trim() ?? ''
        if (reply.endsWith('?')) facts.push('a question for you')
        else facts.push(last ? 'done' : '')
    }
    return facts.filter(Boolean).join(' · ')
}
