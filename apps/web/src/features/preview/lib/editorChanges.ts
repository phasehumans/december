import { cleanEditorPath } from './editorFiles'

import type { Message, MessageBlock } from '@/features/chat/types'
import type { DiffLine, ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { splitMentions } from '@/features/chat/lib/promptMentions'
import {
    classifyTool,
    editPairs,
    parseToolInput,
    stepFailed,
    toolFilePath,
} from '@/features/chat/lib/toolSteps'

/**
 * What December changed in a file, for the Editor: the groups of changed lines, the message
 * that caused each one, and the text without them (undo).
 */

/** one group of changed lines, the same groups as the bars beside the line numbers */
export interface FileChangeGroup {
    /** the first changed line of the file as it is now; for deleted lines, the line after them */
    from: number
    /** the last changed line; `from - 1` when lines were only deleted */
    to: number
    oldLines: string[]
    newLines: string[]
}

/** the groups of a file's diff. none for a diff with no line numbers (a picture, a stub) */
export const changeGroups = (file: ParsedFileDiff | null | undefined): FileChangeGroup[] => {
    if (!file || !file.diff.startsWith('@@')) return []
    const groups: FileChangeGroup[] = []
    let group: FileChangeGroup | null = null
    let next = 1
    const start = () => (group ??= { from: next, to: next - 1, oldLines: [], newLines: [] })
    const end = () => {
        if (group) groups.push(group)
        group = null
    }
    for (const line of file.lines) {
        switch (line.type) {
            case 'note': {
                break
            }
            case 'hunk': {
                end()
                next = line.newStart ?? next
                break
            }
            case 'deleted': {
                start().oldLines.push(line.content)
                break
            }
            case 'added': {
                const open = start()
                open.newLines.push(line.content)
                open.to = line.newLine ?? next
                next = open.to + 1
                break
            }
            default: {
                end()
                next = (line.newLine ?? next) + 1
            }
        }
    }
    end()
    return groups
}

/** the group a click on a line's bar means, or -1 */
export const groupAtLine = (groups: FileChangeGroup[], line: number, lineCount: number): number =>
    groups.findIndex((group) =>
        group.to < group.from
            ? Math.min(group.from, lineCount) === line
            : line >= group.from && line <= group.to
    )

// a longer group shows its card at the line that was asked for, not far below at its end
const CARD_AT_END_MAX = 15

/** the line a group's card goes under; 0 is above the first line */
export const cardLineOf = (group: FileChangeGroup, asked = group.from): number =>
    group.to - group.from >= CARD_AT_END_MAX
        ? Math.min(Math.max(asked, group.from), group.to)
        : group.to

// ---------- undo ----------

/** whether the last line of the old and the new file ends with a line break */
const endingsOf = (lines: DiffLine[]) => {
    let oldEnds = true
    let newEnds = true
    lines.forEach((line, index) => {
        if (line.type !== 'note') return
        const before = lines[index - 1]
        if (before?.type !== 'added') oldEnds = false
        if (before?.type !== 'deleted') newEnds = false
    })
    return { oldEnds, newEnds }
}

// git shows three lines after a change, and fewer only where the file ends
const CONTEXT_LINES = 3

/** whether the lines of a file are the ones its diff was made from, as far as the diff shows */
const isTextOfDiff = (lines: string[], file: ParsedFileDiff): boolean => {
    const shown = file.lines.filter((line) => line.newLine !== undefined)
    if (shown.length === 0) return lines.length === 0
    if (shown.some((line) => lines[line.newLine! - 1] !== line.content)) return false
    let trailing = 0
    for (const line of [...file.lines].reverse()) {
        if (line.type === 'note') continue
        if (line.type !== 'context') break
        trailing += 1
    }
    return trailing >= CONTEXT_LINES || lines.length === shown[shown.length - 1]!.newLine
}

/**
 * The text with some groups of changes taken back (all of them, or one by its index). Null
 * when the text is not the one the diff was made from: nothing may be written then. Each
 * line keeps its own line break, and a line that comes back gets the one of its neighbour.
 */
export const textWithoutChanges = (
    text: string,
    file: ParsedFileDiff,
    only?: number
): string | null => {
    const groups = changeGroups(file)
    const picked = only === undefined ? groups : groups.slice(only, only + 1)
    if (picked.length === 0) return null
    // [the line, its line break]; the last line may have none
    const rows = [...text.matchAll(/([^\n]*?)(\r?\n|$)/g)]
        .map((match) => ({ line: match[1]!, end: match[2]! }))
        .filter((row) => row.line !== '' || row.end !== '')
    const lineCount = rows.length
    if (
        !isTextOfDiff(
            rows.map((row) => row.line),
            file
        )
    ) {
        return null
    }
    const usual = rows.find((row) => row.end !== '')?.end ?? '\n'
    for (const group of [...picked].reverse()) {
        const at = group.from - 1
        const end = rows[at]?.end || rows[at - 1]?.end || usual
        rows.splice(at, group.newLines.length, ...group.oldLines.map((line) => ({ line, end })))
    }
    // the line break at the end of the file belongs to its last group
    const last = picked[picked.length - 1]!
    const { oldEnds, newEnds } = endingsOf(file.lines)
    const isAtEnd = Math.max(last.to, last.from - 1) >= lineCount
    const hadEnd = text === '' || text.endsWith('\n')
    const endsAfter = isAtEnd && (text === '' || oldEnds !== newEnds) ? oldEnds : hadEnd
    return rows
        .map((row, index) =>
            index < rows.length - 1
                ? row.line + (row.end || usual)
                : row.line + (endsAfter ? row.end || usual : '')
        )
        .join('')
}

/** the diff of the session without one file, right after its changes were undone */
export const diffWithoutFile = (gitDiff: string, path: string): string =>
    gitDiff
        .split(/(?=^diff --git )/m)
        .filter((section) => {
            const head = section.split('\n', 1)[0] ?? ''
            return !head.endsWith(` b/${path}`)
        })
        .join('')

// ---------- the steps of the chat ----------

/** the message of the user a step answers */
export interface StepPrompt {
    id: string
    text: string
    at?: string
}

/** one step of December that writes a file */
export interface EditStep {
    id: string
    path: string
    status: 'running' | 'success' | 'error'
    input: unknown
    isWrite: boolean
    prompt: StepPrompt | null
}

/** the words of a message as the reason of a change: a review gives its comment on the file */
const promptTextFor = (message: Message): string => {
    const review = message.review
    if (!review) return splitMentions(message.content).text.trim()
    return review.note?.trim() || review.comments.map((comment) => comment.text.trim()).join('\n')
}

type StepOfBlock = Omit<EditStep, 'prompt'>
// the messages are read on each streamed frame: a block is looked at once
const stepCache = new WeakMap<object, StepOfBlock | null>()

const stepOfBlock = (block: MessageBlock): StepOfBlock | null => {
    const cached = stepCache.get(block)
    if (cached !== undefined) return cached
    let step: StepOfBlock | null = null
    if (block.type === 'command') {
        const kind = classifyTool(block.toolName)
        if (kind === 'edit' || kind === 'write') {
            const path = cleanEditorPath(toolFilePath(parseToolInput(block.toolInput)))
            if (path) {
                step = {
                    id: block.toolCallId,
                    path,
                    status: stepFailed(block) ? 'error' : block.status,
                    input: block.toolInput,
                    isWrite: kind === 'write',
                }
            }
        }
    }
    stepCache.set(block, step)
    return step
}

const isSameStep = (a: EditStep, b: EditStep) =>
    a.id === b.id &&
    a.status === b.status &&
    a.path === b.path &&
    a.prompt?.id === b.prompt?.id &&
    // the input of a step that runs still grows: nothing reads it before the end
    (a.status === 'running' || a.input === b.input)

let lastSteps: { messages: Message[]; steps: EditStep[] } = { messages: [], steps: [] }

/** every file edit of the chat in order; the same array while nothing in it changed */
export const editStepsOf = (messages: Message[]): EditStep[] => {
    if (lastSteps.messages === messages) return lastSteps.steps
    const steps: EditStep[] = []
    let prompt: StepPrompt | null = null
    for (const message of messages) {
        if (message.role === 'user') {
            prompt = { id: message.id, text: promptTextFor(message), at: message.createdAt }
            continue
        }
        for (const block of message.blocks ?? []) {
            const step = stepOfBlock(block)
            if (step) steps.push({ ...step, prompt })
        }
    }
    const before = lastSteps.steps
    const isSame =
        before.length === steps.length && steps.every((step, i) => isSameStep(step, before[i]!))
    lastSteps = { messages, steps: isSame ? before : steps }
    return lastSteps.steps
}

/** the file the running step writes, or the last one a step of this turn wrote */
export const workingStepOf = (steps: EditStep[], messages: Message[]): EditStep | null => {
    const last = steps[steps.length - 1]
    if (!last || last.status === 'error') return null
    const prompt = [...messages].reverse().find((message) => message.role === 'user')
    return last.prompt?.id === prompt?.id ? last : null
}

const linesOf = (text: string) => text.split(/\r?\n/)
/** a line with a name or a number in it: `}` alone does not tell who wrote it */
const isTelling = (line: string) => /[\p{L}\p{N}]/u.test(line)

/** the lines a step put in the file, and the ones it took out */
const linesOfStep = (step: EditStep, known: Set<string>) => {
    const input = parseToolInput(step.input)
    if (step.isWrite) {
        const text = String(input.content ?? input.Content ?? input.CodeContent ?? '')
        const now = new Set(linesOf(text))
        return {
            added: [...now].filter((line) => !known.has(line)),
            removed: [...known].filter((line) => !now.has(line)),
        }
    }
    if (typeof input.diff === 'string') {
        const lines = linesOf(input.diff)
        const withSign = (sign: string, header: string) =>
            lines
                .filter((line) => line.startsWith(sign) && !line.startsWith(header))
                .map((line) => line.slice(1))
        return { added: withSign('+', '+++'), removed: withSign('-', '---') }
    }
    const added: string[] = []
    const removed: string[] = []
    for (const { oldText, newText } of editPairs(input)) {
        const before = new Set(linesOf(oldText))
        const after = new Set(linesOf(newText))
        added.push(...[...after].filter((line) => !before.has(line)))
        removed.push(...[...before].filter((line) => !after.has(line)))
    }
    return { added, removed }
}

/**
 * The message that caused each group: the last step that wrote one of its lines, or took one
 * out when lines were only deleted. Null when no edit step has the line (a terminal command
 * or the user wrote it).
 */
export const changePrompts = (data: {
    steps: EditStep[]
    path: string
    groups: FileChangeGroup[]
}): (StepPrompt | null)[] => {
    const { steps, path, groups } = data
    const known = new Set<string>()
    const addedBy = new Map<string, number>()
    const removedBy = new Map<string, number>()
    const own = steps.filter((step) => step.path === path && step.status === 'success')
    own.forEach((step, index) => {
        const { added, removed } = linesOfStep(step, known)
        for (const line of removed) {
            known.delete(line)
            removedBy.set(line, index)
        }
        for (const line of added) {
            known.add(line)
            addedBy.set(line, index)
        }
    })
    const latest = (lines: string[], by: Map<string, number>) => {
        const telling = lines.filter(isTelling)
        return Math.max(-1, ...(telling.length > 0 ? telling : lines).map((l) => by.get(l) ?? -1))
    }
    return groups.map((group) => {
        const at =
            group.newLines.length > 0
                ? latest(group.newLines, addedBy)
                : latest(group.oldLines, removedBy)
        return at === -1 ? null : own[at]!.prompt
    })
}

/** the last time December wrote this file: its prompt, or null when no step did */
export const lastPromptOf = (steps: EditStep[], path: string): StepPrompt | null => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
        const step = steps[i]!
        if (step.path === path && step.status === 'success') return step.prompt
    }
    return null
}

/** whether a step of December wrote this file */
export const isWrittenByDecember = (steps: EditStep[], path: string): boolean =>
    steps.some((step) => step.path === path && step.status === 'success')

/** the lines a finished step wrote, to find them in the open file */
export const writtenLinesOf = (step: EditStep): string[] =>
    linesOfStep(step, new Set()).added.filter(isTelling)
