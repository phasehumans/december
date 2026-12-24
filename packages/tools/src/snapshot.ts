import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { AGENT_GIT_EMAIL, AGENT_GIT_NAME } from '@december/shared'

const execFileAsync = promisify(execFile)

/** A folder with more new files than this is too big to copy into a snapshot each turn. */
export const MAX_SNAPSHOT_NEW_FILES = 20_000
/** Counting stops after this long: a folder that slow to list is too big too. */
const FILE_COUNT_TIMEOUT_MS = 10_000
/** A full-folder git command that runs longer than this is stopped. */
const SNAPSHOT_GIT_TIMEOUT_MS = 60_000

const DEFAULT_EXCLUDES = ['.december', '.git', 'node_modules', 'dist', '.turbo', '.next', '.cache']

/**
 * Why snapshots are off for a workspace. Each turn's snapshot stages the whole folder,
 * so in the home folder or a large non-repo folder it would hash files on every turn.
 */
export type SnapshotSkipReason = 'home' | 'root' | 'too-many-files' | 'too-slow'

export function describeSnapshotSkip(reason: SnapshotSkipReason): string {
    switch (reason) {
        case 'home':
            return 'Snapshots are off in your home folder. Start December in a project folder to undo turns.'
        case 'root':
            return 'Snapshots are off at the top of the file system. Start December in a project folder to undo turns.'
        case 'too-many-files':
            return `Snapshots are off in this folder: it has more than ${MAX_SNAPSHOT_NEW_FILES.toLocaleString('en-US')} files that git does not ignore.`
        case 'too-slow':
            return 'Snapshots are off in this folder: copying it took too long.'
    }
}

/**
 * Counts the files a full-folder `git add` would read, stopping early past the limit.
 * Returns Infinity when the count passes the limit or takes too long.
 */
async function countNewFiles(args: string[], cwd: string, limit: number): Promise<number> {
    return new Promise((resolve) => {
        let count = 0
        let settled = false
        const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
        const finish = (value: number) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (child.exitCode === null) child.kill('SIGKILL')
            resolve(value)
        }
        const timer = setTimeout(() => finish(Number.POSITIVE_INFINITY), FILE_COUNT_TIMEOUT_MS)
        child.stdout.on('data', (chunk: Buffer) => {
            for (const byte of chunk) if (byte === 0) count++
            if (count > limit) finish(Number.POSITIVE_INFINITY)
        })
        // The bun and node typings disagree on ChildProcess events, as in lsp-client.ts
        const events = child as unknown as NodeJS.EventEmitter
        events.on('error', () => finish(Number.POSITIVE_INFINITY))
        events.on('close', (code: number | null) =>
            finish(code === 0 ? count : Number.POSITIVE_INFINITY)
        )
    })
}

function isGitTimeout(err: unknown): boolean {
    const e = err as { killed?: boolean; signal?: string } | null
    return Boolean(e?.killed && e.signal === 'SIGTERM')
}

export interface SnapshotRecord {
    id: string
    commitHash: string
    turnIndex: number
    /** Session that created the snapshot. */
    sessionId?: string
    /** Id of the user message that started the turn. */
    messageId?: string
    prompt?: string
    timestamp: number
    touchedFiles: string[]
}

/** One file that differs between a snapshot and the workspace now. */
export interface SnapshotFileChange {
    path: string
    status: 'added' | 'modified' | 'deleted'
    additions: number
    deletions: number
    /** Unified diff of the file, starting at its "diff --git" line. */
    diff: string
}

export interface RollbackResult {
    success: boolean
    targetTurn: number
    commitHash: string
    restoredFiles: string[]
    deletedFiles: string[]
    /** Files that could not be restored or deleted. */
    failedFiles: string[]
}

export class SnapshotManager {
    public readonly workspaceDir: string
    public readonly snapshotsDir: string
    private readonly recordsFile: string
    private records: SnapshotRecord[] = []
    private initialized = false
    private tracking = true
    /** undefined until checked once per process */
    private skipReason: SnapshotSkipReason | null | undefined
    private isGitRepo = false
    private sizeCheck: Promise<SnapshotSkipReason | null> | null = null

    private readonly maxNewFiles: number

    constructor(
        workspaceDir?: string,
        customSnapshotsDir?: string,
        options?: { maxNewFiles?: number }
    ) {
        this.maxNewFiles = options?.maxNewFiles ?? MAX_SNAPSHOT_NEW_FILES
        this.workspaceDir = path.resolve(workspaceDir || process.cwd())
        this.snapshotsDir = customSnapshotsDir
            ? path.resolve(customSnapshotsDir)
            : path.join(this.workspaceDir, '.december', 'snapshots')
        this.recordsFile = path.join(this.snapshotsDir, 'records.json')
    }

    public isTracking(): boolean {
        return this.tracking
    }

    public setTracking(enabled: boolean): void {
        this.tracking = enabled
    }

    public async init(): Promise<void> {
        if (this.initialized) return

        // Never create a snapshot store in the home folder or at the root
        const home = path.resolve(os.homedir())
        if (this.workspaceDir === home) this.skipReason = 'home'
        else if (path.parse(this.workspaceDir).root === this.workspaceDir) this.skipReason = 'root'
        if (this.skipReason) {
            this.records = []
            this.initialized = true
            return
        }

        await fs.mkdir(this.snapshotsDir, { recursive: true })

        // Check if git is already initialized in snapshotsDir
        const headPath = path.join(this.snapshotsDir, 'HEAD')
        let exists = false
        try {
            await fs.access(headPath)
            exists = true
        } catch {
            // Intentionally swallowed: repository not initialized yet
        }

        if (!exists) {
            await execFileAsync('git', ['init', '--bare', this.snapshotsDir], {
                cwd: this.workspaceDir,
            })
        }

        // Configure alternates if workspace is a git repository
        const workspaceGitObjects = path.join(this.workspaceDir, '.git', 'objects')
        let hasWorkspaceObjects = false
        try {
            const stat = await fs.stat(workspaceGitObjects)
            hasWorkspaceObjects = stat.isDirectory()
        } catch {
            // Intentionally swallowed: workspace has no .git/objects
        }

        this.isGitRepo = hasWorkspaceObjects
        if (hasWorkspaceObjects) {
            const alternatesDir = path.join(this.snapshotsDir, 'objects', 'info')
            await fs.mkdir(alternatesDir, { recursive: true })
            const alternatesFile = path.join(alternatesDir, 'alternates')
            await fs.writeFile(alternatesFile, `${workspaceGitObjects}\n`, 'utf8')
        }

        // Configure shadow git exclude list to protect internal state
        const infoDir = path.join(this.snapshotsDir, 'info')
        await fs.mkdir(infoDir, { recursive: true })
        const excludeFile = path.join(infoDir, 'exclude')

        const defaultExcludes = [...DEFAULT_EXCLUDES]

        // Inherit workspace .gitignore rules if present
        const workspaceGitignore = path.join(this.workspaceDir, '.gitignore')
        try {
            const gitignoreContent = await fs.readFile(workspaceGitignore, 'utf8')
            for (const line of gitignoreContent.split('\n')) {
                const trimmed = line.trim()
                if (trimmed && !trimmed.startsWith('#') && !defaultExcludes.includes(trimmed)) {
                    defaultExcludes.push(trimmed)
                }
            }
        } catch {
            // Intentionally swallowed: workspace does not have a .gitignore file
        }

        await fs.writeFile(excludeFile, `${defaultExcludes.join('\n')}\n`, 'utf8')

        // Load existing records if available
        try {
            const content = await fs.readFile(this.recordsFile, 'utf8')
            this.records = JSON.parse(content)
        } catch {
            // Intentionally swallowed: no previous records found
            this.records = []
        }

        this.initialized = true
    }

    /**
     * Null when snapshots can run here. Checked once per process: the home folder and the
     * root are always skipped, and so is a folder with too many files that git would copy
     * (for a git repo, its untracked files; otherwise every file not yet in a snapshot).
     */
    public async getSkipReason(): Promise<SnapshotSkipReason | null> {
        await this.init()
        if (this.skipReason !== undefined) return this.skipReason
        if (!this.sizeCheck) {
            const excludes = DEFAULT_EXCLUDES.map((pattern) => `--exclude=${pattern}`)
            const listArgs = ['ls-files', '--others', '--exclude-standard', '-z', ...excludes]
            const args = this.isGitRepo
                ? listArgs
                : ['--git-dir', this.snapshotsDir, '--work-tree', this.workspaceDir, ...listArgs]
            this.sizeCheck = countNewFiles(args, this.workspaceDir, this.maxNewFiles).then(
                (count) => {
                    const reason = count > this.maxNewFiles ? 'too-many-files' : null
                    // A slow git run may have turned snapshots off while the count ran
                    if (this.skipReason === undefined) this.skipReason = reason
                    return this.skipReason
                }
            )
        }
        return this.sizeCheck
    }

    /** Stages the whole workspace; a run that is too slow turns snapshots off for the session */
    private async stageAll(env?: NodeJS.ProcessEnv): Promise<void> {
        try {
            await execFileAsync(
                'git',
                ['--git-dir', this.snapshotsDir, '--work-tree', this.workspaceDir, 'add', '-A'],
                { cwd: this.workspaceDir, env, timeout: SNAPSHOT_GIT_TIMEOUT_MS }
            )
        } catch (err) {
            if (isGitTimeout(err)) this.skipReason = 'too-slow'
            throw err
        }
    }

    /** Records the workspace before a turn. Null when snapshots are off here (see getSkipReason). */
    public async createSnapshot(options: {
        turnIndex: number
        sessionId?: string
        messageId?: string
        prompt?: string
    }): Promise<SnapshotRecord | null> {
        if (await this.getSkipReason()) return null

        const { turnIndex, sessionId, messageId, prompt } = options

        // 1. Stage all workspace files into shadow git
        await this.stageAll()

        // 2. Write tree
        const { stdout: treeOut } = await execFileAsync(
            'git',
            ['--git-dir', this.snapshotsDir, '--work-tree', this.workspaceDir, 'write-tree'],
            { cwd: this.workspaceDir }
        )
        const treeHash = treeOut.trim()

        // 3. Commit tree
        const prevRecord = this.records[this.records.length - 1]
        // git refuses a commit with no name and email, and a new machine has none set
        const commitArgs = [
            ...['-c', `user.name=${AGENT_GIT_NAME}`, '-c', `user.email=${AGENT_GIT_EMAIL}`],
            ...['--git-dir', this.snapshotsDir, 'commit-tree'],
        ]
        if (prevRecord?.commitHash) {
            commitArgs.push('-p', prevRecord.commitHash)
        }
        const commitMessage = `Turn ${turnIndex}: ${prompt || 'turn snapshot'}`
        commitArgs.push('-m', commitMessage, treeHash)

        const { stdout: commitOut } = await execFileAsync('git', commitArgs, {
            cwd: this.workspaceDir,
        })
        const commitHash = commitOut.trim()

        // 4. Determine touched files compared to previous commit
        let touchedFiles: string[] = []
        if (prevRecord?.commitHash) {
            try {
                const { stdout: diffOut } = await execFileAsync(
                    'git',
                    [
                        '--git-dir',
                        this.snapshotsDir,
                        'diff',
                        '--name-only',
                        prevRecord.commitHash,
                        commitHash,
                    ],
                    { cwd: this.workspaceDir }
                )
                touchedFiles = diffOut
                    .split('\n')
                    .map((f) => f.trim())
                    .filter(Boolean)
            } catch {
                // Intentionally swallowed: fallback when diff fails
            }
        }

        const record: SnapshotRecord = {
            id: `snap-${Date.now()}-${turnIndex}`,
            commitHash,
            turnIndex,
            sessionId,
            messageId,
            prompt,
            timestamp: Date.now(),
            touchedFiles,
        }

        this.records.push(record)
        await this.persistRecords()

        return record
    }

    public getSnapshots(): SnapshotRecord[] {
        return [...this.records]
    }

    /** Returns the most recent snapshot recorded for a turn number. */
    public getSnapshotForTurn(turnIndex: number): SnapshotRecord | undefined {
        for (let i = this.records.length - 1; i >= 0; i--) {
            if (this.records[i]!.turnIndex === turnIndex) return this.records[i]
        }
        return undefined
    }

    public getSnapshotById(id: string): SnapshotRecord | undefined {
        return this.records.find((r) => r.id === id)
    }

    /** The oldest snapshot of a session: the workspace before the session's first turn. */
    public getFirstSnapshotForSession(sessionId: string): SnapshotRecord | undefined {
        return this.records.find((r) => r.sessionId === sessionId)
    }

    /**
     * Files that differ between a snapshot and the workspace now, with their diffs.
     * The workspace is staged into a copy of the shadow index, so a turn snapshot that
     * runs at the same time does not see a locked index.
     */
    public async diffSinceSnapshot(commitHash: string): Promise<SnapshotFileChange[]> {
        await this.init()

        const tmpIndex = path.join(
            this.snapshotsDir,
            `index.diff-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
        )
        try {
            // Start from the shadow index so unchanged files keep their cached stat data
            await fs.copyFile(path.join(this.snapshotsDir, 'index'), tmpIndex)
        } catch {
            // Intentionally swallowed: without an index git stages every file from scratch
        }

        const env = { ...process.env, GIT_INDEX_FILE: tmpIndex }
        const git = async (args: string[]): Promise<string> => {
            const { stdout } = await execFileAsync(
                'git',
                ['--git-dir', this.snapshotsDir, '--work-tree', this.workspaceDir, ...args],
                {
                    cwd: this.workspaceDir,
                    env,
                    maxBuffer: 64 * 1024 * 1024,
                    timeout: SNAPSHOT_GIT_TIMEOUT_MS,
                }
            )
            return stdout
        }

        try {
            await this.stageAll(env)
            const diffArgs = ['diff', '--cached', '--no-renames', '--no-color']
            const [nameStatusOut, numstatOut, patchOut] = await Promise.all([
                git([...diffArgs, '--name-status', '-z', commitHash]),
                git([...diffArgs, '--numstat', '-z', commitHash]),
                git([...diffArgs, '--no-ext-diff', commitHash]),
            ])

            const counts = new Map<string, { additions: number; deletions: number }>()
            for (const entry of numstatOut.split('\0')) {
                // "adds\tdels\tpath"; a binary file has "-" for both counts
                const match = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(entry)
                if (!match) continue
                counts.set(match[3]!, {
                    additions: Number.parseInt(match[1]!, 10) || 0,
                    deletions: Number.parseInt(match[2]!, 10) || 0,
                })
            }

            // git lists files in the same order in every diff format, so the n-th
            // "diff --git" block belongs to the n-th name-status entry
            const patches = patchOut.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff'))

            const changes: SnapshotFileChange[] = []
            const tokens = nameStatusOut.split('\0')
            for (let i = 0; i + 1 < tokens.length; i += 2) {
                const code = tokens[i]
                const filePath = tokens[i + 1]
                if (!code || !filePath) continue
                const status = code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified'
                const count = counts.get(filePath)
                changes.push({
                    path: filePath,
                    status,
                    additions: count?.additions ?? 0,
                    deletions: count?.deletions ?? 0,
                    diff: (patches[changes.length] ?? '').trimEnd(),
                })
            }
            return changes
        } finally {
            await fs.rm(tmpIndex, { force: true }).catch(() => {
                // Intentionally swallowed: a leftover temp index is harmless
            })
        }
    }

    /** Rewinds the workspace to the most recent snapshot recorded for a turn number. */
    public async rollbackToTurn(targetTurn: number): Promise<RollbackResult> {
        await this.init()

        const targetRecord = this.getSnapshotForTurn(targetTurn)
        if (!targetRecord) {
            throw new Error(`Snapshot for turn ${targetTurn} not found.`)
        }
        return this.rollbackToRecord(targetRecord)
    }

    public async rollbackToSnapshot(id: string): Promise<RollbackResult> {
        await this.init()

        const targetRecord = this.getSnapshotById(id)
        if (!targetRecord) {
            throw new Error(`Snapshot ${id} not found.`)
        }
        return this.rollbackToRecord(targetRecord)
    }

    private async rollbackToRecord(targetRecord: SnapshotRecord): Promise<RollbackResult> {
        const commitHash = targetRecord.commitHash

        // Stage current workspace state into shadow git so diff is accurate
        await this.stageAll()

        // Diff target commit vs current working tree. --no-renames splits a rename into
        // a delete plus an add, so both sides get restored. -z keeps unusual paths unquoted.
        const { stdout: diffOut } = await execFileAsync(
            'git',
            [
                '--git-dir',
                this.snapshotsDir,
                '--work-tree',
                this.workspaceDir,
                'diff',
                '--no-renames',
                '--name-status',
                '-z',
                commitHash,
            ],
            { cwd: this.workspaceDir, maxBuffer: 64 * 1024 * 1024 }
        )

        const restoredFiles: string[] = []
        const deletedFiles: string[] = []
        const failedFiles: string[] = []

        const tokens = diffOut.split('\0')
        for (let i = 0; i + 1 < tokens.length; i += 2) {
            const status = tokens[i]
            const filePath = tokens[i + 1]
            if (!status || !filePath) continue

            const absPath = path.resolve(this.workspaceDir, filePath)

            if (status === 'A') {
                // File was added after target snapshot; delete it
                try {
                    await fs.rm(absPath, { recursive: true, force: true })
                    deletedFiles.push(filePath)
                } catch {
                    // Reported to the caller through failedFiles
                    failedFiles.push(filePath)
                }
            } else {
                // File was modified or deleted; restore it from target snapshot commit
                try {
                    await execFileAsync(
                        'git',
                        [
                            '--literal-pathspecs',
                            '--git-dir',
                            this.snapshotsDir,
                            '--work-tree',
                            this.workspaceDir,
                            'checkout',
                            commitHash,
                            '--',
                            filePath,
                        ],
                        { cwd: this.workspaceDir }
                    )
                    restoredFiles.push(filePath)
                } catch {
                    // Reported to the caller through failedFiles
                    failedFiles.push(filePath)
                }
            }
        }

        // The workspace is now back at the target's pre-turn state, so the target and every
        // later snapshot from the same session no longer describe a reachable turn.
        // The next prompt records a fresh snapshot for that turn.
        const targetIndex = this.records.indexOf(targetRecord)
        if (targetIndex !== -1) {
            this.records = this.records.filter(
                (r, idx) => idx < targetIndex || r.sessionId !== targetRecord.sessionId
            )
            await this.persistRecords()
        }

        return {
            success: failedFiles.length === 0,
            targetTurn: targetRecord.turnIndex,
            commitHash,
            restoredFiles,
            deletedFiles,
            failedFiles,
        }
    }

    public async rollbackLastTurn(): Promise<RollbackResult> {
        await this.init()

        if (this.records.length === 0) {
            throw new Error('No snapshots available to rollback.')
        }

        // Roll back to the latest recorded turn snapshot (pre-flight state of the latest turn)
        const target = this.records[this.records.length - 1]!
        return this.rollbackToRecord(target)
    }

    public async onBeforeFileMutation(filePath: string): Promise<void> {
        if (!this.tracking) return
        if (await this.getSkipReason()) return

        // Stage file if it exists
        try {
            const abs = path.resolve(this.workspaceDir, filePath)
            await fs.access(abs)
            await execFileAsync(
                'git',
                ['--git-dir', this.snapshotsDir, '--work-tree', this.workspaceDir, 'add', abs],
                { cwd: this.workspaceDir }
            )
        } catch {
            // Intentionally swallowed: file does not exist yet (newly created)
        }
    }

    private async persistRecords(): Promise<void> {
        try {
            await fs.writeFile(this.recordsFile, JSON.stringify(this.records, null, 2), 'utf8')
        } catch {
            // Intentionally swallowed: persistence failure
        }
    }
}

let activeSnapshotManager: SnapshotManager | null = null

export function getSnapshotManager(workspaceDir?: string): SnapshotManager {
    const resolved = path.resolve(workspaceDir || process.cwd())
    if (!activeSnapshotManager || activeSnapshotManager.workspaceDir !== resolved) {
        activeSnapshotManager = new SnapshotManager(resolved)
    }
    return activeSnapshotManager
}

export function setSnapshotManager(manager: SnapshotManager | null): void {
    activeSnapshotManager = manager
}
