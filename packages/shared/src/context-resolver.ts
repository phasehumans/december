import { exec } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { sniffPictureKind } from './tool-output'

const execAsync = promisify(exec)

export interface ResolvedContext {
    rawPrompt: string
    expandedPrompt: string
    hasMentions: boolean
    files: Array<{ path: string; startLine?: number; endLine?: number }>
    contextBlocks: string[]
}

export interface ResolveContextOptions {
    /**
     * Runs a real check of the workspace for @problems and gives its result as text. The
     * host owns the check (the terminal asks its TypeScript server). Unset: no check runs,
     * and the prompt says so.
     */
    checkProblems?: () => Promise<string>
    /** the agent has the view_image tool: the mention of a picture says to open it with the tool */
    viewImages?: boolean
}

const MAX_FILE_LINES = 1000
const MAX_MENTION_BYTES = 50 * 1024 // 50 KB per mention
/** read first, so a video of 2 GB is not loaded to find out that it is no text */
const BINARY_SAMPLE_BYTES = 64 * 1024
/** a diff larger than the 1 MB default of exec failed, and the prompt said "no diffs" */
const GIT_MAX_BUFFER = 32 * 1024 * 1024

/** the start of `text` that fits in `maxBytes`; a character is never cut in two */
const cutToBytes = (text: string, maxBytes: number): string => {
    const bytes = Buffer.from(text, 'utf8')
    if (bytes.length <= maxBytes) return text
    let end = maxBytes
    // 10xxxxxx is a byte inside a character: go back to the first byte of it
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
    return bytes.toString('utf8', 0, end)
}

/** a NUL byte, or many bytes that are no text: a picture, an archive, a program */
const isBinary = (bytes: Buffer): boolean => {
    if (bytes.includes(0)) return true
    const text = bytes.toString('utf8', 0, BINARY_SAMPLE_BYTES)
    let bad = 0
    for (const char of text) {
        const code = char.codePointAt(0)!
        // tab, line feed, form feed, carriage return and escape (color codes) are in text files
        if (code === 0xfffd || (code < 32 && ![9, 10, 12, 13, 27].includes(code))) bad++
    }
    return bad > text.length * 0.1
}

const readSample = async (filePath: string): Promise<Buffer> => {
    const file = await fs.open(filePath, 'r')
    try {
        const { buffer, bytesRead } = await file.read({
            buffer: Buffer.alloc(BINARY_SAMPLE_BYTES),
            position: 0,
        })
        return buffer.subarray(0, bytesRead)
    } finally {
        await file.close()
    }
}

/** the file, or undefined when it is not text */
const readTextFile = async (filePath: string): Promise<string | undefined> => {
    if (isBinary(await readSample(filePath))) return undefined
    const bytes = await fs.readFile(filePath)
    return isBinary(bytes) ? undefined : bytes.toString('utf8')
}

/** `text` in the byte limit of one mention, with a line that says how much is missing */
const limitMention = (text: string): string => {
    const cut = cutToBytes(text, MAX_MENTION_BYTES)
    if (cut === text) return text
    // whole lines only, unless the first line is already too long
    const lastLine = cut.lastIndexOf('\n')
    const shown = lastLine > 0 ? cut.slice(0, lastLine) : cut
    const left = Buffer.byteLength(text, 'utf8') - Buffer.byteLength(shown, 'utf8')
    return `${shown}\n\n<... ${left} bytes omitted ...>`
}

/** what the mention of a picture says in the prompt: the bytes stay out, the model opens the file */
export const pictureMentionText = (sizeBytes: number): string =>
    `Image file (${sizeBytes} bytes), not shown here. Look at it with view_image.`

/** what @problems says when nothing was checked. Never "no errors" without a check */
export const noCheckText = (reason?: string): string =>
    `No check ran${reason ? ` (${reason})` : ''}, so it is not known if there are errors. Run the project's own check (type check, lint or build).`

const problemsText = async (check?: () => Promise<string>): Promise<string> => {
    if (check) {
        try {
            const result = (await check()).trim()
            if (result) return limitMention(result)
        } catch {
            // Intentionally swallowed: a check that failed is no check, and the text says so
        }
    }
    return noCheckText()
}

export async function resolveContextMentions(
    rawPrompt: string,
    workspaceDir: string = process.cwd(),
    options: ResolveContextOptions = {}
): Promise<ResolvedContext> {
    const contextBlocks: string[] = []
    const files: Array<{ path: string; startLine?: number; endLine?: number }> = []

    // 1. Resolve @file:<path>[:lines] or @<path>[:lines]
    // Matches @file:path/to/file.ext:10-20 or @path/to/file.ext:10-20 or @file.ext. A path
    // can start with a Windows drive (@C:\shots\a.png), and a path with a space is in
    // quotes (@"my shots/a.png")
    const tokenRegex =
        /(?:^|\s)@(?:file:)?(?:"([^"\n]+\.[a-zA-Z0-9_-]+)"|((?:[a-zA-Z]:)?[^\s:]+\.[a-zA-Z0-9_-]+))(?::(\d+)(?:-(\d+))?)?/g
    let match: RegExpExecArray | null

    const processedFiles = new Set<string>()

    while ((match = tokenRegex.exec(rawPrompt)) !== null) {
        const relPath = match[1] ?? match[2]
        if (!relPath) continue

        const startLineStr = match[3]
        const endLineStr = match[4]

        const startLine = startLineStr ? parseInt(startLineStr, 10) : undefined
        const endLine = endLineStr ? parseInt(endLineStr, 10) : startLine

        const dedupeKey = `${relPath}:${startLine || ''}-${endLine || ''}`
        if (processedFiles.has(dedupeKey)) continue

        const absPath = path.isAbsolute(relPath) ? relPath : path.resolve(workspaceDir, relPath)

        try {
            const stat = await fs.stat(absPath)
            if (!stat.isFile()) continue

            const cleanRelPath = path.isAbsolute(relPath)
                ? path.relative(workspaceDir, relPath)
                : relPath
            const rawContent = await readTextFile(absPath)
            if (rawContent === undefined) {
                const isPicture =
                    options.viewImages && sniffPictureKind(await readSample(absPath)) !== null
                // the tool reads from the folder of the session: a file outside it needs its full path
                const picturePath = cleanRelPath.startsWith('..') ? absPath : cleanRelPath
                contextBlocks.push(
                    isPicture
                        ? `<context_file path="${picturePath}">\n${pictureMentionText(stat.size)}\n</context_file>`
                        : `<context_file path="${cleanRelPath}">\nBinary file (${stat.size} bytes), content not shown.\n</context_file>`
                )
                files.push({ path: cleanRelPath, startLine, endLine })
                processedFiles.add(dedupeKey)
                continue
            }
            const allLines = rawContent.split('\n')

            let selectedContent = ''
            let lineInfo = ''

            if (startLine !== undefined && !isNaN(startLine)) {
                const s = Math.max(1, startLine)
                const e =
                    endLine !== undefined && !isNaN(endLine)
                        ? Math.min(allLines.length, Math.max(s, endLine))
                        : s
                const sliced = allLines.slice(s - 1, e)
                selectedContent = limitMention(
                    sliced.map((line, idx) => `${s + idx}: ${line}`).join('\n')
                )
                lineInfo = ` lines="${s}-${e}"`
            } else {
                const firstLines = allLines.slice(0, MAX_FILE_LINES).join('\n')
                const omittedLines = allLines.length - MAX_FILE_LINES
                selectedContent =
                    omittedLines > 0 && Buffer.byteLength(firstLines, 'utf8') <= MAX_MENTION_BYTES
                        ? `${firstLines}\n\n<... ${omittedLines} lines omitted ...>`
                        : limitMention(rawContent)
            }

            contextBlocks.push(
                `<context_file path="${cleanRelPath}"${lineInfo}>\n${selectedContent}\n</context_file>`
            )
            files.push({ path: cleanRelPath, startLine, endLine })
            processedFiles.add(dedupeKey)
        } catch {
            // Intentionally swallowed: token did not resolve to a readable workspace file
        }
    }

    // 2. Resolve @git or @diff mentions
    if (/(?:^|\s)@(git|diff)\b/i.test(rawPrompt)) {
        try {
            const { stdout: statusOut } = await execAsync('git status --short', {
                cwd: workspaceDir,
                timeout: 5000,
                maxBuffer: GIT_MAX_BUFFER,
            })
            let diffOut = ''
            try {
                const res = await execAsync('git diff HEAD', {
                    cwd: workspaceDir,
                    timeout: 5000,
                    maxBuffer: GIT_MAX_BUFFER,
                })
                diffOut = res.stdout
            } catch {
                try {
                    const res = await execAsync('git diff', {
                        cwd: workspaceDir,
                        timeout: 5000,
                        maxBuffer: GIT_MAX_BUFFER,
                    })
                    diffOut = res.stdout
                } catch {
                    diffOut = ''
                }
            }

            const cleanStatus = statusOut.trim() || '(working tree clean)'
            const cleanDiff = diffOut.trim() || '(no unstaged/staged diffs against HEAD)'

            contextBlocks.push(
                `<git_context>\n${limitMention(`[Git Status]:\n${cleanStatus}\n\n[Git Diff]:\n${cleanDiff}`)}\n</git_context>`
            )
        } catch {
            contextBlocks.push(
                `<git_context>\n[Git Context]: (workspace is not a git repository or git command unavailable)\n</git_context>`
            )
        }
    }

    // 3. Resolve @problems or @diagnostics mentions
    if (/(?:^|\s)@(problems|diagnostics)\b/i.test(rawPrompt)) {
        contextBlocks.push(
            `<problems_context>\n[Active Diagnostics]: ${await problemsText(options.checkProblems)}\n</problems_context>`
        )
    }

    const hasMentions = contextBlocks.length > 0
    const expandedPrompt = hasMentions ? `${rawPrompt}\n\n${contextBlocks.join('\n\n')}` : rawPrompt

    return {
        rawPrompt,
        expandedPrompt,
        hasMentions,
        files,
        contextBlocks,
    }
}
