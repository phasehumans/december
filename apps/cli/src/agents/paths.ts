import os from 'node:os'
import path from 'node:path'

import { getConfigDir } from '../config'

/** live December processes write one status file each here (B1) */
export function agentsRunDir(): string {
    return path.join(getConfigDir(), 'run')
}

export function statusFilePath(pid: number, dir = agentsRunDir()): string {
    return path.join(dir, `${pid}.json`)
}

/**
 * The socket a December process answers on. A named pipe on Windows (no socket files
 * there), else a unix socket next to the status file, which only this user can open.
 */
export function socketPath(pid: number, dir = agentsRunDir()): string {
    if (process.platform === 'win32') {
        const user = (os.userInfo().username || 'user').replace(/[^\w-]/g, '')
        return `\\\\.\\pipe\\december-agents-${user}-${pid}`
    }
    return path.join(dir, `${pid}.sock`)
}

/** finished sessions the user already looked at in /agents (Done to Recent) */
export function agentsSeenFile(): string {
    return path.join(getConfigDir(), 'agents-seen.json')
}

/** repo and branch of a local session, kept after its terminal closes (Recent rows) */
export function placeFilePath(sessionId: string): string {
    return path.join(getConfigDir(), 'sessions', `${sessionId}.place.json`)
}

/** the changes of a local session after its last turn, for the peek of a closed session */
export function changesFilePath(sessionId: string): string {
    return path.join(getConfigDir(), 'sessions', `${sessionId}.changes.json`)
}
