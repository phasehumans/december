import { describe, expect, it } from 'bun:test'

import {
    hasMachineFacts,
    MACHINE_PROBE_COMMAND,
    NO_MACHINE_PROBE,
    parseMachineProbe,
} from '../../src/screen-machine'

const UBUNTU = [
    'DECEMBER_LOOK:2',
    'DECEMBER_CPU:2',
    'DECEMBER_MEM_KB:1004996',
    'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
    'NAME="Ubuntu"',
    'VERSION_ID="24.04"',
    'ID=ubuntu',
    'ID_LIKE=debian',
    '',
].join('\n')

// LB1-E: every word of the Computer bar is read from the real computer
describe('the machine probe', () => {
    it('reads the system, the CPUs, the memory and the look number', () => {
        expect(parseMachineProbe(UBUNTU)).toEqual({
            facts: { os: 'Ubuntu 24.04.1 LTS', osId: 'ubuntu', cpuCount: 2, memoryMb: 981 },
            lookRead: true,
            look: 2,
        })
    })

    it('a Debian computer made before the look numbers', () => {
        const probe = parseMachineProbe(
            [
                'DECEMBER_LOOK:',
                'DECEMBER_CPU:2',
                'DECEMBER_MEM_KB:1004996',
                'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"',
                'ID=debian',
            ].join('\n')
        )
        expect(probe.facts).toEqual({
            os: 'Debian GNU/Linux 12 (bookworm)',
            osId: 'debian',
            cpuCount: 2,
            memoryMb: 981,
        })
        // it answered, and has no number: older than every look
        expect(probe.lookRead).toBe(true)
        expect(probe.look).toBeNull()
    })

    it('a part the computer did not print is null, never a guess', () => {
        const probe = parseMachineProbe('DECEMBER_LOOK:1\nDECEMBER_CPU:\nDECEMBER_MEM_KB:\n')
        expect(probe.facts).toEqual({ os: null, osId: null, cpuCount: null, memoryMb: null })
        expect(hasMachineFacts(probe.facts)).toBe(false)
        expect(parseMachineProbe('DECEMBER_CPU:two\nDECEMBER_MEM_KB:-5\nID=ubuntu').facts).toEqual({
            os: null,
            osId: 'ubuntu',
            cpuCount: null,
            memoryMb: null,
        })
    })

    it('no answer at all: no facts and no look question answered', () => {
        for (const stdout of ['', null, undefined]) {
            expect(parseMachineProbe(stdout)).toEqual(NO_MACHINE_PROBE)
        }
        expect(parseMachineProbe('DECEMBER_LOOK:new').look).toBeNull()
    })

    it('is one command that reads the computer and cannot fail', () => {
        expect(MACHINE_PROBE_COMMAND).toContain('/etc/os-release')
        expect(MACHINE_PROBE_COMMAND).toContain('nproc')
        expect(MACHINE_PROBE_COMMAND).toContain('/proc/meminfo')
        expect(MACHINE_PROBE_COMMAND).toContain('/etc/xdg/december/look')
        expect(MACHINE_PROBE_COMMAND.endsWith('; true')).toBe(true)
    })

    it('runs on this machine and gives real numbers', async () => {
        const run = Bun.spawnSync(['sh', '-c', MACHINE_PROBE_COMMAND])
        expect(run.exitCode).toBe(0)
        const probe = parseMachineProbe(run.stdout.toString())
        expect(probe.lookRead).toBe(true)
        if (process.platform === 'linux') {
            expect(probe.facts.cpuCount).toBeGreaterThan(0)
            expect(probe.facts.memoryMb).toBeGreaterThan(0)
        }
    })
})
