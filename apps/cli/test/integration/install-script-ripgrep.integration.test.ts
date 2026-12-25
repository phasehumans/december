import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/**
 * Runs the real install.sh against a release server on this computer. The "binary" of the
 * release is a shell script, so the test sees what the installer does with each answer of
 * `december doctor --ripgrep`.
 */
const INSTALL_SH = path.resolve(import.meta.dir, '../../../docs/public/install.sh')
const canRun =
    process.platform !== 'win32' &&
    ['bash', 'curl', 'tar', 'uname'].every((tool) => spawnSync('which', [tool]).status === 0)

const target = (): string | undefined => {
    const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : ''
    if (!arch) return undefined
    if (process.platform === 'linux') return `${arch}-unknown-linux-gnu`
    if (process.platform === 'darwin') return `${arch}-apple-darwin`
    return undefined
}

/** a december that answers --version, and `doctor --ripgrep` as the case says */
const fakeBinary = (doctor: string) => `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "9.9.9"; exit 0; fi
if [ "$1" = "doctor" ] && [ "$2" = "--ripgrep" ]; then
${doctor}
fi
exit 0
`

describe.skipIf(!canRun || !target())('install.sh and ripgrep', () => {
    let root: string
    let server: ReturnType<typeof Bun.serve>
    const releases: Record<string, string> = {}

    const addRelease = (name: string, doctor: string) => {
        const folder = path.join(root, 'release', name)
        fs.mkdirSync(folder, { recursive: true })
        fs.writeFileSync(path.join(folder, 'december'), fakeBinary(doctor), { mode: 0o755 })
        const archive = `december-${target()}.tar.gz`
        spawnSync('tar', ['-czf', archive, 'december'], { cwd: folder })
        const sha = createHash('sha256')
            .update(fs.readFileSync(path.join(folder, archive)))
            .digest('hex')
        fs.writeFileSync(path.join(folder, 'SHASUMS256.txt'), `${sha}  ${archive}\n`)
        releases[name] = folder
    }

    // not spawnSync: the release server of this test must answer while the script runs
    const install = async (name: string) => {
        const home = fs.mkdtempSync(path.join(root, 'home-'))
        const child = Bun.spawn(['bash', INSTALL_SH], {
            env: {
                PATH: process.env.PATH,
                HOME: home,
                SHELL: '/bin/bash',
                NO_COLOR: '1',
                DECEMBER_NO_MODIFY_PATH: '1',
                DECEMBER_INSTALL_DIR: path.join(home, '.december', 'bin'),
                DECEMBER_DOWNLOAD_BASE: `http://127.0.0.1:${server.port}/${name}`,
            },
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [out, err, status] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
        ])
        const output = out + err
        return {
            status,
            output,
            isInstalled: fs.existsSync(path.join(home, '.december', 'bin', 'december')),
        }
    }

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'december-install-'))
        addRelease('ready', 'echo "ripgrep 16.0.0 is ready"; exit 0')
        addRelease('failed', 'echo "ripgrep was not installed: offline" >&2; exit 1')
        // a release from before the step: it prints its doctor report
        addRelease('older', 'echo ""; echo "December CLI Health"; exit 0')
        server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch(request) {
                // /<release>/latest/download/<file>
                const [, name, , , file] = new URL(request.url).pathname.split('/')
                const full = path.join(releases[name ?? ''] ?? root, file ?? 'none')
                return fs.existsSync(full)
                    ? new Response(Bun.file(full))
                    : new Response('', { status: 404 })
            },
        })
    })

    afterAll(() => {
        server?.stop(true)
        fs.rmSync(root, { recursive: true, force: true })
    })

    test('shows the line of the binary when ripgrep is ready', async () => {
        const run = await install('ready')
        expect(run.status).toBe(0)
        expect(run.output).toContain('ripgrep 16.0.0 is ready')
        expect(run.output).toContain('december installed')
    })

    test('a failed ripgrep step prints one line and the install goes on', async () => {
        const run = await install('failed')
        expect(run.status).toBe(0)
        expect(run.isInstalled).toBe(true)
        expect(run.output.match(/ripgrep/g)).toHaveLength(1)
        expect(run.output).toContain(
            'ripgrep was not installed. December downloads it on the first start.'
        )
        expect(run.output).toContain('december installed')
    })

    test('an older release without the step installs with no ripgrep line', async () => {
        const run = await install('older')
        expect(run.status).toBe(0)
        expect(run.isInstalled).toBe(true)
        expect(run.output).not.toContain('ripgrep')
        expect(run.output).not.toContain('Health')
    })
})
