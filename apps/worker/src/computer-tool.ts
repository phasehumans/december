/**
 * The computer tool of a cloud run (CU4-B): the agent sees the sandbox's screen (Xvnc :0,
 * the Xfce desktop of the december-dev template) and uses it with the mouse and the
 * keyboard through xdotool. The screen takes any size (SZ1-C, the Computer tab's shape):
 * the real size is read from the screen before each action, the screenshots the agent gets
 * are scaled down to fit inside 1280x800, and the points it gives (in the screenshot's
 * pixels) are scaled back up to screen pixels, like Anthropic's reference computer use tool. It is offered only to models that read images, and the
 * agent prompt says to use browser_action for web pages first. One call is one sandbox
 * command (computer-script.ts), with one action or a batch of them. The tool runs in the worker,
 * never in the sandbox, and the CLI does not have it. The screen is the agent's alone: the
 * user only watches it (TK1-B).
 */
import { randomUUID } from 'node:crypto'

import {
    ARTIFACT_MAX_BYTES,
    ARTIFACT_MAX_MB,
    ARTIFACT_MAX_RECORDINGS,
    DEFAULT_SCREEN_SIZE,
    agentScreenSize,
    parseScreenSizeLine,
    screenKeys,
    toRealScreenPoint,
} from '@december/shared'

import {
    artifactSharedEvent,
    prismaArtifactStore,
    saveScreenshotArtifact,
    storeArtifact,
} from './artifacts'
import { recordBrowserStep } from './browser-steps'
import { SHOT_PATH, buildComputerScript, parseComputerScript } from './computer-script'
import { readComputerSpeed } from './computer-speed'
import { maskSecretValues, secretRefName } from './sandbox-secrets'
import { readScreenNow } from './screen-sleep'
import { shellQuote } from './shell-quote'
import { createStepQueue } from './step-queue'

import type { ArtifactStore } from './artifacts'
import type { ScriptResult, StepCheck } from './computer-script'
import type { ComputerSpeed } from './computer-speed'
import type { ScreenDimensions, ScreenSizeSource, Tool, ToolOutput } from '@december/shared'

export const COMPUTER_TOOL_NAME = 'computer'

/** the one line of the cloud run prompt about the tool */
export const COMPUTER_PROMPT_LINE =
    "Use browser_action for web pages first, also to test in the browser: it drives the Chrome on the screen, so the user sees the test. Do not test with a headless browser or a Playwright script of your own. When a test must run off the screen (such as the project's own e2e suite), say so in the chat. Use computer for anything else on the screen (file pickers, dialogs, desktop apps). Send steps that do not need a new look at the screen in one computer call with actions (click a field, type, press Return), with a check where a step can go wrong. Send one action when you must look first. Record the screen (computer start_recording, then stop_recording) only when you test an app on the screen or the user asks for a recording. The user only watches the screen and cannot type on it. For a sign-in code or password, ask with ask_question and wait."

/**
 * AP2 + AP3 + AP5: the agent installs an app when a task needs it. `user` has sudo with no
 * password; the image has no apt lists, so `apt-get update` comes first. Playwright's
 * browsers live in /opt/ms-playwright (root's cache points there), so the install needs sudo
 */
export const SANDBOX_APPS_PROMPT_LINE =
    'You can install apps with sudo: run `sudo apt-get update` first, then `sudo apt-get install -y <package>` (for example libreoffice, to look at a .docx, .xlsx or .pptx you made), or `sudo playwright install --with-deps firefox` to test in Firefox. New apps show in the dock.'

/**
 * SG1-B + SG2-A: the repo's test login from the Secrets page. A value is typed as its
 * "$NAME" (browser_action and computer fill it in from the sandbox), so it never shows
 */
export const TEST_LOGIN_PROMPT_LINE =
    'To test a sign-in, prefer the repo\'s seed user; else, if TEST_LOGIN_EMAIL is set, sign in with TEST_LOGIN_EMAIL / TEST_LOGIN_PASSWORD, and make a 2FA code with `oathtool --totp -b "$TEST_LOGIN_TOTP"`. Never print these values; type them with browser_action or computer by giving the text "$TEST_LOGIN_EMAIL" or "$TEST_LOGIN_PASSWORD" (any secret works this way: the sandbox types its value).'

export const SCREEN_WIDTH = 1024
export const SCREEN_HEIGHT = 768

const COMMAND_TIMEOUT_SECONDS = 30
const TYPE_MAX_LENGTH = 2000
const KEYS_MAX_COUNT = 16
const LABEL_TEXT_MAX = 30
const CHECK_TITLE_MAX = 200
export const BATCH_MIN = 2
export const BATCH_MAX = 8
/** the screen is read again when it has another size than the one saved, this many times */
const MAX_SIZE_TRIES = 3
// the most time the screen gets to settle before the picture (a menu opens, a page paints,
// an app starts); a still screen does not wait for it
const SETTLE_MS = 400
const OPEN_APP_SETTLE_MS = 1500

export const COMPUTER_APPS = {
    chromium: 'Chrome',
    files: 'Files',
    terminal: 'Terminal',
    'text-editor': 'Text Editor',
    'image-viewer': 'Image Viewer',
    'pdf-viewer': 'PDF Viewer',
} as const

type ComputerApp = keyof typeof COMPUTER_APPS

export const COMPUTER_ACTIONS = [
    'screenshot',
    'left_click',
    'double_click',
    'right_click',
    'move',
    'drag',
    'type',
    'key',
    'scroll',
    'wait',
    'open_app',
    'start_recording',
    'stop_recording',
] as const

type ComputerAction = (typeof COMPUTER_ACTIONS)[number]

const SCROLL_BUTTONS = { up: 4, down: 5, left: 6, right: 7 } as const
type ScrollDirection = keyof typeof SCROLL_BUTTONS

/** one action of the tool, alone or in a batch */
export type ComputerActionInput = {
    action?: string
    x?: number
    y?: number
    to_x?: number
    to_y?: number
    text?: string
    keys?: string
    direction?: string
    amount?: number
    seconds?: number
    app?: string
    target?: string
    title?: string
    /** S2-A: for screenshot, keep the picture in the Artifacts tab */
    keep?: boolean
}

export type BatchActionInput = ComputerActionInput & {
    /** what must hold before the next action runs */
    check?: { title_contains?: string; screen?: string }
}

export type ComputerInput = ComputerActionInput & {
    /** 2 to 8 actions in place of the single one, with one screenshot at the end */
    actions?: BatchActionInput[]
}

/** the part of an ioredis client the tool needs (the step list needs its own part) */
export type ComputerRedis = Parameters<typeof recordBrowserStep>[0]['redis'] & {
    get?: (key: string) => Promise<string | null>
    set?: (...args: any[]) => Promise<unknown>
}

export type ComputerToolDeps = {
    sessionId: string
    /** runs a shell command in the sandbox */
    exec: (command: string) => Promise<{ exitCode: number; output: string }>
    /** the bytes of a file of the sandbox */
    readBytes: (path: string) => Promise<Uint8Array>
    /** starts the screen (and the desktop) when it is off; returns once it is live */
    ensureScreen: () => Promise<unknown>
    /** tells the web: `ComputerStep` events */
    publish: (event: Record<string, unknown>) => Promise<void>
    redis?: ComputerRedis | null
    sleep?: (ms: number) => Promise<void>
    /**
     * the id of the sandbox the run uses now: a live screen state of another (older)
     * sandbox is not this screen, so the screen starts (Q6)
     */
    sandboxId?: () => string | null | undefined
    /** where recordings are kept; tests pass their own */
    artifactStore?: ArtifactStore
    /** a new recording id; tests pass their own */
    newRecordingId?: () => string
    now?: () => Date
    /** a recording runs now (started, or one already running): the run's end keeps it */
    onRecordingStart?: () => void
    /** the secrets of the run (name: value): a typed value shows as $NAME in the steps */
    secretEnvs?: Record<string, string>
    /** the switches that are tried against measured runs; not given: the worker's environment */
    speed?: Partial<ComputerSpeed>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const clamp = (value: number, max: number) => Math.min(max - 1, Math.max(0, Math.round(value)))

const isNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)

const START_SIZE: ScreenDimensions = { width: SCREEN_WIDTH, height: SCREEN_HEIGHT }

/** the real screen and the size of the screenshots the agent gets (its coordinates) */
export type ScreenMap = { real: ScreenDimensions; shown: ScreenDimensions }

const START_MAP: ScreenMap = { real: START_SIZE, shown: START_SIZE }

/** the map for a real screen size: shown = scaled down to fit inside 1280x800 */
export const screenMapFor = (real: ScreenDimensions): ScreenMap => ({
    real,
    shown: agentScreenSize(real),
})

/**
 * a point in the agent's screenshot (1024x768, or the size a result gave); a number outside
 * it moves to the nearest edge
 */
export const screenPoint = (
    x: unknown,
    y: unknown,
    size: ScreenDimensions = START_SIZE
): { x: number; y: number } | null =>
    isNumber(x) && isNumber(y) ? { x: clamp(x, size.width), y: clamp(y, size.height) } : null

const clip = (text: string, max: number) =>
    text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** one key or chord in xdotool key syntax: ctrl+l, Return, shift+Tab, F5 */
const KEY_PATTERN = /^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/

const display = (command: string) => `DISPLAY=:0 timeout ${COMMAND_TIMEOUT_SECONDS} ${command}`

/**
 * No --sync: with the pointer already on the point it waits 15 s for a move that never comes
 * (a second click or scroll at one place). The screen handles the move before the click
 */
const moveTo = (point: { x: number; y: number }) => `mousemove ${point.x} ${point.y}`

type PlannedStep = {
    /** the xdotool or december-open command; none for screenshot and wait */
    command?: string
    /** the agent's own words: points in its screenshot's pixels */
    label: string
    settleMs: number
    /** where the pointer ends, in real screen pixels (the Computer tab draws it) */
    pointer?: { x: number; y: number }
    /** the action points at the screen: a size change since the last screenshot stops it */
    pointed?: boolean
    waitMs?: number
}

const needPoint = (name: string, size: ScreenDimensions) =>
    `Error: give "x" and "y" (screen pixels, 0-${size.width - 1} and 0-${size.height - 1}) for ${name}.`

/**
 * The command and the label of one action, or an error sentence. The agent's points are in
 * `screen.shown` pixels; the commands use `screen.real` pixels.
 */
export const planComputerStep = (
    input: ComputerActionInput,
    screen: ScreenMap = START_MAP,
    secretEnvs?: Record<string, string>
): PlannedStep | { error: string } => {
    const action = input.action as ComputerAction
    const { real, shown } = screen
    const size = shown
    const toReal = (at: { x: number; y: number }) => toRealScreenPoint(at, real, shown)
    const point = screenPoint(input.x, input.y, size)
    const realPoint = point ? toReal(point) : null
    switch (action) {
        case 'screenshot':
            return { label: 'Took a screenshot', settleMs: 0 }
        case 'left_click':
        case 'double_click':
        case 'right_click': {
            if (!point) return { error: needPoint(action, size) }
            const click =
                action === 'double_click'
                    ? 'click --repeat 2 --delay 120 1'
                    : action === 'right_click'
                      ? 'click 3'
                      : 'click 1'
            const verb =
                action === 'double_click'
                    ? 'Double-clicked'
                    : action === 'right_click'
                      ? 'Right-clicked'
                      : 'Clicked'
            return {
                command: display(`xdotool ${moveTo(realPoint!)} ${click}`),
                label: `${verb} at ${point.x}, ${point.y}`,
                settleMs: SETTLE_MS,
                pointer: realPoint!,
                pointed: true,
            }
        }
        case 'move': {
            if (!point) return { error: needPoint(action, size) }
            return {
                command: display(`xdotool ${moveTo(realPoint!)}`),
                label: `Moved to ${point.x}, ${point.y}`,
                settleMs: SETTLE_MS,
                pointer: realPoint!,
                pointed: true,
            }
        }
        case 'drag': {
            const to = screenPoint(input.to_x, input.to_y, size)
            if (!point || !to) {
                return {
                    error: 'Error: give "x", "y" (the start) and "to_x", "to_y" (the end) for drag.',
                }
            }
            const realTo = toReal(to)
            return {
                command: display(
                    `xdotool ${moveTo(realPoint!)} mousedown 1 sleep 0.1 ${moveTo(realTo)} sleep 0.1 mouseup 1`
                ),
                label: `Dragged from ${point.x}, ${point.y} to ${to.x}, ${to.y}`,
                settleMs: SETTLE_MS,
                pointer: realTo,
                pointed: true,
            }
        }
        case 'type': {
            const text = typeof input.text === 'string' ? input.text : ''
            if (!text) return { error: 'Error: give the text to type in "text".' }
            if (text.length > TYPE_MAX_LENGTH) {
                return {
                    error: `Error: the text is longer than ${TYPE_MAX_LENGTH} characters. Type it in parts.`,
                }
            }
            // SG1-B: "$NAME" types the secret from the sandbox's environment, so its value
            // is never in the step, the chat or a log. a name that is not set is an error
            const secretName = secretRefName(text)
            if (secretName) {
                const ref = `"$${secretName}"`
                return {
                    command: `{ test -n ${ref} || { echo '$${secretName} is not set in this sandbox.'; exit 1; }; } && ${display(`xdotool type --delay 12 -- ${ref}`)}`,
                    label: `Typed $${secretName}`,
                    settleMs: SETTLE_MS,
                }
            }
            // a secret's value typed as it is still shows as its $NAME
            const shownText = maskSecretValues(text, secretEnvs).replace(/\s+/g, ' ')
            return {
                command: display(`xdotool type --delay 12 -- ${shellQuote(text)}`),
                label: `Typed '${clip(shownText, LABEL_TEXT_MAX)}'`,
                settleMs: SETTLE_MS,
            }
        }
        case 'key': {
            const keys = (typeof input.keys === 'string' ? input.keys : '')
                .trim()
                .split(/\s+/)
                .filter(Boolean)
            if (keys.length === 0) {
                return { error: 'Error: give the keys in "keys", e.g. "ctrl+l" or "Return".' }
            }
            if (keys.length > KEYS_MAX_COUNT) {
                return { error: `Error: give at most ${KEYS_MAX_COUNT} keys in one step.` }
            }
            const bad = keys.find((key) => !KEY_PATTERN.test(key))
            if (bad) {
                return {
                    error: `Error: "${clip(bad, 40)}" is not a key. Use xdotool key names, e.g. ctrl+l, Return, shift+Tab, F5.`,
                }
            }
            return {
                command: display(
                    `xdotool key --clearmodifiers -- ${keys.map((key) => shellQuote(key)).join(' ')}`
                ),
                label: `Pressed ${clip(keys.join(' '), LABEL_TEXT_MAX)}`,
                settleMs: SETTLE_MS,
            }
        }
        case 'scroll': {
            const direction = (input.direction || 'down') as ScrollDirection
            if (!(direction in SCROLL_BUTTONS)) {
                return { error: 'Error: "direction" is up, down, left or right.' }
            }
            const amount = isNumber(input.amount)
                ? Math.min(10, Math.max(1, Math.round(input.amount)))
                : 3
            const move = realPoint ? `${moveTo(realPoint)} ` : ''
            return {
                command: display(
                    `xdotool ${move}click --repeat ${amount} --delay 60 ${SCROLL_BUTTONS[direction]}`
                ),
                label: `Scrolled ${direction} ${amount}`,
                settleMs: SETTLE_MS,
                ...(realPoint ? { pointer: realPoint, pointed: true } : {}),
            }
        }
        case 'wait': {
            const seconds = isNumber(input.seconds)
                ? Math.min(10, Math.max(1, Math.round(input.seconds)))
                : 2
            return { label: `Waited ${seconds} s`, settleMs: 0, waitMs: seconds * 1000 }
        }
        case 'open_app': {
            const app = input.app as ComputerApp
            if (!app || !(app in COMPUTER_APPS)) {
                return {
                    error: `Error: "app" is one of ${Object.keys(COMPUTER_APPS).join(', ')}.`,
                }
            }
            const target = typeof input.target === 'string' ? input.target.trim() : ''
            if (/[\p{Cc}]/u.test(target)) {
                return { error: 'Error: the target has control characters.' }
            }
            const args = [app, ...(target ? [target] : [])].map((arg) => shellQuote(arg))
            return {
                command: display(`december-open ${args.join(' ')}`),
                label: `Opened ${COMPUTER_APPS[app]}`,
                settleMs: OPEN_APP_SETTLE_MS,
            }
        }
        case 'start_recording':
            return { label: 'Started a screen recording', settleMs: 0 }
        case 'stop_recording':
            return { label: 'Stopped the screen recording', settleMs: 0 }
        default:
            return { error: `Error: "action" is one of ${COMPUTER_ACTIONS.join(', ')}.` }
    }
}

type BatchStep = PlannedStep & { action: ComputerAction; check?: StepCheck }

/** the check of a batch action, or an error sentence */
const planCheck = (raw: unknown): { check?: StepCheck } | { error: string } => {
    if (raw === undefined || raw === null) return {}
    const { title_contains: title, screen } = raw as { title_contains?: unknown; screen?: unknown }
    const titleContains = typeof title === 'string' ? title.trim() : ''
    if (titleContains.length > CHECK_TITLE_MAX || /[\p{Cc}]/u.test(titleContains)) {
        return {
            error: `Error: "title_contains" is one line of at most ${CHECK_TITLE_MAX} characters.`,
        }
    }
    const isScreen = screen === 'changed' || screen === 'unchanged'
    if ((screen && !isScreen) || (!titleContains && !isScreen)) {
        return {
            error: 'Error: a "check" has "title_contains", or "screen": changed or unchanged.',
        }
    }
    return {
        check: {
            ...(titleContains ? { titleContains } : {}),
            ...(isScreen ? { screen } : {}),
        },
    }
}

/** the steps of a batch, or the first error sentence: nothing runs when one item is bad */
export const planComputerBatch = (
    actions: unknown,
    screen: ScreenMap = START_MAP,
    secretEnvs?: Record<string, string>
): BatchStep[] | { error: string } => {
    if (!Array.isArray(actions) || actions.length < BATCH_MIN || actions.length > BATCH_MAX) {
        return {
            error: `Error: "actions" has ${BATCH_MIN} to ${BATCH_MAX} items. Use "action" for one.`,
        }
    }
    const steps: BatchStep[] = []
    for (const [index, raw] of actions.entries()) {
        const input = (raw ?? {}) as BatchActionInput
        const inItem = (error: string) => ({
            error: error.replace(/^Error: /, `Error: action ${index + 1}: `),
        })
        if (input.action === 'start_recording' || input.action === 'stop_recording') {
            return inItem(`Error: ${input.action} is not for "actions". Call it alone.`)
        }
        if (input.action === 'screenshot' && index < actions.length - 1) {
            return inItem('Error: "actions" gives one screenshot, at the end. Leave this one out.')
        }
        const plan = planComputerStep(input, screen, secretEnvs)
        if ('error' in plan) return inItem(plan.error)
        const check = planCheck(input.check)
        if ('error' in check) return inItem(check.error)
        steps.push({
            ...plan,
            action: input.action as ComputerAction,
            // the sandbox waits in a batch: the whole batch is one command
            ...(plan.waitMs ? { command: `sleep ${plan.waitMs / 1000}` } : {}),
            ...check,
        })
    }
    return steps
}

const COMPUTER_SCHEMA = {
    type: 'object',
    properties: {
        action: {
            type: 'string',
            enum: [...COMPUTER_ACTIONS],
            description:
                'screenshot; left_click, double_click, right_click, move at x,y; drag from x,y to to_x,to_y; type text; key (xdotool keys, e.g. "ctrl+l", "Return"); scroll (direction, amount 1-10, at x,y if given); wait (seconds 1-10); open_app (app, and a url or path in target); start_recording and stop_recording (title) record the screen as a video.',
        },
        x: {
            type: 'number',
            description: 'x in the screenshot, in pixels: 0-1023, or as the size a result gives.',
        },
        y: {
            type: 'number',
            description: 'y in the screenshot, in pixels: 0-767, or as the size a result gives.',
        },
        to_x: { type: 'number', description: 'End x of a drag.' },
        to_y: { type: 'number', description: 'End y of a drag.' },
        text: { type: 'string', description: 'The text to type.' },
        keys: {
            type: 'string',
            description: 'Keys in xdotool syntax, separated by spaces: "ctrl+l", "Return".',
        },
        direction: { type: 'string', enum: Object.keys(SCROLL_BUTTONS) },
        amount: { type: 'number', description: 'Scroll steps, 1-10. Default 3.' },
        seconds: { type: 'number', description: 'Seconds to wait, 1-10. Default 2.' },
        app: { type: 'string', enum: Object.keys(COMPUTER_APPS) },
        target: {
            type: 'string',
            description: 'For open_app: the url (chromium) or the path to open.',
        },
        title: {
            type: 'string',
            description: 'For stop_recording or a kept screenshot: a short title of what it shows.',
        },
        keep: {
            type: 'boolean',
            description:
                'For screenshot: true keeps it in the Artifacts tab for the user. Use it only when the user should see the screen.',
        },
        actions: {
            type: 'array',
            minItems: BATCH_MIN,
            maxItems: BATCH_MAX,
            description:
                'In place of action: 2 to 8 actions that run in order, with one screenshot at the end. Each item has the fields above. All x and y are of your last screenshot.',
            items: {
                type: 'object',
                properties: {
                    action: {
                        type: 'string',
                        enum: COMPUTER_ACTIONS.filter((action) => !action.endsWith('_recording')),
                    },
                    x: { type: 'number' },
                    y: { type: 'number' },
                    to_x: { type: 'number' },
                    to_y: { type: 'number' },
                    text: { type: 'string' },
                    keys: { type: 'string' },
                    direction: { type: 'string', enum: Object.keys(SCROLL_BUTTONS) },
                    amount: { type: 'number' },
                    seconds: { type: 'number' },
                    app: { type: 'string', enum: Object.keys(COMPUTER_APPS) },
                    target: { type: 'string' },
                    title: { type: 'string' },
                    keep: { type: 'boolean' },
                    check: {
                        type: 'object',
                        description:
                            'What must be true after this action. If it is not, the actions after it do not run.',
                        properties: {
                            title_contains: {
                                type: 'string',
                                description: 'The title of the active window has this text.',
                            },
                            screen: { type: 'string', enum: ['changed', 'unchanged'] },
                        },
                    },
                },
                required: ['action'],
            },
        },
    },
}

const { actions: _actions, ...SINGLE_PROPERTIES } = COMPUTER_SCHEMA.properties
/** the input with no `actions`, for a tool that takes one action a call */
const SINGLE_ACTION_SCHEMA = { type: 'object', properties: SINGLE_PROPERTIES }

const tail = (output: string) => clip(output.trim().split('\n').slice(-3).join(' '), 300)

/**
 * The size the screen itself gave (never only Redis): xdotool's display size, then the line
 * of the size file `december-screen` writes (who set it). The source is the file's when the
 * file agrees with the size.
 */
export const parseSizeReading = (
    output: string
): { size: ScreenDimensions; source: ScreenSizeSource } | null => {
    const lines = output.split('\n').map((line) => line.trim())
    const match = lines.map((line) => /^(\d{2,5}) (\d{2,5})$/.exec(line)).find(Boolean)
    if (!match) return null
    const size = { width: Number(match[1]), height: Number(match[2]) }
    const saved = lines.map((line) => parseScreenSizeLine(line)).find(Boolean)
    const agrees = saved && saved.width === size.width && saved.height === size.height
    // a size this script did not set (xrandr by hand) counts as the user's
    return { size, source: agrees ? saved.source : 'user' }
}

/**
 * Screen recordings (DV3-B): ffmpeg grabs the X screen at 10 fps into an MP4 (H.264) in
 * ~/.december/recordings, at most 10 minutes, with a bit rate that keeps 10 minutes inside
 * the artifact size cap. stop_recording ends it and keeps it as a RECORDING artifact.
 */
export const RECORDINGS_DIR = '/home/user/.december/recordings'
export const RECORDING_MAX_SECONDS = 600
const RECORDING_FPS = 10
const RECORDING_MARKER = 'DECEMBER_RECORDING:'
const RECORDING_TITLE_MAX = 200

/** bits a second so that the most minutes fit in 90% of the artifact cap */
export const recordingBitRate = (maxBytes: number = ARTIFACT_MAX_BYTES): number =>
    Math.min(2_000_000, Math.max(64_000, Math.floor((maxBytes * 8 * 0.9) / RECORDING_MAX_SECONDS)))

/** the recording id is ours (a uuid); anything else is refused before it reaches a shell */
const RECORDING_ID = /^[a-f0-9-]{8,64}$/

/** starts ffmpeg in the background unless a recording runs; prints one marker line */
export const startRecordingCommand = (id: string): string => {
    if (!RECORDING_ID.test(id)) throw new Error('bad recording id')
    const rate = Math.round(recordingBitRate() / 1000)
    const ffmpeg = [
        'ffmpeg -nostdin -loglevel error -y',
        `-f x11grab -framerate ${RECORDING_FPS} -draw_mouse 1 -i :0`,
        `-t ${RECORDING_MAX_SECONDS}`,
        `-c:v libx264 -preset veryfast -crf 30 -maxrate ${rate}k -bufsize ${rate * 2}k`,
        '-pix_fmt yuv420p -movflags +faststart',
        `"$DIR/${id}.mp4"`,
    ].join(' ')
    return [
        `DIR=${RECORDINGS_DIR}`,
        'mkdir -p "$DIR" && chmod 700 "$DIR"',
        'PIDF="$DIR/current"',
        `if [ -f "$PIDF" ] && kill -0 "$(cut -d' ' -f1 "$PIDF")" 2>/dev/null; then echo '${RECORDING_MARKER}busy'; exit 0; fi`,
        `if ! command -v ffmpeg >/dev/null 2>&1; then echo '${RECORDING_MARKER}noffmpeg'; exit 0; fi`,
        `DISPLAY=:0 setsid nohup ${ffmpeg} >"$DIR/${id}.log" 2>&1 < /dev/null &`,
        `echo "$! ${id} $(date +%s)" > "$PIDF"`,
        'sleep 1',
        `if kill -0 "$(cut -d' ' -f1 "$PIDF")" 2>/dev/null; then echo '${RECORDING_MARKER}started'; exit 0; fi`,
        'rm -f "$PIDF"',
        `echo "${RECORDING_MARKER}failed $(tail -n 2 "$DIR/${id}.log" 2>/dev/null | tr '\n' ' ')"`,
        `rm -f "$DIR/${id}.mp4" "$DIR/${id}.log"`,
        'exit 0',
    ].join('\n')
}

/**
 * Ends the running recording (ffmpeg finishes the file on SIGTERM) and prints its id, size
 * and seconds. A recording that ended at 10 minutes is still there to keep.
 */
export const STOP_RECORDING_COMMAND = [
    `DIR=${RECORDINGS_DIR}`,
    'PIDF="$DIR/current"',
    `if [ ! -f "$PIDF" ]; then echo '${RECORDING_MARKER}none'; exit 0; fi`,
    'read -r PID ID START < "$PIDF"',
    'rm -f "$PIDF"',
    `case "$ID" in *[!a-f0-9-]*|'') echo '${RECORDING_MARKER}none'; exit 0;; esac`,
    'if kill -0 "$PID" 2>/dev/null; then',
    '  kill -TERM "$PID" 2>/dev/null',
    '  for i in $(seq 1 75); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done',
    '  kill -0 "$PID" 2>/dev/null && kill -KILL "$PID" 2>/dev/null',
    'fi',
    'rm -f "$DIR/$ID.log"',
    `if [ ! -s "$DIR/$ID.mp4" ]; then rm -f "$DIR/$ID.mp4"; echo '${RECORDING_MARKER}empty'; exit 0; fi`,
    `echo "${RECORDING_MARKER}stopped $ID $(stat -c %s "$DIR/$ID.mp4") $(( $(date +%s) - START ))"`,
    'exit 0',
].join('\n')

const recordingMarker = (output: string): string | null => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(RECORDING_MARKER))
    return line === undefined ? null : line.slice(RECORDING_MARKER.length)
}

export type StartRecordingOutcome =
    | { kind: 'started' | 'busy' | 'noffmpeg' }
    | { kind: 'failed'; reason: string }

export const parseStartRecording = (output: string): StartRecordingOutcome => {
    const value = recordingMarker(output)
    if (value === 'started' || value === 'busy' || value === 'noffmpeg') return { kind: value }
    const reason = value?.startsWith('failed') ? value.slice('failed'.length).trim() : ''
    return { kind: 'failed', reason: clip(reason || tail(output), 200) }
}

export type StopRecordingOutcome =
    | { kind: 'none' | 'empty' | 'failed' }
    | { kind: 'stopped'; id: string; sizeBytes: number; seconds: number }

export const parseStopRecording = (output: string): StopRecordingOutcome => {
    const value = recordingMarker(output)
    if (value === 'none' || value === 'empty') return { kind: value }
    const match = value ? /^stopped ([a-f0-9-]+) (\d+) (-?\d+)$/.exec(value) : null
    if (!match) return { kind: 'failed' }
    return {
        kind: 'stopped',
        id: match[1] as string,
        sizeBytes: Number(match[2]),
        seconds: Math.max(0, Number(match[3])),
    }
}

/** `recording-20261213-140502.mp4`, the time in UTC */
export const recordingName = (at: Date): string => {
    const pad = (value: number) => String(value).padStart(2, '0')
    const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`
    const time = `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`
    return `recording-${date}-${time}.mp4`
}

const durationText = (seconds: number) =>
    seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`

export type KeepRecordingInput = Pick<
    ComputerToolDeps,
    'sessionId' | 'exec' | 'readBytes' | 'publish'
> & {
    artifactStore?: ArtifactStore
    now?: () => Date
    /** the agent's title; anything but a string keeps no title */
    title?: unknown
}

export type KeepRecordingOutcome =
    | { kind: 'none' | 'empty' | 'failed' | 'over' | 'bad_bytes' | 'error' }
    | { kind: 'saved'; seconds: number; artifactId: string }

/**
 * Stops the running recording and keeps it as a RECORDING artifact (with ArtifactShared),
 * then removes the file. The same path for the agent's stop_recording and for the stop at
 * the end of a run or before a pause. A store error is logged and comes back as `error`.
 */
export const stopAndKeepRecording = async (
    data: KeepRecordingInput
): Promise<KeepRecordingOutcome> => {
    const {
        sessionId,
        exec,
        readBytes,
        publish,
        artifactStore = prismaArtifactStore,
        now = () => new Date(),
        title: rawTitle,
    } = data
    const { output } = await exec(STOP_RECORDING_COMMAND)
    const outcome = parseStopRecording(output)
    if (outcome.kind !== 'stopped') return { kind: outcome.kind }

    const path = `${RECORDINGS_DIR}/${outcome.id}.mp4`
    try {
        if (outcome.sizeBytes > ARTIFACT_MAX_BYTES) return { kind: 'over' }
        const bytes = await readBytes(path)
        if (bytes.byteLength === 0 || bytes.byteLength > ARTIFACT_MAX_BYTES) {
            return { kind: 'bad_bytes' }
        }
        const title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
        const artifact = await storeArtifact({
            store: artifactStore,
            sessionId,
            kind: 'RECORDING',
            name: recordingName(now()),
            title: title ? title.slice(0, RECORDING_TITLE_MAX) : null,
            contentType: 'video/mp4',
            bytes,
            sourcePath: null,
        })
        await publish(artifactSharedEvent(sessionId, artifact)).catch((error: unknown) => {
            console.warn(
                '[ComputerTool] could not announce a recording:',
                (error as Error)?.message
            )
        })
        return { kind: 'saved', seconds: outcome.seconds, artifactId: artifact.id }
    } catch (error) {
        console.warn(
            `[ComputerTool] could not keep a recording of session ${sessionId}:`,
            (error as Error)?.message
        )
        return { kind: 'error' }
    } finally {
        await exec(`rm -f ${shellQuote(path)}`).catch((error: unknown) => {
            console.warn(
                '[ComputerTool] could not remove a recording file:',
                (error as Error)?.message
            )
        })
    }
}

/**
 * The size of the last screenshot the agent got in this session (any run), so the first
 * pointed action of a new run is checked too (Q7): its points come from a picture in the
 * history. Kept a week, like the conversation it belongs to.
 */
export const agentShownKey = (sessionId: string) => `screen_agent_shown:${sessionId}`
const AGENT_SHOWN_TTL_SECONDS = 7 * 24 * 60 * 60

const sameSize = (a: ScreenDimensions, b: ScreenDimensions) =>
    a.width === b.width && a.height === b.height

const sizeName = (size: ScreenDimensions) => `${size.width}x${size.height}`

export type ComputerTool = Tool<ComputerInput> & {
    /**
     * waits until the steps of the run are in the Computer tab. They are reported in the
     * background, so the run calls this before it ends
     */
    drainSteps: (maxMs?: number) => Promise<void>
}

type Shot = { base64: string; bytes: Uint8Array }

export const createComputerTool = (data: ComputerToolDeps): ComputerTool => {
    const {
        sessionId,
        exec,
        readBytes,
        ensureScreen,
        publish,
        redis,
        sleep = defaultSleep,
        sandboxId,
        artifactStore = prismaArtifactStore,
        newRecordingId = randomUUID,
        now = () => new Date(),
        onRecordingStart,
        secretEnvs,
    } = data
    const speed: ComputerSpeed = { ...readComputerSpeed(), ...data.speed }
    /**
     * the size of the last screenshot the agent got: its points are in it. Read from Redis
     * before the first pointed action of a run (an earlier run's picture, Q7)
     */
    let lastShown: ScreenDimensions | null = null
    let lastShownLoaded = false
    /** the size the screen had last, for a run with no Redis */
    let lastReal: ScreenDimensions | null = null
    const steps = createStepQueue('ComputerTool')

    const loadLastShown = async (): Promise<ScreenDimensions | null> => {
        if (lastShownLoaded) return lastShown
        lastShownLoaded = true
        if (!redis || typeof redis.get !== 'function') return lastShown
        try {
            const raw = await redis.get(agentShownKey(sessionId))
            const value = raw ? JSON.parse(raw) : null
            if (
                !lastShown &&
                value &&
                Number.isInteger(value.width) &&
                Number.isInteger(value.height)
            ) {
                lastShown = { width: value.width, height: value.height }
            }
        } catch (error) {
            console.warn(
                '[ComputerTool] could not read the last screenshot size:',
                (error as Error)?.message
            )
        }
        return lastShown
    }

    const saveLastShown = async (shown: ScreenDimensions) => {
        lastShown = shown
        lastShownLoaded = true
        if (!redis || typeof redis.set !== 'function') return
        try {
            await redis.set(
                agentShownKey(sessionId),
                JSON.stringify(shown),
                'EX',
                AGENT_SHOWN_TTL_SECONDS
            )
        } catch (error) {
            console.warn(
                '[ComputerTool] could not save the last screenshot size:',
                (error as Error)?.message
            )
        }
    }

    /**
     * A size Redis does not know (changed on the desktop, or by any other path) is saved and
     * told to the tabs (ScreenSize).
     */
    const noteScreenSize = async (
        reading: { size: ScreenDimensions; source: ScreenSizeSource },
        saved: ScreenDimensions
    ) => {
        lastReal = reading.size
        if (sameSize(reading.size, saved) || !redis || typeof redis.set !== 'function') return
        try {
            await redis.set(
                screenKeys.size(sessionId),
                JSON.stringify({ ...reading.size, source: reading.source, at: Date.now() }),
                'EX',
                24 * 60 * 60
            )
        } catch (error) {
            console.warn(
                '[ComputerTool] could not save the screen size:',
                (error as Error)?.message
            )
        }
        await publish({
            type: 'ScreenSize',
            sessionId,
            ...reading.size,
            source: reading.source,
        }).catch((error: unknown) => {
            console.warn('[ComputerTool] could not publish the size:', (error as Error)?.message)
        })
    }

    /** the step strip (browser steps list) and the pointer of the Computer tab */
    const reportStep = async (step: {
        action: string
        label: string
        pointer?: { x: number; y: number }
        shot?: Shot
        toolCallId: string | null
        real: ScreenDimensions
        /** when the action ran: the report itself may wait for the ones before it */
        at: number
    }) => {
        const { action, label, pointer, shot, toolCallId, real, at } = step
        const hasPicture = Boolean(shot)
        const saved = redis
            ? await recordBrowserStep({
                  redis,
                  sessionId,
                  step: {
                      action: `computer_${action}`,
                      label,
                      url: '',
                      title: '',
                      at,
                      toolCallId,
                      ...(pointer ? { x: pointer.x, y: pointer.y } : {}),
                      hasPicture,
                  },
                  ...(shot
                      ? {
                            screenshot: `data:image/jpeg;base64,${shot.base64}`,
                            screenshotBytes: shot.bytes,
                        }
                      : {}),
              })
            : null
        await publish({
            type: 'ComputerStep',
            // the tabs of other sessions in the same page drop it (Q1)
            sessionId,
            stepId: saved?.id ?? randomUUID().slice(0, 12),
            toolCallId,
            action,
            label,
            // x, y in real screen pixels, of a screen this size
            ...(pointer ? { x: pointer.x, y: pointer.y } : {}),
            screenWidth: real.width,
            screenHeight: real.height,
            hasPicture,
            at,
        }).catch((error: unknown) => {
            console.warn('[ComputerTool] could not publish the step:', (error as Error)?.message)
        })
    }

    /** the picture the script printed; one that is not whole is read from its file */
    const pictureOf = async (
        result: ScriptResult
    ): Promise<{ shot: Shot | undefined; error: string }> => {
        if (!result.shot) {
            const reason = result.shotError ?? result.rest
            return { shot: undefined, error: tail(reason) || 'the command ended early' }
        }
        try {
            const bytes = result.shot.bytes ?? (await readBytes(SHOT_PATH))
            return { shot: { base64: Buffer.from(bytes).toString('base64'), bytes }, error: '' }
        } catch (error) {
            return { shot: undefined, error: (error as Error)?.message || String(error) }
        }
    }

    const startRecording = async (live: boolean): Promise<string> => {
        try {
            if (!live) await ensureScreen()
        } catch (error) {
            return `Error: the screen could not start: ${(error as Error)?.message || error}`
        }
        const count = await artifactStore.countArtifacts({ sessionId, kind: 'RECORDING' })
        if (count >= ARTIFACT_MAX_RECORDINGS) {
            return `Error: this session already has ${ARTIFACT_MAX_RECORDINGS} recordings, the most it can have.`
        }
        const { output } = await exec(startRecordingCommand(newRecordingId()))
        const outcome = parseStartRecording(output)
        if (outcome.kind === 'started' || outcome.kind === 'busy') onRecordingStart?.()
        switch (outcome.kind) {
            case 'started':
                return `Recording the screen (at most ${RECORDING_MAX_SECONDS / 60} minutes). Call stop_recording when the test is done, before you finish.`
            case 'busy':
                return 'A recording is already running. Call stop_recording first.'
            case 'noffmpeg':
                return 'Error: this computer cannot record the screen. Take screenshots instead.'
            default:
                return `Error: the recording did not start${outcome.reason ? `: ${outcome.reason}` : '.'}`
        }
    }

    const stopRecording = async (rawTitle: unknown): Promise<string> => {
        const kept = await stopAndKeepRecording({
            sessionId,
            exec,
            readBytes,
            publish,
            artifactStore,
            now,
            title: rawTitle,
        })
        switch (kept.kind) {
            case 'none':
                return 'Error: no recording is running.'
            case 'empty':
                return 'Error: the recording has no video. Start a new one.'
            case 'failed':
                return 'Error: the recording could not be stopped.'
            case 'over':
                return `Error: the recording is over ${ARTIFACT_MAX_MB} MB and was not kept.`
            case 'bad_bytes':
                return `Error: the recording is empty or over ${ARTIFACT_MAX_MB} MB and was not kept.`
            case 'error':
                return 'Error: December could not keep the recording. Tell the user what you tested.'
            default: {
                const capped =
                    kept.seconds >= RECORDING_MAX_SECONDS - 1
                        ? ' It stopped at the 10 minute limit.'
                        : ''
                return `Saved the recording (${durationText(kept.seconds)}). The user sees it in the Artifacts tab.${capped}`
            }
        }
    }

    const sizeNote = (shown: ScreenDimensions) =>
        sameSize(shown, START_SIZE) ? '' : ` The screen is ${sizeName(shown)}.`

    /** why a batch stopped, for the agent */
    const stopText = (planned: BatchStep[], result: ScriptResult): string => {
        const { stop, ran, ended, rest } = result
        const total = planned.length
        if (!stop && ended) return ''
        const index = stop ? stop.index : ran.length
        const left = total - index - 1
        const notRun =
            left > 0 ? ` ${left === 1 ? '1 action' : `${left} actions`} after it did not run.` : ''
        const at = `action ${index + 1} of ${total}`
        if (!stop || stop.kind === 'failed') {
            const reason =
                stop?.kind === 'failed'
                    ? tail(stop.output) || `exit code ${stop.exitCode}`
                    : tail(rest) || 'the command ended early'
            const label = planned[index]?.label
            return `Stopped at ${at}${label ? ` (${label})` : ''}: it failed: ${maskSecretValues(reason, secretEnvs).replace(/\.$/, '')}.${notRun}`
        }
        if (stop.kind === 'resized') {
            return left > 0
                ? `Stopped after ${at}: the screen changed size.${notRun}`
                : 'The screen changed size.'
        }
        const wanted = planned[index]?.check?.titleContains
        const title = clip(
            maskSecretValues(stop.title.replace(/\s+/g, ' ').trim(), secretEnvs),
            100
        )
        const why: Record<string, string> = {
            title: `the title of the active window is "${title}", without "${wanted}"`,
            changed: 'the screen did not change',
            unchanged: 'the screen changed',
        }
        return `Stopped after ${at}: its check failed: ${why[stop.what] ?? 'the screen could not be read'}.${notRun}`
    }

    /**
     * One line per call with the times of its parts, for the logs, and the same numbers for
     * the tracer. The settle has the time of a check in it. `execMs` is the sandbox commands
     * as the worker saw them: what is left after the parts is the trip there and back with
     * the picture. Only action names and numbers: a label can hold typed text
     */
    const logTiming = (timing: {
        planned: BatchStep[]
        result: ScriptResult
        isBatch: boolean
        commands: number
        execMs: number
        readMs: number
        pictureBytes: number
        /** the size of the picture the agent got, when there is one */
        shown: ScreenDimensions
        totalMs: number
        toolCallId: string | null
        onTiming?: (parts: Record<string, number>) => void
    }) => {
        const { planned, result, isBatch, commands, totalMs, toolCallId, onTiming } = timing
        const ran = result.ran.map((step, index) => ({ action: planned[index]?.action, ...step }))
        const parts = {
            sizeMs: result.sizeMs,
            actionMs: ran.reduce((sum, step) => sum + step.actionMs, 0),
            settleMs: ran.reduce((sum, step) => sum + step.settleMs, 0),
            captureMs: result.captureMs,
            readMs: timing.readMs,
            execMs: timing.execMs,
            pictureBytes: timing.pictureBytes,
            ...(timing.pictureBytes > 0
                ? { pictureWidth: timing.shown.width, pictureHeight: timing.shown.height }
                : {}),
            totalMs,
            commands,
            // a faster program was asked for and `import` took the picture
            ...(speed.screenshotTool !== 'import' && timing.pictureBytes > 0
                ? { shotFallback: result.shotTool === speed.screenshotTool ? 0 : 1 }
                : {}),
        }
        console.log(
            '[ComputerTool] step',
            JSON.stringify({
                sessionId,
                toolCallId,
                action: isBatch ? 'batch' : planned[0]?.action,
                ...parts,
                ...(isBatch ? { planned: planned.length, ran } : {}),
                ...(result.stop ? { stop: result.stop.kind } : {}),
            })
        )
        onTiming?.(parts)
    }

    return {
        name: COMPUTER_TOOL_NAME,
        description:
            'Use the screen of the sandbox (a Linux desktop) with the mouse and the keyboard. ' +
            'Every action but wait returns a new screenshot, taken when the screen is still; x and y are pixels of that screenshot (1024x768 unless a result gives another size). ' +
            'Use browser_action for web pages first; use computer for what it cannot do: file pickers, native dialogs, canvas apps, desktop apps. ' +
            'open_app starts chromium (shown as Chrome), files, terminal, text-editor, image-viewer or pdf-viewer, with a url or path in target.' +
            (speed.batch
                ? ' actions runs 2 to 8 actions in one call with one screenshot at the end. Use it when you know the next steps without a new look. ' +
                  'It stops at the first action that fails, at a check that is not true, or when the screen changes size, and tells you which actions ran.'
                : ''),
        inputSchema: speed.batch ? COMPUTER_SCHEMA : SINGLE_ACTION_SCHEMA,
        executionMode: 'sequential',
        drainSteps: (maxMs) => steps.drain(maxMs),
        execute: async (input, context): Promise<string | ToolOutput> => {
            const startedAt = Date.now()
            // one Redis read: whether the screen is live (on this sandbox), and its saved size
            const screen = await readScreenNow({ redis, sessionId, sandboxId: sandboxId?.() })
            // an empty list next to an action is a model that fills every field
            const isBatch =
                input?.actions !== undefined &&
                input.actions !== null &&
                !(input.action && Array.isArray(input.actions) && input.actions.length === 0)
            if (isBatch && input.action) return 'Error: give "action" or "actions", not both.'
            if (isBatch && !speed.batch) return 'Error: "actions" is off. Give one "action".'
            if (input?.action === 'start_recording') return startRecording(screen.live)
            if (input?.action === 'stop_recording') return stopRecording(input.title)

            const planFor = (
                map: ScreenMap,
                envs?: Record<string, string>
            ): BatchStep[] | { error: string } => {
                if (isBatch) return planComputerBatch(input.actions, map, envs)
                const plan = planComputerStep(input ?? {}, map, envs)
                return 'error' in plan
                    ? plan
                    : [{ ...plan, action: input.action as ComputerAction }]
            }
            // the input is checked first (in the size the agent last saw), before any command
            const checked = planFor(screenMapFor(screen.live ? screen.size : DEFAULT_SCREEN_SIZE))
            if ('error' in checked) return checked.error

            // a wait does not touch the screen
            const waitMs = isBatch ? 0 : checked[0]?.waitMs
            if (waitMs) {
                await sleep(waitMs)
                return `${checked[0]?.label}.`
            }

            try {
                // a live screen costs nothing; a sleeping or stopped one starts again
                if (!screen.live) await ensureScreen()
            } catch (error) {
                return `Error: the screen could not start: ${(error as Error)?.message || error}`
            }

            let commands = 0
            let execMs = 0
            let saved = screen.size
            /** the size the next command is made for; the screen says its real one there */
            let real = redis ? screen.size : (lastReal ?? screen.size)
            const run = async (planned: BatchStep[]): Promise<ScriptResult> => {
                commands += 1
                const sentAt = Date.now()
                const { exitCode, output } = await exec(
                    buildComputerScript({
                        real,
                        shown: agentScreenSize(real),
                        actions: planned,
                        batch: isBatch,
                        settle: speed.settle,
                        quality: speed.quality,
                        screenshotTool: speed.screenshotTool,
                    })
                ).finally(() => {
                    execMs += Date.now() - sentAt
                })
                const result = parseComputerScript(output)
                if (!result.ended && !result.otherSize && !result.rest) {
                    result.rest = `the command ended early (exit code ${exitCode})`
                }
                const reading = parseSizeReading(result.sizeOutput)
                if (reading) {
                    await noteScreenSize(reading, saved)
                    saved = reading.size
                }
                if (reading && result.otherSize) real = reading.size
                return result
            }

            // the real size is read from the screen for every call. When it is not the one
            // the command was made for, nothing ran: the points are planned again for it
            let planned: BatchStep[] = checked
            let stale = false
            let result: ScriptResult | null = null
            for (let tries = 0; tries < MAX_SIZE_TRIES; tries++) {
                const map = screenMapFor(real)
                const plan = planFor(map, secretEnvs)
                if ('error' in plan) return plan.error
                planned = plan
                // the screen changed size since the agent's last screenshot: its points are
                // stale, and the command only takes a new one
                const pointed = plan.some((step) => step.pointed)
                const seen = pointed ? await loadLastShown() : null
                stale = Boolean(seen && !sameSize(seen, map.shown))
                try {
                    result = await run(stale ? [] : plan)
                } catch (error) {
                    // a command that may have acted fails the call; a lost picture does not
                    if (!stale && plan.some((step) => step.command)) throw error
                    result = parseComputerScript('')
                    result.shotError = (error as Error)?.message || String(error)
                    result.ran = stale ? [] : plan.map(() => ({ actionMs: 0, settleMs: 0 }))
                    result.ended = true
                }
                if (!result.otherSize) break
            }
            if (!result || result.otherSize) {
                return 'Error: the screen keeps changing its size. Nothing was done; take a screenshot.'
            }

            /** the size the points of the steps are in */
            const plannedFor = real
            let picture = result
            if (result.stop?.kind === 'resized') {
                // the picture is of the new size, so the next points are right
                real = result.stop.size
                for (let tries = 0; tries < MAX_SIZE_TRIES; tries++) {
                    picture = await run([]).catch((error: unknown) => {
                        const lost = parseComputerScript('')
                        lost.shotError = (error as Error)?.message || String(error)
                        return lost
                    })
                    if (!picture.otherSize) break
                }
                result.captureMs = picture.captureMs
                result.shotTool = picture.shotTool
            }
            const shown = agentScreenSize(real)
            const timed = result
            const toolCallId = context?.toolCallId ?? null
            let readMs = 0
            let pictureBytes = 0
            const time = () =>
                logTiming({
                    planned,
                    result: timed,
                    isBatch,
                    commands,
                    execMs,
                    readMs,
                    pictureBytes,
                    shown,
                    totalMs: Date.now() - startedAt,
                    toolCallId,
                    onTiming: context?.onTiming,
                })

            const single = isBatch || stale ? null : planned[0]
            if (single && result.ran.length === 0) {
                time()
                const failed = result.stop?.kind === 'failed' ? result.stop : null
                const reason = failed
                    ? tail(failed.output) || `exit code ${failed.exitCode}`
                    : tail(result.rest)
                return `Error: ${single.label} failed: ${maskSecretValues(reason, secretEnvs)}`
            }

            const readAt = Date.now()
            const { shot, error: shotError } = await pictureOf(picture)
            readMs = Date.now() - readAt
            pictureBytes = shot?.bytes.byteLength ?? 0
            if (shot) await saveLastShown(shown)
            const withPicture = (text: string): string | ToolOutput =>
                shot
                    ? { text, images: [{ mediaType: 'image/jpeg', data: shot.base64 }] }
                    : `${text} The screenshot failed: ${shotError}`

            if (stale) {
                time()
                return withPicture(
                    `The screen changed size since your last screenshot: it is now ${sizeName(shown)}. Nothing was done; find the point again on this screenshot.`
                )
            }

            // every action that ran is one step of the Computer tab; the picture of the call
            // is of the last one. The agent does not wait for the reports
            const ran = planned.slice(0, result.ran.length)
            const at = Date.now()
            // the time of the reports, known after the result went back: its own log line
            let queuedMs = 0
            let reportMs = 0
            for (const [index, step] of ran.entries()) {
                const isLast = index === ran.length - 1
                steps.add(async () => {
                    const from = Date.now()
                    if (index === 0) queuedMs = from - at
                    try {
                        await reportStep({
                            action: step.action,
                            label: step.label,
                            pointer: step.pointer,
                            ...(isLast ? { shot } : {}),
                            toolCallId,
                            real: plannedFor,
                            // one time each, so the saved list keeps the order
                            at: at - (ran.length - 1 - index),
                        })
                    } finally {
                        reportMs += Date.now() - from
                        if (isLast) {
                            console.log(
                                '[ComputerTool] report',
                                JSON.stringify({
                                    sessionId,
                                    toolCallId,
                                    steps: ran.length,
                                    // how long the first report waited for the ones before it
                                    waitMs: queuedMs,
                                    reportMs,
                                })
                            )
                        }
                    }
                })
            }

            // S2-A: a screenshot the agent keeps goes to the Artifacts tab, like the
            // browser's; the others stay step pictures only
            let keptNote = ''
            const last = isBatch ? input.actions?.[planned.length - 1] : input
            const isDone = ran.length === planned.length
            if (last?.action === 'screenshot' && last.keep === true && isDone && shot) {
                const kept = await saveScreenshotArtifact({
                    sessionId,
                    screenshotBase64: `data:image/jpeg;base64,${shot.base64}`,
                    url: null,
                    title: typeof last.title === 'string' ? last.title : null,
                    store: artifactStore,
                    now: now(),
                    publish: (artifact) => publish(artifactSharedEvent(sessionId, artifact)),
                })
                keptNote = kept
                    ? ' Kept in the Artifacts tab.'
                    : ' It could not be kept in the Artifacts tab (the session may have its most screenshots).'
            }

            time()
            const labels = ran.map((step) => `${step.label}.`).join(' ')
            if (!isBatch) return withPicture(`${labels}${sizeNote(shown)}${keptNote}`)
            const stopped = stopText(planned, result)
            const count = `Ran ${ran.length} of ${planned.length} actions${labels ? `: ${labels}` : '.'}`
            return withPicture(
                `${count}${stopped ? ` ${stopped}` : ''}${sizeNote(shown)}${keptNote}`
            )
        },
    }
}

/** the tool for a run, or null when the model of the run does not read images */
export const computerToolFor = (
    data: ComputerToolDeps & { readsImages: boolean }
): ComputerTool | null => {
    const { readsImages, ...deps } = data
    return readsImages ? createComputerTool(deps) : null
}
