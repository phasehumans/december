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

/** the Files list as folders and files, folders first, each level by name */
export const buildEditorTree = (files: string[]): EditorTreeNode[] => {
    const root: EditorTreeNode = { name: '', path: '', isFolder: true, children: [] }
    for (const file of files) {
        const parts = cleanEditorPath(file).split('/').filter(Boolean)
        let node = root
        parts.forEach((part, index) => {
            const path = parts.slice(0, index + 1).join('/')
            const isFolder = index < parts.length - 1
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
    java: 'Java',
    kt: 'Kotlin',
    swift: 'Swift',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    hpp: 'C++',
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
    if (name === 'dockerfile') return 'Dockerfile'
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
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif'])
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

/** the text of a search line in three parts, so the match can be marked */
export const splitSearchPreview = (data: {
    preview: string
    matchStart: number
    matchLength: number
}): [string, string, string] => {
    const { preview, matchStart, matchLength } = data
    if (matchStart < 0 || matchLength <= 0) return [preview, '', '']
    return [
        preview.slice(0, matchStart),
        preview.slice(matchStart, matchStart + matchLength),
        preview.slice(matchStart + matchLength),
    ]
}
