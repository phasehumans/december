import { Tool, ToolExecuteContext } from '@december/shared'
import { Type, Static } from '@sinclair/typebox'

import { withFileMutationQueue } from './file-mutation-queue'

const writeSchema = Type.Object({
    path: Type.String({
        description: 'Path of the file, absolute or relative to the working directory.',
    }),
    content: Type.String({ description: 'The complete contents of the file.' }),
})

export type WriteFileInput = Static<typeof writeSchema> & {
    /** old name, still accepted */
    filePath?: string
}

/** the old name of the path, and the name other agents use, still work */
export function normalizeWriteArguments(args: any): any {
    if (!args || typeof args !== 'object') return args
    if (args.path) return args
    const path = args.filePath ?? args.file_path ?? args.file
    return typeof path === 'string' ? { ...args, path } : args
}

export const WriteFileTool: Tool<WriteFileInput> = {
    name: 'write_file',
    description:
        'Create a file, or replace the whole contents of a file. Parent folders are made as needed. Use it for a new file, or to rewrite a small file in full. To change part of a file that exists, use edit_file: it keeps the lines you do not touch.',
    inputSchema: writeSchema,
    prepareArguments: normalizeWriteArguments,
    execute: async (rawInput, context: ToolExecuteContext) => {
        const { path, content } = normalizeWriteArguments(rawInput) as WriteFileInput
        const targetPath = path || ''
        if (!targetPath) {
            return 'Error: The "path" argument is required.'
        }
        if (typeof content !== 'string') {
            return 'Error: The "content" argument is required.'
        }
        return withFileMutationQueue(targetPath, async () => {
            try {
                await context.operations.fs.writeFile(targetPath, content)

                let lspNotice = ''
                if (context.operations.diagnostics?.getDiagnostics) {
                    try {
                        const diags =
                            await context.operations.diagnostics.getDiagnostics(targetPath)
                        if (typeof diags === 'string' && diags.trim()) {
                            lspNotice = `\n\nLSP errors detected in this file, please fix:\n${diags.trim()}`
                        } else if (Array.isArray(diags) && diags.length > 0) {
                            const formatted = diags
                                .map((d) => {
                                    const loc = d.line
                                        ? `:${d.line}${d.column ? `:${d.column}` : ''}`
                                        : ''
                                    return `${d.filePath}${loc} - [${d.severity ?? 'error'}] ${d.message}${d.source ? ` (${d.source})` : ''}`
                                })
                                .join('\n')
                            lspNotice = `\n\nLSP errors detected in this file, please fix:\n${formatted}`
                        }
                    } catch {
                        // Intentionally swallowed: diagnostic feedback failure must not abort successful write
                    }
                }

                return `Successfully wrote to ${targetPath}${lspNotice}`
            } catch (e: any) {
                return `Failed to write file: ${e.message}`
            }
        })
    },
}

export const WriteTool: Tool<WriteFileInput> = {
    ...WriteFileTool,
    name: 'write',
}
