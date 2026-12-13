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
