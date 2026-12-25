import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import {
    CHECK_WAIT_MS,
    SCRIPT_MARKER,
    buildComputerScript,
    parseComputerScript,
} from '../../src/computer-script'

import type { ComputerScriptInput } from '../../src/computer-script'

/**
 * The real script in bash, with small programs in place of xdotool and import: they write
 * down what they get, and the screen is a file.
 */
const dir = mkdtempSync(join(tmpdir(), 'computer-script-test-'))
const at = (name: string) => join(dir, name)
const program = (name: string, body: string) => {
    writeFileSync(at(name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(at(name), 0o755)
}

afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
    writeFileSync(at('log'), '')
    writeFileSync(at('size'), '1024 768')
    writeFileSync(at('title'), 'Untitled 1 - Mousepad')
    writeFileSync(at('screen'), 'A'.repeat(4000))
    program(
        'xdotool',
        `case "$1" in
getdisplaygeometry) cat '${at('size')}';;
getactivewindow) cat '${at('title')}';;
*) printf '%s\\n' "$*" >> '${at('log')}'
   case "$*" in
   *fails*) echo 'no display' >&2; exit 3;;
   *paints*) head -c 4000 /dev/zero | tr '\\0' "$RANDOM" > '${at('screen')}';;
   *resizes*) printf '1280 800' > '${at('size')}';;
   *blinks*) { printf 'BBBB'; head -c 3996 /dev/zero | tr '\\0' A; } > '${at('screen')}';;
   esac;;
esac`
    )
    program(
        'import',
        `for last; do :; done
case "$last" in
gray:*) echo grab >> '${at('log')}'; [ -f '${at('moving')}' ] && echo "$RANDOM$RANDOM$RANDOM$RANDOM$RANDOM$RANDOM" > "\${last#gray:}" || cp '${at('screen')}' "\${last#gray:}";;
jpeg:*) printf '%s\\n' "import $*" >> '${at('log')}'; printf '\\xff\\xd8\\xff\\xe0picture' > "\${last#jpeg:}";;
esac`
    )
    rmSync(at('moving'), { force: true })
})

const SIZE = { width: 1024, height: 768 }
const act = (text: string) => `DISPLAY=:0 timeout 30 xdotool ${text}`

const run = async (data: Partial<ComputerScriptInput>, env: Record<string, string> = {}) => {
    const script = buildComputerScript({ real: SIZE, shown: SIZE, actions: [], ...data })
    const child = Bun.spawn(['bash', '-c', script], {
        env: { PATH: `${dir}:${process.env.PATH}`, ...env },
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const started = Date.now()
    const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
    ])
    expect(await child.exited).toBe(0)
    const log = readFileSync(at('log'), 'utf8').split('\n').filter(Boolean)
    return {
        ...parseComputerScript(stdout + stderr),
        log,
        actions: log.filter((line) => line !== 'grab' && !line.startsWith('import')),
        ms: Date.now() - started,
    }
}

describe('the one command of a computer step', () => {
    it('reads the size, acts, waits for a still screen and prints the picture', async () => {
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 400 }] })
        expect(result.sizeOutput).toStartWith('1024 768\n')
        expect(result.ran).toHaveLength(1)
        expect(result.stop).toBeNull()
        expect(result.ended).toBe(true)
        expect(result.rest).toBe('')
        expect(Buffer.from(result.shot!.bytes!).subarray(4).toString()).toBe('picture')
        // two equal grabs are enough
        expect(result.log).toEqual([
            'click 1',
            'grab',
            'grab',
            'import -window root -quality 80 jpeg:/tmp/december-computer-shot.jpg',
        ])
        expect(result.ran[0]!.settleMs).toBeLessThan(400)
    })

    it('says how long the size read took, apart from the action', async () => {
        program(
            'xdotool',
            `case "$1" in getdisplaygeometry) sleep 0.15; cat '${at('size')}';; *) :;; esac`
        )
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 0 }] })
        expect(result.sizeOutput).toStartWith('1024 768\n')
        expect(result.sizeMs).toBeGreaterThanOrEqual(140)
        expect(result.sizeMs).toBeLessThan(1000)
        expect(result.ran[0]!.actionMs).toBeLessThan(100)
    })

    it('a screen that never stops moving waits for the cap, not longer', async () => {
        writeFileSync(at('moving'), '')
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 400 }] })
        expect(result.ran[0]!.settleMs).toBeGreaterThanOrEqual(400)
        expect(result.ran[0]!.settleMs).toBeLessThan(1000)
        expect(result.shot?.bytes).not.toBeNull()
    })

    it('with no grabs it waits the fixed time', async () => {
        program('import', 'case "$*" in *gray:*) exit 1;; esac; exit 1')
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 400 }] })
        expect(result.ran[0]!.settleMs).toBeGreaterThanOrEqual(395)
        expect(result.shot).toBeNull()
        expect(result.shotError).toBe('exit code 1')
    })

    it('does nothing on a screen of another size, and says the size', async () => {
        writeFileSync(at('size'), '1600 1000')
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 400 }] })
        expect(result.otherSize).toBe(true)
        expect(result.sizeOutput).toStartWith('1600 1000\n')
        expect(result.log).toEqual([])
    })

    it('goes on when the screen cannot say its size', async () => {
        writeFileSync(at('size'), '')
        const result = await run({ actions: [{ command: act('click 1'), settleMs: 0 }] })
        expect(result.otherSize).toBe(false)
        expect(result.actions).toEqual(['click 1'])
    })

    it('a failed action has its output and its code; a single one takes no picture', async () => {
        const result = await run({ actions: [{ command: act('fails'), settleMs: 400 }] })
        expect(result.stop).toEqual({
            kind: 'failed',
            index: 0,
            exitCode: 3,
            output: 'no display\n',
        })
        expect(result.ran).toEqual([])
        expect(result.shot).toBeNull()
        expect(result.ended).toBe(true)
    })

    it('types a secret from the environment, whatever its name and value', async () => {
        const value = `a "b" $(id) 'c' ${SCRIPT_MARKER}end`
        for (const name of ['TEST_PW', 'from', 'left', 'index']) {
            writeFileSync(at('log'), '')
            const result = await run(
                { actions: [{ command: act(`type -- "$${name}"`), settleMs: 0 }] },
                { [name]: value }
            )
            expect(result.actions).toEqual([`type -- ${value}`])
        }
    })

    it('leaves no files behind', async () => {
        const result = await run({
            actions: [
                {
                    command: `{ printf '%s' "$_dec_dir" > '${at('where')}'; }`,
                    settleMs: 400,
                },
            ],
        })
        expect(result.ran).toHaveLength(1)
        const used = readFileSync(at('where'), 'utf8')
        expect(used).toStartWith('/tmp/december-computer.')
        expect(existsSync(used)).toBe(false)
    })
})

describe('a batch in the sandbox', () => {
    const batch = (actions: ComputerScriptInput['actions']) => run({ actions, batch: true })

    it('runs in order, with one picture at the end', async () => {
        const result = await batch([
            { command: act('one'), settleMs: 400 },
            { command: act('two'), settleMs: 400 },
            { command: act('three'), settleMs: 400 },
        ])
        expect(result.actions).toEqual(['one', 'two', 'three'])
        expect(result.ran).toHaveLength(3)
        expect(result.stop).toBeNull()
        expect(result.log.filter((line) => line.startsWith('import'))).toHaveLength(1)
    })

    it('stops at the first failure, and still takes the picture', async () => {
        const result = await batch([
            { command: act('one'), settleMs: 0 },
            { command: act('fails'), settleMs: 0 },
            { command: act('three'), settleMs: 0 },
        ])
        expect(result.actions).toEqual(['one', 'fails'])
        expect(result.stop).toMatchObject({ kind: 'failed', index: 1, exitCode: 3 })
        expect(result.shot).not.toBeNull()
    })

    it('stops when the screen changes size, with no picture of the old size', async () => {
        const result = await batch([
            { command: act('resizes'), settleMs: 0 },
            { command: act('two'), settleMs: 0 },
        ])
        expect(result.actions).toEqual(['resizes'])
        expect(result.stop).toEqual({
            kind: 'resized',
            index: 0,
            size: { width: 1280, height: 800 },
        })
        expect(result.shot).toBeNull()
    })

    it('goes on when the title of the window has the text, in any case', async () => {
        const result = await batch([
            { command: act('one'), settleMs: 0, check: { titleContains: 'MOUSEPAD' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(result.ran).toHaveLength(2)
        expect(result.stop).toBeNull()
    })

    it('stops when the title does not come', async () => {
        const result = await batch([
            { command: act('one'), settleMs: 0, check: { titleContains: '*$(id)"\'' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(result.actions).toEqual(['one'])
        expect(result.ran).toHaveLength(1)
        expect(result.stop).toEqual({
            kind: 'check',
            index: 0,
            what: 'title',
            title: 'Untitled 1 - Mousepad',
        })
        expect(result.ran[0]!.settleMs).toBeGreaterThanOrEqual(CHECK_WAIT_MS)
    })

    it('checks that the screen changed; a text cursor is no change', async () => {
        const good = await batch([
            { command: act('paints'), settleMs: 0, check: { screen: 'changed' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(good.stop).toBeNull()
        const bad = await batch([
            { command: act('paints'), settleMs: 0 },
            { command: act('nothing'), settleMs: 0, check: { screen: 'changed' } },
            { command: act('three'), settleMs: 0 },
        ])
        expect(bad.stop).toMatchObject({ kind: 'check', index: 1, what: 'changed' })
        writeFileSync(at('screen'), 'A'.repeat(4000))
        const cursor = await batch([
            { command: act('blinks'), settleMs: 0, check: { screen: 'changed' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(cursor.stop).toMatchObject({ kind: 'check', index: 0, what: 'changed' })
    }, 15_000)

    it('checks that the screen did not change', async () => {
        const good = await batch([
            { command: act('blinks'), settleMs: 0, check: { screen: 'unchanged' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(good.stop).toBeNull()
        const bad = await batch([
            { command: act('paints'), settleMs: 0, check: { screen: 'unchanged' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(bad.stop).toMatchObject({ kind: 'check', index: 0, what: 'unchanged' })
    })

    it('a check that cannot see the screen stops the batch', async () => {
        program('import', 'exit 1')
        const result = await batch([
            { command: act('one'), settleMs: 0, check: { screen: 'changed' } },
            { command: act('two'), settleMs: 0 },
        ])
        expect(result.stop).toMatchObject({ kind: 'check', index: 0, what: 'unknown' })
    })
})

describe('the switches of a step', () => {
    const click = [{ command: act('click 1'), settleMs: 300 }]
    /** a program that writes down its call and makes the picture file, the last argument */
    const fastTool = (name: string, bytes = '\\xff\\xd8\\xff\\xe0fast') =>
        program(
            name,
            `for last; do :; done; printf '%s\\n' "${name} $*" >> '${at('log')}'; printf '${bytes}' > "$last"`
        )

    it('with no switch the script is the one of before', () => {
        const plain = buildComputerScript({ real: SIZE, shown: SIZE, actions: click })
        expect(
            buildComputerScript({
                real: SIZE,
                shown: SIZE,
                actions: click,
                settle: 'still',
                quality: 80,
                screenshotTool: 'import',
            })
        ).toBe(plain)
        expect(plain).toContain('import -window root -quality 80 jpeg:')
        expect(plain).not.toContain('_dec_tool')
    })

    it('a fixed settle waits the whole time and takes no grabs', async () => {
        const result = await run({ actions: click, settle: 'fixed' })
        expect(result.ran[0]!.settleMs).toBeGreaterThanOrEqual(295)
        expect(result.log.filter((line) => line === 'grab')).toEqual([])
        expect(result.shot?.bytes).not.toBeNull()
    })

    it('the still settle is never longer than the fixed one on a still screen', async () => {
        const still = await run({ actions: click })
        const fixed = await run({ actions: click, settle: 'fixed' })
        expect(still.ran[0]!.settleMs).toBeLessThan(fixed.ran[0]!.settleMs)
    })

    it('the quality goes to the picture; a bad one is 80', async () => {
        const low = await run({ quality: 60 })
        expect(low.log).toEqual([
            'import -window root -quality 60 jpeg:/tmp/december-computer-shot.jpg',
        ])
        for (const quality of [0, 101, 60.5, Number.NaN]) {
            expect(
                buildComputerScript({ real: SIZE, shown: SIZE, actions: [], quality })
            ).toContain('-quality 80 jpeg:')
        }
    })

    it('a faster program takes the picture when the computer has it', async () => {
        for (const tool of ['ffmpeg', 'maim', 'scrot'] as const) {
            writeFileSync(at('log'), '')
            fastTool(tool)
            const result = await run({ screenshotTool: tool, quality: 60 })
            expect(result.shotTool).toBe(tool)
            expect(Buffer.from(result.shot!.bytes!).subarray(4).toString()).toBe('fast')
            expect(result.log).toHaveLength(1)
            expect(result.log[0]).toStartWith(`${tool} `)
            rmSync(at(tool))
        }
    })

    it('ffmpeg takes the real size and scales to the size the agent sees', () => {
        const script = buildComputerScript({
            real: { width: 1600, height: 1000 },
            shown: { width: 1280, height: 800 },
            actions: [],
            screenshotTool: 'ffmpeg',
            quality: 60,
        })
        expect(script).toContain('-video_size 1600x1000 -i :0 -frames:v 1 -vf scale=1280:800 ')
        expect(script).toContain('-q:v 8 ')
    })

    it('a computer without the program takes the picture as before', async () => {
        // one of the programs that this machine does not have
        const missing = (['maim', 'scrot', 'ffmpeg'] as const).find((tool) => !Bun.which(tool))
        if (!missing) return
        const result = await run({ screenshotTool: missing })
        expect(result.shotTool).toBe('import')
        expect(Buffer.from(result.shot!.bytes!).subarray(4).toString()).toBe('picture')
        expect(result.log).toEqual([
            'import -window root -quality 80 jpeg:/tmp/december-computer-shot.jpg',
        ])
    })

    it('a program that fails, or gives no JPEG, is followed by import', async () => {
        program('maim', `echo "maim $*" >> '${at('log')}'; exit 1`)
        const failed = await run({ screenshotTool: 'maim' })
        expect(failed.shotTool).toBe('import')
        expect(Buffer.from(failed.shot!.bytes!).subarray(4).toString()).toBe('picture')
        writeFileSync(at('log'), '')
        fastTool('maim', 'PNG-not-a-jpeg')
        const wrong = await run({ screenshotTool: 'maim' })
        expect(wrong.shotTool).toBe('import')
        expect(Buffer.from(wrong.shot!.bytes!).subarray(4).toString()).toBe('picture')
        expect(wrong.log.map((line) => line.split(' ')[0])).toEqual(['maim', 'import'])
        rmSync(at('maim'))
    })

    it('maim and scrot do not scale: a scaled picture comes from import', () => {
        for (const screenshotTool of ['maim', 'scrot'] as const) {
            const script = buildComputerScript({
                real: { width: 1600, height: 1000 },
                shown: { width: 1280, height: 800 },
                actions: [],
                screenshotTool,
            })
            expect(script).not.toContain(`${screenshotTool} `)
            expect(script).toContain('import -window root -resize 1280x800! -quality 80 jpeg:')
        }
    })
})

describe('the picture line', () => {
    const line = (size: number, base64: string) =>
        parseComputerScript(`${SCRIPT_MARKER}shot 20 ${size} ${base64}\n${SCRIPT_MARKER}end\n`)

    it('a cut picture, or one that is no jpeg, is not used', () => {
        expect(line(5, Buffer.from([0xff, 0xd8, 1, 2, 3]).toString('base64')).shot?.bytes).toEqual(
            new Uint8Array([0xff, 0xd8, 1, 2, 3])
        )
        expect(line(9, Buffer.from([0xff, 0xd8, 1]).toString('base64')).shot).toEqual({
            bytes: null,
        })
        expect(line(3, Buffer.from('abc').toString('base64')).shot).toEqual({ bytes: null })
        expect(line(3, '').shot).toEqual({ bytes: null })
    })
})
