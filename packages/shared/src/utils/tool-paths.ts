import { safeParseJson } from './json'

/** every name the file tools accept for one path (old December names, and other agents') */
const PATH_KEYS = [
    'TargetFile',
    'path',
    'filePath',
    'file_path',
    'filepath',
    'AbsolutePath',
    'file',
] as const

const parse = (text: string): unknown => {
    try {
        return safeParseJson(text)
    } catch {
        // Intentionally swallowed: input that is not JSON names no file
        return undefined
    }
}

/** `paths` as the model sent it: an array, the same as a JSON string, or one path */
const readPathList = (paths: unknown): unknown[] => {
    if (typeof paths !== 'string') return Array.isArray(paths) ? paths : []
    const parsed = paths.trim().startsWith('[') ? parse(paths) : undefined
    return Array.isArray(parsed) ? parsed : [paths]
}

/**
 * The files a call of a file tool names: one path, the `paths` of read_file (#698), or both.
 * The tool and the permission rules read the same list, so no file is read unchecked.
 */
export function readToolPaths(input: unknown): string[] {
    const args = (typeof input === 'string' ? parse(input) : input) as Record<
        string,
        unknown
    > | null
    if (!args || typeof args !== 'object') return []
    const isName = (value: unknown): value is string =>
        typeof value === 'string' && value.trim() !== ''
    const single = PATH_KEYS.map((key) => args[key]).find(isName)
    const all = [single, ...readPathList(args.paths)].filter(isName)
    return [...new Set(all.map((name) => name.trim()))]
}

/** one short text for a call that names several files: "src/a.ts +2" */
export const pathsLabel = (paths: string[]): string =>
    paths.length > 1 ? `${paths[0]} +${paths.length - 1}` : (paths[0] ?? '')
