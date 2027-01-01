import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'bun:test'

import {
    DELETE_WORKSPACE_FILE_SCRIPT,
    RENAME_WORKSPACE_FILE_SCRIPT,
    WRITE_WORKSPACE_FILE_SCRIPT,
    hasWorkspaceScriptLine,
} from '../../src/modules/session/session.utils'
import {
    buildFileSearchCommand,
    buildFileSearchEnvs,
    FILE_SEARCH_LIMIT,
    parseFileSearchOutput,
} from '../../src/modules/sessioncommand/sessioncommand.utils'

// the Editor's Explorer: new file, delete and rename run these scripts in the machine
describe('Explorer file scripts in bash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'december-explorer-unit-'))
    const root = join(dir, 'workspace')
    const outside = join(dir, 'outside')
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'out'))
    symlinkSync(outside, join(root, 'outdir'))
    let n = 0

    const run = (script: string, envs: Record<string, string>) =>
        Bun.spawnSync(['bash', '-c', script], {
            env: { PATH: process.env.PATH, ROOT: root, ...envs },
        })
            .stdout.toString()
            .trim()

    const create = (filePath: string) => {
        const tmp = join(dir, `tmp-${n++}`)
        writeFileSync(tmp, '')
        return run(WRITE_WORKSPACE_FILE_SCRIPT, { FILE_PATH: filePath, TMP: tmp, CREATE: '1' })
    }
    const remove = (filePath: string) => run(DELETE_WORKSPACE_FILE_SCRIPT, { FILE_PATH: filePath })
    const rename = (from: string, to: string) =>
        run(RENAME_WORKSPACE_FILE_SCRIPT, { FROM_PATH: from, TO_PATH: to })

    afterAll(() => {
        rmSync(dir, { recursive: true, force: true })
    })

    it('a new file that is a program can run; another one can not', () => {
        const save = (filePath: string, extra: Record<string, string>) => {
            const tmp = join(dir, `tmp-${n++}`)
            writeFileSync(tmp, 'echo hi')
            return run(WRITE_WORKSPACE_FILE_SCRIPT, {
                FILE_PATH: filePath,
                TMP: tmp,
                CREATE: '1',
                ...extra,
            })
        }
        expect(save('src/run.sh', { EXECUTABLE: '1' })).toBe('saved')
        expect(save('src/plain.sh', {})).toBe('saved')
        expect(statSync(join(root, 'src/run.sh')).mode & 0o100).toBe(0o100)
        expect(statSync(join(root, 'src/plain.sh')).mode & 0o100).toBe(0)
    })

    it('a new file: made empty, never over one that is there', () => {
        expect(create('src/new.ts')).toBe('saved')
        expect(readFileSync(join(root, 'src/new.ts'), 'utf8')).toBe('')
        writeFileSync(join(root, 'src/new.ts'), 'kept')
        expect(create('src/new.ts')).toBe('exists')
        expect(readFileSync(join(root, 'src/new.ts'), 'utf8')).toBe('kept')
        expect(create('out')).toBe('exists')
        expect(create('src')).toBe('exists')
        expect(create('nope/a.ts')).toBe('missing')
        expect(create('../outside/new.txt')).toBe('missing')
        expect(existsSync(join(outside, 'new.txt'))).toBe(false)
    })

    it('delete: a plain file in the workspace only', () => {
        writeFileSync(join(root, 'src/gone.ts'), 'x')
        expect(remove('src/gone.ts')).toBe('deleted')
        expect(existsSync(join(root, 'src/gone.ts'))).toBe(false)
        for (const filePath of [
            'src/gone.ts',
            'src',
            'src/',
            '.',
            '..',
            'out',
            'outdir/secret.txt',
            '../outside/secret.txt',
            'src/../../outside/secret.txt',
        ]) {
            expect(remove(filePath)).toBe('missing')
        }
        expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
        expect(existsSync(join(root, 'src'))).toBe(true)
    })

    it('delete: a link to a file in the workspace goes, the file stays', () => {
        writeFileSync(join(root, 'src/target.ts'), 't')
        symlinkSync(join(root, 'src/target.ts'), join(root, 'inner'))
        expect(remove('inner')).toBe('deleted')
        expect(existsSync(join(root, 'inner'))).toBe(false)
        expect(readFileSync(join(root, 'src/target.ts'), 'utf8')).toBe('t')
    })

    it('rename: a file to a free name in a folder that is there', () => {
        writeFileSync(join(root, 'src/a.ts'), 'a')
        mkdirSync(join(root, 'lib'), { recursive: true })
        expect(rename('src/a.ts', 'src/b.ts')).toBe('renamed')
        expect(readFileSync(join(root, 'src/b.ts'), 'utf8')).toBe('a')
        expect(existsSync(join(root, 'src/a.ts'))).toBe(false)
        expect(rename('src/b.ts', 'lib/b.ts')).toBe('renamed')
        expect(readFileSync(join(root, 'lib/b.ts'), 'utf8')).toBe('a')
    })

    it('rename: never over a file or folder, never out of the workspace', () => {
        writeFileSync(join(root, 'src/c.ts'), 'c')
        writeFileSync(join(root, 'src/d.ts'), 'd')
        expect(rename('src/c.ts', 'src/d.ts')).toBe('exists')
        expect(readFileSync(join(root, 'src/d.ts'), 'utf8')).toBe('d')
        expect(rename('src/c.ts', '../outside/c.ts')).toBe('missing')
        expect(rename('src/c.ts', 'outdir/c.ts')).toBe('missing')
        expect(rename('src/c.ts', 'nope/c.ts')).toBe('missing')
        expect(rename('out', 'stolen.txt')).toBe('missing')
        expect(rename('../outside/secret.txt', 'stolen.txt')).toBe('missing')
        // a folder is renamed too (FL3), but never over a name that is taken
        expect(rename('src', 'lib')).toBe('exists')
        expect(rename('src/missing.ts', 'src/e.ts')).toBe('missing')
        expect(existsSync(join(outside, 'c.ts'))).toBe(false)
        expect(existsSync(join(root, 'stolen.txt'))).toBe(false)
        expect(readFileSync(join(root, 'src/c.ts'), 'utf8')).toBe('c')
    })

    it('takes the paths only from env values', () => {
        expect(DELETE_WORKSPACE_FILE_SCRIPT).toContain('"$root/$FILE_PATH"')
        expect(RENAME_WORKSPACE_FILE_SCRIPT).toContain('"$root/$FROM_PATH"')
        expect(RENAME_WORKSPACE_FILE_SCRIPT).toContain('"$root/$TO_PATH"')
        expect(DELETE_WORKSPACE_FILE_SCRIPT).not.toContain('rm -r')
        expect(RENAME_WORKSPACE_FILE_SCRIPT).not.toContain('mkdir')
    })

    it('reads an answer only from a line of its own', () => {
        expect(hasWorkspaceScriptLine('motd\ndeleted\n', 'deleted')).toBe(true)
        expect(hasWorkspaceScriptLine('not deleted', 'deleted')).toBe(false)
        expect(
            hasWorkspaceScriptLine(`mock-stdout for: ${RENAME_WORKSPACE_FILE_SCRIPT}`, 'renamed')
        ).toBe(false)
    })
})

describe('the Search view command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'december-search-unit-'))
    const plain = join(dir, 'plain')
    const repo = join(dir, 'repo')
    for (const root of [plain, repo]) {
        mkdirSync(join(root, 'src'), { recursive: true })
        mkdirSync(join(root, 'node_modules/pkg'), { recursive: true })
        writeFileSync(join(root, 'src/a.ts'), "const Hello = 'hi'\n    const x = hello()\n")
        writeFileSync(join(root, "src/it's.ts"), "-e 'quoted' $(whoami)\n")
        writeFileSync(join(root, 'node_modules/pkg/index.js'), 'Hello from a package\n')
    }
    writeFileSync(join(repo, '.gitignore'), 'node_modules\nbuild\n')
    mkdirSync(join(repo, 'build'), { recursive: true })
    writeFileSync(join(repo, 'build/out.js'), 'Hello built\n')
    Bun.spawnSync(['git', 'init', '-q'], { cwd: repo })
    Bun.spawnSync(['git', 'add', 'src/a.ts'], { cwd: repo })

    const search = (cwd: string, query: string, caseSensitive = false) => {
        const options = { query, caseSensitive }
        const out = Bun.spawnSync(['bash', '-c', buildFileSearchCommand(options)], {
            cwd,
            env: {
                PATH: process.env.PATH,
                HOME: dir,
                ...buildFileSearchEnvs(options),
                ROOT: cwd,
            },
        }).stdout.toString()
        return parseFileSearchOutput({ stdout: out, query, caseSensitive })
    }

    afterAll(() => {
        rmSync(dir, { recursive: true, force: true })
    })

    for (const [label, root] of [
        ['git folder', repo],
        ['plain folder', plain],
    ] as const) {
        it(`${label}: finds the text, any case, not in node_modules`, () => {
            const { matches, truncated } = search(root, 'hello')
            expect(truncated).toBe(false)
            expect(matches.map((m) => `${m.path}:${m.line}`).sort()).toEqual([
                'src/a.ts:1',
                'src/a.ts:2',
            ])
            const second = matches.find((m) => m.line === 2)
            expect(second?.preview).toBe('const x = hello()')
            expect(second?.matchStart).toBe(10)
            expect(second?.matchLength).toBe(5)
        })

        it(`${label}: match case`, () => {
            expect(search(root, 'Hello', true).matches.map((m) => m.line)).toEqual([1])
        })

        it(`${label}: quotes, dashes and $( ) are plain text`, () => {
            const { matches } = search(root, "-e 'quoted' $(whoami)")
            expect(matches).toHaveLength(1)
            expect(matches[0].path).toBe("src/it's.ts")
        })
    }

    it('a git folder leaves out ignored files but keeps new ones', () => {
        writeFileSync(join(repo, 'src/new.ts'), 'hello new\n')
        const paths = search(repo, 'hello').matches.map((m) => m.path)
        expect(paths).toContain('src/new.ts')
        expect(paths).not.toContain('build/out.js')
    })

    it('stops at the limit and says so; long lines are cut around the match', () => {
        const lines = Array.from(
            { length: FILE_SEARCH_LIMIT + 5 },
            (_, i) => `src/x.ts:${i + 1}:hit`
        )
        const many = parseFileSearchOutput({
            stdout: lines.join('\n'),
            query: 'hit',
            caseSensitive: true,
        })
        expect(many.matches).toHaveLength(FILE_SEARCH_LIMIT)
        expect(many.truncated).toBe(true)

        const long = `${'a'.repeat(500)}needle${'b'.repeat(500)}`
        const [cut] = parseFileSearchOutput({
            stdout: `./src/min.js:3:${long}`,
            query: 'needle',
            caseSensitive: true,
        }).matches
        expect(cut.path).toBe('src/min.js')
        expect(cut.preview.length).toBe(200)
        expect(cut.preview.slice(cut.matchStart, cut.matchStart + cut.matchLength)).toBe('needle')
    })
})
