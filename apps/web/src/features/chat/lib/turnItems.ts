import type { Message, MessageBlock } from '@/features/chat/types'

import { planItemsFromInput, planProgress, type PlanItem } from '@/features/chat/lib/agentPlan'
import { isComputerTool } from '@/features/chat/lib/computerSteps'
import { errorFactsOf, type RunErrorFacts } from '@/features/chat/lib/runError'
import {
    classifyTool,
    fileChangeOf,
    type CommandBlock,
    type FileChange,
} from '@/features/chat/lib/toolSteps'
import { parseInlineThoughtBlocks } from '@/features/chat/utils/thoughtParser'

/**
 * How the chat lays out a session: user messages, and between them one assistant turn. The
 * server saves one assistant message per agent turn (each model call), the live stream keeps
 * them in one: either way the messages between two user messages read as one turn.
 */

export type ChatRow =
    | { type: 'user'; key: string; message: Message }
    | { type: 'turn'; key: string; messages: Message[]; startIndex: number }
    /** a SYSTEM message with a notice block: one quiet line, in time order between the turns */
    | { type: 'notice'; key: string; message: Message; text: string }

/**
 * notices the chat does not show (CU-A): "You used the computer · 4 min" after a take over.
 * The server makes none since TK1-B; old saved rows stay hidden
 */
const HIDDEN_NOTICE_KINDS = new Set(['screen_control'])

/** a SYSTEM message whose notice the chat leaves out */
export const isHiddenNotice = (message: Message): boolean =>
    message.role === 'system' &&
    (message.blocks ?? []).some(
        (block) => block.type === 'notice' && HIDDEN_NOTICE_KINDS.has(block.kind)
    )

/**
 * the words of a notice row: "You put notes.pdf on the Desktop", "You restarted Chromium".
 * Null for any other message, for a SYSTEM message without a notice block, and for a
 * hidden notice
 */
export const noticeTextOf = (message: Message): string | null => {
    if (message.role !== 'system' || isHiddenNotice(message)) return null
    for (const block of message.blocks ?? []) {
        if (block.type === 'notice' && typeof block.text === 'string' && block.text.trim()) {
            return block.text.trim()
        }
    }
    return null
}

export const groupChatRows = (messages: Message[]): ChatRow[] => {
    const rows: ChatRow[] = []
    messages.forEach((message, index) => {
        if (message.role === 'user') {
            rows.push({ type: 'user', key: message.id, message })
            return
        }
        // a hidden notice is no row, and it does not join a turn either
        if (isHiddenNotice(message)) return
        const notice = noticeTextOf(message)
        if (notice) {
            rows.push({ type: 'notice', key: message.id, message, text: notice })
            return
        }
        const last = rows[rows.length - 1]
        if (last?.type === 'turn') {
            last.messages.push(message)
            return
        }
        rows.push({ type: 'turn', key: message.id, messages: [message], startIndex: index })
    })
    return rows
}

type FileChangeBlock = Extract<MessageBlock, { type: 'file_change' }>

export type TurnItem =
    | {
          kind: 'thought'
          key: string
          content: string
          durationMs?: number
          streaming: boolean
      }
    | { kind: 'explore'; key: string; blocks: CommandBlock[] }
    /** DT2-B: every computer and browser step of the turn, in one row where the first was */
    | { kind: 'computer'; key: string; blocks: CommandBlock[] }
    | { kind: 'tool'; key: string; block: CommandBlock }
    | {
          kind: 'file'
          key: string
          block: CommandBlock | FileChangeBlock
          change: FileChange
      }
    | {
          kind: 'plan'
          key: string
          block: CommandBlock
          items: PlanItem[]
          /** the first call of a plan ("Planned"), not an update of an open one */
          first: boolean
      }
    | { kind: 'question'; key: string; block: CommandBlock }
    | { kind: 'text'; key: string; content: string }
    | { kind: 'compaction'; key: string; summary: string }
    | { kind: 'interrupt'; key: string }
    /** ST1-B: the run used all its steps; the row offers Continue */
    | { kind: 'step_limit'; key: string }
    | { kind: 'error'; key: string; error: string; facts: RunErrorFacts }

const isStep = (item: TurnItem) =>
    item.kind === 'explore' ||
    item.kind === 'computer' ||
    item.kind === 'tool' ||
    item.kind === 'file' ||
    item.kind === 'plan'

/** the number of tool calls an item stands for */
const stepsIn = (item: TurnItem): number =>
    item.kind === 'explore' || item.kind === 'computer' ? item.blocks.length : isStep(item) ? 1 : 0

/**
 * The rows of one assistant turn, in order. Back-to-back reads, searches and lists share one
 * Explored row; a thought or text between them ends it. `planOpenBefore` says whether the
 * session already had a plan with open steps, so a first update_plan call reads "Planned".
 */
export const buildTurnItems = (messages: Message[], planOpenBefore: boolean): TurnItem[] => {
    const items: TurnItem[] = []
    let planOpen = planOpenBefore
    let explore: { key: string; blocks: CommandBlock[] } | null = null
    let computer: { kind: 'computer'; key: string; blocks: CommandBlock[] } | null = null

    const endExplore = () => {
        if (explore) items.push({ kind: 'explore', ...explore })
        explore = null
    }

    messages.forEach((message, messageIndex) => {
        const blocks = message.blocks ?? []
        if (blocks.length === 0) {
            // an answer saved before blocks: its text, or its error
            const content = message.content?.trim()
            if (!content) return
            endExplore()
            items.push(
                message.status === 'error'
                    ? { kind: 'error', key: `${message.id}:error`, error: content, facts: {} }
                    : { kind: 'text', key: `${message.id}:text`, content }
            )
            return
        }

        blocks.forEach((block, index) => {
            const key = `${message.id}:${index}`
            switch (block.type) {
                case 'thinking': {
                    if (!block.content.trim() && !block.isStreaming) return
                    endExplore()
                    items.push({
                        kind: 'thought',
                        key,
                        content: block.content,
                        durationMs: block.durationMs,
                        streaming: Boolean(block.isStreaming),
                    })
                    return
                }
                case 'text': {
                    if (!block.content.trim()) return
                    endExplore()
                    // a model that writes its thoughts in <think> tags
                    parseInlineThoughtBlocks(
                        block.content,
                        // an open tag at the very end is a thought still being written
                        messageIndex === messages.length - 1 && index === blocks.length - 1
                    ).forEach((segment, segmentIndex) => {
                        items.push(
                            segment.type === 'thought'
                                ? {
                                      kind: 'thought',
                                      key: `${key}:${segmentIndex}`,
                                      content: segment.content,
                                      streaming: Boolean(segment.isStreaming),
                                  }
                                : {
                                      kind: 'text',
                                      key: `${key}:${segmentIndex}`,
                                      content: segment.content,
                                  }
                        )
                    })
                    return
                }
                case 'command': {
                    if (isComputerTool(block.toolName)) {
                        endExplore()
                        if (computer) {
                            computer.blocks.push(block)
                        } else {
                            computer = { kind: 'computer', key, blocks: [block] }
                            items.push(computer)
                        }
                        return
                    }
                    const kind = classifyTool(block.toolName)
                    if (kind === 'explore') {
                        if (!explore) explore = { key, blocks: [] }
                        explore.blocks.push(block)
                        return
                    }
                    endExplore()
                    if (kind === 'question') {
                        items.push({ kind: 'question', key, block })
                        return
                    }
                    if (kind === 'plan') {
                        const plan = planItemsFromInput(block.toolInput)
                        if (plan && block.status !== 'error') {
                            items.push({ kind: 'plan', key, block, items: plan, first: !planOpen })
                            planOpen = !planProgress(plan)?.allDone
                            return
                        }
                    }
                    const change = kind === 'edit' || kind === 'write' ? fileChangeOf(block) : null
                    items.push(
                        change ? { kind: 'file', key, block, change } : { kind: 'tool', key, block }
                    )
                    return
                }
                case 'file_change': {
                    endExplore()
                    const change = fileChangeOf(block)
                    if (change) items.push({ kind: 'file', key, block, change })
                    return
                }
                case 'compaction': {
                    endExplore()
                    items.push({ kind: 'compaction', key, summary: block.summary })
                    return
                }
                case 'interrupt': {
                    endExplore()
                    items.push({ kind: 'interrupt', key })
                    return
                }
                case 'step_limit': {
                    endExplore()
                    items.push({ kind: 'step_limit', key })
                    return
                }
                case 'error': {
                    endExplore()
                    items.push({
                        kind: 'error',
                        key,
                        error: block.error,
                        facts: errorFactsOf(block),
                    })
                    return
                }
                default:
                    return
            }
        })
    })
    endExplore()
    return items
}

export interface FinishedTurnLayout {
    /** the work before the reply: one closed "Worked for" row holds it */
    steps: TurnItem[]
    stepCount: number
    /** question cards stay in view with their answer */
    questions: TurnItem[]
    /** the text after the last step */
    reply: TurnItem[]
    /** errors, the stop notice and the step limit, after the reply */
    tail: TurnItem[]
}

/** the rows after the reply: what went wrong, the stop notice and the step limit */
const isTailItem = (item: TurnItem) =>
    item.kind === 'error' || item.kind === 'interrupt' || item.kind === 'step_limit'

/** a finished turn: its steps fold away, the reply and what went wrong stay in view */
export const layoutFinishedTurn = (items: TurnItem[]): FinishedTurnLayout => {
    const tail = items.filter(isTailItem)
    const questions = items.filter((item) => item.kind === 'question')
    const rest = items.filter((item) => !isTailItem(item) && item.kind !== 'question')
    let replyStart = rest.length
    while (replyStart > 0 && rest[replyStart - 1]!.kind === 'text') replyStart--
    const steps = rest.slice(0, replyStart)
    let reply = rest.slice(replyStart)
    // T2-B: the turn ended on a step (older turns, before the end-of-turn reply). its last
    // text shows under the closed row too, so the turn does not end with no words
    if (reply.length === 0) {
        const lastText = [...steps].reverse().find((item) => item.kind === 'text')
        if (lastText) reply = [lastText]
    }
    return {
        steps,
        stepCount: steps.reduce((sum, item) => sum + stepsIn(item), 0),
        questions,
        reply,
        tail,
    }
}

/** the time of a finished turn: the reply's last save less the prompt's first, or null */
export const turnDurationMs = (
    promptCreatedAt: string | undefined,
    messages: Message[]
): number | null => {
    if (!promptCreatedAt) return null
    const last = messages[messages.length - 1]
    const end = last?.updatedAt ?? last?.createdAt
    if (!end) return null
    const ms = Date.parse(end) - Date.parse(promptCreatedAt)
    return Number.isFinite(ms) && ms >= 0 ? ms : null
}

const timeOf = (value?: string): number | null => {
    if (!value) return null
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
}

/**
 * The turn the pull request card follows (PR2-C), by its row key, or null for the end of
 * the chat. With the time the pull request opened: the last turn that had started by then
 * (the one that was running, or the last one done). A turn starts when its prompt was sent,
 * or with its first message when no prompt comes before it. With no time: the turn of the
 * last message that took the plan to done (`finisherId`).
 */
export const pullRequestAnchorKey = (
    rows: ChatRow[],
    openedAt: string | null | undefined,
    finisherId: string | null
): string | null => {
    const opened = timeOf(openedAt ?? undefined)
    if (opened === null) {
        if (!finisherId) return null
        const turn = rows.find(
            (row) => row.type === 'turn' && row.messages.some((m) => m.id === finisherId)
        )
        return turn?.key ?? null
    }
    let anchor: string | null = null
    let prompt: Message | undefined
    for (const row of rows) {
        if (row.type === 'user') {
            prompt = row.message
            continue
        }
        if (row.type !== 'turn') continue
        const started = timeOf(prompt?.createdAt) ?? timeOf(row.messages[0]?.createdAt)
        prompt = undefined
        if (started !== null && started <= opened) anchor = row.key
    }
    return anchor
}
