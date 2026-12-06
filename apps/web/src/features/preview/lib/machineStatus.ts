import type { MachineStatus } from '@/features/preview/api/workspace'

/**
 * The state of the session's computer from the saved session: STARTING or a provisioning
 * run is starting, PAUSED is paused, RUNNING is ready, anything else is no computer.
 */
export const machineStatusOf = (
    session: { sandboxStatus?: string | null; vmStatus?: string | null } | null | undefined
): MachineStatus => {
    const sandbox = session?.sandboxStatus
    if (sandbox === 'STARTING') return 'starting'
    if (sandbox === 'PAUSED') return 'paused'
    if (sandbox === 'RUNNING') return 'ready'
    if (sandbox === 'STOPPED') return 'none'
    const vm = session?.vmStatus
    if (vm === 'PROVISIONING') return 'starting'
    if (vm === 'RUNNING') return 'ready'
    if (vm === 'PAUSED') return 'paused'
    return 'none'
}
