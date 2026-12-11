/**
 * Renders one real TUI frame for the landing page terminal card and saves its rows as data
 * (apps/docs/src/lib/terminal-frame.json). TerminalWindowMock.astro draws those rows, so the
 * card always looks like the current TUI. Run it again after a change to the chat view:
 *
 *   bun packages/tui/scripts/landing-terminal-frame.ts
 *
 * The frame is a live turn: two steps, the open diff of the newest edit and the activity line.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'

import { DifferentialApp } from '../src/renderer/app'
import { TerminalController } from '../src/renderer/terminal'

import type { Color } from '../src/renderer/types'

const WIDTH = 100
const HEIGHT = 23
const root = path.resolve(import.meta.dir, '../../..')
const outFile = path.join(root, 'apps/docs/src/lib/terminal-frame.json')

// A fixed clock on the full ✱ frame of the breathing star (frame 3 of 8, 130 ms each)
const realNow = Date.now()
const now = realNow - (realNow % 1040) + 3 * 130 + 20
Date.now = () => now

// The edited file on disk, so the diff shows real line numbers
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'december-landing-'))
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

const app = new DifferentialApp({
    terminal: new TerminalController({
        stdin: new PassThrough() as any,
        stdout: new PassThrough() as any,
        handleSignals: false,
    }),
    width: WIDTH,
    height: HEIGHT,
    scheduleFrame: null,
})
app.start()

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const newFile = Array.from({ length: 38 }, (_, i) => `// line ${i + 1}`).join('\n')
Object.assign(app.state, {
    cliVersion: version,
    userEmail: 'team@trydecember.com',
    activeModel: 'claude-sonnet-5-5',
    modelLabel: 'Claude Sonnet 5.5',
    // An API key, not a plan: the landing page leads with your own keys
    authMethod: 'byok',
    selectedProvider: 'anthropic',
    isAuthenticated: true,
    cwd: '~/code/december',
    branch: 'main',
    contextTokens: 24_300,
    isStreaming: true,
    spinnerFrame: 3,
    messages: [
        { role: 'header' },
        {
            role: 'user',
            content: 'add rate limiting to the login route, 5 tries per minute for each IP',
        },
        {
            role: 'tool',
            toolCall: {
                id: 't1',
                name: 'write_file',
                status: 'success',
                input: { path: 'src/middleware/rate-limit.ts', content: newFile },
            },
        },
        {
            role: 'tool',
            toolCall: {
                id: 't2',
                name: 'edit_file',
                status: 'success',
                output: 'Edited src/auth/auth.routes.ts (line 18)',
                input: {
                    path: 'src/auth/auth.routes.ts',
                    edits: [
                        {
                            targetContent:
                                "import { login, logout, refresh } from './auth.controller'",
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
        },
        {
            role: 'thinking',
            content: '**Running the auth tests**',
            isStreaming: true,
        },
    ],
})
const internals = app as any
internals.hasReceivedToken = true
internals.streamStartTime = now - 48_000
internals.lastTurnStartedAt = now - 48_000
internals.firstTokenAt = now - 46_000
internals.lastStreamActivityAt = now
internals.paint()

const css = (color?: Color): string | undefined => {
    if (color === undefined) return undefined
    if (typeof color === 'string') return color
    if (typeof color === 'object') return `rgb(${color.r},${color.g},${color.b})`
    throw new Error(`no css for color ${color}`)
}

// rows of [text, fg, bg, bold] segments; trailing plain spaces are dropped
type Segment = [string, string | null, string | null, 1 | null]
const buffer = internals.screen.frontBuffer
const rows: Segment[][] = []
for (let y = 0; y < buffer.height; y++) {
    const segments: Segment[] = []
    for (let x = 0; x < buffer.width; x++) {
        const cell = buffer.get(x, y)
        if (!cell || cell.width === 0) continue
        const fg = css(cell.fg) ?? null
        const bg = css(cell.bg) ?? null
        const bold = cell.bold ? 1 : null
        const last = segments[segments.length - 1]
        if (last && last[1] === fg && last[2] === bg && last[3] === bold) last[0] += cell.char
        else segments.push([cell.char, fg, bg, bold])
    }
    while (segments.length && !segments.at(-1)![2] && !segments.at(-1)![0].trim()) segments.pop()
    const tail = segments.at(-1)
    if (tail && !tail[2]) tail[0] = tail[0].trimEnd()
    rows.push(segments)
}
while (rows.length && rows.at(-1)!.length === 0) rows.pop()

app.stop()
fs.rmSync(project, { recursive: true, force: true })
fs.writeFileSync(outFile, `${JSON.stringify(rows)}\n`)
console.log(`wrote ${rows.length} rows to ${path.relative(root, outFile)}`)
process.exit(0)
