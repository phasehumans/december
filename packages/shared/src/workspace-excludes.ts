/**
 * Folders and files a cloud session's tools make (installs, virtual envs, caches): never
 * a change to review, commit or snapshot. The worker writes them to the sandbox's
 * `.git/info/exclude`, which works like a `.gitignore` but is not part of the repo, so the
 * Changes tab, `git status`, the commit of a pull request and the end-of-turn backup all
 * leave them out. A file the repo already tracks stays tracked.
 */
export const WORKSPACE_EXCLUDES = [
    'node_modules/',
    '.venv/',
    'venv/',
    '__pycache__/',
    '*.pyc',
    'site-packages/',
    '.pytest_cache/',
    '.mypy_cache/',
    '.ruff_cache/',
    '.tox/',
    '.ipynb_checkpoints/',
    '.next/',
    '.nuxt/',
    '.svelte-kit/',
    '.turbo/',
    '.parcel-cache/',
    '.pnpm-store/',
    '.gradle/',
    '.cache/',
    '.DS_Store',
] as const

/** the line that marks the list in the exclude file; a new list gets a new version */
export const WORKSPACE_EXCLUDES_MARKER = '# december: environment folders v1'

/**
 * Adds the list to `.git/info/exclude` of the repo in the current folder, once. Does
 * nothing outside a git repo, and never fails (it ends with `true`), so it can run in
 * front of another git command.
 */
export const workspaceExcludeCommand = (): string => {
    const lines = [WORKSPACE_EXCLUDES_MARKER, ...WORKSPACE_EXCLUDES]
        .map((line) => `'${line}'`)
        .join(' ')
    const file = '"$(git rev-parse --git-path info/exclude)"'
    return (
        `{ git rev-parse --git-dir >/dev/null 2>&1 && ` +
        `F=${file} && mkdir -p "$(dirname "$F")" && ` +
        `{ grep -qxF '${WORKSPACE_EXCLUDES_MARKER}' "$F" 2>/dev/null || ` +
        `printf '%s\\n' ${lines} >> "$F"; }; } >/dev/null 2>&1; true`
    )
}
