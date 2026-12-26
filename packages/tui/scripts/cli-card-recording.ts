/**
 * Records one turn of the real TUI for the "Try December CLI" card in the web sidebar and saves
 * it as data (apps/web/src/features/navigation/lib/cli-card-recording.json). CliCardTerminal.tsx
 * plays it, so the card always looks like the current TUI. Run it again after a change to the
 * chat view (it takes about 10 seconds, the length of the recording):
 *
 *   bun packages/tui/scripts/cli-card-recording.ts
 *
 * The turn is scripted: no model runs. Each frame is [ms from the start, { row: segments }] with
 * only the rows that changed, and a segment is [text, color, background, bold].
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'

import type { Color } from '../src/renderer/types'

const WIDTH = 66
// The card shows 13 rows. The last row of the TUI (model and token count) is left out
const HEIGHT = 14
const SHOWN_ROWS = HEIGHT - 1
const SAMPLE_MS = 40
const root = path.resolve(import.meta.dir, '../../..')
const outFile = path.join(root, 'apps/web/src/features/navigation/lib/cli-card-recording.json')

// An empty home folder, set before the TUI loads: the recording must not read or change the
// settings and prompt history of the person who runs it
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'december-cli-card-'))
process.env.HOME = path.join(temp, 'home')
process.env.USERPROFILE = process.env.HOME
const project = path.join(temp, 'project')
fs.mkdirSync(process.env.HOME)

// The edited file on disk, so the diff shows real line numbers
fs.mkdirSync(path.join(project, 'src/auth'), { recursive: true })
fs.writeFileSync(
    path.join(project, 'src/auth/auth.routes.ts'),
    [
        "import { Router } from 'express'",
        "import { login, logout, refresh } from './auth.controller'",
        "import { loginLimit } from '../middleware/rate-limit'",
        '',
        'const router = Router()',
        '',
        ...Array.from({ length: 10 }, (_, i) => `// ${i}`),
        "router.post('/refresh', refresh)",
        "router.post('/login', loginLimit, login)",
    ].join('\n')
)
process.chdir(project)

const { DifferentialApp } = await import('../src/renderer/app')
const { TerminalController } = await import('../src/renderer/terminal')

const app = new DifferentialApp({
    terminal: new TerminalController({
        stdin: new PassThrough() as any,
        stdout: new PassThrough().resume() as any,
        handleSignals: false,
    }),
    width: WIDTH,
    height: HEIGHT,
    onSubmit: () => {},
    scheduleFrame: (callback: () => void) => setImmediate(callback),
})
app.start()
Object.assign(app.state, {
    cliVersion: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    userEmail: 'team@trydecember.com',
    activeModel: 'claude-sonnet-5-5',
    modelLabel: 'Claude Sonnet 5.5',
    // An API key, not a plan: the same as the landing page picture
    authMethod: 'byok',
    selectedProvider: 'anthropic',
    isAuthenticated: true,
    cwd: '~/code/december',
    branch: 'main',
    contextTokens: 24_300,
    messages: [{ role: 'header' }],
})
const internals = app as any
internals.paint()

const css = (color?: Color): string | null => {
    if (color === undefined) return null
    if (typeof color === 'string') return color
    if (typeof color === 'object') return `rgb(${color.r},${color.g},${color.b})`
    throw new Error(`no css for color ${color}`)
}

type Segment = [string, string | null, string | null, 1 | null]

const readRows = (): string[] => {
    const buffer = internals.screen.frontBuffer
    return Array.from({ length: SHOWN_ROWS }, (_, y) => {
        const segments: Segment[] = []
        for (let x = 0; x < buffer.width; x++) {
            const cell = buffer.get(x, y)
            if (!cell || cell.width === 0) continue
            const fg = css(cell.fg)
            const bg = css(cell.bg)
            const bold = cell.bold ? 1 : null
            const last = segments[segments.length - 1]
            if (last && last[1] === fg && last[2] === bg && last[3] === bold) last[0] += cell.char
            else segments.push([cell.char, fg, bg, bold])
        }
        return JSON.stringify(segments)
    })
}

const startedAt = Date.now()
const frames: [number, Record<string, Segment[]>][] = []
let previous: string[] = []
const sample = () => {
    const rows = readRows()
    const changed: Record<string, Segment[]> = {}
    rows.forEach((row, y) => {
        if (row !== previous[y]) changed[y] = JSON.parse(row)
    })
    previous = rows
    if (Object.keys(changed).length) frames.push([Date.now() - startedAt, changed])
}
sample()
const sampler = setInterval(sample, SAMPLE_MS)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const runTool = async (
    call: { id: string; name: string; input: Record<string, unknown>; command?: string },
    ms: number,
    result: { output: string; durationMs?: number }
) => {
    app.appendToolCall(call as any)
    await wait(ms)
    app.updateToolResult(call.id, result as any)
    await wait(350)
}

await wait(500)
const prompt = 'add rate limiting to the login route'
for (let i = 1; i <= prompt.length; i++) {
    app.setInput(prompt.slice(0, i))
    await wait(32)
}
await wait(350)
app.submitPrompt()
await wait(1000)
await runTool(
    {
        id: 't1',
        name: 'write_file',
        input: {
            path: 'src/middleware/rate-limit.ts',
            content: Array.from({ length: 38 }, (_, i) => `// line ${i + 1}`).join('\n'),
        },
    },
    500,
    { output: 'ok' }
)
await runTool(
    {
        id: 't2',
        name: 'edit_file',
        input: {
            path: 'src/auth/auth.routes.ts',
            edits: [
                {
                    targetContent: "import { login, logout, refresh } from './auth.controller'",
                    replacementContent:
                        "import { login, logout, refresh } from './auth.controller'\nimport { loginLimit } from '../middleware/rate-limit'",
                },
                {
                    targetContent: "router.post('/login', login)",
                    replacementContent: "router.post('/login', loginLimit, login)",
                },
            ],
        },
    },
    500,
    { output: 'Edited src/auth/auth.routes.ts (line 18)' }
)
await wait(900)
const command = 'bun test test/auth'
await runTool({ id: 't3', name: 'bash', input: { command }, command }, 1300, {
    output: '42 pass\n0 fail',
    durationMs: 2400,
})
const reply = 'Login now allows 5 tries per minute for each IP. All 42 auth tests pass.'
for (let i = 0; i < reply.length; i += 3) {
    app.appendStreamDelta(reply.slice(i, i + 3))
    await wait(28)
}
await wait(300)
internals.streamStartTime = Date.now() - 48_000
app.finishStream()
await wait(1500)
clearInterval(sampler)
sample()

app.stop()
process.chdir(root)
console.log(
    `home folder after the recording: ${fs.readdirSync(process.env.HOME).join(', ') || 'empty'}`
)
fs.rmSync(temp, { recursive: true, force: true })
// one frame on each line
fs.writeFileSync(outFile, `[\n${frames.map((frame) => JSON.stringify(frame)).join(',\n')}\n]\n`)
console.log(`wrote ${frames.length} frames to ${path.relative(root, outFile)}`)
process.exit(0)
