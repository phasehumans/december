import { safeParseJson } from '@december/shared'

import type { AgentMessage } from '@december/shared'

/**
 * K5: "done" must mean "checked", in a cloud run that nobody watches and in the terminal (#699). When the agent
 * ends a turn in which it changed code and ran no test, lint, type check or build after
 * its last edit, this check sends it back once with one message. Once for each message of
 * the user, so it can never loop. The agent may answer with the reason it cannot check.
 */

const NUDGE_START = 'You changed'

const EDIT_TOOLS = new Set(['edit_file', 'edit', 'write_file', 'write', 'edit_diff'])
const SHELL_TOOLS = new Set(['bash'])

/** files that need no test run: text, pictures and other things no checker reads */
const NO_CHECK_FILE =
    /\.(md|mdx|txt|rst|adoc|png|jpe?g|gif|svg|webp|ico|pdf|csv|log|lock)$|(^|\/)(LICENSE|CHANGELOG|\.gitignore|\.env\.example)$/i

/** a shell command that checks code: a test, lint, type check or build */
const CHECK_COMMAND = new RegExp(
    [
        '\\b(test|tests|spec|lint|typecheck|type-check|tsc|build|check|verify|compile|vet|clippy)\\b',
        '\\b(pytest|jest|vitest|mocha|playwright|cypress|eslint|biome|prettier|ruff|mypy|pyright|flake8|rubocop|rspec|phpunit|ctest)\\b',
        '\\b(cargo|go|dotnet|mvn|gradle|gradlew|make|cmake|ninja|bazel|tox|nox)\\b',
    ].join('|'),
    'i'
)

const readInput = (input: unknown): Record<string, unknown> => {
    const parsed = typeof input === 'string' ? safeParseJson(input) : input
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
}

const pathOf = (input: unknown): string => {
    const args = readInput(input)
    const value = args.path ?? args.filePath ?? args.file_path
    return typeof value === 'string' ? value : ''
}

const commandOf = (input: unknown): string => {
    const args = readInput(input)
    const value = args.command ?? args.cmd
    return typeof value === 'string' ? value : ''
}

const isFailedResult = (content: string) =>
    /^(error|tool execution (failed|blocked)|failed to)/i.test(content.trim())

export const isCheckCommand = (command: string): boolean => CHECK_COMMAND.test(command)

const isNudge = (message: AgentMessage) =>
    message.role === 'user' && message.content.startsWith(NUDGE_START)

/** each host starts its silentEndMessage with this, so it is not taken for one of the user */
export const SILENT_END_START = 'Your turn ended with no message for the user.'

/** true for the message that asks for the words of a turn that ended with none */
export const isSilentEndMessage = (content: unknown): boolean =>
    typeof content === 'string' && content.startsWith(SILENT_END_START)

/** index of the newest message the user wrote (not a nudge of a stop check) */
const userTurnIndex = (messages: AgentMessage[]): number => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (
            message?.role === 'user' &&
            !message.isUI &&
            !isNudge(message) &&
            !isSilentEndMessage(message.content) &&
            !message.content.startsWith('Continue: these plan items are still open:')
        ) {
            return i
        }
    }
    return -1
}

export interface UncheckedWork {
    /** code files changed in this turn of the user, after the last check command */
    files: string[]
}

/**
 * The code files the agent changed in this turn of the user and did not check after:
 * no shell command that looks like a test, lint, type check or build ran after the last
 * edit. Empty when there is nothing to ask about.
 */
export const uncheckedWork = (messages: AgentMessage[]): UncheckedWork => {
    const start = userTurnIndex(messages)
    const files = new Set<string>()

    for (let i = Math.max(0, start); i < messages.length; i++) {
        const message = messages[i]
        if (message?.role !== 'assistant' || !message.toolCalls) continue
        for (const call of message.toolCalls) {
            const result = messages.find(
                (other) => other.role === 'tool' && other.toolCallId === call.id
            )
            if (!result) continue
            if (EDIT_TOOLS.has(call.name)) {
                // an edit that failed changed nothing
                if (result.isError || isFailedResult(result.content)) continue
                const file = pathOf(call.input)
                if (file && !NO_CHECK_FILE.test(file)) files.add(file)
            } else if (SHELL_TOOLS.has(call.name) && isCheckCommand(commandOf(call.input))) {
                // a check ran, also when it failed: the agent saw its result. The edits
                // before it count as checked
                files.clear()
            }
        }
    }
    return { files: [...files] }
}

/** true for a message December wrote at the end of a turn, so it is not taken for one of the user */
export const isStopCheckMessage = (content: unknown): boolean =>
    isSilentEndMessage(content) ||
    (typeof content === 'string' &&
        /^(Continue: these plan items are still open:|You changed \d+ files? and ran no check after your last edit:)/.test(
            content
        ))

export const uncheckedWorkMessage = (files: string[]): string => {
    const shown = files.slice(0, 8).map((file) => `- ${file}`)
    if (files.length > shown.length) shown.push(`- and ${files.length - shown.length} more`)
    const count = files.length === 1 ? '1 file' : `${files.length} files`
    return [
        `${NUDGE_START} ${count} and ran no check after your last edit:`,
        ...shown,
        "Run the project's own checks for this change now (tests for the code you touched, lint, type check or build). Fix only what your change broke. Leave a failure in code you did not change, and name it in your final reply. If no check can run here, say why in one line. Then give your final reply.",
    ].join('\n')
}

/**
 * A beforeStop check for a cloud run: `{ continue, message }` when this turn of the user
 * changed code and nothing checked it. At most once for each message of the user.
 */
export const createUncheckedWorkStopCheck = (getMessages: () => AgentMessage[]) => {
    let turnKey: unknown
    let asked = false
    return async (): Promise<{ continue: true; message: string } | undefined> => {
        const messages = getMessages()
        const index = userTurnIndex(messages)
        const turn = index >= 0 ? messages[index] : undefined
        const key = turn?.id ?? turn
        if (key !== turnKey) {
            turnKey = key
            asked = false
        }
        if (asked) return undefined
        const { files } = uncheckedWork(messages)
        if (files.length === 0) return undefined
        asked = true
        return { continue: true, message: uncheckedWorkMessage(files) }
    }
}
