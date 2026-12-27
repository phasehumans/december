import { prisma } from '@december/database'

import { readPlacesAhead } from './computer-line'
import { E2BSandboxService } from './e2b-sandbox.service'
import { reserveSandboxSlot } from './sandbox-limits'

import type { MachineStartDeps } from './machine-start'
import type Redis from 'ioredis'

/** the real sandbox work for runMachineStart: E2B, the slot limit and the session row */
export const createMachineStartDeps = (redis: () => Redis | null): MachineStartDeps => ({
    redis,
    wake: (data) => E2BSandboxService.wakeSandbox(data),
    // a run that waits for a computer goes first
    reserveSlot: async (data) =>
        reserveSandboxSlot({
            ...data,
            ...(await readPlacesAhead({ ...data, redis: redis() })),
            withoutRun: true,
        }),
    provision: (data) => E2BSandboxService.provisionSandbox(data),
    pause: (data) => E2BSandboxService.pauseSandbox(data),
    stillThere: (data) => E2BSandboxService.sandboxStillThere(data),
    saveSession: async (data) => {
        const { sessionId, fields, onlyWhileStarting = false } = data
        await prisma.session
            .updateMany({
                where: {
                    id: sessionId,
                    ...(onlyWhileStarting ? { sandboxStatus: 'STARTING' } : {}),
                },
                data: fields,
            })
            .catch((error: unknown) => {
                // the session may be gone; the tab reads the session again
                console.warn(
                    '[MachineStart] could not save the session:',
                    (error as Error)?.message
                )
            })
    },
    emit: (data) => E2BSandboxService.emitSessionEvent(data),
})
