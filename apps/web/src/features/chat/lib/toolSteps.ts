import type { MessageBlock } from '@/features/chat/types'

/**
 * What one tool call of the agent is, and the words its row in the chat uses. The CLI has
 * the same rules (packages/tui/src/utils/tool-kind.ts); the web keeps its own copy.
 */

export type CommandBlock = Extract<MessageBlock, { type: 'command' }>

type ToolKind =
    | 'explore'
    | 'edit'
    | 'write'
    | 'command'
    | 'web'
    | 'fetch'
    | 'agent'
    | 'plan'
    | 'question'
    | 'share'
    | 'other'

const EXPLORE = new Set([
    'read_file',
    'view_file',
    'read',
    'list_dir',
    'ls',
    'grep_search',
    'find_files',
    'file_search',
    'find_by_name',
    'search',
    'grep',
    'code_search',
    'search_code',
    'code_intelligence',
])
const EDIT = new Set([
    'edit_file',
    'replace_file_content',
    'edit_diff',
    'multi_replace_file_content',
    'edit',
])
const WRITE = new Set(['write_file', 'write_to_file', 'create_file', 'write'])
const COMMAND = new Set(['bash', 'run_command', 'execute_command', 'terminal', 'shell'])
const WEB = new Set(['search_web', 'web_search'])
const FETCH = new Set(['fetch', 'read_url_content', 'web_fetch'])
const AGENT = new Set(['invoke_subagent', 'spawn_subagent'])

export const classifyTool = (name?: string): ToolKind => {
    const lower = (name || '').toLowerCase()
    if (lower === 'update_plan') return 'plan'
    if (lower === 'ask_question') return 'question'
    if (lower === 'share_file') return 'share'
    if (AGENT.has(lower)) return 'agent'
    if (EDIT.has(lower)) return 'edit'
    if (WRITE.has(lower)) return 'write'
    if (COMMAND.has(lower)) return 'command'
    if (WEB.has(lower)) return 'web'
    if (FETCH.has(lower)) return 'fetch'
    if (EXPLORE.has(lower)) return 'explore'
    return 'other'
}

export const parseToolInput = (input: unknown): Record<string, any> => {
    if (typeof input === 'string') {
        try {
            const parsed = JSON.parse(input)
            return parsed && typeof parsed === 'object' ? parsed : {}
        } catch {
            // Intentionally swallowed: a partial or broken input reads as no input
            return {}
        }
    }
    return input && typeof input === 'object' ? (input as Record<string, any>) : {}
}

/** the sandbox checks the repository out at /workspace: paths show from there */
const workspaceRelativePath = (path: string): string =>
    path
        .trim()
        .replace(/^\/workspace\/+/, '')
        .replace(/^\.\//, '')

export const toolFilePath = (input: Record<string, any>): string =>
    workspaceRelativePath(
        String(
            // read_file with several files (#698): the first one and how many more
            (Array.isArray(input.paths) && input.paths.length > 0
                ? `${input.paths[0]}${input.paths.length > 1 ? ` +${input.paths.length - 1}` : ''}`
                : '') ||
                input.TargetFile ||
                input.AbsolutePath ||
                input.filePath ||
                input.filepath ||
                input.file_path ||
                input.path ||
                input.file ||
                ''
        )
    )

/** the last part of a path: rows show the file name, the full path goes in the title */
export const fileNameOf = (path: string): string => {
    const parts = path.split('/').filter(Boolean)
    return parts[parts.length - 1] || path
}

// the share_file tool answers "Shared <name>. The user sees it in the Artifacts tab."
const SHARED_RESULT = /^Shared (.+?)\. The user sees it in the Artifacts tab\.?$/m

/**
 * The name of the file a share_file call shared: from its result (the stored name, made
 * safe by the worker) when it has one, else the base name of the path it was given.
 */
export const sharedFileNameOf = (block: CommandBlock): string => {
    const fromResult = SHARED_RESULT.exec(block.output || '')?.[1]?.trim()
    if (fromResult) return fromResult
    return fileNameOf(toolFilePath(parseToolInput(block.toolInput)))
}

const QUIET_REDIRECTS = /\s*(?:2>\s*\/dev\/null|&>\s*\/dev\/null|>\s*\/dev\/null|2>&1)/g

/**
 * The command as a row shows it: one line, without redirects that only hide output and
 * without a leading `cd <dir> &&`, so a cut row ends on words that matter.
 */
export const commandTextOf = (input: Record<string, any>): string => {
    const raw = String(input.command || input.CommandLine || input.cmd || '')
        .replace(/\s+/g, ' ')
        .trim()
    const text = raw
        .replace(QUIET_REDIRECTS, '')
        .replace(/^cd\s+(["']?)[^"'&;|]+\1\s*&&\s*/, '')
        .trim()
    return text || raw
}

type ExploreKind = 'read' | 'list' | 'search'

export const exploreKind = (name?: string): ExploreKind => {
    const lower = (name || '').toLowerCase()
    if (lower === 'list_dir' || lower === 'ls') return 'list'
    if (lower === 'read_file' || lower === 'view_file' || lower === 'read') return 'read'
    return 'search'
}

/** the main target of an explore call: a path for reads and lists, the query for searches */
export const exploreTarget = (name: string | undefined, input: Record<string, any>): string => {
    const kind = exploreKind(name)
    if (kind === 'search') {
        return String(
            input.query || input.Query || input.pattern || input.symbol || input.name || ''
        )
    }
    const path = toolFilePath(input) || String(input.DirectoryPath || input.dirPath || '')
    return kind === 'list' ? path || '.' : path
}

export const webQuery = (input: Record<string, any>): string =>
    String(input.query || input.Query || input.Url || input.url || '')

export const agentRole = (input: Record<string, any>): string => {
    const batch = Array.isArray(input.subagents) ? input.subagents : null
    if (batch && batch.length > 1) return `${batch.length} agents`
    const one = batch?.[0] ?? input
    return String(one?.role || one?.Role || one?.name || 'subagent')
}

/** "custom_mcp_tool" -> "Custom mcp tool": a tool with no verb of its own */
export const humanizeToolName = (name: string): string => {
    const words = name
        .replace(/^mcp_+/i, '')
        .replace(/__/g, ' ')
        .replace(/[_\-.:]+/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .trim()
        .toLowerCase()
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Tool'
}

const splitLines = (text: string): string[] => {
    if (!text) return []
    const lines = text.split(/\r?\n/)
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    return lines
}

/** added and removed lines between two small texts (LCS line diff) */
const countLineChanges = (oldText: string, newText: string) => {
    const a = splitLines(oldText)
    const b = splitLines(newText)
    if (a.length * b.length > 250_000) return { added: b.length, removed: a.length }
    const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
        new Array<number>(b.length + 1).fill(0)
    )
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            dp[i]![j] =
                a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
        }
    }
    const same = dp[0]![0]!
    return { added: b.length - same, removed: a.length - same }
}

/** the old and new text pairs of an edit call: one edit or an `edits` list */
export const editPairs = (input: Record<string, any>) => {
    const one = (e: Record<string, any>) => ({
        oldText: String(e.targetContent ?? e.TargetContent ?? e.oldText ?? e.target ?? ''),
        newText: String(
            e.replacementContent ?? e.ReplacementContent ?? e.newText ?? e.replacement ?? ''
        ),
    })
    const list = Array.isArray(input.edits)
        ? input.edits
        : Array.isArray(input.ReplacementChunks)
          ? input.ReplacementChunks
          : null
    if (list) return list.filter((e: unknown) => e && typeof e === 'object').map(one)
    const single = one(input)
    return single.oldText || single.newText ? [single] : []
}

/** +/- lines of a unified diff */
const diffLineCounts = (diff: string): { added: number; removed: number } => {
    let added = 0
    let removed = 0
    for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith('+++') || line.startsWith('---')) continue
        if (line.startsWith('+')) added++
        else if (line.startsWith('-')) removed++
    }
    return { added, removed }
}

export interface FileChange {
    path: string
    verb: 'Edited' | 'Created' | 'Deleted'
    added: number
    removed: number
}

/**
 * The file a block changed and its line counts: a file change carries its diff, an edit
 * or write call its input. Null for anything that changes no file.
 */
export const fileChangeOf = (block: MessageBlock): FileChange | null => {
    if (block.type === 'file_change') {
        const counts = block.diff ? diffLineCounts(block.diff) : { added: 0, removed: 0 }
        return {
            path: workspaceRelativePath(block.filePath),
            verb:
                block.action === 'created'
                    ? 'Created'
                    : block.action === 'deleted'
                      ? 'Deleted'
                      : 'Edited',
            ...counts,
        }
    }
    if (block.type !== 'command') return null
    const kind = classifyTool(block.toolName)
    if (kind !== 'edit' && kind !== 'write') return null
    const input = parseToolInput(block.toolInput)
    const path = toolFilePath(input)
    if (!path) return null
    if (kind === 'write') {
        const content = String(input.content ?? input.Content ?? input.CodeContent ?? '')
        return { path, verb: 'Created', added: splitLines(content).length, removed: 0 }
    }
    if (typeof input.diff === 'string')
        return { path, verb: 'Edited', ...diffLineCounts(input.diff) }
    let added = 0
    let removed = 0
    for (const pair of editPairs(input)) {
        const counts = countLineChanges(pair.oldText, pair.newText)
        added += counts.added
        removed += counts.removed
    }
    return { path, verb: 'Edited', added, removed }
}

export interface FilesSummary {
    files: number
    added: number
    removed: number
}

/**
 * The files a list of blocks changed (failed calls left out), each file once. A file
 * change with its diff counts over the edit calls of the same file.
 */
export const summarizeFileChanges = (blocks: MessageBlock[]): FilesSummary => {
    const withDiff = new Set(
        blocks.flatMap((block) =>
            block.type === 'file_change' ? [workspaceRelativePath(block.filePath)] : []
        )
    )
    const paths = new Set<string>()
    let added = 0
    let removed = 0
    for (const block of blocks) {
        if (block.type === 'command' && (block.status !== 'success' || stepFailed(block))) continue
        const change = fileChangeOf(block)
        if (!change) continue
        if (block.type === 'command' && withDiff.has(change.path)) continue
        paths.add(change.path)
        added += change.added
        removed += change.removed
    }
    return { files: paths.size, added, removed }
}

/**
 * A call that went wrong: an error result, a command that exited non-zero (the bash tool
 * says so in its output), or an edit or write that reports it failed.
 */
export const stepFailed = (block: CommandBlock): boolean => {
    if (block.status === 'error') return true
    if (block.status !== 'success') return false
    const output = block.output || ''
    const kind = classifyTool(block.toolName)
    if (kind === 'command') return /^Command failed with exit code/m.test(output)
    if (kind === 'edit' || kind === 'write') return /^(?:Failed to|Error:)/.test(output.trim())
    // share_file says why it could not share in a plain sentence, never throws
    if (kind === 'share') return Boolean(output.trim()) && !SHARED_RESULT.test(output.trim())
    return false
}
