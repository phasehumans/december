import { Tool, ToolExecuteContext, capLine, readToolPaths } from '@december/shared'
import { Type, Static } from '@sinclair/typebox'

/** what one read may return: the model pages through a longer file with startLine */
export const MAX_READ_FILE_LINES = 2000
export const MAX_READ_FILE_BYTES = 50 * 1024
/** the files one call may name; they share the size of one read */
export const MAX_READ_FILES = 20

const readSchema = Type.Object({
    path: Type.Optional(
        Type.String({
            description: 'Path of the file, absolute or relative to the working directory.',
        })
    ),
    paths: Type.Optional(
        Type.Array(Type.String(), {
            description: `For several files in one call, in place of path: up to ${MAX_READ_FILES} paths. startLine and endLine are not used.`,
        })
    ),
    startLine: Type.Optional(
        Type.Number({ description: 'First line to read, counted from 1. Default 1.' })
    ),
    endLine: Type.Optional(
        Type.Number({
            description: `Last line to read. Default: as many lines as fit (${MAX_READ_FILE_LINES} lines or ${MAX_READ_FILE_BYTES / 1024} KB).`,
        })
    ),
})

export type ReadFileInput = Static<typeof readSchema> & {
    /** old names, still accepted: see prepareArguments */
    filePath?: string
    noTruncate?: boolean
}

const toLineNumber = (value: unknown): number | undefined => {
    const n = typeof value === 'string' ? Number(value) : value
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
}

/** names that other agents and older December sessions use for the same inputs */
export function normalizeReadArguments(args: any): any {
    if (!args || typeof args !== 'object') return args
    const out = { ...args }
    if (out.paths !== undefined) {
        const all = readToolPaths(out)
        delete out.paths
        if (all.length > 1) return { paths: all }
        if (all.length === 1) out.path = all[0]
    }
    if (!out.path) out.path = out.filePath ?? out.file_path ?? out.file
    if (out.startLine === undefined) out.startLine = out.start_line ?? out.offset
    if (out.endLine === undefined) {
        if (out.end_line !== undefined) {
            out.endLine = out.end_line
        } else if (out.limit !== undefined) {
            // "limit" is a count of lines from the start line
            const start = toLineNumber(out.startLine) ?? 1
            const limit = toLineNumber(out.limit)
            if (limit) out.endLine = start + limit - 1
        }
    }
    return out
}

export interface ReadSlice {
    text: string
    firstLine: number
    lastLine: number
    totalLines: number
}

/**
 * The lines of a file that one read returns, each with its line number. The cut is by
 * lines and by bytes, and it always says which lines came back and how to get the rest.
 */
export function formatFileSlice(
    content: string,
    startLine?: number,
    endLine?: number,
    maxBytes = MAX_READ_FILE_BYTES
): string {
    if (content.length === 0) return '(the file is empty)'
    if (content.includes('\u0000')) {
        return `This is a binary file (${Buffer.byteLength(content, 'utf8')} bytes). read_file shows text files only.`
    }

    const lines = content.split('\n')
    // a file that ends with a newline has no extra empty line at the end
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    const total = lines.length

    const first = Math.max(1, startLine ?? 1)
    if (first > total) {
        return `The file has ${total} line${total === 1 ? '' : 's'}. startLine ${first} is past the end.`
    }
    const wantedLast = Math.min(total, Math.max(first, endLine ?? total))

    const out: string[] = []
    let bytes = 0
    let last = first - 1
    let stoppedBySize = false
    for (let n = first; n <= wantedLast; n++) {
        if (out.length >= MAX_READ_FILE_LINES) break
        const row = `${n}\t${capLine(lines[n - 1]!)}`
        const size = Buffer.byteLength(row, 'utf8') + 1
        if (out.length > 0 && bytes + size > maxBytes) {
            stoppedBySize = true
            break
        }
        out.push(row)
        bytes += size
        last = n
    }

    const whole = first === 1 && last === total
    if (whole) return out.join('\n')

    const more =
        last < total
            ? `${stoppedBySize ? ' The read stopped at the size limit.' : ''} Use startLine=${last + 1} to read more.`
            : ''
    return `${out.join('\n')}\n[Lines ${first} to ${last} of ${total}.${more}]`
}

/** several files, each under its path. A small file leaves its share to the ones after it */
const readSeveral = async (paths: string[], context: ToolExecuteContext): Promise<string> => {
    const wanted = paths.slice(0, MAX_READ_FILES)
    const reads = await Promise.allSettled(
        wanted.map((file) => context.operations.fs.readFile(file))
    )
    if (reads.every((read) => read.status === 'rejected')) {
        return `Failed to read files: ${reads.map((read, i) => `${wanted[i]}: ${(read as PromiseRejectedResult).reason?.message}`).join('\n')}`
    }
    let bytesLeft = MAX_READ_FILE_BYTES
    const parts = reads.map((read, i) => {
        const share = Math.floor(bytesLeft / (reads.length - i))
        const text =
            read.status === 'fulfilled'
                ? formatFileSlice(read.value, undefined, undefined, share)
                : `Failed to read file: ${read.reason?.message}`
        bytesLeft -= Math.min(share, Buffer.byteLength(text, 'utf8'))
        return `==> ${wanted[i]} <==\n${text}`
    })
    const left = paths.slice(MAX_READ_FILES)
    if (left.length > 0) {
        parts.push(`[Not read, at most ${MAX_READ_FILES} files in one call: ${left.join(', ')}]`)
    }
    return parts.join('\n\n')
}

export const ReadFileTool: Tool<ReadFileInput> = {
    name: 'read_file',
    description: `Read a text file, or several with paths. When you know which files you need, read them in one call. Returns up to ${MAX_READ_FILE_LINES} lines or ${MAX_READ_FILE_BYTES / 1024} KB in one call. Each line starts with its line number and a tab: these are not part of the file, so leave them out of oldText when you edit. When the file is longer, the last line says which lines you got and which startLine continues. Read a file before you edit it. Read the whole file when it fits: do not read it in small pieces.`,
    inputSchema: readSchema,
    prepareArguments: normalizeReadArguments,
    execute: async (input, context: ToolExecuteContext) => {
        try {
            const args = normalizeReadArguments(input) as ReadFileInput
            if (args.paths) return await readSeveral(args.paths, context)
            const targetPath = args.path || ''
            if (!targetPath) {
                return 'Error: The "path" argument is required.'
            }
            const content = await context.operations.fs.readFile(targetPath)
            return formatFileSlice(
                content,
                toLineNumber(args.startLine),
                toLineNumber(args.endLine)
            )
        } catch (error: any) {
            return `Failed to read file: ${error.message}`
        }
    },
}

export const ReadTool: Tool<ReadFileInput> = {
    ...ReadFileTool,
    name: 'read',
}
