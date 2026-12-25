import * as child_process from 'child_process'
import * as os from 'os'

import { afterEach, beforeEach, describe, expect, it, type Mock, spyOn } from 'bun:test'

import { COMMANDS } from '../../src/commands/commands'
import { clipboardToast, writeToClipboard } from '../../src/utils/clipboard'

const ENV_KEYS = ['WSL_DISTRO_NAME', 'SSH_CONNECTION', 'SSH_TTY'] as const
const TEXT = '✓ → ─│ é こんにちは 🎉'

const OK = { status: 0 }
const EXIT_1 = { status: 1 }
const MISSING = { status: null, error: new Error('ENOENT') }
const TIMEOUT = { status: null, error: new Error('ETIMEDOUT') }

// no test here touches the real clipboard: programs and terminal output are both replaced
describe('Clipboard Helper (Unit)', () => {
    let spawn: Mock<typeof child_process.spawnSync>
    let platform: Mock<typeof os.platform>
    let release: Mock<typeof os.release>
    let write: Mock<typeof process.stdout.write>
    const savedEnv: Record<string, string | undefined> = {}
    const savedTty = process.stdout.isTTY

    const setup = (
        name: NodeJS.Platform,
        results: Record<string, object>,
        { tty = true, env = {} }: { tty?: boolean; env?: Record<string, string> } = {}
    ) => {
        platform.mockReturnValue(name)
        process.stdout.isTTY = tty
        Object.assign(process.env, env)
        spawn.mockImplementation(((command: string) => results[command] ?? MISSING) as any)
    }
    const programs = () => spawn.mock.calls.map((call) => call[0])

    beforeEach(() => {
        for (const key of ENV_KEYS) {
            savedEnv[key] = process.env[key]
            delete process.env[key]
        }
        spawn = spyOn(child_process, 'spawnSync')
        platform = spyOn(os, 'platform')
        release = spyOn(os, 'release').mockReturnValue('6.8.0-generic')
        write = spyOn(process.stdout, 'write').mockReturnValue(true)
    })

    afterEach(() => {
        for (const mock of [spawn, platform, release, write]) mock.mockRestore()
        process.stdout.isTTY = savedTty
        for (const key of ENV_KEYS) {
            if (savedEnv[key] === undefined) delete process.env[key]
            else process.env[key] = savedEnv[key]
        }
    })

    it('sends text outside ASCII through PowerShell as UTF-8 on WSL', () => {
        setup('linux', { 'powershell.exe': OK }, { env: { WSL_DISTRO_NAME: 'Ubuntu' } })

        expect(writeToClipboard(TEXT)).toBe('copied')
        expect(programs()).toEqual(['powershell.exe'])
        const [, args, options] = spawn.mock.calls[0] as any
        expect(options.input).toBe(TEXT)
        expect(args.at(-1)).toContain('[Text.Encoding]::UTF8')
        // the text goes through the input only, never through the command line
        expect(args.join(' ')).not.toContain(TEXT)
        expect(write).toHaveBeenCalledWith(
            `\x1b]52;c;${Buffer.from(TEXT, 'utf8').toString('base64')}\x07`
        )
    })

    it('sends ASCII text to clip.exe as UTF-16LE without a BOM on WSL', () => {
        setup('linux', { 'clip.exe': OK })
        release.mockReturnValue('5.15.0-microsoft-standard-WSL2')

        expect(writeToClipboard('a\nb')).toBe('copied')
        expect(programs()).toEqual(['clip.exe'])
        expect((spawn.mock.calls[0] as any)[2].input).toEqual(Buffer.from('a\r\nb', 'utf16le'))
    })

    it('never gives clip.exe text outside ASCII, not even one letter', () => {
        // on Windows, clip.exe reads a lone "é" in UTF-16LE as another letter
        setup('linux', { 'clip.exe': OK, 'powershell.exe': OK })
        release.mockReturnValue('5.15.0-microsoft-standard-WSL2')

        for (const text of ['é', 'a é', 'line\n• item']) {
            spawn.mockClear()
            expect(writeToClipboard(text)).toBe('copied')
            expect(programs()).toEqual(['powershell.exe'])
            // PowerShell reads UTF-8, and Windows line ends
            expect((spawn.mock.calls[0] as any)[2].input).toBe(text.replace(/\n/g, '\r\n'))
        }
    })

    it('uses the same two programs on Windows', () => {
        setup('win32', { clip: OK, powershell: OK })
        expect(writeToClipboard('plain')).toBe('copied')
        expect(writeToClipboard(TEXT)).toBe('copied')
        expect(programs()).toEqual(['clip', 'powershell'])
    })

    it('gives each program a time limit and does not wait on its output', () => {
        for (const [name, program] of [
            ['darwin', 'pbcopy'],
            ['win32', 'powershell'],
            ['linux', 'xclip'],
            ['linux', 'xsel'],
        ] as const) {
            setup(name, { [program]: OK })
            expect(writeToClipboard(TEXT)).toBe('copied')
            expect((spawn.mock.lastCall as any)[0]).toBe(program)
        }
        for (const call of spawn.mock.calls as any[]) {
            expect(call[2].timeout).toBeGreaterThan(0)
            expect(call[2].stdio).toEqual(['pipe', 'ignore', 'ignore'])
        }
    })

    it('tries xsel when xclip is missing, fails or hangs', () => {
        for (const xclip of [MISSING, EXIT_1, TIMEOUT]) {
            spawn.mockClear()
            setup('linux', { xclip, xsel: OK })
            expect(writeToClipboard(TEXT)).toBe('copied')
            expect(programs()).toEqual(['xclip', 'xsel'])
        }
    })

    for (const [label, result] of [
        ['is missing', MISSING],
        ['exits with an error', EXIT_1],
        ['hangs', TIMEOUT],
    ] as const) {
        it(`does not claim a copy when the program ${label}`, () => {
            const all = { pbcopy: result, powershell: result, xclip: result, xsel: result }
            for (const name of ['darwin', 'win32', 'linux'] as const) {
                // a terminal got the text, but it gives no answer
                setup(name, all, { tty: true })
                expect(writeToClipboard(TEXT)).toBe('sent')
                setup(name, all, { tty: false })
                expect(writeToClipboard(TEXT)).toBe('failed')
            }
            const wsl = { 'clip.exe': result, 'powershell.exe': result }
            for (const text of ['plain', TEXT]) {
                setup('linux', wsl, { tty: true, env: { WSL_DISTRO_NAME: 'x' } })
                expect(writeToClipboard(text)).toBe('sent')
                setup('linux', wsl, { tty: false, env: { WSL_DISTRO_NAME: 'x' } })
                expect(writeToClipboard(text)).toBe('failed')
            }
            delete process.env.WSL_DISTRO_NAME
        })
    }

    it('reports failure when the program cannot start and the terminal write throws', () => {
        setup('darwin', {})
        spawn.mockImplementation(() => {
            throw new Error('spawn failed')
        })
        write.mockImplementation(() => {
            throw new Error('write failed')
        })
        expect(writeToClipboard(TEXT)).toBe('failed')
    })

    it('does not count a copy on the remote machine over SSH', () => {
        setup('darwin', { pbcopy: OK }, { env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' } })
        expect(writeToClipboard(TEXT)).toBe('sent')
    })

    it('does nothing for empty text', () => {
        setup('darwin', { pbcopy: OK })
        expect(writeToClipboard('')).toBe('failed')
        expect(spawn).not.toHaveBeenCalled()
        expect(write).not.toHaveBeenCalled()
    })

    it('picks the toast from the result', () => {
        expect(clipboardToast('copied', 'Copied it.')).toEqual({
            message: 'Copied it.',
            variant: 'success',
        })
        expect(clipboardToast('sent', 'Copied it.')).toEqual({
            message: 'Sent to the terminal clipboard.',
            variant: 'info',
        })
        expect(clipboardToast('failed', 'Copied it.')).toEqual({
            message: 'Could not copy to the clipboard.',
            variant: 'error',
        })
    })

    it('shows the real result from the /copy command', async () => {
        const copy = COMMANDS.find((c) => c.name === 'copy')
        const show = async () => {
            const toasts: { message: string }[] = []
            await copy?.action?.({
                agent: { messages: [{ role: 'assistant', content: TEXT }] },
                toast: { show: (toast: { message: string }) => toasts.push(toast) },
            } as any)
            return toasts.map((t) => t.message)
        }
        setup('darwin', { pbcopy: OK })
        expect(await show()).toEqual(['Copied last planner response to clipboard!'])
        setup('darwin', { pbcopy: EXIT_1 }, { tty: false })
        expect(await show()).toEqual(['Could not copy to the clipboard.'])
    })
})
