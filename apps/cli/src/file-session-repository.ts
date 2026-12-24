import fs from 'node:fs/promises'
import path from 'node:path'

import { SessionMeta, SessionRepository } from '@december/agent'
import { AgentMessage } from '@december/shared'

import { getConfigDir, getLegacyConfigDir } from './config'

export interface SessionInfo {
    id: string
    updatedAt: Date
    messageCount: number
    preview: string // first user message or empty
    title?: string
    titleSource?: SessionMeta['titleSource']
}

/**
 * True when a message differs from the copy saved last time. Messages are only changed
 * at the top level (isUI, content, parentId), so fields are compared by identity first.
 * Nested values (toolCalls, usage) are serialized only when their reference differs,
 * for example after a session file was read back from disk. This keeps a save from
 * serializing the whole session every time.
 */
function hasMessageChanged(saved: AgentMessage, current: AgentMessage): boolean {
    const savedFields = saved as unknown as Record<string, unknown>
    const currentFields = current as unknown as Record<string, unknown>
    const keys = Object.keys(currentFields)
    if (keys.length !== Object.keys(savedFields).length) return true
    for (const key of keys) {
        const before = savedFields[key]
        const after = currentFields[key]
        if (Object.is(before, after)) continue
        if (
            before !== null &&
            after !== null &&
            typeof before === 'object' &&
            typeof after === 'object' &&
            JSON.stringify(before) === JSON.stringify(after)
        ) {
            continue
        }
        return true
    }
    return false
}

export class FileSessionRepository implements SessionRepository {
    private sessionDir: string
    private legacySessionDir?: string
    private sessionCache: Record<string, Record<string, AgentMessage>> = {}

    constructor(sessionDir?: string) {
        if (sessionDir) {
            this.sessionDir = sessionDir
        } else {
            this.sessionDir = path.join(getConfigDir(), 'sessions')
            const legacyDir = path.join(getLegacyConfigDir(), 'sessions')
            if (legacyDir !== this.sessionDir) {
                this.legacySessionDir = legacyDir
            }
        }
    }

    async saveContext(sessionId: string, messages: AgentMessage[]): Promise<void> {
        await fs.mkdir(this.sessionDir, { recursive: true })
        const historyPath = path.join(this.sessionDir, `${sessionId}.jsonl`)

        let existing = this.sessionCache[sessionId]
        if (!existing) {
            existing = {}
            this.sessionCache[sessionId] = existing
            try {
                const data = await fs.readFile(historyPath, 'utf-8')
                const lines = data.split('\n').filter((l) => l.trim().length > 0)
                for (const l of lines) {
                    try {
                        const msg = JSON.parse(l) as AgentMessage
                        if (msg.id) existing[msg.id] = msg
                    } catch {
                        // Ignore corrupted JSON line in session history
                    }
                }
            } catch {
                // Ignore missing session history file
            }
        }

        let appendContent = ''
        for (const msg of messages) {
            if (msg.id) {
                const cached = existing[msg.id]
                if (!cached || hasMessageChanged(cached, msg)) {
                    existing[msg.id] = { ...msg }
                    appendContent += JSON.stringify(msg) + '\n'
                }
            }
        }

        if (appendContent) {
            await fs.appendFile(historyPath, appendContent, 'utf-8')
        }
    }

    async loadContext(sessionId: string): Promise<AgentMessage[]> {
        let historyPath = path.join(this.sessionDir, `${sessionId}.jsonl`)
        try {
            let data: string
            try {
                data = await fs.readFile(historyPath, 'utf-8')
            } catch (err) {
                if (this.legacySessionDir) {
                    const legacyPath = path.join(this.legacySessionDir, `${sessionId}.jsonl`)
                    data = await fs.readFile(legacyPath, 'utf-8')
                    historyPath = legacyPath
                } else {
                    throw err
                }
            }
            const lines = data.split('\n').filter((l) => l.trim().length > 0)

            const msgMap = new Map<string, AgentMessage>()
            for (const l of lines) {
                try {
                    const msg = JSON.parse(l) as AgentMessage
                    if (msg.id) msgMap.set(msg.id, msg)
                } catch {
                    // ignore corrupted lines
                }
            }

            const msgs = Array.from(msgMap.values())
            if (msgs.length === 0) return []

            let latestMsg = msgs[0]
            for (const msg of msgs) {
                if ((msg.timestamp || 0) >= (latestMsg.timestamp || 0)) {
                    latestMsg = msg
                }
            }

            const branch: AgentMessage[] = []
            let current: AgentMessage | undefined = latestMsg
            let reachedRoot = false
            while (current) {
                branch.unshift(current)
                if (!current.parentId) {
                    reachedRoot = true
                    break
                }
                current = msgMap.get(current.parentId)
            }

            // Fallback to chronological order if parentId tree walk returned an incomplete set of messages
            // (e.g. Broken parentId link where oldest node in branch still expects an unpersisted parent,
            // or flat history where messages have no parentId links).
            const hasParentIds = msgs.some((m) => Boolean(m.parentId))
            const finalBranch =
                (!reachedRoot || (!hasParentIds && msgs.length > 1)) && branch.length < msgs.length
                    ? [...msgs].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
                    : branch

            // compaction: clean up token-deltas from previous streaming sessions
            if (msgs.length < lines.length) {
                const compacted = msgs.map((m) => JSON.stringify(m)).join('\n')
                await fs.writeFile(historyPath, compacted, 'utf-8').catch(() => {})
            }

            // warm up cache
            const cacheObj: Record<string, AgentMessage> = {}
            for (const msg of msgs) {
                cacheObj[msg.id] = { ...msg }
            }
            this.sessionCache[sessionId] = cacheObj

            return finalBranch
        } catch (e) {
            return []
        }
    }

    async listSessions(): Promise<SessionInfo[]> {
        try {
            await fs.mkdir(this.sessionDir, { recursive: true })
            const sessions: SessionInfo[] = []
            const seenIds = new Set<string>()

            const processDirectory = async (dirPath: string) => {
                try {
                    const dirFiles = await fs.readdir(dirPath)
                    for (const file of dirFiles) {
                        if (!file.endsWith('.jsonl')) continue
                        const id = file.replace('.jsonl', '')
                        if (seenIds.has(id)) continue
                        seenIds.add(id)

                        const filePath = path.join(dirPath, file)
                        try {
                            const stat = await fs.stat(filePath)
                            const data = await fs.readFile(filePath, 'utf-8')
                            const lines = data.split('\n').filter((l) => l.trim().length > 0)

                            // find first user message for preview
                            let preview = ''
                            for (const line of lines) {
                                try {
                                    const msg = JSON.parse(line)
                                    if (msg.role === 'user') {
                                        preview = msg.content?.substring(0, 80) || ''
                                        break
                                    }
                                } catch {
                                    // Ignore non-JSON line during preview generation
                                }
                            }

                            const meta = await this.readMetaFile(
                                path.join(dirPath, `${id}.meta.json`)
                            )

                            sessions.push({
                                id,
                                updatedAt: stat.mtime,
                                messageCount: lines.length,
                                preview,
                                title: meta?.title,
                                titleSource: meta?.titleSource,
                            })
                        } catch {
                            // Ignore unreadable session file
                        }
                    }
                } catch {
                    // Intentionally swallowed: directory inaccessible
                }
            }

            await processDirectory(this.sessionDir)
            if (this.legacySessionDir) {
                await processDirectory(this.legacySessionDir)
            }

            // sort by most recently updated first
            sessions.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
            return sessions
        } catch {
            return []
        }
    }

    async deleteSession(sessionId: string): Promise<void> {
        const dirs = [this.sessionDir, ...(this.legacySessionDir ? [this.legacySessionDir] : [])]
        for (const dir of dirs) {
            for (const file of [
                `${sessionId}.jsonl`,
                `${sessionId}.meta.json`,
                `${sessionId}.place.json`,
                `${sessionId}.changes.json`,
            ]) {
                try {
                    await fs.unlink(path.join(dir, file))
                } catch {
                    // Intentionally swallowed: file already absent
                }
            }
        }
    }

    async hasSession(sessionId: string): Promise<boolean> {
        const sanitized = sessionId.replace(/[\\/:\*\?"<>\|]/g, '-').replace(/\.+/g, '-')
        const historyPath = path.join(this.sessionDir, `${sanitized}.jsonl`)
        try {
            await fs.access(historyPath)
            return true
        } catch {
            if (this.legacySessionDir) {
                try {
                    await fs.access(path.join(this.legacySessionDir, `${sanitized}.jsonl`))
                    return true
                } catch {
                    return false
                }
            }
            return false
        }
    }

    async getSessionMeta(sessionId: string): Promise<SessionMeta | null> {
        const meta = await this.readMetaFile(path.join(this.sessionDir, `${sessionId}.meta.json`))
        if (meta || !this.legacySessionDir) return meta
        return this.readMetaFile(path.join(this.legacySessionDir, `${sessionId}.meta.json`))
    }

    async setSessionMeta(sessionId: string, meta: SessionMeta): Promise<void> {
        await fs.mkdir(this.sessionDir, { recursive: true })
        const metaPath = path.join(this.sessionDir, `${sessionId}.meta.json`)
        // write then rename, so a crash or a second december window never leaves half a file
        const tmpPath = `${metaPath}.${process.pid}.tmp`
        await fs.writeFile(tmpPath, JSON.stringify(meta), 'utf-8')
        await fs.rename(tmpPath, metaPath)
    }

    private async readMetaFile(metaPath: string): Promise<SessionMeta | null> {
        try {
            const parsed = JSON.parse(await fs.readFile(metaPath, 'utf-8'))
            if (!parsed || typeof parsed !== 'object') return null
            const title = typeof parsed.title === 'string' ? parsed.title : undefined
            const source = parsed.titleSource
            return {
                title,
                titleSource:
                    source === 'manual' || source === 'auto' || source === 'prompt'
                        ? source
                        : undefined,
            }
        } catch {
            // Intentionally swallowed: no meta file means the session has no title yet
            return null
        }
    }
}
