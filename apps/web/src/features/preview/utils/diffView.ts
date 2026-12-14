import type { DiffLine } from '@/features/preview/utils/diffParser'

/**
 * The parts of the Changes tab's diff (review LA5EHhuK4r44iezhV4JbJT): word marks (DV2),
 * the hidden lines between hunks (VW4) and the links of a file (OP1, OP2). Review
 * CaB4w3o48ULcjs1vjC6vMb: unified only (DB1), hidden lines shown up or down (UF).
 */

export interface Range {
    start: number
    end: number
}

/** a changed part this long or longer is no "word change": the whole line stays plain */
const WORD_MARK_MAX_SHARE = 0.7

const isWordChar = (char: string | undefined) => Boolean(char && /[\w$]/.test(char))

/**
 * The changed part of a line pair: what is left after the common start and end, grown to
 * whole words. Null when the lines share nothing, or nearly the whole line changed.
 */
export const changedWords = (before: string, after: string): [Range, Range] | null => {
    if (before === after) return null
    let start = 0
    const shortest = Math.min(before.length, after.length)
    while (start < shortest && before[start] === after[start]) start++
    let endBefore = before.length
    let endAfter = after.length
    while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
        endBefore--
        endAfter--
    }
    // whole words: a mark never starts or ends inside a name
    while (start > 0 && isWordChar(before[start - 1]) && isWordChar(before[start])) start--
    while (
        endBefore < before.length &&
        isWordChar(before[endBefore]) &&
        isWordChar(before[endBefore - 1])
    )
        endBefore++
    while (
        endAfter < after.length &&
        isWordChar(after[endAfter]) &&
        isWordChar(after[endAfter - 1])
    )
        endAfter++
    const shared = start + (before.length - endBefore)
    if (shared === 0) return null
    const share = Math.max(
        (endBefore - start) / Math.max(before.length, 1),
        (endAfter - start) / Math.max(after.length, 1)
    )
    if (share >= WORD_MARK_MAX_SHARE) return null
    return [
        { start, end: endBefore },
        { start, end: endAfter },
    ]
}

/**
 * The diff lines with word marks: in a run of deleted lines followed by added lines, the
 * first deleted line pairs with the first added line, and so on
 */
export const withWordMarks = (lines: DiffLine[]): DiffLine[] => {
    const result = lines.map((line) => ({ ...line }))
    let i = 0
    while (i < result.length) {
        if (result[i]!.type !== 'deleted') {
            i++
            continue
        }
        const deletedStart = i
        while (i < result.length && result[i]!.type === 'deleted') i++
        const addedStart = i
        while (i < result.length && result[i]!.type === 'added') i++
        const pairs = Math.min(addedStart - deletedStart, i - addedStart)
        for (let k = 0; k < pairs; k++) {
            const deleted = result[deletedStart + k]!
            const added = result[addedStart + k]!
            const marks = changedWords(deleted.content, added.content)
            if (!marks) continue
            if (marks[0].end > marks[0].start) deleted.highlightRanges = [marks[0]]
            if (marks[1].end > marks[1].start) added.highlightRanges = [marks[1]]
        }
    }
    return result
}

/** the lines git did not show above a hunk, or after the last one (VW4) */
export interface HiddenGap {
    /** the index of the hunk line the gap sits above; -1 for the gap after the last hunk */
    hunkIndex: number
    /** new-file lines of the gap, first and last (last null: to the end of the file) */
    fromNew: number
    toNew: number | null
    /** old line = new line - shift */
    shift: number
}

/** the gaps of a file's diff, one above each hunk that has hidden lines, and one at the end */
export const hiddenGaps = (lines: DiffLine[]): HiddenGap[] => {
    const gaps: HiddenGap[] = []
    let lastNew = 0
    let lastOld = 0
    lines.forEach((line, index) => {
        if (line.type === 'hunk' && line.newStart !== undefined && line.oldStart !== undefined) {
            if (line.newStart - 1 > lastNew) {
                gaps.push({
                    hunkIndex: index,
                    fromNew: lastNew + 1,
                    toNew: line.newStart - 1,
                    shift: line.newStart - line.oldStart,
                })
            }
            return
        }
        if (line.newLine !== undefined) lastNew = line.newLine
        if (line.oldLine !== undefined) lastOld = line.oldLine
    })
    if (lines.some((line) => line.type === 'hunk')) {
        gaps.push({ hunkIndex: -1, fromNew: lastNew + 1, toNew: null, shift: lastNew - lastOld })
    }
    return gaps
}

/** how many hidden lines one click shows */
export const EXPAND_STEP = 20

/** the hidden lines asked for in a gap: up from the hunk under it, down from the one above */
export interface GapShown {
    /** lines right above the hunk (the end gap has none) */
    up: number
    /** lines right under the hunk above (the gap after the last hunk only grows down) */
    down: number
}

export const NO_GAP_SHOWN: GapShown = { up: 0, down: 0 }

/**
 * The context lines a gap shows: `top` right under the hunk above (or the first ones after
 * the last hunk), `bottom` right above the hunk under it. The two never overlap. `fileLines`
 * is the new file.
 */
export const gapLines = (
    gap: HiddenGap,
    fileLines: string[],
    shown: GapShown
): { top: DiffLine[]; bottom: DiffLine[] } => {
    const end = gap.toNew ?? fileLines.length
    const total = Math.max(0, end - gap.fromNew + 1)
    const down = Math.min(Math.max(0, shown.down), total)
    const up = gap.hunkIndex === -1 ? 0 : Math.min(Math.max(0, shown.up), total - down)
    const lineAt = (newLine: number): DiffLine | null => {
        const content = fileLines[newLine - 1]
        if (content === undefined) return null
        return { type: 'context', content, newLine, oldLine: newLine - gap.shift }
    }
    const top: DiffLine[] = []
    for (let newLine = gap.fromNew; newLine < gap.fromNew + down; newLine++) {
        const line = lineAt(newLine)
        if (!line) break
        top.push(line)
    }
    const bottom: DiffLine[] = []
    for (let newLine = end - up + 1; newLine <= end; newLine++) {
        const line = lineAt(newLine)
        if (!line) break
        bottom.push(line)
    }
    return { top, bottom }
}

/** the number of lines a gap still hides, or null when the file's length is not known */
export const gapHiddenCount = (
    gap: HiddenGap,
    fileLineCount: number | null,
    shown: GapShown
): number | null => {
    const end = gap.toNew ?? fileLineCount
    if (end === null) return null
    return Math.max(0, end - gap.fromNew + 1 - shown.up - shown.down)
}

/** the web address of a repository on GitHub or GitLab, from its clone address */
const repoWebUrl = (
    repoUrl: string | null | undefined
): { host: 'github' | 'gitlab'; base: string } | null => {
    if (!repoUrl) return null
    const clean = repoUrl
        .trim()
        .replace(/^git@([^:]+):/, 'https://$1/')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '')
    let url: URL
    try {
        url = new URL(clean)
    } catch {
        // not an address: no links
        return null
    }
    if (url.protocol !== 'https:') return null
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const base = `https://${url.host}/${parts.join('/')}`
    if (url.host === 'github.com') return parts.length === 2 ? { host: 'github', base } : null
    if (url.host.includes('gitlab')) return { host: 'gitlab', base }
    return null
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

export interface FileLinks {
    host: 'github' | 'gitlab'
    /** the file at the pushed branch on the host */
    hostUrl: string
    /** VS Code for the Web, GitHub only */
    editorUrl: string | null
}

/**
 * The links of a changed file (OP1, OP2): on the host, and in VS Code for the Web. Null
 * with no pushed branch or a repository on another host: the menu shows those rows grey.
 */
export const fileLinks = (data: {
    repoUrl: string | null | undefined
    branch: string | null | undefined
    path: string
    line?: number
}): FileLinks | null => {
    const { repoUrl, branch, path, line } = data
    const repo = repoWebUrl(repoUrl)
    if (!repo || !branch) return null
    const ref = encodePath(branch)
    const file = encodePath(path.replace(/^\/+/, ''))
    const anchor = line ? `#L${line}` : ''
    if (repo.host === 'github') {
        const repoPath = repo.base.replace('https://github.com/', '')
        return {
            host: 'github',
            hostUrl: `${repo.base}/blob/${ref}/${file}${anchor}`,
            editorUrl: `https://vscode.dev/github/${repoPath}/blob/${ref}/${file}`,
        }
    }
    return {
        host: 'gitlab',
        hostUrl: `${repo.base}/-/blob/${ref}/${file}${anchor}`,
        editorUrl: null,
    }
}
