import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { ENVIRONMENT_TOOL_NAMES, formatEnvironmentBlock, readTopOfTree } from '@december/agent'
import { afterAll, describe, expect, it, mock } from 'bun:test'

import {
    buildTreeLines,
    environmentProbeCommand,
    parseEnvironmentProbe,
    probeSandboxEnvironment,
} from '../../src/sandbox-environment'

const M = '__DECEMBER_ENV__'

const probeOutput = (parts: {
    facts?: string[]
    status?: string[] | null
    tools?: string
    tree?: string[]
    end?: boolean
}): string => {
    const lines = [
        'a line the login shell printed',
        `${M} facts`,
        ...(parts.facts ?? ['os=Ubuntu 22.04.4 LTS', 'kernel=Linux', 'git=yes', 'branch=main']),
    ]
    if (parts.status) lines.push(`${M} status`, ...parts.status)
    lines.push(`${M} tools`, parts.tools ?? 'git rg node ')
    lines.push(`${M} tree`, ...(parts.tree ?? ['N\t0']))
    if (parts.end !== false) lines.push(`${M} end`)
    return lines.join('\n') + '\n'
}

describe('P3: parseEnvironmentProbe', () => {
    it('reads the platform, the shell, the git facts, the status and the tools', () => {
        const info = parseEnvironmentProbe(
            probeOutput({
                facts: [
                    'os=Ubuntu 22.04.4 LTS',
                    'kernel=Linux',
                    'git=yes',
                    'branch=december/fix-login',
                    'default=origin/main',
                ],
                status: [' M src/app.ts', '?? notes.txt', ''],
                tools: 'node git bun jq rg pnpm not-in-the-list ',
                tree: ['T\tf\tpackage.json', 'T\td\tsrc', 'C\tf\tsrc/app.ts', 'N\t2', 'K\t1\tsrc'],
            })
        )
        expect(info).toEqual({
            shell: 'bash',
            platform: 'Ubuntu 22.04.4 LTS (linux)',
            isGitRepo: true,
            branch: 'december/fix-login',
            defaultBranch: 'main',
            // the first column of a status line is kept
            gitStatus: ' M src/app.ts\n?? notes.txt',
            // the order of ENVIRONMENT_TOOL_NAMES, and only names of that list
            tools: ['git', 'rg', 'jq', 'node', 'bun', 'pnpm'],
            tree: ['src/', '  app.ts', 'package.json'],
        })
    })

    it('says clean for a repository with no changes, and names no branch on a detached head', () => {
        const info = parseEnvironmentProbe(
            probeOutput({
                facts: ['os=Debian GNU/Linux 12', 'kernel=Linux', 'git=yes', 'branch=', 'default='],
                status: [''],
            })
        )
        expect(info?.isGitRepo).toBe(true)
        expect(info?.gitStatus).toBe('')
        expect(info?.branch).toBeUndefined()
        expect(info?.defaultBranch).toBeUndefined()
        expect(formatEnvironmentBlock('/workspace', info)).toContain(
            'Git status at the start of the session: clean'
        )
    })

    it('leaves the status out when git gave none in time', () => {
        const info = parseEnvironmentProbe(probeOutput({ status: null }))
        expect(info?.isGitRepo).toBe(true)
        expect(info?.gitStatus).toBeUndefined()
    })

    it('reads a folder that is no git repository', () => {
        const info = parseEnvironmentProbe(
            probeOutput({ facts: ['os=', 'kernel=Linux', 'git=no'], tools: '' })
        )
        expect(info?.isGitRepo).toBe(false)
        expect(info?.platform).toBe('linux')
        expect(info?.branch).toBeUndefined()
        expect(info?.tools).toEqual([])
        expect(formatEnvironmentBlock('/workspace', info)).toContain('Git repository: no')
    })

    it('gives nothing for an output that was cut, is empty or is no probe output', () => {
        expect(parseEnvironmentProbe(probeOutput({ end: false }))).toBeUndefined()
        expect(parseEnvironmentProbe('')).toBeUndefined()
        expect(parseEnvironmentProbe('bash: cd: command not found\n')).toBeUndefined()
        expect(parseEnvironmentProbe(`${M} nodir\n`)).toBeUndefined()
        expect(parseEnvironmentProbe(undefined as any)).toBeUndefined()
    })

    it('passes a long status on whole: the prompt cuts it at 40 lines and counts the rest', () => {
        const status = Array.from({ length: 55 }, (_, i) => ` M file-${i}.ts`)
        const info = parseEnvironmentProbe(probeOutput({ status }))
        const block = formatEnvironmentBlock('/workspace', info)
        expect(block).toContain(' M file-39.ts')
        expect(block).not.toContain(' M file-40.ts')
        expect(block).toContain('... 15 more')
    })
})

describe('P3: buildTreeLines', () => {
    it('puts folders first and children under their folder', () => {
        const lines = buildTreeLines([
            'T\tf\tzeta.txt',
            'T\td\tsrc',
            'T\tf\talpha.txt',
            'T\td\tdocs',
            'C\tf\tsrc/b.ts',
            'C\td\tsrc/lib',
            'C\tf\tdocs/readme.md',
            'N\t4',
            'K\t2\tsrc',
            'K\t1\tdocs',
        ])
        expect(lines).toEqual([
            'docs/',
            '  readme.md',
            'src/',
            '  lib/',
            '  b.ts',
            'alpha.txt',
            'zeta.txt',
        ])
    })

    it('shares the room between the folders and counts what it left out', () => {
        const rows = ['T\td\ta', 'T\td\tb']
        for (let i = 0; i < 10; i++) rows.push(`C\tf\ta/file-${i}`)
        rows.push('C\tf\tb/only', 'N\t2', 'K\t10\ta', 'K\t1\tb')
        // 8 entries: 2 for the top, 3 for each folder
        const lines = buildTreeLines(rows, 8)
        expect(lines).toEqual([
            'a/',
            '  file-0',
            '  file-1',
            '  file-2',
            '  ... 7 more',
            'b/',
            '  only',
        ])
    })

    it('uses the real counts of a folder that the probe did not list whole', () => {
        const rows = ['T\td\tbig', 'C\tf\tbig/one', 'C\tf\tbig/two', 'N\t5000', 'K\t90000\tbig']
        const lines = buildTreeLines(rows, 2)
        // one top entry was listed of 5000, and the folder has 90000 entries
        expect(lines).toEqual(['big/', '  one', '  ... 89999 more', '... 4998 more'])
    })

    it('gives no lines for an empty folder', () => {
        expect(buildTreeLines(['N\t0'])).toEqual([])
        expect(buildTreeLines([])).toEqual([])
    })
})

describe('P3: probeSandboxEnvironment', () => {
    it('runs one command and gives the facts', async () => {
        const exec = mock(async () => ({ exitCode: 0, output: probeOutput({}) }))
        const info = await probeSandboxEnvironment({ workspaceDir: '/workspace', exec })
        expect(exec).toHaveBeenCalledTimes(1)
        expect(info?.shell).toBe('bash')
        expect(info?.tools).toEqual(['git', 'rg', 'node'])
    })

    it('gives nothing, and does not throw, when the sandbox is not connected', async () => {
        const exec = mock(async () => {
            throw new Error('the sandbox is not connected')
        })
        expect(await probeSandboxEnvironment({ workspaceDir: '/workspace', exec })).toBeUndefined()
    })

    it('gives nothing when the command ran into its time limit or printed nothing', async () => {
        const timeout = Object.assign(new Error('deadline exceeded'), { name: 'TimeoutError' })
        expect(
            await probeSandboxEnvironment({
                workspaceDir: '/workspace',
                exec: async () => {
                    throw timeout
                },
            })
        ).toBeUndefined()
        expect(
            await probeSandboxEnvironment({
                workspaceDir: '/workspace',
                exec: async () => ({ exitCode: 1, output: '' }),
            })
        ).toBeUndefined()
    })

    it('asks about every tool of the list and quotes the folder', () => {
        const command = environmentProbeCommand("/workspace/it's here")
        for (const name of ENVIRONMENT_TOOL_NAMES) expect(command).toContain(` ${name}`)
        expect(command).toContain(`cd '/workspace/it'\\''s here'`)
        // a tool name that is no plain word never reaches the shell
        expect(environmentProbeCommand('/workspace', ['git', 'x; rm -f y'])).not.toContain('rm -f')
    })
})

// the real command, run with this machine's bash on a folder made for the test (no sandbox)
const canRunLocally =
    process.platform === 'linux' &&
    spawnSync('bash', ['-c', 'find . -maxdepth 0 -printf x >/dev/null && command -v awk'])
        .status === 0

describe.skipIf(!canRunLocally)('P3: the probe command on a real folder', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'december-env-probe-'))
    const write = (file: string, text = 'x\n') => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
    const runProbe = (dir: string) =>
        spawnSync('bash', ['-c', environmentProbeCommand(dir)], { encoding: 'utf8' }).stdout

    afterAll(() => {
        fs.rmSync(root, { recursive: true, force: true })
    })

    it('gives the same tree as the terminal (readTopOfTree), with the same folders skipped', () => {
        write('package.json')
        write('README.md')
        write('src/index.ts')
        write('src/lib/deep/hidden.ts')
        write('docs/guide.md')
        write('node_modules/pkg/index.js')
        write('dist/out.js')
        write('.git/config')
        write('.github/workflows/ci.yml')
        write('.env')
        write('src/.cache/x')
        write('src/node_modules/y/z.js')
        fs.mkdirSync(path.join(root, 'empty'))

        const info = parseEnvironmentProbe(runProbe(root))
        expect(info?.tree).toEqual(readTopOfTree(root))
        expect(info?.tree).toContain('.github/')
        expect(info?.tree).not.toContain('node_modules/')
        expect(info?.tree).not.toContain('.env')
        expect(info?.tree?.join('\n')).not.toContain('hidden.ts')
        expect(info?.isGitRepo).toBe(false)
        expect(info?.shell).toBe('bash')
        expect(info?.platform).toContain('(linux)')
    })

    it('gives the same capped tree as the terminal for a folder with many entries', () => {
        for (let i = 0; i < 150; i++) write(`many/file-${String(i).padStart(3, '0')}.txt`)
        for (let i = 0; i < 150; i++) write(`other/file-${String(i).padStart(3, '0')}.txt`)
        const info = parseEnvironmentProbe(runProbe(root))
        expect(info?.tree).toEqual(readTopOfTree(root))
        expect(info?.tree?.some((line) => /^ {2}\.\.\. \d+ more$/.test(line))).toBe(true)
    })

    it('gives nothing for a folder that does not exist', () => {
        expect(parseEnvironmentProbe(runProbe(path.join(root, 'no-such-folder')))).toBeUndefined()
    })
})
