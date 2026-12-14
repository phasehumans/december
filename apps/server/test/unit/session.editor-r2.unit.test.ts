import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'bun:test'

import {
    DELETE_WORKSPACE_FOLDER_SCRIPT,
    FORMAT_WORKSPACE_FILE_SCRIPT,
    MAKE_WORKSPACE_FOLDER_SCRIPT,
    MAX_PICTURE_BYTES,
    READ_WORKSPACE_PICTURE_SCRIPT,
    RENAME_WORKSPACE_FILE_SCRIPT,
    cleanWorkspacePath,
    parseFormatOutput,
    parseWorkspacePictureRead,
    pictureMimeType,
} from '../../src/modules/session/session.utils'
import {
    CHECK_PROBLEM_LIMIT,
    CHECK_SCRIPT,
    FILES_COMMAND,
    RESOLVE_CHECK_FILES_SCRIPT,
    buildFileSearchCommand,
    buildMatchRegExp,
    buildReplaceCommand,
    buildReplaceEnvs,
    collectCheckFiles,
    globsToRegExpSource,
    buildFileSearchEnvs,
    isNoNodeOutput,
    parseCheckProblems,
    parseCheckSections,
    parseFileSearchOutput,
    parseFilesOutput,
    parseReplaceOutput,
    parseResolvedCheckFiles,
    stripCheckLine,
    toCheckFileList,
    toCheckProblems,
    toGitPathspecs,
} from '../../src/modules/sessioncommand/sessioncommand.utils'

import type {
    FileMatchOptions,
    RawCheckProblem,
} from '../../src/modules/sessioncommand/sessioncommand.types'

const scratch = mkdtempSync(join(tmpdir(), 'december-editor-r2-unit-'))

afterAll(() => {
    rmSync(scratch, { recursive: true, force: true })
})

const bash = (data: { script: string; cwd?: string; envs?: Record<string, string> }) => {
    const { script, cwd, envs } = data
    const run = Bun.spawnSync(['/bin/bash', '-c', script], {
        cwd,
        env: { PATH: process.env.PATH, HOME: scratch, ...envs },
    })
    return { stdout: run.stdout.toString(), stderr: run.stderr.toString(), code: run.exitCode }
}

describe('workspace paths', () => {
    it('cleans a path and refuses one that leaves the workspace', () => {
        expect(cleanWorkspacePath('/src//a/./b/')).toBe('src/a/b')
        expect(cleanWorkspacePath('.')).toBe('')
        expect(cleanWorkspacePath('src/../..')).toBeNull()
        expect(cleanWorkspacePath('..')).toBeNull()
        expect(cleanWorkspacePath('a\nb')).toBeNull()
    })

    it('knows the picture types by extension, in any case', () => {
        expect(pictureMimeType('a/logo.PNG')).toBe('image/png')
        expect(pictureMimeType('photo.jpeg')).toBe('image/jpeg')
        expect(pictureMimeType('icon.svg')).toBe('image/svg+xml')
        expect(pictureMimeType('favicon.ico')).toBe('image/x-icon')
        expect(pictureMimeType('notes.txt')).toBeNull()
        expect(pictureMimeType('png')).toBeNull()
        expect(pictureMimeType('constructor')).toBeNull()
    })
})

describe('folder scripts in bash (FL3)', () => {
    const dir = join(scratch, 'folders')
    const root = join(dir, 'workspace')
    const outside = join(dir, 'outside')
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(join(root, '.git/refs'), { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(root, 'file.txt'), 'f')
    writeFileSync(join(outside, 'keep.txt'), 'keep')
    symlinkSync(outside, join(root, 'outdir'))
    symlinkSync(join(root, '.git'), join(root, 'gitlink'))

    const make = (path: string) =>
        bash({
            script: MAKE_WORKSPACE_FOLDER_SCRIPT,
            envs: { ROOT: root, FILE_PATH: path },
        }).stdout.trim()
    const remove = (path: string) =>
        bash({
            script: DELETE_WORKSPACE_FOLDER_SCRIPT,
            envs: { ROOT: root, FILE_PATH: path },
        }).stdout.trim()
    const rename = (from: string, to: string) =>
        bash({
            script: RENAME_WORKSPACE_FILE_SCRIPT,
            envs: { ROOT: root, FROM_PATH: from, TO_PATH: to },
        }).stdout.trim()

    it('makes a folder and the folders above it', () => {
        expect(make('src/a/b/c')).toBe('made')
        expect(existsSync(join(root, 'src/a/b/c'))).toBe(true)
        expect(make('top')).toBe('made')
    })

    it('never over something that is there', () => {
        expect(make('src')).toBe('exists')
        expect(make('file.txt')).toBe('exists')
        expect(make('outdir')).toBe('exists')
    })

    it('never outside the workspace, under a file or in .git', () => {
        expect(make('outdir/new')).toBe('missing')
        expect(make('../outside/new')).toBe('missing')
        expect(make('file.txt/new')).toBe('missing')
        expect(make('.git/new')).toBe('missing')
        expect(make('gitlink/new')).toBe('missing')
        expect(existsSync(join(outside, 'new'))).toBe(false)
        expect(existsSync(join(root, '.git/new'))).toBe(false)
    })

    it('deletes a folder and everything in it, links in it stay links', () => {
        mkdirSync(join(root, 'gone/deep'), { recursive: true })
        writeFileSync(join(root, 'gone/deep/x.ts'), 'x')
        symlinkSync(outside, join(root, 'gone/out'))
        expect(remove('gone')).toBe('deleted')
        expect(existsSync(join(root, 'gone'))).toBe(false)
        expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep')
    })

    it('refuses the workspace, .git, a file, a link and a path outside', () => {
        expect(remove('.')).toBe('refused')
        // the server never sends an empty path; the script still deletes nothing
        expect(remove('')).toBe('missing')
        expect(remove('.git')).toBe('refused')
        expect(remove('.git/refs')).toBe('refused')
        expect(remove('gitlink/refs')).toBe('refused')
        expect(remove('file.txt')).toBe('notfolder')
        expect(remove('outdir')).toBe('notfolder')
        expect(remove('nope')).toBe('missing')
        expect(remove('../outside')).toBe('missing')
        expect(remove('outdir/..')).toBe('refused')
        expect(existsSync(join(root, '.git/refs'))).toBe(true)
        expect(existsSync(join(outside, 'keep.txt'))).toBe(true)
        expect(existsSync(join(root, 'file.txt'))).toBe(true)
    })

    it('renames a folder, never over a name, never into itself or .git', () => {
        mkdirSync(join(root, 'old/inner'), { recursive: true })
        writeFileSync(join(root, 'old/inner/a.ts'), 'a')
        expect(rename('old', 'new')).toBe('renamed')
        expect(readFileSync(join(root, 'new/inner/a.ts'), 'utf8')).toBe('a')
        expect(rename('new', 'src')).toBe('exists')
        expect(rename('new', 'new/inner/x')).toBe('missing')
        expect(rename('.git', 'git2')).toBe('missing')
        expect(rename('new', '.git/new')).toBe('missing')
        expect(rename('new', 'outdir/new')).toBe('missing')
        expect(existsSync(join(root, 'new/inner/a.ts'))).toBe(true)
        expect(existsSync(join(root, '.git/refs'))).toBe(true)
    })
})

describe('picture script in bash (FL1)', () => {
    const root = join(scratch, 'pictures')
    mkdirSync(root, { recursive: true })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3])
    writeFileSync(join(root, 'logo.png'), png)
    writeFileSync(join(root, 'big.png'), Buffer.alloc(MAX_PICTURE_BYTES + 1))
    symlinkSync('/etc/hostname', join(root, 'out.png'))

    const read = (path: string) =>
        parseWorkspacePictureRead(
            bash({ script: READ_WORKSPACE_PICTURE_SCRIPT, envs: { ROOT: root, FILE_PATH: path } })
                .stdout
        )

    it('sends the whole picture in base64', () => {
        const result = read('logo.png')
        expect(result).toEqual({
            kind: 'picture',
            size: png.length,
            base64: png.toString('base64'),
        })
    })

    it('sends only the size of a picture over 5 MB', () => {
        expect(read('big.png')).toEqual({ kind: 'tooBig', size: MAX_PICTURE_BYTES + 1 })
    })

    it('a missing file or a link outside is missing', () => {
        expect(read('nope.png')).toEqual({ kind: 'missing' })
        expect(read('out.png')).toEqual({ kind: 'missing' })
        writeFileSync(join(scratch, 'outside.png'), png)
        expect(read('../outside.png').kind).toBe('missing')
    })
})

describe('format script in bash (LS4)', () => {
    const root = join(scratch, 'format')
    const bin = join(scratch, 'format-bin')
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true })
    mkdirSync(join(root, 'pkg/src'), { recursive: true })
    mkdirSync(bin, { recursive: true })
    // a prettier that upper-cases its input and says which file it was for
    writeFileSync(
        join(root, 'node_modules/.bin/prettier'),
        [
            '#!/bin/bash',
            'text=$(cat)',
            'if [[ "$text" == *SYNTAX* ]]; then echo "[error] $2: SyntaxError: bad (1:1)" >&2; echo more >&2; exit 2; fi',
            'printf "%s\\n" "${text^^}"',
            'echo "// $2"',
        ].join('\n')
    )
    chmodSync(join(root, 'node_modules/.bin/prettier'), 0o755)
    writeFileSync(join(bin, 'gofmt'), '#!/bin/sh\nsed "s/  */ /g"\n')
    chmodSync(join(bin, 'gofmt'), 0o755)
    let n = 0

    const format = (path: string, content: string, envPath = `${bin}:${process.env.PATH}`) => {
        const tmp = join(scratch, `format-tmp-${n++}`)
        writeFileSync(tmp, content)
        const out = bash({
            script: FORMAT_WORKSPACE_FILE_SCRIPT,
            cwd: root,
            envs: { ROOT: root, FILE_PATH: path, TMP: tmp, PATH: envPath },
        }).stdout
        expect(existsSync(tmp)).toBe(false)
        return parseFormatOutput(out)
    }

    it('prettier from the nearest node_modules, with the file path', () => {
        expect(format('pkg/src/a.ts', 'const a = 1')).toEqual({
            kind: 'formatted',
            formatter: 'prettier',
            content: 'CONST A = 1\n// pkg/src/a.ts\n',
        })
        expect(format('README.MD', 'hi').kind).toBe('formatted')
    })

    it('the first error line when the formatter fails', () => {
        expect(format('a.ts', 'SYNTAX')).toEqual({
            kind: 'failed',
            formatter: 'prettier',
            message: '[error] a.ts: SyntaxError: bad (1:1)',
        })
    })

    it('gofmt from PATH for go; none for other files', () => {
        expect(format('main.go', 'a    b')).toEqual({
            kind: 'formatted',
            formatter: 'gofmt',
            content: 'a b',
        })
        expect(format('notes.txt', 'x')).toEqual({ kind: 'none' })
        expect(format('Makefile', 'x')).toEqual({ kind: 'none' })
        expect(format('a.rs', 'x', '/usr/bin:/bin')).toEqual({ kind: 'none' })
    })

    it('reads only its own marker line', () => {
        expect(parseFormatOutput('motd\n')).toEqual({ kind: 'broken' })
        expect(parseFormatOutput('__DECEMBER_FORMAT__ evil 0\n')).toEqual({ kind: 'broken' })
        expect(parseFormatOutput('__DECEMBER_FORMAT__ ruff 124\n')).toEqual({
            kind: 'failed',
            formatter: 'ruff',
            message: 'ruff took more than 30 seconds',
        })
    })
})

describe('file list branch (LY5)', () => {
    const repo = join(scratch, 'branch-repo')
    const plain = join(scratch, 'branch-plain')
    mkdirSync(repo, { recursive: true })
    mkdirSync(plain, { recursive: true })
    writeFileSync(join(repo, 'a.ts'), 'a')
    writeFileSync(join(plain, 'b.ts'), 'b')
    const git = (...args: string[]) =>
        Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
            cwd: repo,
            env: { PATH: process.env.PATH, HOME: scratch },
        })
    git('init', '-q', '-b', 'feature/x')

    it('the branch of a git folder, before any commit too', () => {
        const out = bash({ script: FILES_COMMAND, cwd: repo }).stdout
        expect(parseFilesOutput(out)).toEqual({
            files: ['a.ts'],
            ignored: [],
            truncated: false,
            branch: 'feature/x',
        })
    })

    it('null on a detached HEAD and outside git', () => {
        git('add', '.')
        git('commit', '-q', '-m', 'one')
        git('checkout', '-q', '--detach')
        expect(parseFilesOutput(bash({ script: FILES_COMMAND, cwd: repo }).stdout).branch).toBe(
            null
        )
        const result = parseFilesOutput(bash({ script: FILES_COMMAND, cwd: plain }).stdout)
        expect(result).toEqual({ files: ['b.ts'], ignored: [], truncated: false, branch: null })
    })
})

describe('file list: what the Editor could not show (real E2B probe, 2026-12-14)', () => {
    const repo = join(scratch, 'list-repo')
    mkdirSync(join(repo, 'my-app', 'src'), { recursive: true })
    const run = (cwd: string, ...args: string[]) =>
        Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
            cwd,
            env: { PATH: process.env.PATH, HOME: scratch },
        })
    run(repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'tracked.ts'), 'a')
    writeFileSync(join(repo, 'gone.ts'), 'b')
    writeFileSync(join(repo, '.gitignore'), 'dist\n')
    run(repo, 'add', '-A')
    run(repo, 'commit', '-q', '-m', 'one')
    rmSync(join(repo, 'gone.ts'))
    writeFileSync(join(repo, 'we"ird.ts'), 'q')
    writeFileSync(join(repo, 'ta\tb.ts'), 't')
    writeFileSync(join(repo, 'café.ts'), 'c')
    // a scaffolded app with its own git repo, as create-next-app makes it
    writeFileSync(join(repo, 'my-app', 'package.json'), '{}')
    writeFileSync(join(repo, 'my-app', 'src', 'App.tsx'), 'export default 1')
    writeFileSync(join(repo, 'my-app', '.gitignore'), 'node_modules\n')
    mkdirSync(join(repo, 'my-app', 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(repo, 'my-app', 'node_modules', 'x', 'i.js'), '')
    run(join(repo, 'my-app'), 'init', '-q', '-b', 'main')

    it("lists a nested repo's files, odd names as they are, and no deleted file", () => {
        const { files } = parseFilesOutput(bash({ script: FILES_COMMAND, cwd: repo }).stdout)
        expect(files).toEqual(
            [
                '.gitignore',
                'café.ts',
                'my-app/.gitignore',
                'my-app/package.json',
                'my-app/src/App.tsx',
                'ta\tb.ts',
                'tracked.ts',
                'we"ird.ts',
            ].sort()
        )
    })

    it('ignored files come greyed, without installs and caches; links outside are left out', () => {
        const ig = join(scratch, 'list-ignored')
        mkdirSync(join(ig, 'dist'), { recursive: true })
        mkdirSync(join(ig, 'node_modules', 'x'), { recursive: true })
        mkdirSync(join(ig, '.next'), { recursive: true })
        mkdirSync(join(ig, 'vendor', 'node_modules', 'y'), { recursive: true })
        writeFileSync(join(ig, '.gitignore'), 'dist\n.env\nnode_modules\n.next\n')
        writeFileSync(join(ig, 'a.ts'), 'a')
        writeFileSync(join(ig, '.env'), 's')
        writeFileSync(join(ig, 'dist', 'out.js'), 'x')
        writeFileSync(join(ig, 'node_modules', 'x', 'i.js'), 'x')
        writeFileSync(join(ig, '.next', 'cache.js'), 'x')
        writeFileSync(join(ig, 'vendor', 'node_modules', 'y', 'j.js'), 'x')
        writeFileSync(join(scratch, 'outside.txt'), 'o')
        symlinkSync(join(scratch, 'outside.txt'), join(ig, 'out-link'))
        symlinkSync('a.ts', join(ig, 'in-link'))
        run(ig, 'init', '-q', '-b', 'main')
        const result = parseFilesOutput(bash({ script: FILES_COMMAND, cwd: ig }).stdout)
        expect(result.files).toEqual(
            ['.env', '.gitignore', 'a.ts', 'dist/out.js', 'in-link'].sort()
        )
        expect(result.ignored).toEqual(['.env', 'dist/out.js'])
    })

    it('a tracked file stays listed even in a cache-named folder', () => {
        const tracked = join(scratch, 'list-tracked')
        mkdirSync(join(tracked, 'target'), { recursive: true })
        writeFileSync(join(tracked, 'target', 'keep.ts'), 'k')
        run(tracked, 'init', '-q', '-b', 'main')
        run(tracked, 'add', '-A')
        run(tracked, 'commit', '-q', '-m', 'one')
        writeFileSync(join(tracked, 'target', 'new.ts'), 'n')
        const { files } = parseFilesOutput(bash({ script: FILES_COMMAND, cwd: tracked }).stdout)
        expect(files).toEqual(['target/keep.ts'])
    })

    it('a nested folder that is not a repo of its own is listed by find', () => {
        const plain = join(scratch, 'list-plain')
        mkdirSync(join(plain, 'a'), { recursive: true })
        writeFileSync(join(plain, 'a', 'b.ts'), 'b')
        const { files } = parseFilesOutput(bash({ script: FILES_COMMAND, cwd: plain }).stdout)
        expect(files).toEqual(['a/b.ts'])
    })
})

describe('globs (FL5)', () => {
    it('a glob with no slash matches a name in any folder, and folders match their files', () => {
        const match = (path: string, include: string[], exclude?: string[]) => {
            const including = globsToRegExpSource(include)
            const excluding = globsToRegExpSource(exclude)
            if (including && !new RegExp(including).test(path)) return false
            return !(excluding && new RegExp(excluding).test(path))
        }
        expect(match('a.ts', ['*.ts'])).toBe(true)
        expect(match('src/deep/a.ts', ['*.ts'])).toBe(true)
        expect(match('src/a.tsx', ['*.ts'])).toBe(false)
        expect(match('src/a/b.js', ['src'])).toBe(true)
        expect(match('lib/src/b.js', ['src'])).toBe(true)
        expect(match('srcx/b.js', ['src'])).toBe(false)
        expect(match('src/a/b.js', ['src/**'])).toBe(true)
        expect(match('lib/src/b.js', ['src/**'])).toBe(false)
        expect(match('src/a.ts', ['./src/*.ts'])).toBe(true)
        expect(match('src/a/b.ts', ['src/*.ts'])).toBe(false)
        expect(match('src/a.ts', ['**/a.ts'])).toBe(true)
        expect(match('a.ts', ['[ab].ts'])).toBe(true)
        expect(match('c.ts', ['[!ab].ts'])).toBe(true)
        expect(match('a.ts', ['?.ts'])).toBe(true)
        expect(match('a.b', ['a+b'])).toBe(false)
        expect(match('src/a.ts', [], ['src'])).toBe(false)
        expect(match('src/a.ts', ['*.ts'], ['*.test.ts'])).toBe(true)
        expect(match('src/a.test.ts', ['*.ts'], ['*.test.ts'])).toBe(false)
        expect(globsToRegExpSource([])).toBeNull()
        expect(globsToRegExpSource(['/', '  '.trim()])).toBeNull()
    })

    it('git pathspecs: quoted, folders too, excludes', () => {
        expect(toGitPathspecs({ include: ['*.ts'], exclude: ['src/gen'] })).toEqual([
            `':(glob)**/*.ts'`,
            `':(glob)**/*.ts/**'`,
            `':(exclude,glob)src/gen'`,
            `':(exclude,glob)src/gen/**'`,
        ])
        expect(toGitPathspecs({ include: ["it's"] })).toEqual([
            `':(glob)**/it'\\''s'`,
            `':(glob)**/it'\\''s/**'`,
        ])
    })
})

describe('Search view with regex, words and globs in bash (FL5)', () => {
    const dir = join(scratch, 'search')
    const plain = join(dir, 'plain')
    const repo = join(dir, 'repo')
    for (const root of [plain, repo]) {
        mkdirSync(join(root, 'src/gen'), { recursive: true })
        mkdirSync(join(root, 'lib'), { recursive: true })
        mkdirSync(join(root, 'node_modules/pkg'), { recursive: true })
        writeFileSync(join(root, 'src/a.ts'), 'const fooBar = foo(1)\nlet food = 2\n')
        writeFileSync(join(root, 'src/gen/g.ts'), 'foo generated\n')
        writeFileSync(join(root, 'lib/b.js'), 'FOO in js\n')
        writeFileSync(join(root, 'node_modules/pkg/i.js'), 'foo in a package\n')
    }
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n')
    Bun.spawnSync(['git', 'init', '-q'], { cwd: repo })

    const search = (root: string, options: Partial<FileMatchOptions> & { query: string }) => {
        const full: FileMatchOptions = { caseSensitive: false, ...options }
        const stdout = bash({
            script: buildFileSearchCommand(full),
            cwd: root,
            envs: { ...buildFileSearchEnvs(full), ROOT: root },
        }).stdout
        return { stdout, ...parseFileSearchOutput({ ...full, stdout }) }
    }
    const where = (result: { matches: { path: string; line: number }[] }) =>
        result.matches.map((m) => `${m.path}:${m.line}`).sort()

    for (const [label, root] of [
        ['git folder', repo],
        ['plain folder', plain],
    ] as const) {
        it(`${label}: regex, with the match marked`, () => {
            const result = search(root, { query: 'fo+\\(', regex: true })
            expect(where(result)).toEqual(['src/a.ts:1'])
            const [match] = result.matches
            expect(
                match?.preview.slice(match.matchStart, match.matchStart + match.matchLength)
            ).toBe('foo(')
        })

        it(`${label}: whole words`, () => {
            expect(where(search(root, { query: 'foo', word: true }))).toEqual([
                'lib/b.js:1',
                'src/a.ts:1',
                'src/gen/g.ts:1',
            ])
            expect(where(search(root, { query: 'foo', word: true, caseSensitive: true }))).toEqual([
                'src/a.ts:1',
                'src/gen/g.ts:1',
            ])
        })

        it(`${label}: include and exclude globs`, () => {
            expect(where(search(root, { query: 'foo', include: ['*.js'] }))).toEqual(['lib/b.js:1'])
            expect(
                where(search(root, { query: 'foo', include: ['src'], exclude: ['gen'] }))
            ).toEqual(['src/a.ts:1', 'src/a.ts:2'])
            expect(
                where(search(root, { query: 'foo', include: ['src/**'], exclude: ['src/gen/**'] }))
            ).toEqual(['src/a.ts:1', 'src/a.ts:2'])
        })

        it(`${label}: fixed text with regex signs is plain text`, () => {
            expect(where(search(root, { query: 'foo(' }))).toEqual(['src/a.ts:1'])
        })
    }

    it('the match regex: fixed text escaped, words, case', () => {
        expect(buildMatchRegExp({ query: 'a.b', caseSensitive: true })?.test('axb')).toBe(false)
        expect(
            buildMatchRegExp({ query: 'a.b', caseSensitive: true, regex: true })?.test('axb')
        ).toBe(true)
        const word = buildMatchRegExp({ query: 'foo', caseSensitive: false, word: true })
        expect('FOO food foo_x foo'.match(word as RegExp)).toEqual(['FOO', 'foo'])
        expect(buildMatchRegExp({ query: '(', caseSensitive: true, regex: true })).toBeNull()
    })
})

describe('Replace all in bash (FL5)', () => {
    const dir = join(scratch, 'replace')
    let n = 0

    /** a fresh folder for each test: a git folder or a plain one */
    const setup = (git: boolean) => {
        const root = join(dir, `w${n++}`)
        mkdirSync(join(root, 'src/gen'), { recursive: true })
        mkdirSync(join(root, 'node_modules/pkg'), { recursive: true })
        writeFileSync(join(root, 'src/a.ts'), 'const foo = foo(1)\nlet food = 2\n')
        writeFileSync(join(root, 'src/gen/g.ts'), 'foo generated\n')
        writeFileSync(join(root, 'src/b.js'), 'Foo in js\n')
        writeFileSync(join(root, 'node_modules/pkg/i.js'), 'foo in a package\n')
        writeFileSync(join(root, 'bin.dat'), Buffer.from([0x66, 0x6f, 0x6f, 0, 1]))
        writeFileSync(join(root, 'big.txt'), `foo\n${'x'.repeat(1_000_001)}`)
        writeFileSync(join(dir, `outside-${n}.txt`), 'foo outside\n')
        symlinkSync(join(dir, `outside-${n}.txt`), join(root, 'link.txt'))
        if (git) {
            writeFileSync(join(root, '.gitignore'), 'node_modules\n')
            Bun.spawnSync(['git', 'init', '-q'], { cwd: root })
        }
        return root
    }

    const replace = (
        root: string,
        options: Partial<FileMatchOptions> & { query: string; replacement: string }
    ) => {
        const full = { caseSensitive: false, ...options }
        const out = bash({
            script: buildReplaceCommand(full),
            cwd: root,
            envs: { ...buildReplaceEnvs(full), ROOT: root },
        })
        return { stdout: out.stdout, result: parseReplaceOutput(out.stdout) }
    }
    const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

    for (const git of [true, false]) {
        const label = git ? 'git folder' : 'plain folder'

        it(`${label}: every match of fixed text, counts, never binary, big, linked or node_modules`, () => {
            const root = setup(git)
            const { result } = replace(root, { query: 'foo', replacement: '$1&bar' })
            expect(result).not.toBe('noNode')
            expect(result && result !== 'noNode' ? [...result.paths].sort() : []).toEqual([
                'src/a.ts',
                'src/b.js',
                'src/gen/g.ts',
            ])
            expect(result).toMatchObject({ files: 3, replacements: 5 })
            expect(read(root, 'src/a.ts')).toBe('const $1&bar = $1&bar(1)\nlet $1&bard = 2\n')
            expect(read(root, 'src/b.js')).toBe('$1&bar in js\n')
            expect(read(root, 'node_modules/pkg/i.js')).toBe('foo in a package\n')
            expect(readFileSync(join(root, 'bin.dat'))[0]).toBe(0x66)
            expect(read(root, 'big.txt').startsWith('foo\n')).toBe(true)
            expect(read(root, 'link.txt')).toBe('foo outside\n')
        })

        it(`${label}: regex with groups, whole words, case and globs`, () => {
            const root = setup(git)
            const { result } = replace(root, {
                query: 'fo(o)',
                replacement: 'b$1$1',
                regex: true,
                word: true,
                caseSensitive: true,
                include: ['src'],
                exclude: ['gen'],
            })
            expect(result).toEqual({ files: 1, replacements: 2, paths: ['src/a.ts'] })
            expect(read(root, 'src/a.ts')).toBe('const boo = boo(1)\nlet food = 2\n')
            expect(read(root, 'src/gen/g.ts')).toBe('foo generated\n')
            expect(read(root, 'src/b.js')).toBe('Foo in js\n')
        })
    }

    it('says when the machine has no node', () => {
        const root = setup(false)
        const full = { query: 'foo', replacement: 'x', caseSensitive: false }
        const out = bash({
            script: buildReplaceCommand(full),
            cwd: root,
            envs: { ...buildReplaceEnvs(full), ROOT: root, PATH: '/nonexistent' },
        })
        expect(parseReplaceOutput(out.stdout)).toBe('noNode')
    })

    it('reads only its own answer line', () => {
        expect(parseReplaceOutput('')).toBeNull()
        expect(parseReplaceOutput('__DECEMBER_REPLACE__ {"files":"x"}')).toBeNull()
        expect(parseReplaceOutput('__DECEMBER_REPLACE__ not json')).toBeNull()
        expect(
            parseReplaceOutput(
                'noise\n__DECEMBER_REPLACE__ {"files":1,"replacements":2,"paths":["a",3]}\n'
            )
        ).toEqual({ files: 1, replacements: 2, paths: ['a'] })
    })
})

describe('Search and Replace all match the JS way, one line at a time (FL5 review)', () => {
    const dir = join(scratch, 'js-match')
    let n = 0

    const setup = (git: boolean, files: Record<string, string>) => {
        const root = join(dir, `w${n++}`)
        for (const [path, content] of Object.entries(files)) {
            mkdirSync(join(root, path, '..'), { recursive: true })
            writeFileSync(join(root, path), content)
        }
        if (git) Bun.spawnSync(['git', 'init', '-q'], { cwd: root })
        return root
    }
    const search = (root: string, options: Partial<FileMatchOptions> & { query: string }) => {
        const full: FileMatchOptions = { caseSensitive: true, regex: true, ...options }
        const stdout = bash({
            script: buildFileSearchCommand(full),
            cwd: root,
            envs: { ...buildFileSearchEnvs(full), ROOT: root },
        }).stdout
        return parseFileSearchOutput({ ...full, stdout })
    }
    const replace = (
        root: string,
        options: Partial<FileMatchOptions> & { query: string; replacement: string }
    ) => {
        const full = { caseSensitive: true, regex: true, ...options }
        const stdout = bash({
            script: buildReplaceCommand(full),
            cwd: root,
            envs: { ...buildReplaceEnvs(full), ROOT: root },
        }).stdout
        return parseReplaceOutput(stdout)
    }
    const where = (result: { matches: { path: string; line: number }[] }) =>
        result.matches.map((m) => `${m.path}:${m.line}`).sort()
    const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

    for (const git of [true, false]) {
        const label = git ? 'git folder' : 'plain folder'

        it(`${label}: [[:space:]] and \\s are JS classes, and search and replace agree`, () => {
            const files = { 'a.txt': 'tab\there\nspace]] ok\n' }
            const root = setup(git, files)
            // in JS `[[:space:]]+` is one of `[:space` and then `]`s, not white space
            expect(where(search(root, { query: '[[:space:]]+' }))).toEqual(['a.txt:2'])
            expect(where(search(root, { query: '\\s+' }))).toEqual(['a.txt:1', 'a.txt:2'])
            expect(replace(root, { query: '[[:space:]]+', replacement: 'X' })).toEqual({
                files: 1,
                replacements: 1,
                paths: ['a.txt'],
            })
            expect(read(root, 'a.txt')).toBe('tab\there\nspacX ok\n')
            const other = setup(git, files)
            expect(replace(other, { query: '\\s+', replacement: '_' })).toMatchObject({
                replacements: 2,
            })
            expect(read(other, 'a.txt')).toBe('tab_here\nspace]]_ok\n')
        })

        it(`${label}: a match never joins two lines`, () => {
            const root = setup(git, { 'a.txt': 'foo\nbar\nfoo  bar\r\nfoo bar' })
            expect(where(search(root, { query: 'foo\\s+bar' }))).toEqual(['a.txt:3', 'a.txt:4'])
            expect(replace(root, { query: 'foo\\s+bar', replacement: 'Z' })).toEqual({
                files: 1,
                replacements: 2,
                paths: ['a.txt'],
            })
            expect(read(root, 'a.txt')).toBe('foo\nbar\nZ\r\nZ')
            expect(where(search(root, { query: 'Z$' }))).toEqual(['a.txt:4'])
        })

        it(`${label}: an empty match is never a match`, () => {
            const root = setup(git, { 'a.txt': 'one two\nthree\n' })
            for (const query of ['\\b', '(?=t)', '(?<=o)']) {
                expect(search(root, { query }).matches).toEqual([])
                expect(replace(root, { query, replacement: 'X' })).toEqual({
                    files: 0,
                    replacements: 0,
                    paths: [],
                })
            }
            expect(read(root, 'a.txt')).toBe('one two\nthree\n')
            // `o*` matches empty text between letters too: only the real o's change
            expect(replace(root, { query: 'o*', replacement: '0' })).toMatchObject({
                replacements: 2,
            })
            expect(read(root, 'a.txt')).toBe('0ne tw0\nthree\n')
        })

        it(`${label}: $1, $<name>, $$ and $& in the replacement`, () => {
            const root = setup(git, { 'a.txt': 'mail bob@host now\n' })
            const result = replace(root, {
                query: '(?<n>\\w+)@(\\w+)',
                replacement: '$2 at $<n> $$ $& $9 $<x> $10 $',
            })
            expect(result).toMatchObject({ files: 1, replacements: 1 })
            expect(read(root, 'a.txt')).toBe('mail host at bob $ bob@host $9  bob0 $ now\n')
            const fixed = setup(git, { 'a.txt': 'a.b\n' })
            replace(fixed, { query: 'a.b', regex: false, replacement: '$& $1 $$' })
            expect(read(fixed, 'a.txt')).toBe('$& $1 $$\n')
        })
    }

    it('outside git, globs are applied before the line limit', () => {
        const root = setup(false, {
            'a.js': 'needle\n'.repeat(400),
            'b.js': 'needle\n'.repeat(400),
            'z/z.py': 'x = 1\nneedle()\n',
        })
        for (const regex of [false, true]) {
            const all = search(root, { query: 'needle', regex })
            expect(all.truncated).toBe(true)
            const python = search(root, { query: 'needle', regex, include: ['*.py'] })
            expect(where(python)).toEqual(['z/z.py:2'])
            expect(python.truncated).toBe(false)
        }
    })

    it('says when the machine has no node, only when node is needed', () => {
        // a PATH with the tools of the commands but no node
        const bin = join(dir, 'no-node-bin')
        mkdirSync(bin, { recursive: true })
        for (const name of ['git', 'find', 'head', 'cut', 'grep', 'cat']) {
            const found = Bun.which(name)
            if (found) symlinkSync(found, join(bin, name))
        }
        const plain = setup(false, { 'a.txt': 'hello\n' })
        const repo = setup(true, { 'a.txt': 'hello\n' })
        const run = (root: string, regex: boolean) => {
            const full = { query: 'hello', caseSensitive: true, regex }
            return bash({
                script: buildFileSearchCommand(full),
                cwd: root,
                envs: { ...buildFileSearchEnvs(full), ROOT: root, PATH: bin },
            }).stdout
        }
        expect(isNoNodeOutput(run(repo, true))).toBe(true)
        expect(isNoNodeOutput(run(plain, false))).toBe(true)
        const fixedInGit = run(repo, false)
        expect(isNoNodeOutput(fixedInGit)).toBe(false)
        expect(fixedInGit).toContain('a.txt:1:hello')
    })
})

describe('check output parsers (LS2)', () => {
    const section = (source: 'tsc' | 'eslint' | 'ruff' | 'go vet', output: string) => ({
        source,
        label: source,
        output,
    })

    it('turbo prefixes come off, with the package; file lines keep their colons', () => {
        expect(stripCheckLine('web:typecheck: src/a.ts(1,2): error TS1: x')).toEqual({
            pkg: 'web',
            text: 'src/a.ts(1,2): error TS1: x',
        })
        expect(stripCheckLine('@december/web:lint: ')).toEqual({ pkg: 'web', text: '' })
        expect(stripCheckLine('src/a.ts:3:1: msg [Error/x]')).toEqual({
            pkg: null,
            text: 'src/a.ts:3:1: msg [Error/x]',
        })
        expect(stripCheckLine('\u001b[31mvet: x.go:1:2: m\u001b[0m')).toEqual({
            pkg: null,
            text: 'vet: x.go:1:2: m',
        })
    })

    it('tsc: plain, pretty and turbo-prefixed lines', () => {
        const problems = parseCheckProblems(
            section(
                'tsc',
                [
                    "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
                    '  continued line',
                    "web:typecheck: src/b.tsx(10,1): error TS2304: Cannot find name 'x'.",
                    'src/c.ts:4:2 - warning TS6133: unused.',
                    'Found 3 errors.',
                ].join('\n')
            )
        )
        expect(problems).toEqual([
            {
                pkg: null,
                file: 'src/a.ts',
                line: 3,
                column: 7,
                severity: 'error',
                message: "Type 'string' is not assignable to type 'number'.",
                source: 'tsc',
                code: 'TS2322',
            },
            {
                pkg: 'web',
                file: 'src/b.tsx',
                line: 10,
                column: 1,
                severity: 'error',
                message: "Cannot find name 'x'.",
                source: 'tsc',
                code: 'TS2304',
            },
            {
                pkg: null,
                file: 'src/c.ts',
                line: 4,
                column: 2,
                severity: 'warning',
                message: 'unused.',
                source: 'tsc',
                code: 'TS6133',
            },
        ])
    })

    it('eslint: unix and stylish formats', () => {
        const problems = parseCheckProblems(
            section(
                'eslint',
                [
                    "/workspace/src/a.ts:1:7: 'x' is assigned a value but never used. [Error/no-unused-vars]",
                    'src/b.ts:2:1: Unexpected console statement. [Warning/no-console]',
                    'src/c.ts:5:3: Parsing error: Unexpected token [Error]',
                    '',
                    'web:lint: /workspace/apps/web/src/d.tsx',
                    "web:lint:   4:10  error    'y' is not defined  no-undef",
                    'web:lint:   6:1   warning  Unexpected any       @typescript-eslint/no-explicit-any',
                    '',
                    '✖ 2 problems (1 error, 1 warning)',
                ].join('\n')
            )
        )
        expect(problems.map((p) => [p.pkg, p.file, p.line, p.column, p.severity, p.code])).toEqual([
            [null, '/workspace/src/a.ts', 1, 7, 'error', 'no-unused-vars'],
            [null, 'src/b.ts', 2, 1, 'warning', 'no-console'],
            [null, 'src/c.ts', 5, 3, 'error', null],
            ['web', '/workspace/apps/web/src/d.tsx', 4, 10, 'error', 'no-undef'],
            [
                'web',
                '/workspace/apps/web/src/d.tsx',
                6,
                1,
                'warning',
                '@typescript-eslint/no-explicit-any',
            ],
        ])
        expect(problems[3]?.message).toBe("'y' is not defined")
    })

    it('ruff concise and go vet', () => {
        expect(
            parseCheckProblems(
                section(
                    'ruff',
                    'app/x.py:3:1: F401 [*] `os` imported but unused\napp/y.py:1:5: SyntaxError: Expected an expression\nFound 2 errors.'
                )
            ).map((p) => [p.file, p.line, p.column, p.code, p.message])
        ).toEqual([
            ['app/x.py', 3, 1, 'F401', '`os` imported but unused'],
            ['app/y.py', 1, 5, null, 'SyntaxError: Expected an expression'],
        ])
        expect(
            parseCheckProblems(
                section(
                    'go vet',
                    '# example.com/m\nvet: ./main.go:10:2: unreachable code\n./util.go:3:9: undefined: y'
                )
            ).map((p) => [p.file, p.line, p.column, p.message, p.code, p.source])
        ).toEqual([
            ['./main.go', 10, 2, 'unreachable code', null, 'go vet'],
            ['./util.go', 3, 9, 'undefined: y', null, 'go vet'],
        ])
    })

    it('sections only between the lines with this nonce', () => {
        const stdout = [
            'motd',
            '__DECEMBER_CHECK_abc__ start tsc npm run typecheck',
            'src/a.ts(1,1): error TS1: x',
            '__DECEMBER_CHECK_other__ end tsc',
            '__DECEMBER_CHECK_abc__ end tsc',
            '__DECEMBER_CHECK_abc__ start govet go vet ./...',
            'x.go:1:1: y',
            '__DECEMBER_CHECK_abc__ end govet',
            '__DECEMBER_CHECK_abc__ start rm rm -rf',
            '__DECEMBER_CHECK_abc__ done',
        ].join('\n')
        const sections = parseCheckSections({ stdout, nonce: 'abc' })
        expect(sections.map((s) => [s.source, s.label])).toEqual([
            ['tsc', 'npm run typecheck'],
            ['go vet', 'go vet ./...'],
        ])
        expect(sections[0]?.output).toContain('__DECEMBER_CHECK_other__ end tsc')
    })

    it('finds the files in the workspace: package folder, as given, apps/* and packages/*', () => {
        const root = join(scratch, 'resolve')
        mkdirSync(join(root, 'apps/web/src'), { recursive: true })
        mkdirSync(join(root, 'packages/shared/src'), { recursive: true })
        mkdirSync(join(root, 'src'), { recursive: true })
        writeFileSync(join(root, 'apps/web/src/a.ts'), '')
        writeFileSync(join(root, 'packages/shared/src/s.ts'), '')
        writeFileSync(join(root, 'src/root.ts'), '')
        writeFileSync(join(root, 'src/a.ts'), '')
        symlinkSync('/etc/hostname', join(root, 'src/out.ts'))

        const raw = (file: string, pkg: string | null): RawCheckProblem => ({
            pkg,
            file,
            line: 1,
            column: 1,
            severity: 'error',
            message: `m ${file}`,
            source: 'tsc',
            code: null,
        })
        const problems = [
            raw('src/a.ts', 'web'),
            raw('src/a.ts', null),
            raw('src/s.ts', null),
            raw('/workspace/src/root.ts', null),
            raw('./src/root.ts', null),
            raw('../../packages/shared/src/s.ts', 'web'),
            raw('src/out.ts', null),
            raw('src/missing.ts', null),
            raw('/etc/passwd', null),
            raw('../../../etc/hostname', 'web'),
        ]
        const refs = collectCheckFiles(problems)
        const list = join(scratch, 'resolve-list')
        writeFileSync(list, toCheckFileList(refs))
        const out = bash({
            script: RESOLVE_CHECK_FILES_SCRIPT,
            envs: { ROOT: root, LIST: list },
        }).stdout
        expect(existsSync(list)).toBe(false)
        const { problems: found, truncated } = toCheckProblems({
            problems,
            refs,
            found: parseResolvedCheckFiles(out),
        })
        expect(truncated).toBe(false)
        expect(found.map((p) => `${p.path} <- ${p.message}`)).toEqual([
            'apps/web/src/a.ts <- m src/a.ts',
            'src/a.ts <- m src/a.ts',
            'packages/shared/src/s.ts <- m src/s.ts',
            'src/root.ts <- m /workspace/src/root.ts',
            'src/root.ts <- m ./src/root.ts',
            'packages/shared/src/s.ts <- m ../../packages/shared/src/s.ts',
        ])
    })

    it('each problem once, at most 500', () => {
        const many: RawCheckProblem[] = Array.from(
            { length: CHECK_PROBLEM_LIMIT + 10 },
            (_, i) => ({
                pkg: null,
                file: 'a.ts',
                line: i + 1,
                column: 1,
                severity: 'error',
                message: 'x',
                source: 'tsc',
                code: null,
            })
        )
        const refs = collectCheckFiles([...many, many[0] as RawCheckProblem])
        expect(refs).toHaveLength(1)
        const result = toCheckProblems({
            problems: [many[0] as RawCheckProblem, ...many],
            refs,
            found: new Map([[0, 'a.ts']]),
        })
        expect(result.problems).toHaveLength(CHECK_PROBLEM_LIMIT)
        expect(result.truncated).toBe(true)
    })
})

describe('check script in bash (LS2)', () => {
    const fakeBin = join(scratch, 'check-bin')
    mkdirSync(fakeBin, { recursive: true })
    const tool = (name: string, body: string) => {
        writeFileSync(join(fakeBin, name), `#!/bin/bash\n${body}\n`)
        chmodSync(join(fakeBin, name), 0o755)
    }
    // npm and bun that say which script they ran and print its problems
    tool(
        'npm',
        'echo "> $2"; if [ "$2" = typecheck ]; then echo "web:typecheck: src/a.ts(1,2): error TS2322: bad"; exit 2; fi; echo "src/b.ts:3:4: no [Warning/no-console]"'
    )
    tool('bun', 'echo "bun $2"; echo "src/a.ts(5,6): error TS1005: from bun"')
    tool('ruff', 'echo "x.py:1:1: F401 unused"; exit 1')
    tool('go', 'echo "vet: ./main.go:2:3: vet says"; exit 1')

    const run = (cwd: string) => {
        const out = bash({
            script: CHECK_SCRIPT,
            cwd,
            envs: { NONCE: 'n1', PATH: `${fakeBin}:/usr/bin:/bin` },
        })
        expect(out.code).toBe(0)
        return parseCheckSections({ stdout: out.stdout, nonce: 'n1' })
    }

    it('runs the typecheck and the eslint lint script with npm, ruff and go vet', () => {
        const root = join(scratch, 'check-npm')
        mkdirSync(root, { recursive: true })
        writeFileSync(
            join(root, 'package.json'),
            JSON.stringify({ scripts: { typecheck: 'turbo typecheck', lint: 'eslint .' } })
        )
        writeFileSync(join(root, 'pyproject.toml'), '')
        writeFileSync(join(root, 'go.mod'), 'module m\n')
        const sections = run(root)
        expect(sections.map((s) => [s.source, s.label])).toEqual([
            ['tsc', 'npm run typecheck'],
            ['eslint', 'npm run lint'],
            ['ruff', 'ruff check --output-format=concise .'],
            ['go vet', 'go vet ./...'],
        ])
        const problems = sections.flatMap(parseCheckProblems)
        expect(problems.map((p) => [p.source, p.pkg, p.file, p.code])).toEqual([
            ['tsc', 'web', 'src/a.ts', 'TS2322'],
            ['eslint', null, 'src/b.ts', 'no-console'],
            ['ruff', null, 'x.py', 'F401'],
            ['go vet', null, './main.go', null],
        ])
    })

    it('bun when the project has bun.lock; a lint script without eslint is not run', () => {
        const root = join(scratch, 'check-bun')
        mkdirSync(root, { recursive: true })
        writeFileSync(
            join(root, 'package.json'),
            JSON.stringify({ scripts: { 'check-types': 'tsc', lint: 'biome lint' } })
        )
        writeFileSync(join(root, 'bun.lock'), '')
        expect(run(root).map((s) => s.label)).toEqual(['bun run check-types'])
    })

    it('tsc and eslint from node_modules with their configs; nothing found runs nothing', () => {
        const root = join(scratch, 'check-bins')
        mkdirSync(join(root, 'node_modules/.bin'), { recursive: true })
        writeFileSync(join(root, 'tsconfig.json'), '{}')
        writeFileSync(join(root, 'eslint.config.js'), '')
        for (const name of ['tsc', 'eslint']) {
            writeFileSync(join(root, 'node_modules/.bin', name), '#!/bin/sh\n')
            chmodSync(join(root, 'node_modules/.bin', name), 0o755)
        }
        tool('npx', 'echo "npx $*"')
        expect(run(root).map((s) => [s.label, s.output.trim()])).toEqual([
            ['npx --no-install tsc --noEmit -p .', 'npx --no-install tsc --noEmit -p .'],
            ['npx --no-install eslint --format unix .', 'npx --no-install eslint --format unix .'],
        ])
        const empty = join(scratch, 'check-empty')
        mkdirSync(empty, { recursive: true })
        expect(run(empty)).toEqual([])
    })

    it('takes its limits from the constants and never reads the project in the command', () => {
        expect(CHECK_SCRIPT).toContain('timeout -k 5 "$t" "$@"')
        expect(CHECK_SCRIPT).toContain('t=120')
        expect(CHECK_SCRIPT).toContain('$((180 - (SECONDS - start)))')
        expect(CHECK_SCRIPT).toContain('__DECEMBER_CHECK_${NONCE}__')
    })
})
