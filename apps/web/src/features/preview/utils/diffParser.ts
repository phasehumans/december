import type { Message } from '@/features/chat/types'

import { stepFailed } from '@/features/chat/lib/toolSteps'

export interface DiffLine {
    /** note: git's "No newline at end of file", shown as a small grey line */
    type: 'added' | 'deleted' | 'context' | 'hunk' | 'note'
    content: string
    /** on a hunk: the function or heading git names after the line range */
    section?: string
    /** on a hunk: its first old and new line (the hidden lines above it end there) */
    oldStart?: number
    newStart?: number
    oldLine?: number
    newLine?: number
    highlightRanges?: Array<{ start: number; end: number }>
}

export interface ParsedFileDiff {
    filePath: string
    directory: string
    fileName: string
    repoName?: string
    action: 'created' | 'modified' | 'deleted'
    diff: string
    additions: number
    deletions: number
    lines: DiffLine[]
    /** git says the file is binary: there are no lines to show */
    binary?: boolean
    /**
     * the worker left the text out (DIFF_LIMITS): a file too large to show, or a folder
     * of many new files sent as one row (`folderFiles` files)
     */
    omitted?: 'large' | 'folder'
    folderFiles?: number
    /** the path before a rename */
    renamedFrom?: string
    /** git's mode of the file as it is now: 100644, 100755 (executable), 120000 (a link) */
    mode?: string
}

export interface TreeNode {
    name: string
    path: string
    isFolder: boolean
    children?: TreeNode[]
    file?: ParsedFileDiff
    hasChanges?: boolean
    action?: 'created' | 'modified' | 'deleted'
}

export function parseDiffChunks(targetContent?: string, replacementContent?: string): string {
    const target =
        targetContent !== undefined && targetContent !== ''
            ? targetContent
                  .split(/\r?\n/)
                  .map((l) => (l.startsWith('-') ? l : `-${l}`))
                  .join('\n')
            : ''

    const replacement =
        replacementContent !== undefined && replacementContent !== ''
            ? replacementContent
                  .split(/\r?\n/)
                  .map((l) => (l.startsWith('+') ? l : `+${l}`))
                  .join('\n')
            : ''

    return [target, replacement].filter((s) => s.length > 0).join('\n')
}

export function extractDiffStats(diffText: string): { additions: number; deletions: number } {
    let additions = 0
    let deletions = 0

    const lines = diffText.split(/\r?\n/)
    for (const line of lines) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
            additions++
        } else if (line.startsWith('-') && !line.startsWith('---')) {
            deletions++
        }
    }

    return { additions, deletions }
}

export function parseDiffLines(diffText: string): DiffLine[] {
    if (!diffText) return []
    const rawLines = diffText.split(/\r?\n/)
    // the newline that ends the diff is no line of the file
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop()
    const result: DiffLine[] = []

    let oldLineNum = 1
    let newLineNum = 1
    let inHunk = false

    for (const line of rawLines) {
        if (line.startsWith('@@')) {
            inHunk = true
            const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/)
            if (match) {
                oldLineNum = parseInt(match[1], 10)
                newLineNum = parseInt(match[2], 10)
                // the line range, and apart from it the function name git puts after it
                const section = match[3]?.trim()
                result.push({
                    type: 'hunk',
                    content: line.slice(0, line.length - (match[3]?.length ?? 0)),
                    ...(section ? { section } : {}),
                    oldStart: oldLineNum,
                    newStart: newLineNum,
                })
            }
        } else if (line.startsWith('\\ ')) {
            // "\ No newline at end of file": about the line above, not a line of the file
            result.push({ type: 'note', content: line.slice(2) })
        } else if (!inHunk && (line.startsWith('---') || line.startsWith('+++'))) {
            // skip header. inside a hunk "--- x" is the deleted line "-- x" (a SQL comment)
        } else if (line.startsWith('+')) {
            result.push({
                type: 'added',
                content: line.slice(1),
                newLine: newLineNum++,
            })
        } else if (line.startsWith('-')) {
            result.push({
                type: 'deleted',
                content: line.slice(1),
                oldLine: oldLineNum++,
            })
        } else {
            result.push({
                type: 'context',
                content: line.startsWith(' ') ? line.slice(1) : line,
                oldLine: oldLineNum++,
                newLine: newLineNum++,
            })
        }
    }

    return result
}

/** a path as the diff keys it: no workspace folder, no leading ./ or / */
const normalizeDiffPath = (path: string): string =>
    path
        .replace(/\\/g, '/')
        .replace(/^\/?workspace\//, '')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')

/**
 * The changed file a path names (a file row in the chat asks for its diff). The chat may
 * give a full path or a shorter one than the diff, so a path that ends the other matches too.
 */
export function findFileDiff(files: ParsedFileDiff[], path: string): ParsedFileDiff | null {
    const wanted = normalizeDiffPath(path)
    if (!wanted) return null
    const exact = files.find((file) => normalizeDiffPath(file.filePath) === wanted)
    if (exact) return exact
    return (
        files.find((file) => {
            const filePath = normalizeDiffPath(file.filePath)
            return filePath.endsWith(`/${wanted}`) || wanted.endsWith(`/${filePath}`)
        }) ?? null
    )
}

export function splitFilePath(fullPath: string): {
    directory: string
    fileName: string
    repoName: string
} {
    const normalized = fullPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const parts = normalized.split('/')
    const fileName = parts.pop() || normalized
    const directory = parts.join('/')
    const repoName = 'december'

    return { directory, fileName, repoName }
}

/** the stub line the worker writes for a file or folder it left out (diff-limits.ts) */
const STUB_LINE = /^# december: (large|binary|folder)(?: (\d+))? \+(\d+) -(\d+)$/

export function parseUnifiedGitDiff(rawDiff: string): ParsedFileDiff[] {
    if (!rawDiff || !rawDiff.trim()) return []

    const normalized = rawDiff.replace(/\r\n/g, '\n')
    // Split into per-file diff sections matching diff --git
    const sections = normalized.split(/(?=^diff --git )/m).filter((s) => s.trim().length > 0)
    const result: ParsedFileDiff[] = []

    for (const section of sections) {
        const firstLine = section.split('\n')[0] || ''
        const gitMatch = firstLine.match(/^diff --git (?:a\/)?(.*?)\s+(?:b\/)?(.*)$/)
        if (!gitMatch) continue

        let filePath = gitMatch[2] || gitMatch[1]
        if (filePath.startsWith('b/')) filePath = filePath.slice(2)
        else if (filePath.startsWith('a/')) filePath = filePath.slice(2)

        // git's own lines: the same words in the code of the file say nothing about it
        const allLines = section.split('\n')
        const firstHunk = allLines.findIndex((l) => l.startsWith('@@'))
        const gitLines = firstHunk === -1 ? allLines : allLines.slice(0, firstHunk)
        const mode = gitLines
            .map((l) => l.match(/^(?:new file mode |new mode |index \S+ )(\d{6})$/)?.[1])
            .find(Boolean)

        let action: 'created' | 'modified' | 'deleted' = 'modified'
        if (gitLines.some((l) => l.startsWith('new file mode') || l === '--- /dev/null')) {
            action = 'created'
        } else if (
            gitLines.some((l) => l.startsWith('deleted file mode') || l === '+++ /dev/null')
        ) {
            action = 'deleted'
            if (filePath === '/dev/null' || !filePath) {
                let oldPath = gitMatch[1]
                if (oldPath.startsWith('a/')) oldPath = oldPath.slice(2)
                filePath = oldPath
            }
        }

        // Normalize workspace path
        const cleanPath = filePath
            .replace(/^\/?workspace\//, '')
            .replace(/^\.\//, '')
            .replace(/^\/+/, '')

        const { directory, fileName, repoName } = splitFilePath(cleanPath)

        // the hunks; a binary file or a rename with no edits has none, and its git header
        // lines are no code to show
        const lines = section.split('\n')
        const hunkIndex = lines.findIndex((l) => l.startsWith('@@'))
        const diffText = hunkIndex !== -1 ? lines.slice(hunkIndex).join('\n') : ''
        const header = hunkIndex !== -1 ? lines.slice(0, hunkIndex) : lines
        const binary = header.some(
            (l) => /^Binary files .* differ$/.test(l) || l.startsWith('GIT binary patch')
        )
        const renameLine = header.find((l) => l.startsWith('rename from '))
        const renamedFrom = renameLine
            ? renameLine
                  .slice('rename from '.length)
                  .replace(/^\/?workspace\//, '')
                  .replace(/^\.\//, '')
                  .replace(/^\/+/, '')
            : undefined

        const stub = header
            .map((l) => l.match(STUB_LINE))
            .find((match): match is RegExpMatchArray => match !== null)
        if (stub) {
            const [, kind, files, added, deleted] = stub
            const folder = kind === 'folder'
            const shownPath = folder ? cleanPath.replace(/\/+$/, '') : cleanPath
            const parts = splitFilePath(shownPath)
            result.push({
                filePath: cleanPath,
                directory: parts.directory,
                fileName: folder ? `${parts.fileName}/` : parts.fileName,
                repoName,
                action,
                diff: '',
                additions: Number(added) || 0,
                deletions: Number(deleted) || 0,
                lines: [],
                ...(kind === 'binary' ? { binary: true } : {}),
                omitted: folder ? 'folder' : 'large',
                ...(folder ? { folderFiles: Number(files) || 0 } : {}),
            })
            continue
        }

        const { additions, deletions } = extractDiffStats(diffText)

        result.push({
            filePath: cleanPath,
            directory,
            fileName,
            repoName,
            action,
            diff: diffText,
            additions,
            deletions,
            lines: parseDiffLines(diffText),
            ...(binary ? { binary } : {}),
            ...(renamedFrom ? { renamedFrom } : {}),
            ...(mode ? { mode } : {}),
        })
    }

    return result
}

const LOCKFILES = new Set([
    'bun.lock',
    'bun.lockb',
    'package-lock.json',
    'npm-shrinkwrap.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'cargo.lock',
    'poetry.lock',
    'pipfile.lock',
    'uv.lock',
    'gemfile.lock',
    'composer.lock',
    'go.sum',
    'flake.lock',
])

/**
 * A file the Changes tab keeps closed until asked (review C6-A): a lockfile, or a file a
 * build writes. Null for a file a person writes.
 */
export function bulkyKindOf(filePath: string): 'Lockfile' | 'Generated' | null {
    const path = filePath.replace(/\\/g, '/').toLowerCase()
    const name = path.split('/').pop() ?? path
    if (LOCKFILES.has(name)) return 'Lockfile'
    if (
        /\.min\.(js|css)$/.test(name) ||
        name.endsWith('.map') ||
        /\.generated\.[a-z]+$/.test(name) ||
        /(^|\/)(dist|build|out|coverage|\.next)\//.test(path)
    ) {
        return 'Generated'
    }
    return null
}

export function extractSessionFileDiffs(
    messages: Message[],
    rawGitDiff?: string
): ParsedFileDiff[] {
    if (rawGitDiff && rawGitDiff.trim().length > 0) {
        return parseUnifiedGitDiff(rawGitDiff)
    }

    const diffMap = new Map<string, ParsedFileDiff>()

    for (const msg of messages) {
        if (!msg.blocks) continue

        for (const block of msg.blocks) {
            if (block.type === 'file_change') {
                const diff = block.diff || ''
                const { additions, deletions } = extractDiffStats(diff)
                const { directory, fileName, repoName } = splitFilePath(block.filePath)
                diffMap.set(block.filePath, {
                    filePath: block.filePath,
                    directory,
                    fileName,
                    repoName,
                    action: block.action,
                    diff,
                    additions,
                    deletions,
                    lines: parseDiffLines(diff),
                })
            } else if (block.type === 'command') {
                // a failed or unfinished edit changed nothing: left out, as in the chat's summary
                if (block.status !== 'success' || stepFailed(block)) continue
                let parsedInput: any = {}
                if (typeof block.toolInput === 'string') {
                    try {
                        parsedInput = JSON.parse(block.toolInput)
                    } catch {
                        parsedInput = {}
                    }
                } else if (block.toolInput && typeof block.toolInput === 'object') {
                    parsedInput = block.toolInput
                }

                const path =
                    parsedInput.TargetFile ||
                    parsedInput.targetFile ||
                    parsedInput.target_file ||
                    parsedInput.AbsolutePath ||
                    parsedInput.filePath ||
                    parsedInput.filepath ||
                    parsedInput.path ||
                    parsedInput.file ||
                    parsedInput.fileName ||
                    ''

                if (!path) continue

                let diff = ''
                let action: 'created' | 'modified' | 'deleted' = 'modified'

                const toolName = (block.toolName || '').toLowerCase()

                if (
                    toolName === 'write_file' ||
                    toolName === 'write_to_file' ||
                    toolName === 'create_file'
                ) {
                    action = 'created'
                    const code =
                        parsedInput.codeContent ??
                        parsedInput.CodeContent ??
                        parsedInput.content ??
                        parsedInput.code ??
                        ''
                    diff = (code || '')
                        .split(/\r?\n/)
                        .map((l: string) => (l.startsWith('+') ? l : `+${l}`))
                        .join('\n')
                } else if (
                    block.toolName === 'replace_file_content' ||
                    block.toolName === 'multi_replace_file_content' ||
                    block.toolName === 'edit_file' ||
                    block.toolName === 'edit_diff'
                ) {
                    action = 'modified'
                    // oldText / newText are the names the tool has now; the others are from
                    // sessions saved before
                    const targetContent =
                        parsedInput.oldText ??
                        parsedInput.targetContent ??
                        parsedInput.TargetContent
                    const replacementContent =
                        parsedInput.newText ??
                        parsedInput.replacementContent ??
                        parsedInput.ReplacementContent

                    if (targetContent !== undefined || replacementContent !== undefined) {
                        diff = parseDiffChunks(targetContent, replacementContent)
                    } else if (Array.isArray(parsedInput.edits)) {
                        diff = parsedInput.edits
                            .map((edit: any) =>
                                parseDiffChunks(
                                    edit?.oldText ?? edit?.targetContent ?? '',
                                    edit?.newText ?? edit?.replacementContent ?? ''
                                )
                            )
                            .join('\n')
                    } else if (
                        parsedInput.ReplacementChunks &&
                        Array.isArray(parsedInput.ReplacementChunks)
                    ) {
                        diff = parsedInput.ReplacementChunks.map((chunk: any) => {
                            const tContent = chunk.targetContent ?? chunk.TargetContent ?? ''
                            const rContent =
                                chunk.replacementContent ?? chunk.ReplacementContent ?? ''
                            return parseDiffChunks(tContent, rContent)
                        }).join('\n')
                    } else if (parsedInput.diff) {
                        diff = parsedInput.diff
                    } else if (block.output) {
                        diff = block.output
                    }
                }

                if (diff) {
                    const { additions, deletions } = extractDiffStats(diff)
                    const { directory, fileName, repoName } = splitFilePath(path)
                    diffMap.set(path, {
                        filePath: path,
                        directory,
                        fileName,
                        repoName,
                        action,
                        diff,
                        additions,
                        deletions,
                        lines: parseDiffLines(diff),
                    })
                }
            }
        }
    }

    return Array.from(diffMap.values())
}
