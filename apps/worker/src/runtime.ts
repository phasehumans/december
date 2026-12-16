import { E2BSandboxService } from './e2b-sandbox.service'

export async function createVM(vmId: string, workspaceZipUrl?: string): Promise<boolean> {
    const result = await E2BSandboxService.provisionSandbox({
        sessionId: vmId,
    })
    return !!result.sandboxId
}

export async function destroyVM(vmId: string): Promise<boolean> {
    return E2BSandboxService.destroySandbox({ sandboxId: vmId })
}

export async function executeCommand(
    vmId: string,
    command: string,
    onData: (chunk: string) => void,
    // the stop signal of the run (#637): when it aborts, the command is killed
    signal?: AbortSignal,
    // the session and the secrets of the run, and the folder the command starts in
    extra?: { sessionId?: string; envs?: Record<string, string>; cwd?: string }
): Promise<number> {
    const result = await E2BSandboxService.executeCommand({
        sandboxId: vmId,
        command,
        onData,
        signal,
        ...(extra?.sessionId ? { sessionId: extra.sessionId } : {}),
        ...(extra?.envs ? { envs: extra.envs } : {}),
        ...(extra?.cwd ? { cwd: extra.cwd } : {}),
    })
    return result.exitCode
}

/**
 * The sandbox of a run for a file step (K6). A handle this worker lost is connected again
 * by the session; with no sandbox it throws "the sandbox is not connected" (K4).
 */
export async function connectedSandbox(vmId: string, sessionId?: string): Promise<any> {
    return E2BSandboxService.connectedSandbox({ sandboxId: vmId, sessionId })
}
