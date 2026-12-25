import { SCRIPT_MARKER } from '../../src/computer-script'

/** the script of the computer tool, not another command of it (recordings) */
export const isScreenScript = (command: string) => command.includes(SCRIPT_MARKER)

type FakeScreenOptions = {
    /** what the screen says: xdotool's size, then the line of the size file */
    size?: () => string
    /** an action with this text in its command fails */
    failOn?: string
    shot?: Uint8Array
    /** the picture line, in place of the whole picture */
    shotLine?: string
    /** the check of this action (0 is the first) does not hold */
    failCheckAt?: number
    /** the size changes after this action */
    resizeAfter?: { index: number; size: string }
}

const base64 = (value: string | Uint8Array) => Buffer.from(value as string).toString('base64')

/**
 * A sandbox that answers the script of the computer tool as the real one does, without a
 * screen. `commands` has each command it would run (the actions, then the screenshot) and
 * `scripts` each script. computer-script.unit.test.ts runs the real script in bash.
 */
export const fakeScreen = (options: FakeScreenOptions = {}) => {
    const commands: string[] = []
    const scripts: string[] = []
    const shot = options.shot ?? new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1])
    let resized: string | null = null

    const exec = async (script: string) => {
        scripts.push(script)
        const lines: string[] = []
        const say = (line: string) => lines.push(`${SCRIPT_MARKER}${line}`)
        const done = () => {
            say('end')
            return { exitCode: 0, output: `${lines.join('\n')}\n` }
        }

        const [now = '', file = ''] = (resized ?? options.size?.() ?? '').split('\n')
        const want = /^_dec_want='(\d+ \d+)'$/m.exec(script)?.[1]
        say(`size ${now}`)
        say('sized 3')
        say(`file ${file}`)
        if (now && now !== want) {
            say('other')
            return { exitCode: 0, output: `${lines.join('\n')}\n` }
        }

        const isBatch = script.includes('_dec_resized &&')
        const count = script.match(/^_dec_say "ran /gm)?.length ?? 0
        for (let index = 0; index < count; index++) {
            const start = script.indexOf(
                '_dec_title=\n',
                index ? script.indexOf(`"still ${index - 1} `) : 0
            )
            const part = script.slice(start, script.indexOf(`_dec_say "ran ${index} `))
            const command = /\(\n([\s\S]*)\n\) >"\$_dec_dir\/out" 2>&1/.exec(part)?.[1]
            if (command) commands.push(command)
            if (command && options.failOn && command.includes(options.failOn)) {
                say(`failed ${index} 1 ${base64('xdotool: no display')}`)
                if (!isBatch) return done()
                break
            }
            say(`ran ${index} 5`)
            say(`still ${index} 80`)
            if (options.failCheckAt === index) {
                say(`check ${index} title ${base64('Untitled 1')}`)
                break
            }
            if (isBatch && options.resizeAfter?.index === index) {
                resized = options.resizeAfter.size
                say(`resized ${index} ${resized}`)
                return done()
            }
        }
        const picture = /DISPLAY=:0 timeout 30 import [^>]*/.exec(script)?.[0]
        if (picture) commands.push(picture.trim())
        say(options.shotLine ?? `shot 20 ${shot.byteLength} ${base64(shot)}`)
        return done()
    }

    return { exec, commands, scripts }
}
