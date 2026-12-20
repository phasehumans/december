/**
 * The move of a session from an old computer to a new one (DB1-B). Computers made before
 * the template moved to Ubuntu 24.04 still run Debian 12: a paused computer is never
 * deleted, and waking a session connects to the same disk. At the start of a run, a
 * session whose computer is not Ubuntu gets a new computer with the files of the old one:
 * /workspace is packed in the old computer, copied through the worker and unpacked in the
 * new one, and only then is the old computer stopped. Any failure keeps the old computer,
 * so the run goes on as it did before and no file is lost.
 */
import { randomUUID } from 'node:crypto'

/** the system of the template's computers today (the ID of /etc/os-release) */
export const COMPUTER_OS_ID = 'ubuntu'

/** a bigger packed /workspace stays on its old computer */
export const MOVE_ARCHIVE_MAX_BYTES = 300 * 1024 * 1024

const OS_READ_TIMEOUT_MS = 10_000
const PACK_TIMEOUT_MS = 5 * 60_000
const COPY_TIMEOUT_MS = 10 * 60_000

const PACK_MARKER = 'DECEMBER_MOVE_PACK:'
const UNPACK_MARKER = 'DECEMBER_MOVE_UNPACK:'

/** prints the ID line of /etc/os-release, and nothing when the file is not there */
export const OS_ID_COMMAND = "sed -n 's/^ID=//p' /etc/os-release 2>/dev/null | head -n 1"

/**
 * Packs /workspace into $TAR, without node_modules folders (the agent installs them
 * again), and prints the size of the archive. It reads with sudo when it can, so files
 * that root made are in it too, and gives the archive to the sandbox user. tar ends with
 * 1 when a file changed while it was read: the archive is still good.
 */
export const PACK_WORKSPACE_SCRIPT = [
    `cd /workspace || { echo '${PACK_MARKER}failed'; exit 0; }`,
    "S=''",
    "if sudo -n true >/dev/null 2>&1; then S='sudo -n'; fi",
    '$S tar -czf "$TAR" --exclude=node_modules -C /workspace . >/dev/null 2>&1',
    'CODE=$?',
    `if [ "$CODE" -gt 1 ] || [ ! -s "$TAR" ]; then $S rm -f "$TAR"; echo '${PACK_MARKER}failed'; exit 0; fi`,
    '$S chown "$(id -u):$(id -g)" "$TAR"',
    `echo "${PACK_MARKER}$(stat -c %s "$TAR")"`,
    'exit 0',
].join('\n')

/**
 * Puts the old computer's /workspace in place of the clone of the new one: the folder is
 * emptied, $TAR is unpacked into it and removed. It runs as the sandbox user, so every
 * file is that user's, as the rest of the worker expects.
 */
export const UNPACK_WORKSPACE_SCRIPT = [
    `if [ ! -s "$TAR" ]; then echo '${UNPACK_MARKER}failed'; exit 0; fi`,
    'find /workspace -mindepth 1 -maxdepth 1 -exec rm -rf {} +',
    'tar -xzf "$TAR" -C /workspace --no-same-owner >/dev/null 2>&1',
    'CODE=$?',
    'rm -f "$TAR"',
    `if [ "$CODE" -ne 0 ]; then echo '${UNPACK_MARKER}failed'; exit 0; fi`,
    `echo '${UNPACK_MARKER}ok'`,
    'exit 0',
].join('\n')

/** removes an archive that is not needed any more (the old computer stays) */
export const REMOVE_ARCHIVE_COMMAND = 'rm -f "$TAR"'

/** the ID of /etc/os-release from the output of OS_ID_COMMAND, null when there is none */
export const parseOsId = (output: string): string | null => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.length > 0)
    if (!line) return null
    const id = line.replace(/^["']|["']$/g, '').toLowerCase()
    return /^[a-z0-9._-]+$/.test(id) ? id : null
}

/** true for a computer of another system. An ID that could not be read is no reason to move */
export const needsMove = (osId: string | null): boolean => osId !== null && osId !== COMPUTER_OS_ID

/** the size of the packed archive, null when the pack failed */
export const parsePackOutput = (output: string): number | null => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(PACK_MARKER))
    const value = line?.slice(PACK_MARKER.length) ?? ''
    if (!/^\d+$/.test(value)) return null
    const size = Number(value)
    return size > 0 ? size : null
}

export const parseUnpackOutput = (output: string): boolean =>
    output
        .split('\n')
        .map((part) => part.trim())
        .includes(`${UNPACK_MARKER}ok`)

/** the parts of an E2B sandbox the move uses */
export interface MoveSandbox {
    commands?: {
        run?: (
            command: string,
            options?: { cwd?: string; envs?: Record<string, string>; timeoutMs?: number }
        ) => Promise<{ exitCode?: number; stdout?: string }>
    }
    files?: {
        read?: (
            path: string,
            options: { format: 'bytes'; requestTimeoutMs?: number }
        ) => Promise<Uint8Array>
        write?: (
            path: string,
            data: ArrayBuffer,
            options?: { requestTimeoutMs?: number }
        ) => Promise<unknown>
    }
}

export interface ComputerMoveDeps {
    /** a new computer for the session (provisionSandbox, which saves its id on the session) */
    startNew: () => Promise<{ sandboxId: string; sandbox: MoveSandbox }>
    /** points the session row at a computer; false when it could not */
    pointSessionAt: (sandboxId: string) => Promise<boolean>
    /** stops a computer and forgets its handle. never throws */
    stop: (data: { sandboxId: string; sandbox: MoveSandbox }) => Promise<void>
    /** the chat's setup row of the run */
    publish?: (event: Record<string, unknown>) => Promise<void>
}

export interface MoveToNewComputerInput {
    sessionId: string
    oldSandbox: MoveSandbox
    oldSandboxId: string
    deps: ComputerMoveDeps
    maxBytes?: number
}

/** the output of a command; e2b throws on a non-zero exit, and the error carries it */
const runForOutput = async (
    sandbox: MoveSandbox,
    command: string,
    options: { cwd?: string; envs?: Record<string, string>; timeoutMs?: number }
): Promise<string> => {
    const commands = sandbox.commands
    if (typeof commands?.run !== 'function') return ''
    try {
        // called on its object: the sandbox api reads `this`
        const result = await commands.run(command, options)
        return String(result?.stdout ?? '')
    } catch (error) {
        return String((error as { stdout?: string })?.stdout ?? '')
    }
}

/** the ID of the computer's system, null when it could not be read */
export const readOsId = async (sandbox: MoveSandbox): Promise<string | null> =>
    parseOsId(
        await runForOutput(sandbox, OS_ID_COMMAND, { cwd: '/', timeoutMs: OS_READ_TIMEOUT_MS })
    )

/** the bytes in the form the sandbox api takes, without a copy when they fill their buffer */
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : new Uint8Array(bytes).buffer

/**
 * Moves the session to a new computer when its computer is not Ubuntu. Returns the new
 * computer's id, or null when the session stays on its old computer (no move needed, or
 * a step failed). It never throws, and the old computer is stopped only after its files
 * are in the new one and the session points there.
 */
export const moveToNewComputer = async (
    data: MoveToNewComputerInput
): Promise<{ sandboxId: string } | null> => {
    const { sessionId, oldSandbox, oldSandboxId, deps, maxBytes = MOVE_ARCHIVE_MAX_BYTES } = data
    const { startNew, pointSessionAt, stop, publish } = deps

    const osId = await readOsId(oldSandbox)
    if (!needsMove(osId)) return null
    const oldFiles = oldSandbox.files
    if (typeof oldFiles?.read !== 'function' || !oldSandbox.commands?.run) return null

    const started = Date.now()
    const tag = `[ComputerMove] session ${sessionId}`
    console.log(`${tag}: computer ${oldSandboxId} runs ${osId}, moving to a new computer`)
    const step = async (state: 'running' | 'done', label: string) => {
        await publish?.({
            type: 'SetupStep',
            step: 'computer',
            state,
            label,
            ...(state === 'done' ? { ms: Date.now() - started } : {}),
        }).catch((error: unknown) => {
            console.warn(`${tag}: could not send the setup step:`, error)
        })
    }
    // the old computer goes on with the run: the row ends as a normal start
    const keepOld = async (why: string, error?: unknown): Promise<null> => {
        console.warn(`${tag}: stays on computer ${oldSandboxId}: ${why}`, error ?? '')
        await step('done', 'Started computer')
        return null
    }
    await step('running', 'Moving to a new computer')

    const tar = `/tmp/december-move-${randomUUID()}.tar.gz`
    const removeOldArchive = () =>
        runForOutput(oldSandbox, REMOVE_ARCHIVE_COMMAND, { cwd: '/', envs: { TAR: tar } })

    const size = parsePackOutput(
        await runForOutput(oldSandbox, PACK_WORKSPACE_SCRIPT, {
            cwd: '/',
            envs: { TAR: tar },
            timeoutMs: PACK_TIMEOUT_MS,
        })
    )
    if (size === null) return keepOld('could not pack /workspace')
    if (size > maxBytes) {
        await removeOldArchive()
        return keepOld(`/workspace is ${size} bytes packed, more than ${maxBytes}`)
    }

    let bytes: Uint8Array
    try {
        bytes = await oldFiles.read(tar, {
            format: 'bytes',
            requestTimeoutMs: COPY_TIMEOUT_MS,
        })
    } catch (error) {
        await removeOldArchive()
        return keepOld('could not read the archive', error)
    }
    await removeOldArchive()
    if (bytes.byteLength !== size) {
        return keepOld(`read ${bytes.byteLength} of ${size} bytes`)
    }

    let fresh: { sandboxId: string; sandbox: MoveSandbox }
    try {
        fresh = await startNew()
    } catch (error) {
        return keepOld('could not start a new computer', error)
    }
    // until the files are in the new computer, the session stays on the old one: a worker
    // that stops here leaves an empty new computer, never a session without its files
    const dropNew = async (why: string, error?: unknown): Promise<null> => {
        await stop(fresh)
        return keepOld(why, error)
    }
    if (!(await pointSessionAt(oldSandboxId))) {
        return dropNew('could not point the session back at its computer')
    }

    try {
        const newFiles = fresh.sandbox.files
        if (typeof newFiles?.write !== 'function') {
            return dropNew('the new computer takes no files')
        }
        await newFiles.write(tar, toArrayBuffer(bytes), { requestTimeoutMs: COPY_TIMEOUT_MS })
    } catch (error) {
        return dropNew('could not write the archive into the new computer', error)
    }
    const unpacked = parseUnpackOutput(
        await runForOutput(fresh.sandbox, UNPACK_WORKSPACE_SCRIPT, {
            cwd: '/',
            envs: { TAR: tar },
            timeoutMs: PACK_TIMEOUT_MS,
        })
    )
    if (!unpacked) return dropNew('could not unpack /workspace in the new computer')
    if (!(await pointSessionAt(fresh.sandboxId))) {
        return dropNew('could not point the session at the new computer')
    }

    // the files are in the new computer and the session points there
    await stop({ sandboxId: oldSandboxId, sandbox: oldSandbox })
    console.log(`${tag}: moved from computer ${oldSandboxId} to ${fresh.sandboxId} (${size} bytes)`)
    await step('done', 'Moved to a new computer')
    return { sandboxId: fresh.sandboxId }
}
