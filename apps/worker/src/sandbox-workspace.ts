import { shellQuote } from './shell-quote'

/** the folder of the repository, and where every command of a sandbox starts */
export const WORKSPACE_ROOT = '/workspace'

interface WorkspaceSandbox {
    commands?: {
        run?: (command: string, options?: { cwd?: string }) => Promise<{ exitCode?: number } | void>
    }
    kill?: () => Promise<unknown>
}

/**
 * Makes the folder for `user` when it is not there yet (a sandbox from an older template), and
 * fails when it can not be written to. The template has it already, so then it only looks
 */
export const workspaceDirCommand = (dir: string = WORKSPACE_ROOT): string => {
    const folder = shellQuote(dir)
    const isReady = `test -d ${folder} && test -w ${folder}`
    return (
        `(${isReady}) || ` +
        `((sudo mkdir -p ${folder} && sudo chown -R user:user ${folder}) || mkdir -p ${folder}) && ` +
        isReady
    )
}

/** throws when /workspace can not be made or written to */
export const ensureWorkspaceDir = async (sandbox: WorkspaceSandbox): Promise<void> => {
    if (typeof sandbox?.commands?.run !== 'function') return
    // the template's start folder is /workspace itself, which may be what is missing
    const result = await sandbox.commands.run(workspaceDirCommand(), { cwd: '/home/user' })
    if (result && typeof result.exitCode === 'number' && result.exitCode !== 0) {
        throw new Error(`/workspace is not writable (exitCode ${result.exitCode})`)
    }
}

/**
 * The same check for a sandbox that was just created. Nothing else knows that sandbox yet, so
 * one without a usable /workspace is stopped here: each retry would leave one running
 */
export const ensureNewWorkspace = async (sandbox: WorkspaceSandbox): Promise<void> => {
    try {
        await ensureWorkspaceDir(sandbox)
    } catch (error) {
        await Promise.resolve(sandbox.kill?.()).catch((killError: unknown) => {
            console.warn('[sandbox] could not stop a sandbox with no /workspace:', killError)
        })
        throw error
    }
}
