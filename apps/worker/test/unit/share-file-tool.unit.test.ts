import { ARTIFACT_MAX_MB, ARTIFACT_MAX_PER_SESSION } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { artifactContentType } from '../../src/artifacts'
import {
    createShareFileTool,
    isWorkspaceCodeFile,
    resolveSharePath,
    SHARE_FILE_TOOL_NAME,
} from '../../src/share-file-tool'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'
import type { SessionArtifactView } from '@december/shared'

/** a store in memory: the stored bytes, the rows and the removed keys */
const fakeStore = (options: { count?: number; failCreate?: boolean } = {}) => {
    const puts: Array<{ key: string; bytes: Uint8Array; contentType: string }> = []
    const rows: NewArtifactRow[] = []
    const deleted: string[] = []
    const store: ArtifactStore = {
        countArtifacts: async () => options.count ?? 0,
        putBytes: async (data) => {
            puts.push(data)
        },
        deleteBytes: async (key) => {
            deleted.push(key)
        },
        createArtifact: async (row) => {
            if (options.failCreate) throw new Error('database down')
            rows.push(row)
            return {
                id: row.id,
                kind: row.kind === 'SCREENSHOT' ? 'screenshot' : 'file',
                name: row.name,
                title: row.title,
                contentType: row.contentType,
                sizeBytes: row.sizeBytes,
                sourcePath: row.sourcePath,
                createdAt: '2026-12-13T12:00:00.000Z',
            }
        },
    }
    return { store, puts, rows, deleted }
}

/** a sandbox in memory: one stat answer per path and the bytes of each file */
const fakeSandbox = (files: Record<string, { stat: string; bytes?: Uint8Array }>) => {
    const commands: string[] = []
    const reads: string[] = []
    return {
        commands,
        reads,
        exec: async (command: string) => {
            commands.push(command)
            const path = Object.keys(files).find((item) => command.endsWith(`'${item}'`))
            if (!path) return { exitCode: 1, output: 'stat: cannot statx: No such file' }
            return { exitCode: 0, output: `${files[path]!.stat}\n` }
        },
        readBytes: async (path: string) => {
            reads.push(path)
            const bytes = files[path]?.bytes
            if (!bytes) throw new Error('no such file')
            return bytes
        },
    }
}

const setup = (
    files: Record<string, { stat: string; bytes?: Uint8Array }>,
    storeOptions?: { count?: number; failCreate?: boolean }
) => {
    const sandbox = fakeSandbox(files)
    const fake = fakeStore(storeOptions)
    const published: SessionArtifactView[] = []
    const tool = createShareFileTool({
        sessionId: 'sess-share',
        exec: sandbox.exec,
        readBytes: sandbox.readBytes,
        publish: async (artifact) => {
            published.push(artifact)
        },
        store: fake.store,
    })
    const run = (input: Record<string, unknown>) => tool.execute(input as any, {} as any)
    return { tool, run, sandbox, published, ...fake }
}

const text = (value: string) => new TextEncoder().encode(value)

describe('share_file tool', () => {
    it('is named share_file and runs one call at a time', () => {
        const { tool } = setup({})
        expect(tool.name).toBe(SHARE_FILE_TOOL_NAME)
        expect(tool.name).toBe('share_file')
        expect(tool.executionMode).toBe('sequential')
        expect(tool.inputSchema.required).toEqual(['path'])
    })

    it('shares a file: stores the bytes, saves the row and tells the web', async () => {
        const bytes = text('# Report\n')
        const { run, puts, rows, published, sandbox } = setup({
            '/workspace/out/report.md': { stat: 'regular file|9', bytes },
        })

        const answer = await run({ path: 'out/report.md', title: '  Weekly report  ' })

        expect(answer).toBe('Shared report.md. The user sees it in the Artifacts tab.')
        expect(sandbox.commands).toEqual(["stat -L -c '%F|%s' -- '/workspace/out/report.md'"])
        expect(sandbox.reads).toEqual(['/workspace/out/report.md'])
        expect(rows).toHaveLength(1)
        const row = rows[0]!
        expect(row.sessionId).toBe('sess-share')
        expect(row.kind).toBe('FILE')
        expect(row.name).toBe('report.md')
        expect(row.title).toBe('Weekly report')
        expect(row.contentType).toBe('text/markdown')
        expect(row.sizeBytes).toBe(9)
        expect(row.sourcePath).toBe('/workspace/out/report.md')
        expect(row.fileKey).toBe(`sessions/sess-share/artifacts/${row.id}/report.md`)
        expect(puts).toEqual([{ key: row.fileKey, bytes, contentType: 'text/markdown' }])
        expect(published.map((item) => item.id)).toEqual([row.id])
    })

    it('makes the stored name safe', async () => {
        const { run, rows } = setup({
            '/tmp/my report (final).csv': { stat: 'regular file|3', bytes: text('a,b') },
        })

        await run({ path: '/tmp/my report (final).csv' })

        expect(rows[0]!.name).toBe('my_report_final.csv')
        expect(rows[0]!.title).toBeNull()
    })

    it('quotes the path in the sandbox command', async () => {
        const { run, sandbox } = setup({})

        await run({ path: "/tmp/a'; rm -rf / #.txt" })

        expect(sandbox.commands).toEqual([`stat -L -c '%F|%s' -- '/tmp/a'\\''; rm -rf / #.txt'`])
    })

    it('refuses code of the project in /workspace and still shares an html report outside it', async () => {
        const bytes = new TextEncoder().encode('<h1>hi</h1>')
        const { run, rows } = setup({
            '/workspace/index.html': { stat: 'regular file|11', bytes },
            '/home/user/reports/summary.html': { stat: 'regular file|11', bytes },
        })
        expect(await run({ path: 'index.html' })).toStartWith(
            'Error: /workspace/index.html is code of the project.'
        )
        expect(await run({ path: '/workspace/src/app.tsx' })).toStartWith('Error:')
        expect(rows).toHaveLength(0)
        expect(await run({ path: '/home/user/reports/summary.html' })).toStartWith(
            'Shared summary.html'
        )
        expect(isWorkspaceCodeFile('/workspace/out/report.md')).toBe(false)
        expect(isWorkspaceCodeFile('/workspace/out/data.csv')).toBe(false)
        expect(isWorkspaceCodeFile('/workspace/site/style.css')).toBe(true)
    })

    it('refuses a folder', async () => {
        const { run, rows } = setup({ '/workspace/dist': { stat: 'directory|4096' } })

        const answer = await run({ path: 'dist' })

        expect(answer).toStartWith('Error: /workspace/dist is a folder.')
        expect(rows).toHaveLength(0)
    })

    it('refuses an empty file and a file that is not regular', async () => {
        const { run } = setup({
            '/workspace/empty.txt': { stat: 'regular empty file|0' },
            '/workspace/pipe': { stat: 'fifo|0' },
            '/workspace/socket': { stat: 'socket|0' },
        })

        expect(await run({ path: 'empty.txt' })).toBe('Error: /workspace/empty.txt is empty.')
        expect(await run({ path: 'pipe' })).toStartWith('Error: /workspace/pipe is')
        expect(await run({ path: 'socket' })).toBe(
            'Error: /workspace/socket is not a regular file.'
        )
    })

    it('refuses a file that is not there', async () => {
        const { run } = setup({})

        expect(await run({ path: 'missing.txt' })).toBe(
            'Error: there is no file at /workspace/missing.txt.'
        )
    })

    it(`refuses a file over ${ARTIFACT_MAX_MB} MB, and reads none of it`, async () => {
        const size = ARTIFACT_MAX_MB * 1024 * 1024 + 1
        const { run, sandbox, rows } = setup({
            '/workspace/big.bin': { stat: `regular file|${size}` },
        })

        const answer = await run({ path: 'big.bin' })

        expect(answer).toContain(`The most a shared file can be is ${ARTIFACT_MAX_MB} MB.`)
        expect(sandbox.reads).toHaveLength(0)
        expect(rows).toHaveLength(0)
    })

    it(`refuses a file when the session has ${ARTIFACT_MAX_PER_SESSION} shared files`, async () => {
        const { run, sandbox, rows } = setup(
            { '/workspace/a.txt': { stat: 'regular file|1', bytes: text('a') } },
            { count: ARTIFACT_MAX_PER_SESSION }
        )

        const answer = await run({ path: 'a.txt' })

        expect(answer).toBe(
            `Error: this session already has ${ARTIFACT_MAX_PER_SESSION} shared files, the most it can have.`
        )
        expect(sandbox.reads).toHaveLength(0)
        expect(rows).toHaveLength(0)
    })

    it('answers an error sentence and removes the bytes when the row cannot be saved', async () => {
        const { run, puts, deleted, published } = setup(
            { '/workspace/a.txt': { stat: 'regular file|1', bytes: text('a') } },
            { failCreate: true }
        )

        const answer = await run({ path: 'a.txt' })

        expect(answer).toStartWith('Error: December could not share this file.')
        expect(deleted).toEqual([puts[0]!.key])
        expect(published).toHaveLength(0)
    })

    it('answers an error sentence when the sandbox cannot read the file', async () => {
        const { run } = setup({ '/workspace/a.txt': { stat: 'regular file|1' } })

        expect(await run({ path: 'a.txt' })).toStartWith('Error: December could not share')
    })

    it('asks for a path when none is given', async () => {
        const { run } = setup({})

        expect(await run({})).toBe('Error: give the path of the file in "path".')
        expect(await run({ path: '   ' })).toBe('Error: give the path of the file in "path".')
    })
})

describe('share_file paths', () => {
    it('reads a relative path from /workspace', () => {
        expect(resolveSharePath('report.md')).toEqual({ path: '/workspace/report.md' })
        expect(resolveSharePath('./out/../report.md')).toEqual({ path: '/workspace/report.md' })
    })

    it('refuses a relative path that climbs out of /workspace', () => {
        const result = resolveSharePath('../etc/passwd')
        expect('error' in result && result.error).toBe(
            'Error: a relative path must stay inside /workspace. Give an absolute path for a file outside it.'
        )
        expect('error' in resolveSharePath('..')).toBe(true)
    })

    it('takes an absolute path outside /workspace, made plain', () => {
        expect(resolveSharePath('/tmp/out/chart.png')).toEqual({ path: '/tmp/out/chart.png' })
        expect(resolveSharePath('/workspace/../tmp/a.txt')).toEqual({ path: '/tmp/a.txt' })
    })

    it('refuses system files and control characters', () => {
        expect('error' in resolveSharePath('/proc/self/environ')).toBe(true)
        expect('error' in resolveSharePath('/tmp/../proc/1/environ')).toBe(true)
        expect('error' in resolveSharePath('/dev/sda')).toBe(true)
        expect('error' in resolveSharePath('/sys')).toBe(true)
        expect('error' in resolveSharePath('/tmp/a\nb.txt')).toBe(true)
    })
})

describe('artifact content types', () => {
    it('takes the type from the extension', () => {
        const cases: Record<string, string> = {
            'a.png': 'image/png',
            'a.JPG': 'image/jpeg',
            'a.jpeg': 'image/jpeg',
            'a.gif': 'image/gif',
            'a.webp': 'image/webp',
            'a.svg': 'image/svg+xml',
            'a.pdf': 'application/pdf',
            'a.md': 'text/markdown',
            'a.txt': 'text/plain',
            'a.log': 'text/plain',
            'a.csv': 'text/csv',
            'a.json': 'application/json',
            'a.html': 'text/html',
            'a.htm': 'text/html',
            'a.zip': 'application/octet-stream',
            README: 'application/octet-stream',
        }
        for (const [name, type] of Object.entries(cases)) {
            expect(artifactContentType(name)).toBe(type)
        }
    })
})
