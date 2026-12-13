/**
 * One "my-app :port" icon on the screen's Desktop per running dev server (HS7-B). The port
 * finder of the app preview gives the ports; the template's `december-port-icon` makes and
 * removes the icons. A sandbox from an older template has no such script and gets nothing.
 * Nothing here ever fails the run.
 */

export const PORT_ICON_SCRIPT = '/usr/local/bin/december-port-icon'

type PortIconSandbox = {
    sandboxId?: string
    executeCommand?: (command: string, onData: (chunk: string) => void) => Promise<unknown>
    commands?: { run: (command: string, opts?: Record<string, unknown>) => Promise<unknown> }
}

export type PortIconChanges = {
    add: number[]
    remove: number[]
}

export type SyncPortIcons = {
    sessionId: string
    sandbox: unknown
    ports: number[]
}

/**
 * the ports that have an icon now, per session, as this worker last set them. A new sandbox
 * of the session (another id) starts with no icons
 */
const iconPorts = new Map<string, { sandboxId: string; ports: Set<number> }>()

const isPort = (port: number) => Number.isInteger(port) && port > 0 && port <= 65535

/** the icons to add and to remove so the Desktop shows exactly `ports` */
export const portIconChanges = (data: { known: number[]; ports: number[] }): PortIconChanges => {
    const { known, ports } = data
    const next = new Set(ports.filter(isPort))
    const before = new Set(known)
    return {
        add: [...next].filter((port) => !before.has(port)).sort((a, b) => a - b),
        remove: [...before].filter((port) => !next.has(port)).sort((a, b) => a - b),
    }
}

/**
 * One shell command for all changes. It does nothing when the template has no script.
 * Ports are numbers, so they need no quoting
 */
export const buildPortIconCommand = (changes: PortIconChanges): string | null => {
    const steps = [
        ...changes.remove.map((port) => `${PORT_ICON_SCRIPT} remove ${port}`),
        ...changes.add.map((port) => `${PORT_ICON_SCRIPT} add ${port}`),
    ].map((step) => `${step} >/dev/null 2>&1`)
    if (steps.length === 0) return null
    return `[ -x ${PORT_ICON_SCRIPT} ] || exit 0; ${steps.join('; ')}; exit 0`
}

const runInSandbox = async (sandbox: PortIconSandbox, command: string) => {
    if (typeof sandbox.executeCommand === 'function') {
        await sandbox.executeCommand(command, () => {
            // Intentionally ignored: the script prints nothing the worker needs
        })
        return
    }
    if (sandbox.commands && typeof sandbox.commands.run === 'function') {
        await sandbox.commands.run(command, { timeoutMs: 15_000 })
    }
}

/** makes the Desktop icons match the listening ports. never throws */
export const syncPortIcons = async (data: SyncPortIcons): Promise<void> => {
    const { sessionId, sandbox, ports } = data
    if (!sandbox) return
    const sandboxId = String((sandbox as PortIconSandbox).sandboxId ?? '')
    const saved = iconPorts.get(sessionId)
    const known = saved && saved.sandboxId === sandboxId ? [...saved.ports] : []
    const changes = portIconChanges({ known, ports })
    const command = buildPortIconCommand(changes)
    if (!command) return

    // set first, so a second sync that starts meanwhile does not repeat the same changes
    iconPorts.set(sessionId, { sandboxId, ports: new Set(ports.filter(isPort)) })
    try {
        await runInSandbox(sandbox as PortIconSandbox, command)
    } catch (error) {
        // the icons are a nicety: forget them, so the next sync tries again
        iconPorts.set(sessionId, { sandboxId, ports: new Set(known) })
        console.warn(`[PortIcons] could not update the Desktop icons of ${sessionId}:`, error)
    }
}
