/**
 * Builds the session sandbox template on E2B.
 *
 *   bun apps/worker/sandbox-template/build.ts [name] [--memory <MB>]
 *
 * Reads E2B_API_KEY from the environment. The default name is december-dev. Then set
 * E2B_TEMPLATE to that name for the worker.
 *
 * Wallpapers: render them first with render-wallpapers.ts (assets/ is copied as it is).
 */
import { Template, defaultBuildLogger } from 'e2b'

import { decemberDevTemplate } from './template'

/** memory of every sandbox made from the template: the desktop, Chromium and an install (F5) */
const DEFAULT_MEMORY_MB = 2048

const args = process.argv.slice(2)
const memoryFlag = args.indexOf('--memory')
const memoryMB = memoryFlag === -1 ? DEFAULT_MEMORY_MB : Number(args[memoryFlag + 1])
const rest = memoryFlag === -1 ? args : args.filter((_, i) => i < memoryFlag || i > memoryFlag + 1)
const name = rest[0]?.trim() || 'december-dev'

if (!process.env.E2B_API_KEY) {
    console.error('E2B_API_KEY is not set.')
    process.exit(1)
}
if (!Number.isInteger(memoryMB) || memoryMB < 512 || memoryMB % 2 !== 0) {
    console.error('--memory must be an even number of MB, 512 or more.')
    process.exit(1)
}

const info = await Template.build(decemberDevTemplate, {
    alias: name,
    cpuCount: 2,
    memoryMB,
    onBuildLogs: defaultBuildLogger({ minLevel: 'info' }),
})

console.log(`Built ${name} (${memoryMB} MB):`, JSON.stringify(info))
