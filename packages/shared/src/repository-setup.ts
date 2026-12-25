// the setup of a repository (#661, #692): the limits of a command, and the reader of a setup
// the agent suggests. The worker, the server and the chat card read a suggestion the same
// way, so the card shows exactly what is saved.

export const MAX_SETUP_COMMANDS = 20
export const MAX_SETUP_COMMAND_CHARS = 500

export const SUGGEST_SETUP_TOOL_NAME = 'suggest_setup'
// the chat reads these words from saved steps: later words may change, not these
const SUGGESTED_START = 'The user now sees these commands on a card'
export const SETUP_SUGGESTED_RESULT = `${SUGGESTED_START} and can save them. Do not wait for the answer and do not suggest them again. Finish with your message.`

/** a result with a suggestion the user can answer; any other result shows no card */
export const isSetupSuggested = (output: unknown): boolean =>
    typeof output === 'string' && output.trim().startsWith(SUGGESTED_START)

export interface SuggestedSetup {
    commands: string[]
    testCommand: string | null
    lintCommand: string | null
    typecheckCommand: string | null
    devCommand: string | null
}

export const TOLD_COMMAND_KEYS = [
    'testCommand',
    'lintCommand',
    'typecheckCommand',
    'devCommand',
] as const

/**
 * The saved commands as the environment block of the prompt shows them, by what they do.
 * `setup: false` leaves the setup commands out: they prepare a cloud computer, and on the
 * machine of the user nothing of it runs.
 */
export const projectCommandsOf = (
    saved: Partial<SuggestedSetup> | null | undefined,
    options: { setup?: boolean } = {}
): Record<string, string> | undefined => {
    if (!saved) return undefined
    const found: Record<string, string> = {}
    const commands = Array.isArray(saved.commands) ? saved.commands : []
    if (options.setup !== false && commands.length > 0) found.setup = commands.join(' && ')
    if (saved.testCommand) found.test = saved.testCommand
    if (saved.lintCommand) found.lint = saved.lintCommand
    if (saved.typecheckCommand) found['type check'] = saved.typecheckCommand
    if (saved.devCommand) found['dev server'] = saved.devCommand
    return Object.keys(found).length > 0 ? found : undefined
}

/** one line: no line break and no other control character but a tab */
export const isOneLine = (value: string): boolean => !/[^\P{Cc}\t]/u.test(value)

/** no invisible character either: the user must see all of the command they approve */
export const isVisibleCommand = (value: string): boolean =>
    isOneLine(value) && !/[\p{Cf}\u2028\u2029]/u.test(value)

/** the setup in the input of the tool, trimmed and checked, or why it is not one */
export const readSuggestedSetup = (
    input: unknown
): { setup: SuggestedSetup } | { error: string } => {
    const data = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const list = data.commands ?? []
    if (!Array.isArray(list)) return { error: '"commands" must be a list.' }
    const setup: SuggestedSetup = {
        commands: [],
        testCommand: null,
        lintCommand: null,
        typecheckCommand: null,
        devCommand: null,
    }
    const read = (value: unknown): string | null => {
        if (value === undefined || value === null) return null
        if (typeof value !== 'string') throw new Error('Each command must be a text.')
        const command = value.trim()
        if (command.length > MAX_SETUP_COMMAND_CHARS) {
            throw new Error(`A command has at most ${MAX_SETUP_COMMAND_CHARS} characters.`)
        }
        if (!isVisibleCommand(command)) {
            throw new Error('A command is one line, with no invisible characters.')
        }
        return command || null
    }
    try {
        setup.commands = list.map(read).filter((command) => command !== null)
        for (const key of TOLD_COMMAND_KEYS) setup[key] = read(data[key])
    } catch (error) {
        return { error: (error as Error).message }
    }
    if (setup.commands.length > MAX_SETUP_COMMANDS) {
        return { error: `A setup has at most ${MAX_SETUP_COMMANDS} commands.` }
    }
    if (setup.commands.length === 0 && TOLD_COMMAND_KEYS.every((key) => !setup[key])) {
        return { error: 'Give at least one command.' }
    }
    return { setup }
}
