/**
 * One sandbox command for one call of the computer tool: it reads the screen size, runs the
 * action (or a batch of actions), waits until the screen is still, takes the screenshot and
 * prints it as base64. Before this, one step was four round trips and a fixed wait.
 *
 * The worker plans the actions for the size it expects (points are scaled to it). When the
 * screen has another size the script stops before the first action and says so, and the
 * worker plans again. The script always exits 0; its lines start with SCRIPT_MARKER.
 *
 * Its own variables start with _dec_: an action types a secret as "$NAME" from the
 * environment, so the script must not write over a name a secret can have.
 */
import { SCREEN_SIZE_FILE } from '@december/shared'

import { shellQuote } from './shell-quote'

import type { ScreenDimensions } from '@december/shared'

export const SCRIPT_MARKER = 'DECEMBER_COMPUTER:'
export const SHOT_PATH = '/tmp/december-computer-shot.jpg'

const SCREENSHOT_TIMEOUT_SECONDS = 30
/** the pause between two grabs; with the grab itself they start about 50 ms apart */
const GRAB_PAUSE_SECONDS = 0.03
/** the top bar (26 px, with a clock and the load of the machine) is not compared */
const TOP_BAR_HEIGHT = 26
/**
 * The grabs are a quarter of the screen's size. A blinking text cursor changes at most this
 * many of their pixels, and is no change; a checkbox or a word changes more
 */
const CURSOR_PIXELS = 12
/** how long a check may take to hold: a dialog or a window needs a moment */
export const CHECK_WAIT_MS = 2000
/** "nothing changed" is only said after the screen had this long to change */
const UNCHANGED_WAIT_MS = 400

export type StepCheck = {
    /** the title of the active window contains this text (upper and lower case are the same) */
    titleContains?: string
    /** the screen changed, or did not change, after the action */
    screen?: 'changed' | 'unchanged'
}

export type ScriptAction = {
    command?: string
    /** the most time to wait for a still screen after the command; 0 does not wait */
    settleMs: number
    check?: StepCheck
}

/** the program that takes the picture; `import` is the one every computer has */
export type ScreenshotTool = 'import' | 'ffmpeg' | 'maim' | 'scrot'

export const JPEG_QUALITY = 80

export type ComputerScriptInput = {
    /** the screen size the commands are made for */
    real: ScreenDimensions
    /** the size of the picture */
    shown: ScreenDimensions
    actions: ScriptAction[]
    /** a batch looks at the size after each action, and has a picture after a failure too */
    batch?: boolean
    /** `fixed` waits the whole settle time and does not look at the screen. Default: still */
    settle?: 'still' | 'fixed'
    /** the JPEG quality of the picture, 1 to 100. Default: 80 */
    quality?: number
    /**
     * A faster program for the picture. A computer that does not have it, or where it gives
     * no JPEG, takes the picture with `import` as before. Default: import
     */
    screenshotTool?: ScreenshotTool
}

const HELPERS = [
    // milliseconds in _dec_t
    '_dec_now() { _dec_t=${EPOCHREALTIME/[^0-9]/}; [ -n "$_dec_t" ] || _dec_t=$(date +%s%6N); _dec_t=$((_dec_t / 1000)); }',
    '_dec_since() { _dec_now; _dec_ms=$((_dec_t - $1)); }',
    `_dec_say() { printf '%s%s\\n' '${SCRIPT_MARKER}' "$*"; }`,
    '_dec_pause() { [ "$1" -gt 0 ] && sleep "$(printf \'%d.%03d\' $(($1 / 1000)) $(($1 % 1000)))"; }',
    // the size in _dec_geo; false when the screen cannot say it
    "_dec_size() { _dec_geo=$(DISPLAY=:0 timeout 10 xdotool getdisplaygeometry); [[ $_dec_geo =~ ^[0-9]{2,5}' '[0-9]{2,5}$ ]]; }",
    '_dec_resized() { _dec_size && [ "$_dec_geo" != "$_dec_want" ]; }',
    // a small grey picture of the screen in the file $1
    `_dec_grab() { DISPLAY=:0 timeout 5 import -window root -crop +0+${TOP_BAR_HEIGHT} +repage -filter box -resize 25% -depth 8 gray:"$_dec_dir/$1" && [ -s "$_dec_dir/$1" ]; }`,
    `_dec_same() { cmp -s "$_dec_dir/$1" "$_dec_dir/$2" || [ "$(cmp -l "$_dec_dir/$1" "$_dec_dir/$2" | wc -l)" -le ${CURSOR_PIXELS} ]; }`,
    // waits until two grabs are the same, at most $1 ms; with no grabs it waits $1 ms
    `_dec_settle() {
    local from left
    _dec_now; from=$_dec_t
    if command -v cmp >/dev/null && _dec_grab a; then
        while _dec_since "$from"; [ "$_dec_ms" -lt "$1" ]; do
            sleep ${GRAB_PAUSE_SECONDS}
            _dec_grab b || break
            _dec_same a b && return
            mv -f "$_dec_dir/b" "$_dec_dir/a"
        done
    fi
    _dec_since "$from"; left=$(($1 - _dec_ms))
    _dec_pause "$left"
}`,
    // waits until the active window's title contains $1
    `_dec_title_has() {
    local from
    _dec_now; from=$_dec_t
    while :; do
        _dec_title=$(DISPLAY=:0 timeout 5 xdotool getactivewindow getwindowname)
        [[ "\${_dec_title,,}" == *"\${1,,}"* ]] && return 0
        _dec_since "$from"; [ "$_dec_ms" -lt ${CHECK_WAIT_MS} ] || return 1
        sleep 0.05
    done
}`,
    // waits until the screen is not the one of before the action (the grab in "before")
    `_dec_changed() {
    local from
    _dec_now; from=$_dec_t
    while :; do
        _dec_grab now || return 1
        _dec_same before now || return 0
        _dec_since "$from"; [ "$_dec_ms" -lt ${CHECK_WAIT_MS} ] || return 1
        sleep 0.05
    done
}`,
]

/** the lines of one action, inside the `while` that a stop leaves with `break` */
const actionLines = (
    action: ScriptAction,
    index: number,
    batch: boolean,
    fixed: boolean
): string[] => {
    const { command, settleMs, check } = action
    const still = `_dec_since "$_dec_from"; _dec_say "still ${index} $_dec_ms"`
    const failed = (what: string) =>
        `{ ${still}; _dec_say "check ${index} ${what} $(printf '%s' "$_dec_title" | base64 -w 0)"; break; }`
    return [
        '_dec_title=',
        ...(check?.screen ? ['rm -f "$_dec_dir/before"; _dec_grab before'] : []),
        '_dec_now; _dec_from=$_dec_t',
        ...(command
            ? [
                  // a subshell: the command's own `exit` ends only the action. A file, not a
                  // pipe: an app that stays open does not hold the step
                  `(\n${command}\n) >"$_dec_dir/out" 2>&1`,
                  '_dec_code=$?',
                  `if [ "$_dec_code" != 0 ]; then _dec_say "failed ${index} $_dec_code $(tail -c 2000 "$_dec_dir/out" | base64 -w 0)"; ${batch ? '' : '_dec_shot=0; '}break; fi`,
              ]
            : []),
        '_dec_since "$_dec_from"; _dec_acted=$_dec_ms; _dec_now; _dec_from=$_dec_t',
        // it ran, whatever its check says
        `_dec_say "ran ${index} $_dec_acted"`,
        ...(check?.titleContains
            ? [`_dec_title_has ${shellQuote(check.titleContains)} || ${failed('title')}`]
            : []),
        ...(check?.screen === 'changed'
            ? [
                  `[ -s "$_dec_dir/before" ] || ${failed('unknown')}`,
                  `_dec_changed || ${failed('changed')}`,
              ]
            : []),
        ...(settleMs > 0 ? [`${fixed ? '_dec_pause' : '_dec_settle'} ${settleMs}`] : []),
        ...(check?.screen === 'unchanged'
            ? [
                  `_dec_since "$_dec_from"; _dec_pause $((${UNCHANGED_WAIT_MS} - _dec_ms))`,
                  `{ [ -s "$_dec_dir/before" ] && _dec_grab now; } || ${failed('unknown')}`,
                  `_dec_same before now || ${failed('unchanged')}`,
              ]
            : []),
        still,
        ...(batch
            ? [`_dec_resized && { _dec_say "resized ${index} $_dec_geo"; _dec_shot=0; break; }`]
            : []),
    ]
}

/**
 * The command of a faster program for the picture, or null when it cannot make this one
 * (maim and scrot do not scale). The cursor is not in the picture, as with `import`.
 */
const fastShotCommand = (
    tool: ScreenshotTool,
    quality: number,
    real: ScreenDimensions,
    shown: ScreenDimensions
): string | null => {
    const scaled = real.width !== shown.width || real.height !== shown.height
    const run = (command: string) =>
        `DISPLAY=:0 timeout ${SCREENSHOT_TIMEOUT_SECONDS} ${command} >/dev/null 2>&1`
    switch (tool) {
        case 'ffmpeg': {
            // ffmpeg counts the other way: 2 is the best picture, 31 the smallest
            const q = Math.min(31, Math.max(2, Math.round((100 - quality) / 5)))
            const scale = scaled ? `-vf scale=${shown.width}:${shown.height} ` : ''
            return run(
                `ffmpeg -nostdin -loglevel error -y -f x11grab -draw_mouse 0 -video_size ${real.width}x${real.height} -i :0 -frames:v 1 ${scale}-c:v mjpeg -q:v ${q} -f image2 -update 1 ${SHOT_PATH}`
            )
        }
        case 'maim':
            return scaled
                ? null
                : run(`maim -u -f jpg -m ${Math.max(1, Math.ceil(quality / 10))} ${SHOT_PATH}`)
        case 'scrot':
            return scaled ? null : run(`scrot -q ${quality} ${SHOT_PATH}`)
        default:
            return null
    }
}

const cleanQuality = (quality: number | undefined) =>
    Number.isInteger(quality) && quality! >= 1 && quality! <= 100 ? quality! : JPEG_QUALITY

export const buildComputerScript = (data: ComputerScriptInput): string => {
    const {
        real,
        shown,
        actions,
        batch = false,
        settle = 'still',
        screenshotTool = 'import',
    } = data
    const quality = cleanQuality(data.quality)
    const fast = fastShotCommand(screenshotTool, quality, real, shown)
    // scaled down to the agent's size (exact, so its points map back)
    const resize =
        real.width === shown.width && real.height === shown.height
            ? ''
            : `-resize ${shown.width}x${shown.height}! `
    return [
        `_dec_dir=$(mktemp -d /tmp/december-computer.XXXXXX) || { echo 'the computer cannot write to /tmp'; exit 1; }`,
        `trap 'rm -f "$_dec_dir"/*; rmdir "$_dec_dir"' EXIT`,
        // nothing but the script's own lines comes back: an error line could cut the picture
        'exec 2>/dev/null',
        ...HELPERS,
        `_dec_want='${real.width} ${real.height}'`,
        '_dec_shot=1',
        '_dec_now; _dec_from=$_dec_t',
        '_dec_size; _dec_say "size $_dec_geo"',
        // how long the size read took, for the times of the step
        '_dec_since "$_dec_from"; _dec_say "sized $_dec_ms"',
        `_dec_say "file $(head -n 1 ${SCREEN_SIZE_FILE})"`,
        // the size this command read decides, not a second read
        'if [[ $_dec_geo =~ ^[0-9]{2,5}\' \'[0-9]{2,5}$ ]] && [ "$_dec_geo" != "$_dec_want" ]; then _dec_say other; exit 0; fi',
        'while :; do',
        ...actions.flatMap((action, index) =>
            actionLines(action, index, batch, settle === 'fixed')
        ),
        'break; done',
        'if [ "$_dec_shot" = 1 ]; then',
        '_dec_now; _dec_from=$_dec_t',
        ...(fast
            ? [
                  '_dec_tool=import',
                  // an old picture is not taken for a new one
                  `rm -f ${SHOT_PATH}`,
                  `if command -v ${screenshotTool} >/dev/null && ${fast} && [ "$(head -c 2 ${SHOT_PATH} | od -An -tx1 | tr -d ' \n')" = ffd8 ]; then _dec_tool=${screenshotTool}; fi`,
                  '_dec_say "tool $_dec_tool"',
              ]
            : []),
        `if ${fast ? '[ "$_dec_tool" != import ] || ' : ''}DISPLAY=:0 timeout ${SCREENSHOT_TIMEOUT_SECONDS} import -window root ${resize}-quality ${quality} jpeg:${SHOT_PATH} >"$_dec_dir/out" 2>&1; then`,
        '_dec_since "$_dec_from"',
        `_dec_say "shot $_dec_ms $(stat -c %s ${SHOT_PATH}) $(base64 -w 0 ${SHOT_PATH})"`,
        'else',
        '_dec_code=$?',
        '_dec_since "$_dec_from"',
        '_dec_say "noshot $_dec_ms $_dec_code $(tail -c 2000 "$_dec_dir/out" | base64 -w 0)"',
        'fi',
        'fi',
        '_dec_say end',
        'exit 0',
    ].join('\n')
}

export type ScriptStop =
    /** the command of the action failed */
    | { kind: 'failed'; index: number; exitCode: number; output: string }
    /** the action ran and its check did not hold; `unknown`: the screen could not be read */
    | { kind: 'check'; index: number; what: string; title: string }
    /** the action ran and the screen has another size now */
    | { kind: 'resized'; index: number; size: ScreenDimensions }

export type ScriptResult = {
    /** the size lines, for parseSizeReading */
    sizeOutput: string
    /** the time of the size read */
    sizeMs: number
    /** the screen has another size than the commands were made for: nothing ran */
    otherSize: boolean
    /** the time of each action that ran, in order */
    ran: Array<{ actionMs: number; settleMs: number }>
    stop: ScriptStop | null
    /** the picture; `bytes` is null when the printed one is not whole (read the file) */
    shot: { bytes: Uint8Array | null } | null
    shotError: string | null
    /** the program that took the picture, when a faster one than `import` was asked for */
    shotTool: string | null
    captureMs: number
    /** the script came to its end */
    ended: boolean
    /** what came back that the script did not write */
    rest: string
}

const fromBase64 = (value: string | undefined) => Buffer.from(value ?? '', 'base64').toString()

/** the printed picture, or null when it is cut or is no JPEG */
const wholePicture = (base64: string | undefined, size: number): Uint8Array | null => {
    if (!base64) return null
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
    return isJpeg && bytes.byteLength === size ? bytes : null
}

export const parseComputerScript = (output: string): ScriptResult => {
    const result: ScriptResult = {
        sizeOutput: '',
        sizeMs: 0,
        otherSize: false,
        ran: [],
        stop: null,
        shot: null,
        shotError: null,
        shotTool: null,
        captureMs: 0,
        ended: false,
        rest: '',
    }
    const rest: string[] = []
    for (const raw of output.split('\n')) {
        const line = raw.trimEnd()
        if (!line.startsWith(SCRIPT_MARKER)) {
            if (line) rest.push(line)
            continue
        }
        const [name, ...args] = line.slice(SCRIPT_MARKER.length).split(' ')
        const number = (at: number) => Number(args[at]) || 0
        switch (name) {
            case 'size':
            case 'file': {
                result.sizeOutput += `${args.join(' ')}\n`
                break
            }
            case 'sized': {
                result.sizeMs = number(0)
                break
            }
            case 'other': {
                result.otherSize = true
                break
            }
            case 'ran': {
                result.ran.push({ actionMs: number(1), settleMs: 0 })
                break
            }
            case 'still': {
                const step = result.ran[number(0)]
                if (step) step.settleMs = number(1)
                break
            }
            case 'failed': {
                result.stop = {
                    kind: 'failed',
                    index: number(0),
                    exitCode: number(1),
                    output: fromBase64(args[2]),
                }
                break
            }
            case 'check': {
                result.stop = {
                    kind: 'check',
                    index: number(0),
                    what: args[1] ?? '',
                    title: fromBase64(args[2]),
                }
                break
            }
            case 'resized': {
                result.stop = {
                    kind: 'resized',
                    index: number(0),
                    size: { width: number(1), height: number(2) },
                }
                break
            }
            case 'tool': {
                result.shotTool = args[0] ?? null
                break
            }
            case 'shot': {
                result.captureMs = number(0)
                result.shot = { bytes: wholePicture(args[2], number(1)) }
                break
            }
            case 'noshot': {
                result.captureMs = number(0)
                result.shotError = fromBase64(args[2]).trim() || `exit code ${number(1)}`
                break
            }
            case 'end': {
                result.ended = true
                break
            }
            default: {
                rest.push(line)
            }
        }
    }
    result.rest = rest.join('\n')
    return result
}
