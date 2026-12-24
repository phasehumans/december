import { describe, expect, test, mock } from 'bun:test'

import {
    MAX_READ_FILE_BYTES,
    MAX_READ_FILE_LINES,
    ReadFileTool,
    formatFileSlice,
    normalizeReadArguments,
} from '../../src/read'
import { createMockContext } from '../mock-context'

const readWith = async (content: string, input: Record<string, unknown>) => {
    const context = createMockContext()
    context.operations.fs.readFile = mock(async () => content)
    const result = await ReadFileTool.execute(input as any, context)
    return { result: result as string, context }
}

const numbered = (count: number, text = (n: number) => `line ${n}`) =>
    Array.from({ length: count }, (_, i) => text(i + 1)).join('\n')

describe('ReadFileTool (Unit)', () => {
    test('returns a whole small file with a line number before each line', async () => {
        const { result, context } = await readWith('line 1\nline 2\nline 3', { path: '/test.txt' })
        expect(context.operations.fs.readFile).toHaveBeenCalledWith('/test.txt')
        expect(result).toBe('1\tline 1\n2\tline 2\n3\tline 3')
    })

    test('a file that ends with a newline has no empty last line', async () => {
        const { result } = await readWith('a\nb\n', { path: '/x' })
        expect(result).toBe('1\ta\n2\tb')
    })

    test('returns all of a 615-line file: the model sees every line', async () => {
        const { result } = await readWith(numbered(615), { path: '/agent.ts' })
        const rows = result.split('\n')
        expect(rows).toHaveLength(615)
        expect(rows[0]).toBe('1\tline 1')
        expect(rows[614]).toBe('615\tline 615')
        expect(result).not.toContain('truncated')
    })

    test('reads a range and says which lines came back', async () => {
        const { result } = await readWith(numbered(5), { path: '/t', startLine: 2, endLine: 4 })
        expect(result).toBe(
            '2\tline 2\n3\tline 3\n4\tline 4\n[Lines 2 to 4 of 5. Use startLine=5 to read more.]'
        )
    })

    test('a range that ends at the last line has no "read more" note', async () => {
        const { result } = await readWith(numbered(5), { path: '/t', startLine: 4 })
        expect(result).toBe('4\tline 4\n5\tline 5\n[Lines 4 to 5 of 5.]')
    })

    test('stops at 2000 lines and names the next startLine', async () => {
        const { result } = await readWith(numbered(2500), { path: '/massive.log' })
        const rows = result.split('\n')
        expect(rows).toHaveLength(MAX_READ_FILE_LINES + 1)
        expect(rows[MAX_READ_FILE_LINES - 1]).toBe('2000\tline 2000')
        expect(rows[MAX_READ_FILE_LINES]).toBe(
            '[Lines 1 to 2000 of 2500. Use startLine=2001 to read more.]'
        )
    })

    test('the next page continues where the first one stopped', async () => {
        const { result } = await readWith(numbered(2500), { path: '/massive.log', startLine: 2001 })
        const rows = result.split('\n')
        expect(rows[0]).toBe('2001\tline 2001')
        expect(rows[rows.length - 1]).toBe('[Lines 2001 to 2500 of 2500.]')
    })

    test('stops at the byte limit and says so', async () => {
        // 1000 lines of 200 characters is about 200 KB: over the 50 KB limit, under 2000 lines
        const { result } = await readWith(
            numbered(1000, (n) => `${n}:`.padEnd(200, 'x')),
            { path: '/wide.txt' }
        )
        expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(MAX_READ_FILE_BYTES + 200)
        const last = result.split('\n').pop()!
        expect(last).toMatch(
            /^\[Lines 1 to \d+ of 1000\. The read stopped at the size limit\. Use startLine=\d+ to read more\.\]$/
        )
        const shown = Number(last.match(/to (\d+) of/)![1])
        expect(shown).toBeGreaterThan(100)
        expect(shown).toBeLessThan(1000)
    })

    test('one very long line is capped and never reaches the model whole', async () => {
        const { result } = await readWith('x'.repeat(2 * 1024 * 1024), { path: '/bundle.min.js' })
        expect(result.length).toBeLessThan(2200)
        expect(result).toContain('more characters on this line]')
    })

    test('the old noTruncate flag does not lift the limits', async () => {
        const { result } = await readWith(numbered(2500), { path: '/big.txt', noTruncate: true })
        expect(result.split('\n')).toHaveLength(MAX_READ_FILE_LINES + 1)
    })

    test('a startLine past the end says how long the file is', async () => {
        const { result } = await readWith(numbered(3), { path: '/t', startLine: 10 })
        expect(result).toBe('The file has 3 lines. startLine 10 is past the end.')
    })

    test('an empty file and a binary file get a plain message', async () => {
        expect((await readWith('', { path: '/empty' })).result).toBe('(the file is empty)')
        expect((await readWith('PNG\u0000\u0001data', { path: '/a.png' })).result).toContain(
            'binary file'
        )
    })

    test('a missing path is refused before the file system is touched', async () => {
        const { result, context } = await readWith('x', {})
        expect(result).toBe('Error: The "path" argument is required.')
        expect(context.operations.fs.readFile).not.toHaveBeenCalled()
    })

    test('handles read errors', async () => {
        const context = createMockContext()
        context.operations.fs.readFile = mock(async () => {
            throw new Error('File not found')
        })

        const result = await ReadFileTool.execute({ path: '/missing.txt' }, context)
        expect(result).toContain('Failed to read file')
        expect(result).toContain('File not found')
    })

    test('the schema has one name for each input, with a description', () => {
        const props = (ReadFileTool.inputSchema as any).properties
        expect(Object.keys(props).sort()).toEqual(['endLine', 'path', 'paths', 'startLine'])
        for (const key of Object.keys(props)) expect(props[key].description).toBeTruthy()
        // path or paths
        expect((ReadFileTool.inputSchema as any).required).toBeUndefined()
    })
})

describe('normalizeReadArguments', () => {
    test('accepts the old names and the names other agents use', async () => {
        expect(normalizeReadArguments({ filePath: '/a' }).path).toBe('/a')
        expect(normalizeReadArguments({ file_path: '/b' }).path).toBe('/b')
        expect(normalizeReadArguments({ path: '/c', start_line: 3, end_line: 9 })).toMatchObject({
            startLine: 3,
            endLine: 9,
        })
        // offset + limit: 10 lines from line 5
        expect(normalizeReadArguments({ path: '/c', offset: 5, limit: 10 })).toMatchObject({
            startLine: 5,
            endLine: 14,
        })
    })

    test('the tool reads through the old names', async () => {
        const { result, context } = await readWith(numbered(5), {
            filePath: '/old.txt',
            offset: 2,
            limit: 2,
        })
        expect(context.operations.fs.readFile).toHaveBeenCalledWith('/old.txt')
        expect(result.startsWith('2\tline 2\n3\tline 3\n[Lines 2 to 3 of 5.')).toBe(true)
    })
})

describe('formatFileSlice', () => {
    test('numbers lines from the real line, not from the start of the slice', () => {
        expect(formatFileSlice('a\nb\nc\nd', 3, 3)).toBe(
            '3\tc\n[Lines 3 to 3 of 4. Use startLine=4 to read more.]'
        )
    })

    test('an endLine before startLine reads the start line only', () => {
        expect(formatFileSlice('a\nb\nc', 2, 1)).toBe(
            '2\tb\n[Lines 2 to 2 of 3. Use startLine=3 to read more.]'
        )
    })
})

describe('several files in one call (#698)', () => {
    const readAll = async (files: Record<string, string>, input: Record<string, unknown>) => {
        const context = createMockContext()
        context.operations.fs.readFile = mock(async (file: string) => {
            if (files[file] === undefined) throw new Error('no such file')
            return files[file]
        })
        return (await ReadFileTool.execute(input as any, context)) as string
    }

    test('gives each file under its path, and the error of one does not stop the others', async () => {
        const result = await readAll({ a: 'one\n', b: 'two\n' }, { paths: ['a', 'gone', 'b'] })
        expect(result).toBe(
            '==> a <==\n1\tone\n\n==> gone <==\nFailed to read file: no such file\n\n==> b <==\n1\ttwo'
        )
    })

    test('one path in paths reads like path, with its lines', async () => {
        expect(await readAll({ a: '1\n2\n3\n' }, { paths: ['a'], startLine: 2, endLine: 2 })).toBe(
            '2\t2\n[Lines 2 to 2 of 3. Use startLine=3 to read more.]'
        )
    })

    test('fails as a whole only when no file can be read', async () => {
        expect(await readAll({}, { paths: ['x', 'y'] })).toStartWith('Failed to read files: x: ')
    })

    test('the files share the size of one read, and a small file leaves its part', async () => {
        const big = numbered(3000, (n) => `line ${n} ${'x'.repeat(40)}`)
        const result = await readAll(
            { small: 'hi\n', big1: big, big2: big },
            {
                paths: ['small', 'big1', 'big2'],
            }
        )
        expect(Buffer.byteLength(result)).toBeLessThan(MAX_READ_FILE_BYTES + 1000)
        expect(Buffer.byteLength(result)).toBeGreaterThan(MAX_READ_FILE_BYTES * 0.9)
        expect(result.match(/The read stopped at the size limit/g)).toHaveLength(2)
    })

    test('names the files past the limit', async () => {
        const names = Array.from({ length: 22 }, (_, i) => `f${i}`)
        const files = Object.fromEntries(names.map((name) => [name, 'x']))
        expect(await readAll(files, { paths: names })).toEndWith(
            '[Not read, at most 20 files in one call: f20, f21]'
        )
    })
})
