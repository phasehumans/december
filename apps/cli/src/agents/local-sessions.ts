import fs from 'node:fs'
import net from 'node:net'

import { agentsRunDir, changesFilePath, placeFilePath, socketPath, statusFilePath } from './paths'

import type { AgentsRequest, AgentsResponse, LiveStatus } from './types'
import type { AgentFileChange } from '@december/tui'

/** true when a process with this pid runs (EPERM: it runs as someone else) */
export function isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try {
        process.kill(pid, 0)
        return true
    } catch (err: any) {
        return err?.code === 'EPERM'
    }
}

function isLiveStatus(value: any): value is LiveStatus {
    return (
        value &&
        value.version === 1 &&
        typeof value.pid === 'number' &&
        typeof value.sessionId === 'string' &&
        typeof value.socket === 'string' &&
        typeof value.state === 'string'
    )
}

/**
 * The status files of live December processes. Files of processes that are gone (a crash
 * or a kill) are removed on the way.
 */
export function readLiveStatuses(dir = agentsRunDir()): LiveStatus[] {
    let names: string[]
    try {
        names = fs.readdirSync(dir)
    } catch {
        // Intentionally swallowed: no run folder yet means no live sessions
        return []
    }
    const out: LiveStatus[] = []
    for (const name of names) {
        if (!/^\d+\.json$/.test(name)) continue
        const pid = Number(name.slice(0, -5))
        if (!isProcessAlive(pid)) {
            const files = [statusFilePath(pid, dir)]
            if (process.platform !== 'win32') files.push(socketPath(pid, dir))
            for (const stale of files) {
                try {
                    fs.unlinkSync(stale)
                } catch {
                    // Intentionally swallowed: another terminal removed it first
                }
            }
            continue
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(statusFilePath(pid, dir), 'utf8'))
            if (isLiveStatus(parsed) && parsed.pid === pid) out.push(parsed)
        } catch {
            // Intentionally swallowed: a file mid-write is read again on the next poll
        }
    }
    return out
}

/** one request to a live December process over its socket */
export function requestLiveSession(
    socket: string,
    request: AgentsRequest,
    timeoutMs = 3_000
): Promise<AgentsResponse> {
    return new Promise((resolve) => {
        let settled = false
        let buffered = ''
        const done = (response: AgentsResponse) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            conn.destroy()
            resolve(response)
        }
        const conn = net.connect(socket)
        const timer = setTimeout(
            () => done({ ok: false, error: 'That terminal did not answer.' }),
            timeoutMs
        )
        conn.setEncoding('utf8')
        conn.on('connect', () => conn.write(`${JSON.stringify(request)}\n`))
        conn.on('data', (chunk: string) => {
            buffered += chunk
            const end = buffered.indexOf('\n')
            if (end < 0) return
            try {
                done(JSON.parse(buffered.slice(0, end)))
            } catch {
                // Intentionally swallowed: reported as a failed request
                done({ ok: false, error: 'That terminal sent a bad answer.' })
            }
        })
        conn.on('error', () => done({ ok: false, error: 'That terminal is not reachable.' }))
        conn.on('close', () => done({ ok: false, error: 'That terminal closed the connection.' }))
    })
}

/** the repo and branch a closed session last had (written by its terminal) */
export function readPlace(sessionId: string): { repo?: string; branch?: string } {
    try {
        const parsed = JSON.parse(fs.readFileSync(placeFilePath(sessionId), 'utf8'))
        return {
            repo: typeof parsed.repo === 'string' ? parsed.repo : undefined,
            branch: typeof parsed.branch === 'string' ? parsed.branch : undefined,
        }
    } catch {
        // Intentionally swallowed: sessions from before /agents have no place file
        return {}
    }
}

/** the changes a closed session last had, or null when its terminal saved none */
export function readSavedChanges(sessionId: string): AgentFileChange[] | null {
    try {
        const parsed = JSON.parse(fs.readFileSync(changesFilePath(sessionId), 'utf8'))
        return Array.isArray(parsed) ? parsed : null
    } catch {
        // Intentionally swallowed: an older session has no saved changes
        return null
    }
}
