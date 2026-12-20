/**
 * Limits for the diff of the Changes tab. A session can make thousands of files (a venv, a
 * build, data): their full text froze the web page and was sent again after every tool
 * call. A file over a limit is sent as a short stub (its path and line counts), and a new
 * folder with many files as one row. The web reads the stubs by the marker line.
 */

export const DIFF_LIMITS = {
    /** more changed files than this, and the large ones and big new folders are stubs */
    maxFiles: 300,
    /** a file with more changed lines than this is a stub */
    maxFileLines: 2000,
    /** the full diffs together stop at this many changed lines */
    maxTotalLines: 30_000,
    /** a file whose diff text is longer than this is a stub (a minified file is one line) */
    maxFileBytes: 256 * 1024,
    /** the whole diff text stops at this size; the files after it are stubs */
    maxTotalBytes: 4 * 1024 * 1024,
    /** a folder of only new files is one row from this many files */
    folderMinFiles: 50,
    /** more rows than this, and the rest are grouped by their top folder */
    maxRows: 1000,
} as const

/** the line that marks a stub section in the diff */
export const STUB_MARKER = '# december:'

export type DiffStatus = 'A' | 'M' | 'D' | 'T' | 'U' | 'X'

export interface DiffStatEntry {
    path: string
    added: number
    deleted: number
    binary: boolean
    status: DiffStatus
}

/** `git diff --numstat -z --no-renames`: added, deleted and path per file */
export const parseNumstat = (
    out: string
): Map<string, { added: number; deleted: number; binary: boolean }> => {
    const stats = new Map<string, { added: number; deleted: number; binary: boolean }>()
    for (const record of out.split('\0')) {
        if (!record) continue
        const [added, deleted, ...rest] = record.split('\t')
        const path = rest.join('\t').replace(/^\n+/, '')
        if (!path) continue
        const binary = added === '-' && deleted === '-'
        stats.set(path, {
            added: binary ? 0 : Number(added) || 0,
            deleted: binary ? 0 : Number(deleted) || 0,
            binary,
        })
    }
    return stats
}

/** `git diff --name-status -z --no-renames`: the status letter and path per file */
export const parseNameStatus = (out: string): Map<string, DiffStatus> => {
    const statuses = new Map<string, DiffStatus>()
    const parts = out.split('\0').map((part) => part.replace(/^\n+/, ''))
    for (let i = 0; i + 1 < parts.length; i += 2) {
        const letter = parts[i]?.[0]
        const path = parts[i + 1]
        if (!letter || !path) continue
        statuses.set(
            path,
            (['A', 'M', 'D', 'T', 'U'].includes(letter) ? letter : 'X') as DiffStatus
        )
    }
    return statuses
}

export const toEntries = (numstat: string, nameStatus: string): DiffStatEntry[] => {
    const statuses = parseNameStatus(nameStatus)
    return [...parseNumstat(numstat)].map(([path, stat]) => ({
        path,
        ...stat,
        status: statuses.get(path) ?? 'M',
    }))
}

const linesOf = (entry: { added: number; deleted: number }) => entry.added + entry.deleted

/** true when the whole diff can be sent as it is */
export const fitsLimits = (entries: DiffStatEntry[]): boolean => {
    if (entries.length > DIFF_LIMITS.maxFiles) return false
    let total = 0
    for (const entry of entries) {
        const lines = linesOf(entry)
        if (lines > DIFF_LIMITS.maxFileLines) return false
        total += lines
    }
    return total <= DIFF_LIMITS.maxTotalLines
}

/** the folders of a path: `a/b/c.txt` gives `a/` and `a/b/` */
const foldersOf = (path: string): string[] => {
    const parts = path.split('/')
    const folders: string[] = []
    for (let i = 1; i < parts.length; i += 1) folders.push(`${parts.slice(0, i).join('/')}/`)
    return folders
}

/**
 * The folders that hold only new files, at least `folderMinFiles` of them, and no folder
 * above them does: the biggest first. Only as many as it takes to bring the rows down to
 * `maxFiles`.
 */
export const pickNewFolders = (entries: DiffStatEntry[]): string[] => {
    const all = new Map<string, number>()
    const added = new Map<string, number>()
    for (const entry of entries) {
        for (const folder of foldersOf(entry.path)) {
            all.set(folder, (all.get(folder) ?? 0) + 1)
            if (entry.status === 'A') added.set(folder, (added.get(folder) ?? 0) + 1)
        }
    }
    const qualifies = (folder: string) => {
        const count = added.get(folder) ?? 0
        return count >= DIFF_LIMITS.folderMinFiles && all.get(folder) === count
    }
    const outermost = [...added.keys()]
        .filter(qualifies)
        .filter((folder) => !foldersOf(folder.slice(0, -1)).some(qualifies))
        .sort((a, b) => (added.get(b) ?? 0) - (added.get(a) ?? 0))

    const picked: string[] = []
    let rows = entries.length
    for (const folder of outermost) {
        if (rows <= DIFF_LIMITS.maxFiles) break
        picked.push(folder)
        rows -= (added.get(folder) ?? 0) - 1
    }
    return picked
}

export interface DiffPlan {
    /** the files sent with their whole diff */
    full: string[]
    /** the files sent as a stub */
    stubs: DiffStatEntry[]
    /** the folders sent as one row */
    folders: Array<{
        folder: string
        files: number
        added: number
        deleted: number
        allNew: boolean
    }>
}

/** which files go whole, which as stubs, and which folders as one row */
export const planDiff = (entries: DiffStatEntry[]): DiffPlan => {
    const folders = pickNewFolders(entries)
    const inFolder = (path: string) => folders.find((folder) => path.startsWith(folder))

    const folderRows = new Map<string, DiffPlan['folders'][number]>()
    for (const folder of folders) {
        folderRows.set(folder, { folder, files: 0, added: 0, deleted: 0, allNew: true })
    }
    const rest: DiffStatEntry[] = []
    for (const entry of entries) {
        const folder = inFolder(entry.path)
        if (!folder) {
            rest.push(entry)
            continue
        }
        const row = folderRows.get(folder)!
        row.files += 1
        row.added += entry.added
        row.deleted += entry.deleted
    }

    const full: string[] = []
    let stubs: DiffStatEntry[] = []
    let total = 0
    for (const entry of rest) {
        const lines = linesOf(entry)
        const fits =
            !entry.binary &&
            full.length < DIFF_LIMITS.maxFiles &&
            lines <= DIFF_LIMITS.maxFileLines &&
            total + lines <= DIFF_LIMITS.maxTotalLines
        if (fits) {
            full.push(entry.path)
            total += lines
        } else {
            stubs.push(entry)
        }
    }

    // still too many rows: the stubs are grouped by their top folder
    if (full.length + stubs.length + folderRows.size > DIFF_LIMITS.maxRows) {
        const loose: DiffStatEntry[] = []
        for (const entry of stubs) {
            const top = entry.path.includes('/') ? `${entry.path.split('/')[0]}/` : null
            if (!top) {
                loose.push(entry)
                continue
            }
            const row = folderRows.get(top) ?? {
                folder: top,
                files: 0,
                added: 0,
                deleted: 0,
                allNew: true,
            }
            row.files += 1
            row.added += entry.added
            row.deleted += entry.deleted
            row.allNew = row.allNew && entry.status === 'A'
            folderRows.set(top, row)
        }
        stubs = loose
    }

    return { full, stubs, folders: [...folderRows.values()] }
}

const header = (path: string) => `diff --git a/${path} b/${path}`

const modeLine = (status: DiffStatus): string[] =>
    status === 'A' ? ['new file mode 100644'] : status === 'D' ? ['deleted file mode 100644'] : []

/** the stub of a file left out: its header and its counts */
export const fileStub = (entry: DiffStatEntry): string =>
    [
        header(entry.path),
        ...modeLine(entry.status),
        `${STUB_MARKER} ${entry.binary ? 'binary' : 'large'} +${entry.added} -${entry.deleted}`,
        '',
    ].join('\n')

/** one row for a folder: its file count and lines */
export const folderStub = (row: DiffPlan['folders'][number]): string =>
    [
        header(row.folder),
        ...(row.allNew ? ['new file mode 100644'] : []),
        `${STUB_MARKER} folder ${row.files} +${row.added} -${row.deleted}`,
        '',
    ].join('\n')

/** the counts of a section's own +/- lines (its hunks), for the stub of a long section */
const countSection = (section: string): { added: number; deleted: number } => {
    let added = 0
    let deleted = 0
    let inHunk = false
    for (const line of section.split('\n')) {
        if (line.startsWith('@@')) inHunk = true
        else if (!inHunk) continue
        else if (line.startsWith('+')) added += 1
        else if (line.startsWith('-')) deleted += 1
    }
    return { added, deleted }
}

/**
 * Replaces a section over `maxFileBytes` with its stub, and every section after the text
 * passed `maxTotalBytes`. A diff that is small enough comes back as it was.
 */
export const capDiffText = (diff: string): string => {
    if (diff.length <= DIFF_LIMITS.maxFileBytes) return diff
    const sections = diff.split(/(?=^diff --git )/m)
    let size = 0
    const out: string[] = []
    for (const section of sections) {
        const tooLong = section.length > DIFF_LIMITS.maxFileBytes
        if (!tooLong && size + section.length <= DIFF_LIMITS.maxTotalBytes) {
            out.push(section)
            size += section.length
            continue
        }
        const lines = section.split('\n')
        const first = lines[0] ?? ''
        if (!first.startsWith('diff --git ')) continue
        const hunkAt = lines.findIndex((line) => line.startsWith('@@'))
        const head = (hunkAt === -1 ? lines : lines.slice(0, hunkAt)).filter(
            (line) => line.startsWith('diff --git ') || / file mode /.test(line)
        )
        const { added, deleted } = countSection(section)
        const stub = [...head, `${STUB_MARKER} large +${added} -${deleted}`, ''].join('\n')
        out.push(stub)
        size += stub.length
    }
    return out.join('')
}
