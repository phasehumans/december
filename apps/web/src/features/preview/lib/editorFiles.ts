/** the Editor tab's file helpers: the ⌘P search and the Files list */

/** a path as the server keeps it: relative to /workspace, no leading slash */
export const cleanEditorPath = (path: string) => path.trim().replace(/^\/+/, '')

/**
 * How well a path matches what was typed in ⌘P: the letters must come in order. A match
 * in the file name, at the start of a word, or in one run scores higher. null: no match.
 */
export const scoreFilePath = (path: string, query: string): number | null => {
    const q = query.trim().toLowerCase().replace(/\s+/g, '')
    if (!q) return 0
    const p = path.toLowerCase()
    const nameStart = p.lastIndexOf('/') + 1
    let score = 0
    let at = 0
    let prev = -2
    for (const ch of q) {
        const found = p.indexOf(ch, at)
        if (found === -1) return null
        if (found === prev + 1) score += 3
        if (found >= nameStart) score += 2
        const before = p[found - 1]
        if (found === 0 || before === '/' || before === '.' || before === '-' || before === '_') {
            score += 2
        }
        prev = found
        at = found + 1
    }
    // a shorter path is nearer to what was meant
    return score - path.length / 100
}

/**
 * the ⌘P list: with nothing typed, the recent files, the changed ones, then the rest of
 * the files; with a query, the best matches of every file, at most `limit`
 */
export const quickOpenResults = (data: {
    files: string[]
    recent: string[]
    changed: string[]
    query: string
    limit?: number
}): string[] => {
    const { files, recent, changed, query, limit = 50 } = data
    if (!query.trim()) {
        return Array.from(new Set([...recent, ...changed, ...files])).slice(0, limit)
    }
    const all = Array.from(new Set([...recent, ...changed, ...files]))
    return all
        .map((path) => ({ path, score: scoreFilePath(path, query) }))
        .filter((row): row is { path: string; score: number } => row.score !== null)
        .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
        .slice(0, limit)
        .map((row) => row.path)
}

export interface EditorTreeNode {
    name: string
    path: string
    isFolder: boolean
    children: EditorTreeNode[]
}

/**
 * the Files list as folders and files, folders first, each level by name. `folders`: empty
 * folders made in the Explorer (FL3), which git's list does not have
 */
export const buildEditorTree = (
    files: string[],
    folders: Iterable<string> = []
): EditorTreeNode[] => {
    const root: EditorTreeNode = { name: '', path: '', isFolder: true, children: [] }
    const entries = [
        ...files.map((path) => ({ path, isFile: true })),
        ...Array.from(folders, (path) => ({ path, isFile: false })),
    ]
    for (const entry of entries) {
        const parts = cleanEditorPath(entry.path).split('/').filter(Boolean)
        let node = root
        parts.forEach((part, index) => {
            const path = parts.slice(0, index + 1).join('/')
            const isFolder = index < parts.length - 1 || !entry.isFile
            let child = node.children.find((c) => c.name === part && c.isFolder === isFolder)
            if (!child) {
                child = { name: part, path, isFolder, children: [] }
                node.children.push(child)
            }
            node = child
        })
    }
    const sort = (nodes: EditorTreeNode[]) => {
        nodes.sort((a, b) =>
            a.isFolder === b.isFolder ? a.name.localeCompare(b.name) : a.isFolder ? -1 : 1
        )
        nodes.forEach((n) => sort(n.children))
    }
    sort(root.children)
    return root.children
}

/** the folders above a file, so the Files list opens at the open file */
export const parentFolders = (path: string): string[] => {
    const parts = cleanEditorPath(path).split('/')
    return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** "path:7-8" (or "path:7") for the prompt box, from the picked lines */
export const lineReference = (path: string, from: number, to: number) =>
    from === to ? `${path}:${from}` : `${path}:${from}-${to}`

/** one row of the Explorer: a file or folder that shows, with how deep it sits */
export interface EditorTreeRow {
    node: EditorTreeNode
    depth: number
}

/** the rows that show: every node whose folders above it are open, in order */
export const visibleTreeRows = (
    nodes: EditorTreeNode[],
    openFolders: Set<string>,
    depth = 0
): EditorTreeRow[] =>
    nodes.flatMap((node) => [
        { node, depth },
        ...(node.isFolder && openFolders.has(node.path)
            ? visibleTreeRows(node.children, openFolders, depth + 1)
            : []),
    ])

/** the folder a path is in, '' at the top */
export const folderOf = (path: string) => {
    const cut = path.lastIndexOf('/')
    return cut === -1 ? '' : path.slice(0, cut)
}

/** the last part of a path */
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** the letter of a changed file in the Explorer, as VS Code shows it */
export type ChangeMarker = 'M' | 'A' | 'D'

/** each changed path with its letter, from the diff the Changes tab reads */
export const changeMarkers = (
    diffs: { filePath: string; action: 'created' | 'modified' | 'deleted' }[]
): Map<string, ChangeMarker> =>
    new Map(
        diffs.map((diff) => [
            cleanEditorPath(diff.filePath),
            diff.action === 'created' ? 'A' : diff.action === 'deleted' ? 'D' : 'M',
        ])
    )

/** the folders that have a changed file somewhere inside */
export const changedFolders = (paths: Iterable<string>): Set<string> => {
    const folders = new Set<string>()
    for (const path of paths) {
        for (const folder of parentFolders(path)) folders.add(folder)
    }
    return folders
}

/**
 * the files .gitignore leaves out, and the folders that hold only such files: their rows are
 * greyed, as in VS Code
 */
export const ignoredRows = (data: { files: string[]; ignored: string[] }): Set<string> => {
    const { files, ignored } = data
    const rows = new Set(ignored)
    if (rows.size === 0) return rows
    const hasOwnFile = new Set<string>()
    for (const path of files) {
        if (rows.has(path)) continue
        for (const folder of parentFolders(path)) hasOwnFile.add(folder)
    }
    for (const path of ignored) {
        for (const folder of parentFolders(path)) {
            if (!hasOwnFile.has(folder)) rows.add(folder)
        }
    }
    return rows
}

/**
 * the file the Editor opens by itself the first time (I8): the README at the top (any
 * case), else the first changed file that is there, else none
 */
export const firstFileToOpen = (data: { files: string[]; changed: string[] }): string | null => {
    const { files, changed } = data
    const readme = files.find((path) => path.toLowerCase() === 'readme.md')
    if (readme) return readme
    const listed = new Set(files)
    return changed.find((path) => listed.has(path)) ?? null
}

/** the indent of a text: tabs, or the number of spaces of one step */
export interface EditorIndent {
    tabs: boolean
    size: number
}

/** a guess at the indent of a text from its first lines, 2 spaces when nothing is indented */
export const detectIndent = (text: string): EditorIndent => {
    let tabLines = 0
    let spaceLines = 0
    const steps = new Map<number, number>()
    let previous = 0
    for (const line of text.split('\n', 500)) {
        if (!line.trim()) continue
        if (line.startsWith('\t')) {
            tabLines += 1
            continue
        }
        const spaces = line.length - line.trimStart().length
        if (spaces > 0) spaceLines += 1
        const step = Math.abs(spaces - previous)
        if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1)
        previous = spaces
    }
    if (tabLines > spaceLines) return { tabs: true, size: 4 }
    let size = 2
    let best = 0
    for (const [step, count] of steps) {
        if (count > best || (count === best && step < size)) {
            size = step
            best = count
        }
    }
    return { tabs: false, size }
}

const LANGUAGE_NAMES: Record<string, string> = {
    ts: 'TypeScript',
    mts: 'TypeScript',
    cts: 'TypeScript',
    tsx: 'TypeScript JSX',
    js: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    jsx: 'JavaScript JSX',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HTML',
    htm: 'HTML',
    astro: 'Astro',
    vue: 'Vue',
    svelte: 'Svelte',
    json: 'JSON',
    jsonc: 'JSON with Comments',
    md: 'Markdown',
    mdx: 'MDX',
    py: 'Python',
    go: 'Go',
    rs: 'Rust',
    rb: 'Ruby',
    rake: 'Ruby',
    gemspec: 'Ruby',
    java: 'Java',
    kt: 'Kotlin',
    swift: 'Swift',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    cc: 'C++',
    cxx: 'C++',
    hpp: 'C++',
    hh: 'C++',
    cs: 'C#',
    php: 'PHP',
    sh: 'Shell Script',
    bash: 'Shell Script',
    zsh: 'Shell Script',
    yml: 'YAML',
    yaml: 'YAML',
    toml: 'TOML',
    sql: 'SQL',
    prisma: 'Prisma',
    xml: 'XML',
    svg: 'XML',
    txt: 'Plain Text',
}

/** the language name the status bar shows for a file */
export const languageName = (path: string): string => {
    const name = nameOf(path).toLowerCase()
    if (name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) {
        return 'Dockerfile'
    }
    if (name === 'gemfile' || name === 'rakefile') return 'Ruby'
    if (name === 'makefile') return 'Makefile'
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
    return LANGUAGE_NAMES[ext] ?? 'Plain Text'
}

/** the kind of icon a file gets in the Explorer and the tabs */
export type FileIconKind = 'code' | 'json' | 'text' | 'image' | 'config' | 'lock' | 'file'

const CODE_EXTENSIONS = new Set([
    'ts',
    'mts',
    'cts',
    'tsx',
    'js',
    'mjs',
    'cjs',
    'jsx',
    'css',
    'scss',
    'html',
    'htm',
    'astro',
    'vue',
    'svelte',
    'py',
    'go',
    'rs',
    'rb',
    'java',
    'kt',
    'swift',
    'c',
    'h',
    'cpp',
    'hpp',
    'cs',
    'php',
    'sh',
    'bash',
    'zsh',
    'sql',
    'prisma',
])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif', 'bmp'])
const CONFIG_EXTENSIONS = new Set(['yml', 'yaml', 'toml', 'ini', 'env', 'conf', 'config'])

export const fileIconKind = (path: string): FileIconKind => {
    const name = nameOf(path).toLowerCase()
    if (name.endsWith('.lock') || name.endsWith('-lock.json') || name.endsWith('.lockb')) {
        return 'lock'
    }
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
    if (ext === 'json' || ext === 'jsonc') return 'json'
    if (ext === 'md' || ext === 'mdx' || ext === 'txt') return 'text'
    if (IMAGE_EXTENSIONS.has(ext)) return 'image'
    if (CODE_EXTENSIONS.has(ext)) return 'code'
    if (CONFIG_EXTENSIONS.has(ext) || name.startsWith('.')) return 'config'
    return 'file'
}

/** a name typed in the Explorer for a new or renamed file: no empty part, no "." or ".." */
export const isValidFileName = (name: string) => {
    const parts = name.trim().replace(/^\/+/, '').split('/')
    return (
        parts.length > 0 && parts.every((part) => part.length > 0 && part !== '.' && part !== '..')
    )
}

const extensionOfPath = (path: string) => {
    const name = nameOf(path).toLowerCase()
    return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
}

/** the pictures the Editor shows as a picture (FL1), as the server reads them */
const PICTURE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp'])

export const isPictureFile = (path: string) => PICTURE_EXTENSIONS.has(extensionOfPath(path))

/** an svg is a picture that can also open as text */
export const isSvgFile = (path: string) => extensionOfPath(path) === 'svg'

/** markdown gets a Preview (FL2) */
export const isMarkdownFile = (path: string) => ['md', 'mdx'].includes(extensionOfPath(path))

/** "24 KB", "1.2 MB" */
export const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** a path that is a folder or inside it */
export const isUnderFolder = (path: string, folder: string) =>
    path === folder || path.startsWith(`${folder}/`)

/** the path after its folder moved from `from` to `to` */
export const movedPath = (path: string, from: string, to: string) =>
    isUnderFolder(path, from) ? `${to}${path.slice(from.length)}` : path

/** "12", "12:4" or ":12" typed in Go to line (LY5): the line and column, or null */
export const parseLineQuery = (text: string): { line: number; column: number } | null => {
    const match = /^:?\s*(\d+)\s*(?:[:,]\s*(\d+))?\s*$/.exec(text)
    if (!match) return null
    const line = Number(match[1])
    if (!line) return null
    return { line, column: match[2] ? Math.max(Number(match[2]), 1) : 1 }
}

/** problems of one file, for the Problems panel (LY1) */
export interface ProblemGroup<T extends { path: string; line: number; column: number }> {
    path: string
    problems: T[]
}

/** problems grouped by file, files by name; in each file by line, then column */
export const groupProblems = <
    T extends { path: string; line: number; column: number; severity: 'error' | 'warning' },
>(
    problems: T[]
): ProblemGroup<T>[] => {
    const groups = new Map<string, T[]>()
    for (const problem of problems) {
        const list = groups.get(problem.path)
        if (list) list.push(problem)
        else groups.set(problem.path, [problem])
    }
    return Array.from(groups, ([path, list]) => ({
        path,
        problems: [...list].sort((a, b) => a.line - b.line || a.column - b.column),
    })).sort((a, b) => a.path.localeCompare(b.path))
}

/** the error and warning counts of a list of problems (LY5) */
export const problemCounts = (problems: { severity: 'error' | 'warning' }[]) => ({
    errors: problems.filter((problem) => problem.severity === 'error').length,
    warnings: problems.filter((problem) => problem.severity === 'warning').length,
})
