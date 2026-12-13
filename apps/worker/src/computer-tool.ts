/**
 * The computer tool of a cloud run (CU4-B): the agent sees the sandbox's screen (Xvnc :0,
 * the Xfce desktop of the december-dev template) and uses it with the mouse and the
 * keyboard through xdotool. The screen takes any size (SZ1-C, the Computer tab's shape):
 * the real size is read from the screen before each action, the screenshots the agent gets
 * are scaled down to fit inside 1280x800, and the points it gives (in the screenshot's
 * pixels) are scaled back up to screen pixels, like Anthropic's reference computer use tool. It is offered only to models that read images, and the
 * agent prompt says to use browser_action for web pages first. The tool runs in the worker,
 * never in the sandbox, and the CLI does not have it.
 *
 * While the user holds the screen (Take over, `screen_control:<id>` = user), it does
 * nothing. After the user gives the screen back, its next result says so.
 */
import { randomUUID } from 'node:crypto'

import {
    DEFAULT_SCREEN_SIZE,
    SCREEN_SIZE_FILE,
    agentScreenSize,
    parseScreenSizeLine,
    screenKeys,
    toRealScreenPoint,
} from '@december/shared'

import { recordBrowserStep } from './browser-steps'
import { readScreenNow } from './screen-sleep'
import { shellQuote } from './shell-quote'

import type { ScreenDimensions, ScreenSizeSource, Tool, ToolOutput } from '@december/shared'

export const COMPUTER_TOOL_NAME = 'computer'

/** the one line of the cloud run prompt about the tool */
export const COMPUTER_PROMPT_LINE =
    'Use browser_action for web pages first. Use computer for anything else on the screen (file pickers, dialogs, desktop apps).'

export const SCREEN_WIDTH = 1024
export const SCREEN_HEIGHT = 768

export const USER_HAS_SCREEN_TEXT = 'The user has the screen. Wait for them, or ask in the chat.'
export const USER_USED_COMPUTER_TEXT =
    'The user used the computer; take a screenshot before acting.'

/** `user` while the user holds the screen (set by the server's /screen/control route) */
export const screenControlKey = screenKeys.control
/** set by the server when the user gives the screen back; the next result reads and clears it */
export const screenUserUsedKey = screenKeys.userUsed

const SHOT_PATH = '/tmp/december-computer-shot.jpg'
const COMMAND_TIMEOUT_SECONDS = 30
const TYPE_MAX_LENGTH = 2000
const KEYS_MAX_COUNT = 16
const LABEL_TEXT_MAX = 30
// the screen settles before the picture: a menu opens, a page paints, an app starts
const SETTLE_MS = 400
const OPEN_APP_SETTLE_MS = 1500

export const COMPUTER_APPS = {
    chromium: 'Chromium',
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
] as const

type ComputerAction = (typeof COMPUTER_ACTIONS)[number]

const SCROLL_BUTTONS = { up: 4, down: 5, left: 6, right: 7 } as const
type ScrollDirection = keyof typeof SCROLL_BUTTONS

export type ComputerInput = {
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
}

/** the part of an ioredis client the tool needs (the step list needs its own part) */
export type ComputerRedis = Parameters<typeof recordBrowserStep>[0]['redis'] & {
    get?: (key: string) => Promise<string | null>
    getdel?: (key: string) => Promise<string | null>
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
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

type ScreenGate = { blocked: boolean; userUsed: boolean }

/**
 * Whether the user holds the screen; when not, whether the user used it since the last
 * step of the agent (that mark is cleared here). Shared with browser_action. Redis errors
 * let the step run.
 */
export const readScreenGate = async (data: {
    redis?: ComputerRedis | null
    sessionId: string
}): Promise<ScreenGate> => {
    const { redis, sessionId } = data
    if (!redis) return { blocked: false, userUsed: false }
    try {
        if (typeof redis.get === 'function') {
            const mode = await redis.get(screenControlKey(sessionId))
            if (mode === 'user') return { blocked: true, userUsed: false }
        }
        const usedKey = screenUserUsedKey(sessionId)
        let used: string | null = null
        if (typeof redis.getdel === 'function') {
            used = await redis.getdel(usedKey)
        } else if (typeof redis.get === 'function') {
            used = await redis.get(usedKey)
            if (used && typeof redis.del === 'function') await redis.del(usedKey)
        }
        return { blocked: false, userUsed: Boolean(used) }
    } catch (error) {
        console.warn('[ComputerTool] could not read the screen control:', (error as Error)?.message)
        return { blocked: false, userUsed: false }
    }
}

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

const moveTo = (point: { x: number; y: number }) => `mousemove --sync ${point.x} ${point.y}`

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
    input: ComputerInput,
    screen: ScreenMap = START_MAP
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
            return {
                command: display(`xdotool type --delay 12 -- ${shellQuote(text)}`),
                label: `Typed '${clip(text.replace(/\s+/g, ' '), LABEL_TEXT_MAX)}'`,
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
        default:
            return { error: `Error: "action" is one of ${COMPUTER_ACTIONS.join(', ')}.` }
    }
}

const COMPUTER_SCHEMA = {
    type: 'object',
    properties: {
        action: {
            type: 'string',
            enum: [...COMPUTER_ACTIONS],
            description:
                'screenshot; left_click, double_click, right_click, move at x,y; drag from x,y to to_x,to_y; type text; key (xdotool keys, e.g. "ctrl+l", "Return"); scroll (direction, amount 1-10, at x,y if given); wait (seconds 1-10); open_app (app, and a url or path in target).',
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
    },
    required: ['action'],
}

const tail = (output: string) => clip(output.trim().split('\n').slice(-3).join(' '), 300)

const withNotice = (text: string, userUsed: boolean) =>
    userUsed ? `${USER_USED_COMPUTER_TEXT}\n${text}` : text

/**
 * Reads the size of the screen itself (never only Redis): xdotool's display size, and the
 * size file `december-screen` writes (who set it). Exits 0.
 */
export const READ_SIZE_COMMAND = `DISPLAY=:0 timeout 10 xdotool getdisplaygeometry 2>/dev/null; head -n 1 ${SCREEN_SIZE_FILE} 2>/dev/null; true`

/** the size READ_SIZE_COMMAND printed, and the source when the size file agrees with it */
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

const sameSize = (a: ScreenDimensions, b: ScreenDimensions) =>
    a.width === b.width && a.height === b.height

const sizeName = (size: ScreenDimensions) => `${size.width}x${size.height}`

export const createComputerTool = (data: ComputerToolDeps): Tool<ComputerInput> => {
    const { sessionId, exec, readBytes, ensureScreen, publish, redis, sleep = defaultSleep } = data
    /** the size of the last screenshot the agent got in this run: its points are in it */
    let lastShown: ScreenDimensions | null = null

    const takeScreenshot = async (screen: ScreenMap): Promise<Uint8Array> => {
        const { real, shown } = screen
        // scaled down to the agent's size (exact, so its points map back)
        const resize = sameSize(real, shown) ? '' : `-resize ${sizeName(shown)}! `
        const { exitCode, output } = await exec(
            display(`import -window root ${resize}-quality 80 jpeg:${SHOT_PATH}`)
        )
        if (exitCode !== 0) throw new Error(tail(output) || `exit code ${exitCode}`)
        return readBytes(SHOT_PATH)
    }

    /**
     * The size of the screen now. A size Redis does not know (changed on the desktop, or by
     * any other path) is saved and told to the tabs (ScreenSize). A screen that cannot say
     * its size counts as the saved one.
     */
    const readScreenSize = async (saved: ScreenDimensions): Promise<ScreenDimensions> => {
        const { output } = await exec(READ_SIZE_COMMAND).catch((error: unknown) => {
            console.warn(
                '[ComputerTool] could not read the screen size:',
                (error as Error)?.message
            )
            return { output: '' }
        })
        const reading = parseSizeReading(output)
        if (!reading) return saved
        if (!sameSize(reading.size, saved) && redis && typeof redis.set === 'function') {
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
                console.warn(
                    '[ComputerTool] could not publish the size:',
                    (error as Error)?.message
                )
            })
        }
        return reading.size
    }

    /** the step strip (browser steps list) and the pointer of the Computer tab */
    const reportStep = async (step: {
        action: string
        label: string
        pointer?: { x: number; y: number }
        shot?: { base64: string; bytes: Uint8Array }
        toolCallId: string | null
        real: ScreenDimensions
    }) => {
        const { action, label, pointer, shot, toolCallId, real } = step
        const at = Date.now()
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

    const shoot = async (screen: ScreenMap) => {
        try {
            const bytes = await takeScreenshot(screen)
            lastShown = screen.shown
            return { shot: { base64: Buffer.from(bytes).toString('base64'), bytes }, error: '' }
        } catch (error) {
            return { shot: undefined, error: (error as Error)?.message || String(error) }
        }
    }

    const sizeNote = (shown: ScreenDimensions) =>
        sameSize(shown, START_SIZE) ? '' : ` The screen is ${sizeName(shown)}.`

    return {
        name: COMPUTER_TOOL_NAME,
        description:
            'Use the screen of the sandbox (a Linux desktop) with the mouse and the keyboard. ' +
            'Every action but wait returns a new screenshot; x and y are pixels of that screenshot (1024x768 unless a result gives another size). ' +
            'Use browser_action for web pages first; use computer for what it cannot do: file pickers, native dialogs, canvas apps, desktop apps. ' +
            'open_app starts chromium, files, terminal, text-editor, image-viewer or pdf-viewer, with a url or path in target.',
        inputSchema: COMPUTER_SCHEMA,
        executionMode: 'sequential',
        execute: async (input, context): Promise<string | ToolOutput> => {
            // one Redis read: whether the screen is live, and its saved size
            const screen = await readScreenNow({ redis, sessionId })
            // the input is checked first (in the size the agent last saw), before any command
            const checked = planComputerStep(
                input ?? {},
                screenMapFor(screen.live ? screen.size : DEFAULT_SCREEN_SIZE)
            )
            if ('error' in checked) return checked.error
            const action = input.action as ComputerAction

            const gate = await readScreenGate({ redis, sessionId })
            // a wait does not touch the screen: the agent may wait for the user
            if (gate.blocked && action !== 'wait') return USER_HAS_SCREEN_TEXT
            const userUsed = !gate.blocked && gate.userUsed

            if (checked.waitMs) {
                await sleep(checked.waitMs)
                const after = await readScreenGate({ redis, sessionId })
                const still = after.blocked ? ' The user still has the screen.' : ''
                return withNotice(
                    `${checked.label}.${still}`,
                    userUsed || (!after.blocked && after.userUsed)
                )
            }

            try {
                // a live screen costs nothing; a sleeping or stopped one starts again
                if (!screen.live) await ensureScreen()
            } catch (error) {
                return `Error: the screen could not start: ${(error as Error)?.message || error}`
            }

            // the real size, read from the screen for every action
            const map = screenMapFor(await readScreenSize(screen.size))
            const plan = planComputerStep(input, map)
            if ('error' in plan) return plan.error

            // the screen changed size since the agent's last screenshot: its point is stale
            if (plan.pointed && lastShown && !sameSize(lastShown, map.shown)) {
                const { shot, error } = await shoot(map)
                const text = withNotice(
                    `The screen changed size since your last screenshot: it is now ${sizeName(map.shown)}. Nothing was done; find the point again on this screenshot.`,
                    userUsed
                )
                if (!shot) return `${text} The screenshot failed: ${error}`
                return { text, images: [{ mediaType: 'image/jpeg', data: shot.base64 }] }
            }

            if (plan.command) {
                const { exitCode, output } = await exec(plan.command)
                if (exitCode !== 0) {
                    const reason = tail(output) || `exit code ${exitCode}`
                    return withNotice(`Error: ${plan.label} failed: ${reason}`, userUsed)
                }
                if (plan.settleMs) await sleep(plan.settleMs)
            }

            const { shot, error: shotError } = await shoot(map)

            await reportStep({
                action,
                label: plan.label,
                pointer: plan.pointer,
                shot,
                toolCallId: context?.toolCallId ?? null,
                real: map.real,
            })

            const line = shot
                ? `${plan.label}.${sizeNote(map.shown)}`
                : `${plan.label}.${sizeNote(map.shown)} The screenshot failed: ${shotError}`
            const text = withNotice(line, userUsed)
            if (!shot) return text
            return { text, images: [{ mediaType: 'image/jpeg', data: shot.base64 }] }
        },
    }
}

/** the tool for a run, or null when the model of the run does not read images */
export const computerToolFor = (
    data: ComputerToolDeps & { readsImages: boolean }
): Tool<ComputerInput> | null => {
    const { readsImages, ...deps } = data
    return readsImages ? createComputerTool(deps) : null
}
