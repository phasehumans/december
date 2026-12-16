import { Tool, ToolExecuteContext } from '@december/shared'
import { Type, Static } from '@sinclair/typebox'

import { withFileMutationQueue } from './file-mutation-queue'

const singleEditSchema = Type.Object({
    oldText: Type.String({ description: 'The exact text to replace.' }),
    newText: Type.String({ description: 'The text that takes its place. Empty to delete.' }),
})

const editSchema = Type.Object({
    path: Type.String({
        description: 'Path of the file to edit, absolute or relative to the working directory.',
    }),
    oldText: Type.Optional(
        Type.String({
            description:
                'For one change: the exact text in the file, with the same indentation and line breaks. It must match in one place only.',
        })
    ),
    newText: Type.Optional(
        Type.String({ description: 'For one change: the text that takes the place of oldText.' })
    ),
    edits: Type.Optional(
        Type.Array(singleEditSchema, {
            description:
                'For several changes to this file in one call, in place of oldText and newText. Each oldText is matched against the file as it was before the call, so the changes must not overlap.',
        })
    ),
})

export type EditFileInput = Static<typeof editSchema> & {
    /** old names, still accepted: see normalizeEditArguments */
    filePath?: string
    targetContent?: string
    replacementContent?: string
}

const firstString = (...values: unknown[]): string | undefined =>
    values.find((value): value is string => typeof value === 'string')

/**
 * One shape for every edit call. The schema has one name for each input (path, oldText,
 * newText, edits); the names older December sessions and other agents use still work.
 */
export function normalizeEditArguments(args: any): any {
    if (!args || typeof args !== 'object') return args
    const out: Record<string, unknown> = { ...args }
    out.path = firstString(args.path, args.filePath, args.file_path, args.file) ?? args.path
    const oldText = firstString(
        args.oldText,
        args.targetContent,
        args.old_text,
        args.old_string,
        args.TargetContent
    )
    const newText = firstString(
        args.newText,
        args.replacementContent,
        args.new_text,
        args.new_string,
        args.ReplacementContent
    )
    if (oldText !== undefined) out.oldText = oldText
    if (newText !== undefined) out.newText = newText

    let edits = args.edits
    if (typeof edits === 'string') {
        // some models send the array as a JSON string
        try {
            edits = JSON.parse(edits)
        } catch {
            // Intentionally swallowed: not JSON, the call then fails with "no valid edit"
            edits = undefined
        }
    }
    if (Array.isArray(edits)) {
        out.edits = edits
            .filter((e) => e && typeof e === 'object')
            .map((e: any) => ({
                oldText: firstString(
                    e.oldText,
                    e.targetContent,
                    e.old_text,
                    e.old_string,
                    e.TargetContent
                ),
                newText: firstString(
                    e.newText,
                    e.replacementContent,
                    e.new_text,
                    e.new_string,
                    e.ReplacementContent
                ),
            }))
    } else if (edits !== undefined) {
        delete out.edits
    }
    return out
}

export function detectLineEnding(content: string): '\r\n' | '\n' {
    const crlfIdx = content.indexOf('\r\n')
    const lfIdx = content.indexOf('\n')
    if (lfIdx === -1) return '\n'
    if (crlfIdx === -1) return '\n'
    return crlfIdx < lfIdx ? '\r\n' : '\n'
}

export function normalizeToLF(text: string): string {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function restoreLineEndings(text: string, ending: '\r\n' | '\n'): string {
    return ending === '\r\n' ? text.replace(/\n/g, '\r\n') : text
}

export function normalizeForFuzzyMatch(text: string): string {
    return text
        .normalize('NFKC')
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n')
        .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
        .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
        .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ')
}

export function levenshteinDistance(a: string, b: string): number {
    if (a === b) return 0
    if (a.length === 0) return b.length
    if (b.length === 0) return a.length

    const v0 = new Int32Array(b.length + 1)
    const v1 = new Int32Array(b.length + 1)

    for (let i = 0; i <= b.length; i++) v0[i] = i

    for (let i = 0; i < a.length; i++) {
        v1[0] = i + 1
        for (let j = 0; j < b.length; j++) {
            const cost = a[i] === b[j] ? 0 : 1
            const v1_j = v1[j] ?? 0
            const v0_j1 = v0[j + 1] ?? 0
            const v0_j = v0[j] ?? 0
            v1[j + 1] = Math.min(v1_j + 1, v0_j1 + 1, v0_j + cost)
        }
        for (let j = 0; j <= b.length; j++) v0[j] = v1[j] ?? 0
    }
    return v1[b.length] ?? b.length
}

export function stringSimilarity(a: string, b: string): number {
    const maxLen = Math.max(a.length, b.length)
    if (maxLen === 0) return 1.0
    return 1.0 - levenshteinDistance(a, b) / maxLen
}

export function isDisproportionateMatch(
    candidateLines: number,
    targetLines: number,
    candidateChars: number,
    targetChars: number
): boolean {
    if (candidateLines >= Math.max(targetLines + 3, targetLines * 2)) return true
    if (targetLines === 1) return false
    return candidateChars > Math.max(targetChars + 500, targetChars * 4)
}

interface NormalizedEdit {
    target: string
    replacement: string
}

/**
 * The 1-based line where each replacement starts in the edited file. `spans` must be sorted
 * by position and point into `content`, the file before the edit.
 */
export function editStartLines(
    content: string,
    spans: Array<{ span: { startIndex: number; endIndex: number }; replacement: string }>
): number[] {
    const newlines = (text: string) => (text.match(/\n/g) || []).length
    const lines: number[] = []
    let shift = 0
    for (const { span, replacement } of spans) {
        lines.push(1 + newlines(content.slice(0, span.startIndex)) + shift)
        shift += newlines(replacement) - newlines(content.slice(span.startIndex, span.endIndex))
    }
    return lines
}

export interface MatchSpan {
    startIndex: number
    endIndex: number
    method: 'exact' | 'line-trimmed' | 'unicode-fuzzy'
}

export interface FindMatchResult {
    success: boolean
    span?: MatchSpan
    error?: string
}

export function findMatchSpan(
    contentLF: string,
    targetLF: string,
    filePath: string = 'file'
): FindMatchResult {
    // 1. Exact match & duplicate check
    let firstExactIdx = -1
    let exactCount = 0
    let pos = 0
    while ((pos = contentLF.indexOf(targetLF, pos)) !== -1) {
        if (firstExactIdx === -1) firstExactIdx = pos
        exactCount++
        pos += Math.max(1, targetLF.length)
    }

    if (exactCount === 1 && firstExactIdx !== -1) {
        return {
            success: true,
            span: {
                startIndex: firstExactIdx,
                endIndex: firstExactIdx + targetLF.length,
                method: 'exact',
            },
        }
    }
    if (exactCount > 1) {
        return {
            success: false,
            error: `Error: oldText matches more than one place in '${filePath}'. Add lines around it until it matches one place only.`,
        }
    }

    const contentLines = contentLF.split('\n')
    const targetLines = targetLF.split('\n')
    const targetLen = targetLines.length

    // Helper: compute character index from line and column
    const lineOffsets: number[] = [0]
    for (let i = 0; i < contentLines.length; i++) {
        const offset = lineOffsets[i] ?? 0
        const line = contentLines[i] ?? ''
        lineOffsets.push(offset + line.length + 1)
    }

    // 2. Line-trimmed match
    const trimmedTargetLines = targetLines.map((l) => l.trimEnd())
    const lineTrimmedMatches: MatchSpan[] = []
    for (let i = 0; i <= contentLines.length - targetLen; i++) {
        let match = true
        for (let j = 0; j < targetLen; j++) {
            const line = contentLines[i + j] ?? ''
            if (line.trimEnd() !== trimmedTargetLines[j]) {
                match = false
                break
            }
        }
        if (match) {
            const startIndex = lineOffsets[i] ?? 0
            const endLineIndex = i + targetLen - 1
            const endOffset = lineOffsets[endLineIndex] ?? 0
            const endLine = contentLines[endLineIndex] ?? ''
            const endIndex = endOffset + endLine.length
            lineTrimmedMatches.push({
                startIndex,
                endIndex,
                method: 'line-trimmed',
            })
        }
    }

    if (lineTrimmedMatches.length === 1) {
        return { success: true, span: lineTrimmedMatches[0]! }
    }
    if (lineTrimmedMatches.length > 1) {
        return {
            success: false,
            error: `Error: oldText matches more than one place in '${filePath}'. Add lines around it until it matches one place only.`,
        }
    }

    let detectedDisproportionate: { candidateLines: number; targetLines: number } | null = null

    // There is no match by first and last line only. It replaced whatever was between
    // two lines that looked right, so a 2-line target could remove a whole function.

    // 3. Unicode & Whitespace normalized fuzzy match
    const normContent = normalizeForFuzzyMatch(contentLF)
    const normTarget = normalizeForFuzzyMatch(targetLF)
    const fuzzyIdx = normContent.indexOf(normTarget)
    if (fuzzyIdx !== -1) {
        if (normContent.split(normTarget).length - 1 > 1) {
            return {
                success: false,
                error: `Error: oldText matches more than one place in '${filePath}'. Add lines around it until it matches one place only.`,
            }
        }

        const beforeLines = normContent.substring(0, fuzzyIdx).split('\n').length - 1
        const targetLineCount = normTarget.split('\n').length
        const candidateLines = targetLineCount
        if (
            isDisproportionateMatch(candidateLines, targetLen, normTarget.length, targetLF.length)
        ) {
            detectedDisproportionate = { candidateLines, targetLines: targetLen }
        } else {
            const afterLine = Math.min(contentLines.length - 1, beforeLines + targetLineCount - 1)
            const startOffset = lineOffsets[beforeLines] ?? 0
            const endOffset = lineOffsets[afterLine] ?? 0
            const afterLineContent = contentLines[afterLine] ?? ''

            return {
                success: true,
                span: {
                    startIndex: startOffset,
                    endIndex: endOffset + afterLineContent.length,
                    method: 'unicode-fuzzy',
                },
            }
        }
    }

    if (detectedDisproportionate) {
        return {
            success: false,
            error: `Error: Disproportionate match detected for edit chunk in '${filePath}'. The candidate match span (${detectedDisproportionate.candidateLines} lines) is substantially larger than the target (${detectedDisproportionate.targetLines} lines).`,
        }
    }

    return { success: false, error: notFoundError(contentLines, targetLines, filePath) }
}

/** read_file puts "<number><tab>" before each line: text copied with it never matches */
const hasLineNumberPrefixes = (lines: string[]): boolean =>
    lines.length > 0 && lines.every((line) => /^\d+\t/.test(line))

/**
 * Why oldText did not match, with the one fact that helps most: where its first line is.
 * The model then reads those lines and sends the exact text, in place of a blind retry.
 */
function notFoundError(contentLines: string[], targetLines: string[], filePath: string): string {
    if (hasLineNumberPrefixes(targetLines)) {
        return `Error: oldText not found in '${filePath}'. It has the line numbers that read_file shows: remove the number and the tab at the start of each line.`
    }
    const first = (targetLines.find((line) => line.trim()) ?? '').trim()
    const where: number[] = []
    if (first) {
        for (let i = 0; i < contentLines.length && where.length < 5; i++) {
            if ((contentLines[i] ?? '').trim() === first) where.push(i + 1)
        }
    }
    const hint =
        where.length > 0
            ? ` Its first line is at line ${where.join(', ')} of the file, but the lines after it are different (or the indentation is). Read those lines and send the exact text.`
            : ' No line of the file matches its first line. Read the file and copy the text from it: the file may have changed.'
    return `Error: oldText not found in '${filePath}'. It must match the file exactly, with the same indentation and line breaks.${hint}`
}

const METHOD_NOTE: Record<Exclude<MatchSpan['method'], 'exact'>, string> = {
    'line-trimmed': 'spaces at the ends of lines ignored',
    'unicode-fuzzy': 'quote, dash and space styles ignored',
}

const REPLACED_PREVIEW_LINES = 20

export const EditFileTool: Tool<EditFileInput> = {
    name: 'edit_file',
    description:
        'Change an existing file by replacing text. oldText must be the exact text in the file, with the same indentation and line breaks, and it must match in one place only: add lines around the change until it is unique. Read the file before you edit it, and leave out the line numbers that read_file shows. For several changes to one file, send them together in edits. Example: {"path": "src/app.ts", "oldText": "const port = 3000", "newText": "const port = Number(process.env.PORT) || 3000"}. To create a file, use write_file.',
    inputSchema: editSchema,
    prepareArguments: normalizeEditArguments,
    execute: async (rawInput, context: ToolExecuteContext) => {
        const input = normalizeEditArguments(rawInput) as EditFileInput
        const filePath = input.path || ''
        if (!filePath) {
            return 'Error: The "path" argument is required.'
        }
        return withFileMutationQueue(filePath, async () => {
            try {
                const rawContent = await context.operations.fs.readFile(filePath)
                const ending = detectLineEnding(rawContent)
                const contentLF = normalizeToLF(rawContent)

                // Normalize input into list of edits
                const normalizedEdits: NormalizedEdit[] = []
                if (Array.isArray(input.edits) && input.edits.length > 0) {
                    for (const e of input.edits) {
                        if (typeof e.oldText === 'string' && typeof e.newText === 'string') {
                            normalizedEdits.push({
                                target: normalizeToLF(e.oldText),
                                replacement: normalizeToLF(e.newText),
                            })
                        }
                    }
                } else if (typeof input.oldText === 'string' && typeof input.newText === 'string') {
                    normalizedEdits.push({
                        target: normalizeToLF(input.oldText),
                        replacement: normalizeToLF(input.newText),
                    })
                }

                if (normalizedEdits.length === 0) {
                    return `Error: No edit to apply to '${filePath}'. Send oldText and newText, or edits: [{ oldText, newText }].`
                }
                if (normalizedEdits.some((edit) => edit.target === '')) {
                    return `Error: oldText is empty. Send the exact text to replace in '${filePath}', or use write_file to create a file.`
                }
                if (normalizedEdits.every((edit) => edit.target === edit.replacement)) {
                    return `Error: oldText and newText are the same, so nothing would change in '${filePath}'.`
                }

                // Match each edit against the original file buffer
                const resolvedSpans: Array<{
                    span: MatchSpan
                    replacement: string
                    target: string
                }> = []

                for (let idx = 0; idx < normalizedEdits.length; idx++) {
                    const edit = normalizedEdits[idx]
                    if (!edit) continue
                    const { target, replacement } = edit
                    const matchRes = findMatchSpan(contentLF, target, filePath)
                    if (!matchRes.success || !matchRes.span) {
                        return (
                            matchRes.error ||
                            `Error: oldText not found in '${filePath}'. Read the file and send the exact text.`
                        )
                    }
                    resolvedSpans.push({ span: matchRes.span, replacement, target })
                }

                // Check for overlapping edits
                resolvedSpans.sort((a, b) => a.span.startIndex - b.span.startIndex)
                for (let i = 0; i < resolvedSpans.length - 1; i++) {
                    const curr = resolvedSpans[i]
                    const next = resolvedSpans[i + 1]
                    if (curr && next && curr.span.endIndex > next.span.startIndex) {
                        return `Error: Overlapping edits detected in file '${filePath}'. Merge nearby changes into a single edit.`
                    }
                }

                // Apply replacements from back to front to preserve offsets
                let newContentLF = contentLF
                for (let i = resolvedSpans.length - 1; i >= 0; i--) {
                    const item = resolvedSpans[i]
                    if (!item) continue
                    const { span, replacement } = item
                    newContentLF =
                        newContentLF.substring(0, span.startIndex) +
                        replacement +
                        newContentLF.substring(span.endIndex)
                }

                const finalContent = restoreLineEndings(newContentLF, ending)
                await context.operations.fs.writeFile(filePath, finalContent)

                // Instant LSP diagnostic feedback hook
                let lspNotice = ''
                if (context.operations.diagnostics?.getDiagnostics) {
                    try {
                        const diags = await context.operations.diagnostics.getDiagnostics(filePath)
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
                        // Intentionally swallowed: diagnostic feedback failure must not abort successful edit
                    }
                }

                const lines = editStartLines(contentLF, resolvedSpans)

                // A match that was not exact shows the text it replaced: the model sent
                // something else, so it must see what the file really had there.
                const inexact = resolvedSpans
                    .map((item, i) => ({ item, line: lines[i] }))
                    .filter(({ item }) => item.span.method !== 'exact')
                    .map(({ item, line }) => {
                        const replaced = contentLF
                            .substring(item.span.startIndex, item.span.endIndex)
                            .split('\n')
                        const shown = replaced.slice(0, REPLACED_PREVIEW_LINES)
                        const more =
                            replaced.length > shown.length
                                ? `\n... ${replaced.length - shown.length} more lines`
                                : ''
                        const note = METHOD_NOTE[item.span.method as keyof typeof METHOD_NOTE]
                        return `\n\nThe edit at line ${line} was not an exact match (${note}). The file had this text, and it was replaced:\n${shown.join('\n')}${more}`
                    })
                    .join('')

                if (resolvedSpans.length > 1) {
                    return `Successfully edited file: ${filePath} (${resolvedSpans.length} disjoint replacements applied at lines ${lines.join(', ')})${inexact}${lspNotice}`
                }
                return `Successfully edited file: ${filePath} (line ${lines[0]})${inexact}${lspNotice}`
            } catch (error: any) {
                return `Failed to edit file: ${error.message}`
            }
        })
    },
}

export const EditTool: Tool<EditFileInput> = {
    ...EditFileTool,
    name: 'edit',
}
