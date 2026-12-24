import { Tool, truncateOutput, ToolExecuteContext } from '@december/shared'
import { Type, Static } from '@sinclair/typebox'

import { isSearchWithNoMatch } from './search-command'

/** how long a command may run in the foreground before it moves to the background */
export const BASH_DEFAULT_WAIT_SECONDS = 120
export const BASH_MAX_WAIT_SECONDS = 600

/** what one command may return to the model: the start and the end are kept */
export const BASH_MAX_OUTPUT_BYTES = 50_000
export const BASH_MAX_OUTPUT_LINES = 2_000

const bashSchema = Type.Object({
    command: Type.String({
        description:
            'The command to run. It runs in the working directory, in the shell that the environment block names (bash on most machines).',
    }),
    timeout: Type.Optional(
        Type.Number({
            description: `Seconds to wait for the command. Default ${BASH_DEFAULT_WAIT_SECONDS}, at most ${BASH_MAX_WAIT_SECONDS}. A command that still runs after that is not stopped: it moves to the background.`,
        })
    ),
    run_in_background: Type.Optional(
        Type.Boolean({
            description:
                'Start the command as a background task and return at once with its task id. Use for dev servers, watchers, and other commands that do not exit on their own. You are told when it finishes.',
        })
    ),
})

export type BashInput = Static<typeof bashSchema>

/** seconds the tool waits in the foreground for this call */
export function resolveBashWaitSeconds(timeout: unknown): number {
    const seconds = typeof timeout === 'number' && Number.isFinite(timeout) ? timeout : NaN
    if (!(seconds > 0)) return BASH_DEFAULT_WAIT_SECONDS
    return Math.min(BASH_MAX_WAIT_SECONDS, Math.max(1, Math.round(seconds)))
}

export const BashTool: Tool<BashInput> = {
    name: 'bash',
    description: `Run a shell command. Use it to search (rg), list files, build, test, lint and run git. The result has the exit code when the command fails, and the start and the end of long output (the full text goes to a file that the result names). A command waits ${BASH_DEFAULT_WAIT_SECONDS} seconds by default: set timeout (up to ${BASH_MAX_WAIT_SECONDS}) for a long test run or install. A command that is still running when the wait ends moves to the background and keeps running: read it with manage_task. Set run_in_background for dev servers and watchers.`,
    inputSchema: bashSchema,
    prepareArguments: (args: any) => {
        if (!args || typeof args !== 'object') return args
        // the old name still works: models that learned "cmd" from other tools send it
        if (args.cmd && !args.command) {
            return { ...args, command: args.cmd }
        }
        return args
    },
    execute: async (input: BashInput, context: ToolExecuteContext) => {
        const command = input.command || (input as any)?.cmd
        if (!command || typeof command !== 'string' || !command.trim()) {
            return 'Error: The "command" argument is required and must be a non-empty string.'
        }
        const cwd = context.operations.env.cwd()

        const runInBackground = input.run_in_background === true
        const waitSeconds = resolveBashWaitSeconds(input.timeout)
        const { exitCode, output, taskId } = await context.operations.bash.exec(command, cwd, {
            waitMsBeforeAsync: waitSeconds * 1000,
            runInBackground,
            signal: context.signal,
            onData: (chunk: string | Buffer) => {
                context.onStream(chunk.toString())
            },
        })

        let msg = ''
        if (exitCode === null && runInBackground) {
            return `Started in background as ${taskId}. You will be told when it finishes. Use manage_task with action "output" to read new output, or "kill" to stop it.`
        } else if (exitCode === null) {
            msg = `[Auto-Backgrounded] Task ID: ${taskId}. Command is still running in the background. You will be told when it finishes. Use manage_task with action "output" to read new output, or "kill" to stop it.\n`
        } else if (isSearchWithNoMatch(command, exitCode, output)) {
            return 'No matches found.'
        } else if (exitCode !== 0) {
            msg = `Command failed with exit code ${exitCode}:\n`
        }

        const formattedOutput = truncateOutput(
            output,
            BASH_MAX_OUTPUT_BYTES,
            BASH_MAX_OUTPUT_LINES
        ).text
        if (formattedOutput) {
            msg += formattedOutput
        }

        return msg.trim() || 'Command executed successfully with no output.'
    },
}
