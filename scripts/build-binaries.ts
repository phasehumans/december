/**
 * Build the standalone December CLI binaries that the curl and PowerShell installers download.
 *
 *   bun scripts/build-binaries.ts                     all targets, into dist/binaries
 *   bun scripts/build-binaries.ts --target <triple>   one target (can repeat)
 *   bun scripts/build-binaries.ts --out <dir>         another output folder
 *
 * Output: one archive for each target and SHASUMS256.txt. The installers
 * (apps/docs/public/install.sh and install.ps1) read these exact file names.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

interface Target {
    /** Bun cross-compile target */
    bun: string
    /** Name used in the archive file name */
    triple: string
    windows?: boolean
}

// x64 builds use Bun "baseline", so they also start on CPUs without AVX2.
const TARGETS: Target[] = [
    { bun: 'bun-linux-x64-baseline', triple: 'x86_64-unknown-linux-gnu' },
    { bun: 'bun-linux-arm64', triple: 'aarch64-unknown-linux-gnu' },
    { bun: 'bun-darwin-x64-baseline', triple: 'x86_64-apple-darwin' },
    { bun: 'bun-darwin-arm64', triple: 'aarch64-apple-darwin' },
    { bun: 'bun-windows-x64-baseline', triple: 'x86_64-pc-windows-msvc', windows: true },
]

const repoRoot = path.resolve(import.meta.dir, '..')
const cliDir = path.join(repoRoot, 'apps', 'cli')

const args = process.argv.slice(2)
const readFlag = (name: string): string[] => {
    const values: string[] = []
    for (let i = 0; i < args.length; i++) {
        if (args[i] === name && args[i + 1]) values.push(args[i + 1] as string)
    }
    return values
}

const outDir = path.resolve(readFlag('--out')[0] ?? path.join(repoRoot, 'dist', 'binaries'))
const wanted = readFlag('--target')
const targets = wanted.length ? TARGETS.filter((t) => wanted.includes(t.triple)) : TARGETS

if (wanted.length && targets.length !== wanted.length) {
    console.error(`Unknown target. Known targets: ${TARGETS.map((t) => t.triple).join(', ')}`)
    process.exit(1)
}

const run = async (cmd: string[], cwd: string): Promise<void> => {
    const proc = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
    const code = await proc.exited
    if (code !== 0) {
        throw new Error(`Command failed (${code}): ${cmd.join(' ')}`)
    }
}

const hasTool = (name: string): boolean => Bun.which(name) !== null

const hostTriple = (): string | undefined => {
    const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : ''
    if (!arch) return undefined
    if (process.platform === 'linux') return `${arch}-unknown-linux-gnu`
    if (process.platform === 'darwin') return `${arch}-apple-darwin`
    if (process.platform === 'win32') return `${arch}-pc-windows-msvc`
    return undefined
}

const pkg = await Bun.file(path.join(cliDir, 'package.json')).json()
const version: string = pkg.version

await fs.mkdir(outDir, { recursive: true })
const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'december-binaries-'))
const checksums: string[] = []

try {
    for (const target of targets) {
        const exeName = target.windows ? 'december.exe' : 'december'
        const buildDir = path.join(workDir, target.triple)
        await fs.mkdir(buildDir, { recursive: true })
        const exePath = path.join(buildDir, exeName)

        console.log(`\nBuilding ${target.triple} (${target.bun})`)
        await run(
            [
                'bun',
                'build',
                './src/index.ts',
                '--compile',
                '--minify',
                '--sourcemap=none',
                // A compiled Bun program reads .env and bunfig.toml (with its preload
                // code) from the folder it runs in. December runs inside the user's
                // project, so both must stay off.
                '--no-compile-autoload-dotenv',
                '--no-compile-autoload-bunfig',
                // The updater reads this to know it runs as a standalone binary.
                '--define',
                'process.env.DECEMBER_STANDALONE="1"',
                `--target=${target.bun}`,
                `--outfile=${exePath}`,
            ],
            cliDir
        )

        if (target.triple === hostTriple()) {
            const proc = Bun.spawn([exePath, '--version'], { stdout: 'pipe', stderr: 'pipe' })
            const printed = (await new Response(proc.stdout).text()).trim()
            if ((await proc.exited) !== 0 || !printed.includes(version)) {
                throw new Error(`${exePath} --version printed "${printed}", expected ${version}`)
            }
            console.log(`Checked: runs on this machine and prints ${version}`)
        }

        const archive = `december-${target.triple}.${target.windows ? 'zip' : 'tar.gz'}`
        const archivePath = path.join(outDir, archive)
        await fs.rm(archivePath, { force: true })

        if (!target.windows) {
            await run(['tar', '-czf', archivePath, '-C', buildDir, exeName], repoRoot)
        } else if (hasTool('zip')) {
            await run(['zip', '-j', '-q', '-9', archivePath, exePath], repoRoot)
        } else if (hasTool('python3')) {
            await run(
                [
                    'python3',
                    '-c',
                    'import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:\n    z.write(sys.argv[2], "december.exe")',
                    archivePath,
                    exePath,
                ],
                repoRoot
            )
        } else {
            throw new Error('Install zip or python3 to pack the Windows binary')
        }

        const hash = createHash('sha256')
            .update(await fs.readFile(archivePath))
            .digest('hex')
        checksums.push(`${hash}  ${archive}`)
        const sizeMb = ((await fs.stat(archivePath)).size / 1024 / 1024).toFixed(1)
        console.log(`Packed ${archive} (${sizeMb} MB)`)
    }

    // A partial build must not replace the checksums of archives it did not rebuild.
    if (targets.length === TARGETS.length) {
        await Bun.write(path.join(outDir, 'SHASUMS256.txt'), checksums.join('\n') + '\n')
        console.log(`\nWrote SHASUMS256.txt for v${version} in ${outDir}`)
    } else {
        console.log('\nPartial build: SHASUMS256.txt not written. Checksums:')
        console.log(checksums.join('\n'))
    }
} finally {
    await fs.rm(workDir, { recursive: true, force: true })
}
