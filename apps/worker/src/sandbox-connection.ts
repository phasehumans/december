/**
 * K4: a step that has no sandbox to run in fails with the true reason. Before, a missing
 * sandbox answered every command with exit code 0, so the agent took a dead machine for
 * one where everything works.
 */

export const SANDBOX_NOT_CONNECTED = 'the sandbox is not connected'

export class SandboxNotConnectedError extends Error {
    readonly sandboxId: string

    constructor(sandboxId: string, detail?: string) {
        super(detail ? `${SANDBOX_NOT_CONNECTED}: ${detail}` : SANDBOX_NOT_CONNECTED)
        this.name = 'SandboxNotConnectedError'
        this.sandboxId = sandboxId
    }
}

export const isSandboxNotConnected = (error: unknown): boolean =>
    error instanceof SandboxNotConnectedError ||
    (error as { name?: string } | null)?.name === 'SandboxNotConnectedError'

/**
 * The exit code of a command that the E2B SDK reports as a thrown error: `wait()` and a
 * foreground `run` throw CommandExitError for every exit code other than 0. undefined for
 * any other error (a lost connection, a time limit).
 */
export const exitCodeOfCommandError = (error: unknown): number | undefined => {
    const code = (error as { exitCode?: unknown } | null)?.exitCode
    return typeof code === 'number' ? code : undefined
}
