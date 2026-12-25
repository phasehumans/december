import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import {
    readClipboardPicture,
    type CommandResult,
    type ReadClipboardPictureOptions,
} from '../../src/utils/clipboard-image'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

const ok = (stdout: Buffer | string = ''): CommandResult => ({
    status: 'ok',
    stdout: Buffer.from(stdout),
})
const failed: CommandResult = { status: 'failed', stdout: Buffer.alloc(0) }
const missing: CommandResult = { status: 'missing', stdout: Buffer.alloc(0) }
const timeout: CommandResult = { status: 'timeout', stdout: Buffer.alloc(0) }

type Answer = CommandResult | ((args: string[]) => CommandResult)

let dir = ''
beforeEach(() => {
    dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'december-clip-test-')), 'pictures')
})
afterEach(() => {
    fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})

/** a computer with the programs of `programs`; every other program is not installed */
const computer = (
    programs: Record<string, Answer>,
    options: Partial<ReadClipboardPictureOptions> = {}
) => {
    const calls: Array<{ command: string; args: string[]; timeoutMs: number }> = []
    const read = () =>
        readClipboardPicture({
            dir,
            name: () => 'p',
            env: {},
            isWsl: false,
            ...options,
            run: async (command, args, timeoutMs) => {
                calls.push({ command, args, timeoutMs })
                const answer = programs[command] ?? missing
                return typeof answer === 'function' ? answer(args) : answer
            },
        })
    return { calls, read, commands: () => calls.map((call) => call.command) }
}

const saved = (name: string) => fs.readFileSync(path.join(dir, name))

describe('a picture from the clipboard', () => {
    describe('macOS', () => {
        it('uses pngpaste when it is installed', async () => {
            const mac = computer(
                {
                    pngpaste: (args) => {
                        fs.writeFileSync(args[0]!, PNG)
                        return ok()
                    },
                },
                { platform: 'darwin' }
            )
            expect(await mac.read()).toEqual({ kind: 'picture', path: path.join(dir, 'p.png') })
            expect(saved('p.png')).toEqual(PNG)
            expect(mac.commands()).toEqual(['pngpaste'])
        })

        it('uses osascript when pngpaste is not installed', async () => {
            const mac = computer(
                {
                    osascript: (args) => {
                        const line = args.find((arg) => arg.includes('open for access'))!
                        fs.writeFileSync(line.match(/POSIX file "(.+)" with/)![1]!, PNG)
                        return ok()
                    },
                },
                { platform: 'darwin' }
            )
            expect(await mac.read()).toEqual({ kind: 'picture', path: path.join(dir, 'p.png') })
            expect(mac.commands()).toEqual(['pngpaste', 'osascript'])
            expect(mac.calls[1]!.args).toContain('set png to (the clipboard as «class PNGf»)')
        })

        it('finds no picture when the clipboard has text only', async () => {
            // pngpaste and the script both end with an error for text
            expect(await computer({ pngpaste: failed }, { platform: 'darwin' }).read()).toEqual({
                kind: 'none',
            })
            expect(await computer({ osascript: failed }, { platform: 'darwin' }).read()).toEqual({
                kind: 'none',
            })
        })
    })

    describe('Linux', () => {
        const wayland = { platform: 'linux' as const, env: { WAYLAND_DISPLAY: 'wayland-0' } }
        const x11 = { platform: 'linux' as const, env: { DISPLAY: ':0' } }

        it('reads a png with wl-paste on Wayland', async () => {
            const linux = computer(
                {
                    'wl-paste': (args) =>
                        args[0] === '--list-types' ? ok('text/html\nimage/png\n') : ok(PNG),
                },
                wayland
            )
            expect(await linux.read()).toEqual({ kind: 'picture', path: path.join(dir, 'p.png') })
            expect(saved('p.png')).toEqual(PNG)
            expect(linux.calls[1]!.args).toEqual(['--type', 'image/png'])
        })

        it('reads a jpeg when the clipboard has no png', async () => {
            const linux = computer(
                {
                    'wl-paste': (args) =>
                        args[0] === '--list-types' ? ok('image/jpeg\n') : ok(JPEG),
                },
                wayland
            )
            expect(await linux.read()).toEqual({ kind: 'picture', path: path.join(dir, 'p.jpg') })
        })

        it('reads a png with xclip on X11', async () => {
            const linux = computer(
                {
                    xclip: (args) =>
                        args.includes('TARGETS') ? ok('TARGETS\nimage/png\nimage/bmp\n') : ok(PNG),
                },
                x11
            )
            expect(await linux.read()).toEqual({ kind: 'picture', path: path.join(dir, 'p.png') })
            expect(linux.calls[1]!.args).toEqual([
                '-selection',
                'clipboard',
                '-t',
                'image/png',
                '-o',
            ])
        })

        it('uses xclip when a Wayland session has no wl-paste but has X11', async () => {
            const linux = computer(
                { xclip: (args) => (args.includes('TARGETS') ? ok('image/png\n') : ok(PNG)) },
                { platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' } }
            )
            expect((await linux.read()).kind).toBe('picture')
            expect(linux.commands()).toEqual(['wl-paste', 'xclip', 'xclip'])
        })

        it('finds no picture when the clipboard has text only, and reads nothing', async () => {
            const linux = computer({ 'wl-paste': ok('text/plain\nUTF8_STRING\n') }, wayland)
            expect(await linux.read()).toEqual({ kind: 'none' })
            expect(linux.calls).toHaveLength(1)
            // an empty clipboard is an error of xclip
            expect(await computer({ xclip: failed }, x11).read()).toEqual({ kind: 'none' })
            expect(fs.existsSync(dir)).toBe(false)
        })

        it('does not save bytes that are no picture', async () => {
            const linux = computer(
                {
                    'wl-paste': (args) =>
                        args[0] === '--list-types' ? ok('image/png\n') : ok('not a picture'),
                },
                wayland
            )
            expect(await linux.read()).toEqual({ kind: 'none' })
        })

        it('says which program to install when there is none', async () => {
            expect(await computer({}, wayland).read()).toEqual({
                kind: 'no-tool',
                message: 'Install wl-clipboard to paste a picture.',
            })
            expect(await computer({}, x11).read()).toEqual({
                kind: 'no-tool',
                message: 'Install xclip to paste a picture.',
            })
            const noDisplay = computer({}, { platform: 'linux' })
            expect(await noDisplay.read()).toEqual({
                kind: 'no-tool',
                message: 'No clipboard with pictures in this session.',
            })
            expect(noDisplay.calls).toEqual([])
        })
    })

    describe('Windows and WSL', () => {
        it('reads the picture as base64 text from PowerShell on Windows', async () => {
            const windows = computer(
                { powershell: ok(`${PNG.toString('base64')}\r\n`) },
                { platform: 'win32' }
            )
            expect(await windows.read()).toEqual({
                kind: 'picture',
                path: path.join(dir, 'p.png'),
            })
            expect(saved('p.png')).toEqual(PNG)
            const { args, timeoutMs } = windows.calls[0]!
            expect(args.slice(0, 4)).toEqual(['-NoProfile', '-NonInteractive', '-Sta', '-Command'])
            expect(args[4]).toContain('[System.Windows.Forms.Clipboard]::GetImage()')
            expect(timeoutMs).toBe(10_000)
        })

        it('uses the PowerShell of Windows in WSL, before the Linux programs', async () => {
            const wsl = computer(
                { 'powershell.exe': ok(PNG.toString('base64')) },
                { platform: 'linux', isWsl: true, env: { WAYLAND_DISPLAY: 'wayland-0' } }
            )
            expect((await wsl.read()).kind).toBe('picture')
            expect(wsl.commands()).toEqual(['powershell.exe'])
        })

        it('finds no picture when the clipboard has text only', async () => {
            // the script ends with exit code 3
            expect(await computer({ powershell: failed }, { platform: 'win32' }).read()).toEqual({
                kind: 'none',
            })
        })

        it('says so when there is no PowerShell', async () => {
            expect(await computer({}, { platform: 'win32' }).read()).toEqual({
                kind: 'no-tool',
                message: 'PowerShell is needed to paste a picture.',
            })
            expect(await computer({}, { platform: 'linux', isWsl: true }).read()).toEqual({
                kind: 'no-tool',
                message: 'powershell.exe is needed to paste a picture.',
            })
        })
    })

    it('gives up when a program does not answer in time, on every system', async () => {
        const slow = { kind: 'timeout' as const, message: 'The clipboard did not answer in time.' }
        expect(await computer({ pngpaste: timeout }, { platform: 'darwin' }).read()).toEqual(slow)
        expect(await computer({ osascript: timeout }, { platform: 'darwin' }).read()).toEqual(slow)
        expect(
            await computer(
                { 'wl-paste': timeout },
                { platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0' } }
            ).read()
        ).toEqual(slow)
        expect(
            await computer(
                { xclip: (args) => (args.includes('TARGETS') ? ok('image/png\n') : timeout) },
                { platform: 'linux', env: { DISPLAY: ':0' } }
            ).read()
        ).toEqual(slow)
        expect(await computer({ powershell: timeout }, { platform: 'win32' }).read()).toEqual(slow)
    })

    it('stops a real program that hangs, and does not wait for it', async () => {
        if (process.platform === 'win32') return
        // xclip here is a script that never ends: the real runner must stop it
        const bin = path.join(path.dirname(dir), 'bin')
        fs.mkdirSync(bin)
        fs.writeFileSync(path.join(bin, 'xclip'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 })
        const oldPath = process.env.PATH
        process.env.PATH = `${bin}${path.delimiter}${oldPath}`
        const start = Date.now()
        try {
            const result = await readClipboardPicture({
                dir,
                platform: 'linux',
                isWsl: false,
                env: { DISPLAY: ':0' },
            })
            expect(result.kind).toBe('timeout')
        } finally {
            process.env.PATH = oldPath
        }
        expect(Date.now() - start).toBeLessThan(6000)
    }, 10_000)

    it('names a program that is not installed as missing with the real runner', async () => {
        const oldPath = process.env.PATH
        process.env.PATH = path.dirname(dir)
        try {
            const result = await readClipboardPicture({
                dir,
                platform: 'linux',
                isWsl: false,
                env: { DISPLAY: ':0' },
            })
            expect(result).toEqual({
                kind: 'no-tool',
                message: 'Install xclip to paste a picture.',
            })
        } finally {
            process.env.PATH = oldPath
        }
    })
})
