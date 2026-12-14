import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'bun:test'

import {
    PORT_RECHECK_DELAYS_MS,
    pendingPortRechecks,
    schedulePortRechecks,
} from '../../src/port-recheck'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// PV5: a dev server that binds a moment after its command is seen without the next command
describe('schedulePortRechecks (PV5)', () => {
    it('reads the ports again about 2 s and 6 s after the command', () => {
        expect(PORT_RECHECK_DELAYS_MS).toEqual([2_000, 6_000])
    })

    it('runs one check after each delay', async () => {
        const times: number[] = []
        const start = Date.now()
        schedulePortRechecks({
            sessionId: 'recheck-each',
            isCurrent: () => true,
            check: () => {
                times.push(Date.now() - start)
            },
            delaysMs: [30, 90],
        })
        expect(times).toEqual([])
        await sleep(60)
        expect(times).toHaveLength(1)
        await sleep(80)
        expect(times).toHaveLength(2)
        expect(times[0]).toBeGreaterThanOrEqual(25)
        expect(times[1]).toBeGreaterThanOrEqual(85)
        await sleep(60)
        expect(times).toHaveLength(2)
    })

    it('skips the check when the sandbox is gone', async () => {
        let current = true
        let checks = 0
        schedulePortRechecks({
            sessionId: 'recheck-gone',
            isCurrent: () => current,
            check: () => {
                checks += 1
            },
            delaysMs: [20, 60],
        })
        await sleep(40)
        expect(checks).toBe(1)
        current = false
        await sleep(50)
        expect(checks).toBe(1)
    })

    it('a newer command drops the checks of the one before it', async () => {
        const ran: string[] = []
        schedulePortRechecks({
            sessionId: 'recheck-newer',
            isCurrent: () => true,
            check: () => {
                ran.push('old')
            },
            delaysMs: [40, 80],
        })
        await sleep(10)
        schedulePortRechecks({
            sessionId: 'recheck-newer',
            isCurrent: () => true,
            check: () => {
                ran.push('new')
            },
            delaysMs: [40, 80],
        })
        // another session keeps its own checks
        schedulePortRechecks({
            sessionId: 'recheck-other',
            isCurrent: () => true,
            check: () => {
                ran.push('other')
            },
            delaysMs: [40],
        })
        await sleep(140)
        expect(ran.filter((item) => item === 'old')).toEqual([])
        expect(ran.filter((item) => item === 'new')).toEqual(['new', 'new'])
        expect(ran.filter((item) => item === 'other')).toEqual(['other'])
    })

    it('a check that throws, or a sandbox read that throws, never reaches the run', async () => {
        const warn = console.warn
        const warned: string[] = []
        console.warn = (...args: unknown[]) => {
            warned.push(String(args[0]))
        }
        const rejections: unknown[] = []
        const onRejection = (reason: unknown) => rejections.push(reason)
        process.on('unhandledRejection', onRejection)
        try {
            schedulePortRechecks({
                sessionId: 'recheck-throws',
                isCurrent: () => true,
                check: async () => {
                    throw new Error('the sandbox is paused')
                },
                delaysMs: [10],
            })
            schedulePortRechecks({
                sessionId: 'recheck-throws-2',
                isCurrent: () => {
                    throw new Error('no sandbox')
                },
                check: () => undefined,
                delaysMs: [10],
            })
            await sleep(50)
        } finally {
            console.warn = warn
            process.off('unhandledRejection', onRejection)
        }
        expect(rejections).toEqual([])
        expect(warned).toHaveLength(2)
        expect(warned[0]).toContain('could not read the ports of recheck-throws again')
    })

    it('keeps nothing once the last check ran', async () => {
        schedulePortRechecks({
            sessionId: 'recheck-clean',
            isCurrent: () => true,
            check: () => undefined,
            delaysMs: [10, 20],
        })
        await sleep(60)
        expect(pendingPortRechecks()).toBe(0)
    })

    it('the run loop schedules it for shell commands, beside the first read', () => {
        const listener = readFileSync(join(import.meta.dir, '../../src/listener.ts'), 'utf8')
        const first = listener.indexOf('void updateSandboxListeningPort(sessionId, activeSandbox)')
        expect(first).toBeGreaterThan(-1)
        const hunk = listener.slice(first, first + 900)
        expect(hunk).toContain('schedulePortRechecks({')
        expect(hunk).toContain('!MUTATING_TOOL_NAMES.has(')
        expect(hunk).toContain('check: () => updateSandboxListeningPort(sessionId, activeSandbox)')
    })
})
