/**
 * The share_file tool of a cloud run: the agent shares a file of the sandbox with the user
 * (a report, an image, a CSV, a PDF, an HTML page) and it shows in the Artifacts tab of the
 * session. The tool runs in the worker, never in the sandbox, and the CLI does not have it
 * (a local user opens the file).
 */
import { posix } from 'node:path'

import {
    ARTIFACT_MAX_BYTES,
    ARTIFACT_MAX_MB,
    ARTIFACT_MAX_PER_SESSION,
    safeAttachmentName,
} from '@december/shared'

import { artifactContentType, prismaArtifactStore, storeArtifact } from './artifacts'
import { shellQuote } from './shell-quote'

import type { ArtifactStore } from './artifacts'
import type { SessionArtifactView, Tool } from '@december/shared'

export const SHARE_FILE_TOOL_NAME = 'share_file'

/** the one line of the cloud run prompt about the tool */
export const SHARE_FILE_PROMPT_LINE =
    'Use share_file for outputs the user should see (a report, an image, a CSV, a PDF, an HTML page). They show in the Artifacts tab.'

const WORKSPACE_DIR = '/workspace'
const TITLE_MAX_LENGTH = 200
// kernel and device files are never shared, even when they read as regular files
const SYSTEM_ROOTS = ['/proc', '/sys', '/dev']

const SHARE_FILE_SCHEMA = {
    type: 'object',
    properties: {
        path: {
            type: 'string',
            description:
                'The path of the file in the sandbox. A relative path is read from /workspace.',
        },
        title: {
            type: 'string',
            description: 'A short title for the file, shown to the user. Optional.',
        },
    },
    required: ['path'],
}

type ShareFileInput = { path?: string; title?: string }

export type ShareFileToolDeps = {
    sessionId: string
    /** runs a shell command in the sandbox */
    exec: (command: string) => Promise<{ exitCode: number; output: string }>
    /** the bytes of a file of the sandbox */
    readBytes: (path: string) => Promise<Uint8Array>
    /** tells the web about the new artifact */
    publish: (artifact: SessionArtifactView) => Promise<void>
    store?: ArtifactStore
}

/**
 * The absolute path of the file, or an error sentence. A relative path is read from
 * /workspace and must stay in it; an absolute path may be anywhere but the system folders.
 */
export const resolveSharePath = (raw: string): { path: string } | { error: string } => {
    const trimmed = raw.trim()
    if (!trimmed) return { error: 'Error: give the path of the file in "path".' }
    if (/[\p{Cc}]/u.test(trimmed)) return { error: 'Error: the path has control characters.' }

    if (!trimmed.startsWith('/')) {
        const resolved = posix.resolve(WORKSPACE_DIR, trimmed)
        if (!resolved.startsWith(`${WORKSPACE_DIR}/`)) {
            return {
                error: 'Error: a relative path must stay inside /workspace. Give an absolute path for a file outside it.',
            }
        }
        return { path: resolved }
    }

    const resolved = posix.resolve(trimmed)
    if (SYSTEM_ROOTS.some((root) => resolved === root || resolved.startsWith(`${root}/`))) {
        return { error: `Error: ${resolved} is a system file and cannot be shared.` }
    }
    return { path: resolved }
}

/** source code of the project: the user sees it in Changes and Editor, never in Artifacts */
const CODE_EXTENSIONS = new Set([
    'html',
    'htm',
    'css',
    'scss',
    'sass',
    'less',
    'js',
    'mjs',
    'cjs',
    'jsx',
    'ts',
    'mts',
    'cts',
    'tsx',
    'vue',
    'svelte',
    'astro',
    'py',
    'rb',
    'go',
    'rs',
    'java',
    'kt',
    'swift',
    'php',
    'c',
    'h',
    'cc',
    'cpp',
    'hpp',
    'cs',
    'sh',
    'sql',
])

/** a code file inside the workspace is part of what the agent builds, not an output to share */
export const isWorkspaceCodeFile = (path: string): boolean => {
    if (!path.startsWith(`${WORKSPACE_DIR}/`)) return false
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
    const dot = name.lastIndexOf('.')
    return dot > 0 && CODE_EXTENSIONS.has(name.slice(dot + 1))
}

/** reads `%F|%s` of stat: the file type and the size in bytes */
const parseStat = (output: string): { type: string; size: number } | null => {
    const line = output
        .trim()
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean)
        .pop()
    const match = line ? /^([a-z ]+)\|(\d+)$/.exec(line) : null
    if (!match) return null
    return { type: match[1] as string, size: Number(match[2]) }
}

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

export const createShareFileTool = (deps: ShareFileToolDeps): Tool<ShareFileInput> => {
    const { sessionId, exec, readBytes, publish, store = prismaArtifactStore } = deps

    return {
        name: SHARE_FILE_TOOL_NAME,
        description:
            'Share a file from the sandbox with the user: a report, an image, a CSV, a PDF or an HTML page. ' +
            "It appears in the session's Artifacts tab. Use it for outputs the user asked to see, " +
            'not for code changes (the user sees those in the diff). Code files in /workspace are refused: ' +
            'to show the app or site you build, run it and open it in the browser. ' +
            'Write an HTML report for the user outside /workspace, for example in /home/user/reports.',
        inputSchema: SHARE_FILE_SCHEMA,
        executionMode: 'sequential',
        execute: async (input) => {
            try {
                const target = resolveSharePath(String(input?.path ?? ''))
                if ('error' in target) return target.error
                const { path } = target
                if (isWorkspaceCodeFile(path)) {
                    return (
                        `Error: ${path} is code of the project. The user sees it in Changes and Editor. ` +
                        'To show a page, run it and open it in the browser.'
                    )
                }

                const stat = await exec(`stat -L -c '%F|%s' -- ${shellQuote(path)}`)
                if (stat.exitCode !== 0) return `Error: there is no file at ${path}.`
                const info = parseStat(stat.output)
                if (!info) return `Error: could not read ${path}.`
                if (info.type === 'directory') {
                    return `Error: ${path} is a folder. Share one file (zip the folder first if the user wants all of it).`
                }
                if (info.type === 'regular empty file') return `Error: ${path} is empty.`
                if (info.type !== 'regular file') {
                    return `Error: ${path} is not a regular file.`
                }
                if (info.size === 0) return `Error: ${path} is empty.`
                if (info.size > ARTIFACT_MAX_BYTES) {
                    return `Error: ${path} is ${formatMb(info.size)}. The most a shared file can be is ${ARTIFACT_MAX_MB} MB.`
                }

                const count = await store.countArtifacts({ sessionId, kind: 'FILE' })
                if (count >= ARTIFACT_MAX_PER_SESSION) {
                    return `Error: this session already has ${ARTIFACT_MAX_PER_SESSION} shared files, the most it can have.`
                }

                const bytes = await readBytes(path)
                if (bytes.byteLength === 0) return `Error: ${path} is empty.`
                if (bytes.byteLength > ARTIFACT_MAX_BYTES) {
                    return `Error: ${path} is ${formatMb(bytes.byteLength)}. The most a shared file can be is ${ARTIFACT_MAX_MB} MB.`
                }

                const name = safeAttachmentName(posix.basename(path))
                const title = input?.title?.trim()
                const artifact = await storeArtifact({
                    store,
                    sessionId,
                    kind: 'FILE',
                    name,
                    title: title ? title.slice(0, TITLE_MAX_LENGTH) : null,
                    contentType: artifactContentType(name),
                    bytes,
                    sourcePath: path,
                })
                await publish(artifact).catch((error: unknown) => {
                    console.warn('[WORKER] could not announce a shared file:', error)
                })
                return `Shared ${artifact.name}. The user sees it in the Artifacts tab.`
            } catch (error) {
                console.warn(`[WORKER] share_file failed in session ${sessionId}:`, error)
                return 'Error: December could not share this file. Try again, or tell the user where the file is.'
            }
        },
    }
}
