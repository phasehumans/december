import {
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
    isWorkspaceFileSaved,
    WRITE_WORKSPACE_FILE_SCRIPT,
} from '../../src/modules/session/session.utils'

describe('WRITE_WORKSPACE_FILE_SCRIPT', () => {
    it('takes the path and the temp file only from env values', () => {
        expect(WRITE_WORKSPACE_FILE_SCRIPT).toContain('"$root/$FILE_PATH"')
        expect(WRITE_WORKSPACE_FILE_SCRIPT).toContain('"$TMP"')
        expect(WRITE_WORKSPACE_FILE_SCRIPT).toContain('realpath -- "$ROOT"')
    })

    it('removes the temp file on every exit and keeps the mode with cat', () => {
        expect(WRITE_WORKSPACE_FILE_SCRIPT.split('\n')[0]).toBe(`trap 'rm -f -- "$TMP"' EXIT`)
        expect(WRITE_WORKSPACE_FILE_SCRIPT).toContain('cat -- "$TMP" > "$f"')
        expect(WRITE_WORKSPACE_FILE_SCRIPT).not.toContain('mkdir')
    })

    // the script in bash against a folder, the way the session machine runs it
    describe('in bash', () => {
        const dir = mkdtempSync(join(tmpdir(), 'december-save-unit-'))
        const root = join(dir, 'workspace')
        const outside = join(dir, 'outside')
        mkdirSync(join(root, 'src'), { recursive: true })
        mkdirSync(outside, { recursive: true })
        writeFileSync(join(root, 'src/a.ts'), 'old')
        writeFileSync(join(outside, 'secret.txt'), 'secret')
        symlinkSync(join(outside, 'secret.txt'), join(root, 'out'))
        symlinkSync(outside, join(root, 'outdir'))
        symlinkSync(join(root, 'src/a.ts'), join(root, 'inner'))
        let n = 0

        const save = (filePath: string, content: string) => {
            const tmp = join(dir, `tmp-${n++}`)
            writeFileSync(tmp, content)
            const run = Bun.spawnSync(['bash', '-c', WRITE_WORKSPACE_FILE_SCRIPT], {
                env: { PATH: process.env.PATH, ROOT: root, FILE_PATH: filePath, TMP: tmp },
            })
            return { stdout: run.stdout.toString().trim(), tmpLeft: existsSync(tmp) }
        }

        afterAll(() => {
            rmSync(dir, { recursive: true, force: true })
        })

        it('writes over a file and a new file in a folder that is there', () => {
            expect(save('src/a.ts', 'new')).toEqual({ stdout: 'saved', tmpLeft: false })
            expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toBe('new')
            expect(save('src/b.ts', 'b').stdout).toBe('saved')
            expect(readFileSync(join(root, 'src/b.ts'), 'utf8')).toBe('b')
        })

        it('writes through a link that stays in the workspace', () => {
            expect(save('inner', 'via link').stdout).toBe('saved')
            expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toBe('via link')
        })

        for (const filePath of [
            '../outside/secret.txt',
            'src/../../outside/secret.txt',
            'out',
            'outdir/secret.txt',
            'outdir/new.txt',
            'nope/new.txt',
            'src',
            'src/',
            '.',
            '..',
            'src/..',
        ]) {
            it(`refuses ${filePath} and removes the temp file`, () => {
                expect(save(filePath, 'bad')).toEqual({ stdout: 'missing', tmpLeft: false })
            })
        }

        it('leaves the outside file and makes no folder', () => {
            expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
            expect(existsSync(join(outside, 'new.txt'))).toBe(false)
            expect(existsSync(join(root, 'nope'))).toBe(false)
        })
    })
})

describe('isWorkspaceFileSaved', () => {
    it('is true only for a line that is "saved"', () => {
        expect(isWorkspaceFileSaved('saved\n')).toBe(true)
        expect(isWorkspaceFileSaved('motd\nsaved')).toBe(true)
        expect(isWorkspaceFileSaved('missing\n')).toBe(false)
        expect(isWorkspaceFileSaved('')).toBe(false)
        expect(isWorkspaceFileSaved(`mock-stdout for: ${WRITE_WORKSPACE_FILE_SCRIPT}`)).toBe(false)
    })
})
