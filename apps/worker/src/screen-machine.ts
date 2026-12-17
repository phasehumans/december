import { NO_SCREEN_MACHINE_FACTS, parseOsRelease } from '@december/shared'

import type { ScreenMachineFacts } from '@december/shared'

/**
 * What the worker reads on the computer before each start of its screen, in one command:
 * the facts for the Computer bar (LB1-E: the system's name, CPUs, memory) and the look
 * number on its disk (LG2-B). Every part comes from the computer itself; a part it does
 * not print is null, never a guess.
 */

/**
 * The look number of the computer's disk. The template copies files/xdg to /etc/xdg, so a
 * new image has it; the look refresh writes it on an older computer.
 */
export const LOOK_NUMBER_PATH = '/etc/xdg/december/look'

const LOOK_LINE = 'DECEMBER_LOOK:'
const CPU_LINE = 'DECEMBER_CPU:'
const MEMORY_LINE = 'DECEMBER_MEM_KB:'

/** prints the look number, `nproc`, MemTotal and /etc/os-release; never fails */
export const MACHINE_PROBE_COMMAND = [
    `echo "${LOOK_LINE}$(head -n 1 ${LOOK_NUMBER_PATH} 2>/dev/null)"`,
    `echo "${CPU_LINE}$(nproc 2>/dev/null)"`,
    `echo "${MEMORY_LINE}$(awk '/^MemTotal:/ { print $2; exit }' /proc/meminfo 2>/dev/null)"`,
    'cat /etc/os-release 2>/dev/null',
    'true',
].join('; ')

export interface MachineProbe {
    facts: ScreenMachineFacts
    /** the computer answered the look question (false: the command did not run) */
    lookRead: boolean
    /** the look number on its disk; null when it has none (made before the numbers) */
    look: number | null
}

export const NO_MACHINE_PROBE: MachineProbe = {
    facts: NO_SCREEN_MACHINE_FACTS,
    lookRead: false,
    look: null,
}

const lineValue = (lines: string[], marker: string): string | null => {
    const line = lines.find((part) => part.startsWith(marker))
    return line === undefined ? null : line.slice(marker.length).trim()
}

const wholeNumber = (value: string | null): number | null =>
    value !== null && /^\d{1,12}$/.test(value) && Number(value) > 0 ? Number(value) : null

/** reads the output of MACHINE_PROBE_COMMAND */
export const parseMachineProbe = (stdout: string | null | undefined): MachineProbe => {
    const text = String(stdout ?? '')
    const lines = text.split('\n').map((line) => line.trim())
    const look = lineValue(lines, LOOK_LINE)
    const memoryKb = wholeNumber(lineValue(lines, MEMORY_LINE))
    return {
        facts: {
            ...parseOsRelease(text),
            cpuCount: wholeNumber(lineValue(lines, CPU_LINE)),
            memoryMb: memoryKb === null ? null : Math.round(memoryKb / 1024),
        },
        lookRead: look !== null,
        look: wholeNumber(look),
    }
}

/** at least one fact was read: only then is there something to save */
export const hasMachineFacts = (facts: ScreenMachineFacts): boolean =>
    facts.os !== null || facts.osId !== null || facts.cpuCount !== null || facts.memoryMb !== null
