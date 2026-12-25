import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { checkProblems, listTypeScriptFiles } from '../../src/utils/problems-check'

import type { DiagnosticItem } from '@december/shared'

const NO_CHECK = 'No check ran ('

describe('the check behind @problems (#706)', () => {
    let dir: string
    const write = (name: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
        fs.writeFileSync(path.join(dir, name), text)
    }
    const tsconfig = (extra: object = {}) =>
        JSON.stringify({ compilerOptions: { strict: true, types: [], jsx: 'preserve' }, ...extra })
    const git = (...args: string[]) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
            cwd: dir,
            stdio: 'pipe',
        })

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-problems-')))
    })
    // the check answers before its server and git have ended, and Windows locks the folder
    // until then. A process that stays keeps the lock, and the test fails
    afterEach(async () => {
        const deadline = Date.now() + 4000
        for (;;) {
            try {
                return fs.rmSync(dir, { recursive: true, force: true })
            } catch (error) {
                if (Date.now() > deadline) throw error
            }
            await new Promise((resolve) => setTimeout(resolve, 50))
        }
    })

    const error = (filePath: string): DiagnosticItem => ({
        filePath: path.join(dir, filePath),
        line: 2,
        column: 7,
        message: `bad\n  type ${'x'.repeat(1000)}`,
        severity: 'error',
        source: 'TS2322',
    })
    const fakeClient = (checkFile: (file: string) => Promise<DiagnosticItem[] | null>) => {
        const asked: string[] = []
        const client = {
            stopped: 0,
            checkFile: (file: string) => {
                asked.push(file)
                return checkFile(file)
            },
            shutdown: async () => {
                client.stopped++
            },
        }
        return { client, asked }
    }

    // the real typescript-language-server of this repo
    it('finds a real error, and no error once the file on disk is right', async () => {
        write('tsconfig.json', tsconfig())
        write('a.ts', 'export const port: number = "x"\n')
        write('view.tsx', 'export const same = <T,>(value: T): T => value\n')
        const first = await checkProblems(dir)
        expect(first).toContain('found 1 error in the 2 files that it checked.')
        expect(first).toContain('These are all TypeScript files of this folder.')
        expect(first).toContain(
            "a.ts:1:14 error TS2322: Type 'string' is not assignable to type 'number'."
        )

        write('a.ts', 'export const port: number = 1\n')
        expect(await checkProblems(dir)).toContain('found 0 errors in the 2 files')
    }, 30_000)

    it('a file that the tsconfig leaves out counts as not checked', async () => {
        write('tsconfig.json', tsconfig({ include: ['src'] }))
        write('src/a.ts', 'export const a = 1\n')
        write('other.ts', 'export const b: number = "x"\n')
        const text = await checkProblems(dir)
        expect(text).toContain('found 0 errors in the 1 file that it checked.')
        expect(text).toContain('1 other TypeScript file got no check.')
    }, 30_000)

    it('says that no check ran in a folder with no typescript project', async () => {
        const { client, asked } = fakeClient(async () => [])
        write('main.py', 'print(1)\n')
        expect(await checkProblems(dir, { client })).toStartWith(NO_CHECK)
        // typescript with no tsconfig.json: the server would guess the options
        git('init', '-q')
        write('script.ts', 'export const a = 1\n')
        expect(await checkProblems(dir, { client })).toStartWith(NO_CHECK)
        expect(asked).toEqual([])
    })

    it('says that no check ran when the server does not start, is slow, or has no answer', async () => {
        write('tsconfig.json', tsconfig())
        write('a.ts', 'export const a = 1\n')
        const dead = fakeClient(() => Promise.reject(new Error('spawn ENOENT')))
        expect(await checkProblems(dir, { client: dead.client })).toStartWith(
            `${NO_CHECK}typescript-language-server did not start`
        )
        const slow = fakeClient(() => new Promise(() => {}))
        const started = Date.now()
        expect(await checkProblems(dir, { client: slow.client, timeoutMs: 1000 })).toStartWith(
            `${NO_CHECK}it did not end in`
        )
        expect(Date.now() - started).toBeLessThan(4000)
        const none = fakeClient(async () => null)
        expect(await checkProblems(dir, { client: none.client })).toStartWith(NO_CHECK)
        expect([dead.client.stopped, slow.client.stopped, none.client.stopped]).toEqual([1, 1, 1])
    })

    it('stops at once on esc', async () => {
        write('tsconfig.json', tsconfig())
        write('a.ts', 'export const a = 1\n')
        const { client } = fakeClient(() => new Promise(() => {}))
        const controller = new AbortController()
        const check = checkProblems(dir, { client, signal: controller.signal })
        controller.abort()
        expect(await check).toStartWith(NO_CHECK)
    })

    it('says how much it checked when the time is over, and cuts a long list', async () => {
        write('tsconfig.json', tsconfig())
        for (const name of ['a.ts', 'b.ts', 'c.ts']) write(name, 'export {}\n')
        let calls = 0
        const { client } = fakeClient((file) =>
            ++calls === 3
                ? new Promise(() => {})
                : Promise.resolve(Array.from({ length: 40 }, () => error(file)))
        )
        const text = await checkProblems(dir, { client, timeoutMs: 1000 })
        expect(text).toContain('found 80 errors in the 2 files that it checked.')
        expect(text).toContain('1 other TypeScript file got no check (stopped after 1 s).')
        expect(text.match(/error TS2322: bad type x+/g)).toHaveLength(50)
        expect(text).toContain('<... 30 more ...>')
        expect(text.length).toBeLessThan(20_000)
    })

    it('lists changed and new files first, and leaves out deleted, ignored and .d.ts files', async () => {
        git('init', '-q')
        write('.gitignore', 'dist\n')
        write('tsconfig.json', tsconfig())
        for (const name of ['a.ts', 'b.ts', 'sub/c.tsx', 'gone.ts', 'types.d.ts', 'x.js'])
            write(name, 'export {}\n')
        git('add', '.')
        git('commit', '-qm', 'first')
        write('sub/c.tsx', 'export const c = 1\n')
        write('new file.ts', 'export {}\n')
        write('dist/out.ts', 'export {}\n')
        fs.rmSync(path.join(dir, 'gone.ts'))
        expect(await listTypeScriptFiles(dir)).toEqual(['new file.ts', 'sub/c.tsx', 'a.ts', 'b.ts'])
        // a folder below the root of the repository
        expect(await listTypeScriptFiles(path.join(dir, 'sub'))).toEqual(['c.tsx'])
    })
})
