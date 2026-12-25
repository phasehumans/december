import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { resolveContextMentions } from '../../src/context-resolver'

describe('resolveContextMentions', () => {
    let tmpDir: string

    beforeEach(async () => {
        tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'december-context-test-'))
    })

    afterEach(async () => {
        await fs.rm(tmpDir, { recursive: true, force: true })
    })

    it('returns original prompt when no mentions exist', async () => {
        const result = await resolveContextMentions('hello world', tmpDir)
        expect(result.hasMentions).toBe(false)
        expect(result.expandedPrompt).toBe('hello world')
        expect(result.files.length).toBe(0)
    })

    it('ignores non-existent file mentions', async () => {
        const result = await resolveContextMentions('check @nonexistent.ts please', tmpDir)
        expect(result.hasMentions).toBe(false)
        expect(result.expandedPrompt).toBe('check @nonexistent.ts please')
        expect(result.files.length).toBe(0)
    })

    it('expands whole file content when @file exists', async () => {
        const sampleFile = path.join(tmpDir, 'sample.ts')
        await fs.writeFile(sampleFile, 'const x = 42;\nconsole.log(x);', 'utf8')

        const result = await resolveContextMentions('explain @sample.ts code', tmpDir)
        expect(result.hasMentions).toBe(true)
        expect(result.files.length).toBe(1)
        expect(result.files[0].path).toBe('sample.ts')
        expect(result.expandedPrompt).toContain('<context_file path="sample.ts">')
        expect(result.expandedPrompt).toContain('const x = 42;')
        expect(result.expandedPrompt).toContain('console.log(x);')
        expect(result.expandedPrompt).toContain('</context_file>')
    })

    it('expands specific line range from @file:start-end', async () => {
        const sampleFile = path.join(tmpDir, 'math.ts')
        const lines = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5']
        await fs.writeFile(sampleFile, lines.join('\n'), 'utf8')

        const result = await resolveContextMentions('check @math.ts:2-4', tmpDir)
        expect(result.hasMentions).toBe(true)
        expect(result.files.length).toBe(1)
        expect(result.files[0].startLine).toBe(2)
        expect(result.files[0].endLine).toBe(4)
        expect(result.expandedPrompt).toContain('<context_file path="math.ts" lines="2-4">')
        expect(result.expandedPrompt).toContain('2: line 2')
        expect(result.expandedPrompt).toContain('3: line 3')
        expect(result.expandedPrompt).toContain('4: line 4')
        expect(result.expandedPrompt).not.toContain('1: line 1')
        expect(result.expandedPrompt).not.toContain('5: line 5')
    })

    it('deduplicates multiple mentions of the same file', async () => {
        const sampleFile = path.join(tmpDir, 'auth.ts')
        await fs.writeFile(sampleFile, 'export const auth = true;', 'utf8')

        const result = await resolveContextMentions('look at @auth.ts and @auth.ts again', tmpDir)
        expect(result.hasMentions).toBe(true)
        expect(result.files.length).toBe(1)
        expect(result.contextBlocks.length).toBe(1)
    })

    it('expands with explicit @file: prefix', async () => {
        const sampleFile = path.join(tmpDir, 'service.ts')
        await fs.writeFile(sampleFile, 'export class Service {}', 'utf8')

        const result = await resolveContextMentions('refactor @file:service.ts', tmpDir)
        expect(result.hasMentions).toBe(true)
        expect(result.files[0].path).toBe('service.ts')
        expect(result.expandedPrompt).toContain('<context_file path="service.ts">')
        expect(result.expandedPrompt).toContain('export class Service {}')
    })

    it('resolves @git and @diff into git context block', async () => {
        const { execSync } = await import('node:child_process')
        execSync('git init', { cwd: tmpDir, stdio: 'ignore' })
        const sampleFile = path.join(tmpDir, 'tracked.ts')
        await fs.writeFile(sampleFile, 'const a = 1;', 'utf8')

        const result = await resolveContextMentions('review @git and @diff', tmpDir)
        expect(result.hasMentions).toBe(true)
        expect(result.expandedPrompt).toContain('<git_context>')
        expect(result.expandedPrompt).toContain('[Git Status]:')
        expect(result.expandedPrompt).toContain('[Git Diff]:')
        expect(result.expandedPrompt).toContain('</git_context>')
    })

    describe('binary files (#706)', () => {
        const png = Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
            Buffer.from('IHDR'),
            Buffer.alloc(250_000, 0xe7),
        ])

        it('names a picture in one line and never puts its bytes in the prompt', async () => {
            await fs.writeFile(path.join(tmpDir, 'readme.png'), png)
            const result = await resolveContextMentions('what is in @readme.png ?', tmpDir)
            expect(result.expandedPrompt).toBe(
                `what is in @readme.png ?\n\n<context_file path="readme.png">\nBinary file (${png.length} bytes), content not shown.\n</context_file>`
            )
        })

        it('does the same for a line range, for bytes with no NUL, and for a NUL far into the file', async () => {
            await fs.writeFile(path.join(tmpDir, 'a.png'), png)
            await fs.writeFile(path.join(tmpDir, 'b.bin'), Buffer.alloc(500, 0xe7))
            await fs.writeFile(
                path.join(tmpDir, 'c.pdf'),
                Buffer.concat([Buffer.from('%PDF-1.7 text\n'.repeat(9000)), Buffer.from([0, 1, 2])])
            )
            const result = await resolveContextMentions('@a.png:1-3 @b.bin @c.pdf', tmpDir)
            expect(result.contextBlocks).toHaveLength(3)
            for (const block of result.contextBlocks) expect(block).toContain('Binary file (')
            expect(result.expandedPrompt.length).toBeLessThan(500)
        })

        it('tells an agent with view_image to open the picture, and gives a path the tool can read', async () => {
            await fs.writeFile(path.join(tmpDir, 'readme.png'), png)
            const inside = await resolveContextMentions('what is in @readme.png ?', tmpDir, {
                viewImages: true,
            })
            expect(inside.expandedPrompt).toBe(
                `what is in @readme.png ?\n\n<context_file path="readme.png">\nImage file (${png.length} bytes), not shown here. Look at it with view_image.\n</context_file>`
            )

            // a pasted picture is in a temp folder, outside the folder of the session
            const workspace = path.join(tmpDir, 'project')
            await fs.mkdir(workspace)
            const pasted = path.join(tmpDir, 'readme.png')
            const outside = await resolveContextMentions(`look at @${pasted}`, workspace, {
                viewImages: true,
            })
            expect(outside.contextBlocks).toEqual([
                `<context_file path="${pasted}">\nImage file (${png.length} bytes), not shown here. Look at it with view_image.\n</context_file>`,
            ])
        })

        it('keeps the old line for a binary file that is no picture', async () => {
            await fs.writeFile(path.join(tmpDir, 'b.bin'), Buffer.alloc(500, 0xe7))
            const result = await resolveContextMentions('@b.bin', tmpDir, { viewImages: true })
            expect(result.contextBlocks).toEqual([
                '<context_file path="b.bin">\nBinary file (500 bytes), content not shown.\n</context_file>',
            ])
        })

        it('reads a path in quotes with a space, and a path that starts with a drive', async () => {
            await fs.mkdir(path.join(tmpDir, 'my shots'))
            await fs.writeFile(path.join(tmpDir, 'my shots', 'a.png'), png)
            // on Windows this is a path on drive C; here it is a file with that name
            await fs.writeFile(path.join(tmpDir, 'C:\\shots\\b.png'), png)
            const result = await resolveContextMentions(
                'see @"my shots/a.png" and @C:\\shots\\b.png and @"my shots/a.png":2',
                tmpDir,
                { viewImages: true }
            )
            expect(result.files.map((file) => file.path)).toEqual([
                'my shots/a.png',
                'C:\\shots\\b.png',
                'my shots/a.png',
            ])
            expect(result.files[2]!.startLine).toBe(2)
            for (const block of result.contextBlocks) expect(block).toContain('view_image')
        })

        it('keeps text that is not ascii, has color codes, is empty or has one bad byte', async () => {
            await fs.writeFile(path.join(tmpDir, 'hi.md'), 'नमस्ते 🐎 \x1b[31mred\x1b[0m')
            await fs.writeFile(path.join(tmpDir, 'empty.txt'), '')
            await fs.writeFile(
                path.join(tmpDir, 'latin1.txt'),
                Buffer.from('a caf\xe9 in latin-1 text', 'latin1')
            )
            const result = await resolveContextMentions('@hi.md @empty.txt @latin1.txt', tmpDir)
            expect(result.expandedPrompt).toContain('नमस्ते 🐎')
            expect(result.expandedPrompt).toContain(
                '<context_file path="empty.txt">\n\n</context_file>'
            )
            expect(result.expandedPrompt).toContain('in latin-1 text')
            expect(result.expandedPrompt).not.toContain('Binary file')
        })
    })

    describe('the size of a mention (#706)', () => {
        const LIMIT = 50 * 1024

        it('cuts one long line by bytes and never splits a character', async () => {
            // 4 bytes and 2 utf-16 units each: a cut at any other place breaks the text
            await fs.writeFile(path.join(tmpDir, 'long.txt'), `a${'🐎'.repeat(40_000)}`)
            const { contextBlocks } = await resolveContextMentions('@long.txt', tmpDir)
            const block = contextBlocks[0]!
            expect(Buffer.byteLength(block)).toBeLessThan(LIMIT + 200)
            expect(block).not.toContain('\ufffd')
            expect(block.isWellFormed()).toBe(true)
            expect(block).toMatch(/🐎\n\n<\.\.\. \d+ bytes omitted \.\.\.>/)
        })

        it('cuts a file of few but long lines at a line end, and a line range too', async () => {
            const lines = Array.from({ length: 500 }, (_, i) => `row${i} ${'x'.repeat(400)}`)
            await fs.writeFile(path.join(tmpDir, 'data.csv'), lines.join('\n'))
            const result = await resolveContextMentions('@data.csv @data.csv:1-500', tmpDir)
            expect(result.contextBlocks).toHaveLength(2)
            for (const block of result.contextBlocks) {
                expect(Buffer.byteLength(block)).toBeLessThan(LIMIT + 200)
                expect(block).toMatch(/x{400}\n\n<\.\.\. \d+ bytes omitted \.\.\.>/)
            }
        })

        it('still cuts by lines when the lines are short', async () => {
            await fs.writeFile(path.join(tmpDir, 'short.txt'), 'x\n'.repeat(1499) + 'end')
            const { expandedPrompt } = await resolveContextMentions('@short.txt', tmpDir)
            expect(expandedPrompt).toContain('<... 500 lines omitted ...>')
        })

        it('cuts a large git diff, and does not call it "no diffs"', async () => {
            const { execSync } = await import('node:child_process')
            const file = path.join(tmpDir, 'big.txt')
            await fs.writeFile(file, 'old\n')
            execSync(
                'git init && git add . && git -c user.name=t -c user.email=t@t.t commit --no-verify -m init',
                { cwd: tmpDir, stdio: 'ignore' }
            )
            await fs.writeFile(file, 'a new line of text\n'.repeat(80_000))
            const { expandedPrompt } = await resolveContextMentions('review @diff', tmpDir)
            expect(expandedPrompt).toContain('+a new line of text')
            expect(expandedPrompt).toContain('bytes omitted')
            expect(Buffer.byteLength(expandedPrompt)).toBeLessThan(LIMIT + 300)
        })
    })

    describe('@problems (#706)', () => {
        const NO_CHECK = 'No check ran, so it is not known if there are errors.'

        it('says that no check ran when the host has none, and never that there are no errors', async () => {
            const result = await resolveContextMentions('check @problems and fix them', tmpDir)
            expect(result.hasMentions).toBe(true)
            expect(result.expandedPrompt).toContain(
                `<problems_context>\n[Active Diagnostics]: ${NO_CHECK}`
            )
            expect(result.expandedPrompt).toContain('</problems_context>')
            expect(result.expandedPrompt).not.toMatch(/no .*errors? (detected|found)/i)
        })

        it('gives the result of the check of the host, in the byte limit', async () => {
            const result = await resolveContextMentions('fix @diagnostics', tmpDir, {
                checkProblems: async () => `a.ts:1:1 error TS2322\n${'e'.repeat(200_000)}`,
            })
            expect(result.expandedPrompt).toContain('a.ts:1:1 error TS2322')
            expect(Buffer.byteLength(result.expandedPrompt)).toBeLessThan(51 * 1024 + 200)
        })

        it('a check that fails or says nothing is no check', async () => {
            for (const checkProblems of [
                async () => '',
                async () => Promise.reject(new Error('server died')),
            ]) {
                const result = await resolveContextMentions('@problems', tmpDir, { checkProblems })
                expect(result.expandedPrompt).toContain(NO_CHECK)
            }
        })
    })
})
