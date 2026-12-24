import { execFile } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import { describeActivity } from '@december/tui'

import { agentsRunDir, changesFilePath, placeFilePath, socketPath, statusFilePath } from './paths'
import {
    findPullRequestLink,
    lastTurnFailed,
    sumChanges,
    sumWorkedMs,
    trimForTransfer,
} from './session-facts'

import type { AgentsRequest, AgentsResponse, LiveSessionHost, LiveStatus } from './types'

const TICK_MS = 1_000
const GIT_REFRESH_MS = 20_000
/** a request line longer than this is not ours */
const MAX_REQUEST_BYTES = 256 * 1024

interface Place {
    repo?: string
    branch?: string
}

function readGitPlace(cwd: string): Promise<Place> {
    return new Promise((resolve) => {
        execFile(
            'git',
            ['rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'],
            { cwd, timeout: 2_000, windowsHide: true },
            (error, stdout) => {
                if (error) {
                    resolve({ repo: path.basename(cwd) })
                    return
                }
                const [top, branch] = String(stdout).trim().split('\n')
                resolve({
                    repo: top ? path.basename(top.trim()) : path.basename(cwd),
                    branch: branch && branch.trim() !== 'HEAD' ? branch.trim() : undefined,
                })
            }
        )
    })
}

function writeAtomic(file: string, data: string): void {
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, data, { mode: 0o600 })
    fs.renameSync(tmp, file)
}

/** a bigger diff is saved as the file list only */
const MAX_SAVED_CHANGES_BYTES = 1024 * 1024

/** saves the session's changes, so /agents can show them after this terminal closes */
export async function saveSessionChanges(host: LiveSessionHost): Promise<void> {
    const sessionId = host.sessionId()
    try {
        const changes = await host.changes()
        // the user may have gone to another session while the diff was read
        if (!changes || host.sessionId() !== sessionId) return
        let json = JSON.stringify(changes)
        if (Buffer.byteLength(json) > MAX_SAVED_CHANGES_BYTES) {
            json = JSON.stringify(changes.map(({ diff: _diff, ...file }) => file))
        }
        writeAtomic(changesFilePath(sessionId), json)
    } catch {
        // Intentionally swallowed: the peek of the closed session says nothing was saved
    }
}

/** answers one request from /agents in another terminal */
export async function handleAgentsRequest(
    host: LiveSessionHost,
    request: AgentsRequest
): Promise<AgentsResponse> {
    switch (request.op) {
        case 'chat': {
            const limit = Math.max(1, Math.min(200, request.limit ?? 60))
            return { ok: true, messages: trimForTransfer(host.messages(), limit) }
        }
        case 'answer': {
            const error = host.answer(request.key, request.answer)
            return error ? { ok: false, error } : { ok: true }
        }
        case 'interrupt': {
            const error = host.interrupt()
            return error ? { ok: false, error } : { ok: true }
        }
        case 'reply': {
            const error = host.reply(String(request.text ?? ''))
            return error ? { ok: false, error } : { ok: true }
        }
        case 'changes': {
            return { ok: true, changes: (await host.changes()) ?? [] }
        }
        default:
            return { ok: false, error: 'Unknown request.' }
    }
}

/**
 * B1: publishes this terminal's session for /agents. Writes the status file once a second
 * when something changed, and answers requests on a local socket. Returns a stop function;
 * the files are also removed when the process exits.
 */
export function startLiveStatus(options: {
    host: LiveSessionHost
    cwd: string
    dir?: string
    now?: () => number
}): () => void {
    const { host, cwd } = options
    const dir = options.dir ?? agentsRunDir()
    const now = options.now ?? Date.now
    const pid = process.pid
    const file = statusFilePath(pid, dir)
    const sock = socketPath(pid, dir)

    try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch {
        // Intentionally swallowed: without the folder /agents in other terminals just misses this one
        return () => {}
    }

    let place: Place = { repo: path.basename(cwd) }
    let lastGitAt = 0
    let lastJson = ''
    let state: LiveStatus['state'] | null = null
    let since = now()
    let wasWorking = false
    let turnEndedAt: number | undefined
    let factsKey = ''
    let facts: { added: number; removed: number; pr?: number; prUrl?: string; workedMs: number } = {
        added: 0,
        removed: 0,
        workedMs: 0,
    }
    let placeWrittenFor = ''
    let stopped = false

    const refreshGit = () => {
        lastGitAt = now()
        void readGitPlace(cwd).then((next) => {
            place = next
        })
    }

    const tick = () => {
        if (stopped) return
        if (now() - lastGitAt > GIT_REFRESH_MS) refreshGit()

        const messages = host.messages()
        const waiting = host.pendingPrompt()
        const streaming = host.isStreaming()
        if (wasWorking && !streaming && !waiting) {
            turnEndedAt = now()
            void saveSessionChanges(host)
        }
        wasWorking = streaming || Boolean(waiting)

        const nextState: LiveStatus['state'] = waiting
            ? 'waiting'
            : streaming
              ? 'working'
              : lastTurnFailed(messages)
                ? 'failed'
                : turnEndedAt
                  ? 'done'
                  : 'idle'
        if (nextState !== state) {
            state = nextState
            since = now()
        }

        // the outcome only changes when messages are added: count it then
        const key = `${messages.length}`
        if (key !== factsKey) {
            factsKey = key
            const link = findPullRequestLink(messages)
            facts = {
                ...sumChanges(messages),
                pr: link?.number,
                prUrl: link?.url,
                workedMs: sumWorkedMs(messages),
            }
        }

        const sessionId = host.sessionId()
        const usage = host.usage()
        const status: LiveStatus = {
            version: 1,
            pid,
            socket: sock,
            sessionId,
            title: host.title(),
            cwd,
            repo: place.repo,
            branch: place.branch,
            state: nextState,
            activity: streaming && !waiting ? describeActivity(messages, true) : undefined,
            waiting: waiting ?? undefined,
            added: facts.added || undefined,
            removed: facts.removed || undefined,
            pr: facts.pr,
            prUrl: facts.prUrl,
            model: host.model(),
            workedMs: facts.workedMs || undefined,
            tokens: usage?.tokens || undefined,
            costCents: usage?.costCents,
            hasMessages: messages.length > 0,
            since,
            turnEndedAt,
        }
        const json = JSON.stringify(status)
        if (json !== lastJson) {
            lastJson = json
            try {
                writeAtomic(file, json)
            } catch {
                // Intentionally swallowed: the next tick tries again
            }
        }

        // Recent rows keep the repo and branch after this terminal closes
        const placeKey = `${sessionId}|${place.repo}|${place.branch}`
        if (status.hasMessages && placeKey !== placeWrittenFor) {
            placeWrittenFor = placeKey
            try {
                writeAtomic(
                    placeFilePath(sessionId),
                    JSON.stringify({ cwd, repo: place.repo, branch: place.branch })
                )
            } catch {
                // Intentionally swallowed: Recent rows show no repo for this session then
            }
        }
    }

    const server = net.createServer((conn) => {
        let buffered = ''
        conn.setEncoding('utf8')
        conn.on('data', (chunk: string) => {
            buffered += chunk
            if (buffered.length > MAX_REQUEST_BYTES) {
                conn.destroy()
                return
            }
            const end = buffered.indexOf('\n')
            if (end < 0) return
            const line = buffered.slice(0, end)
            buffered = ''
            void (async () => {
                let response: AgentsResponse
                try {
                    response = await handleAgentsRequest(host, JSON.parse(line))
                } catch (err: any) {
                    response = { ok: false, error: err?.message || 'Bad request.' }
                }
                // the tick after an action shows its effect at once
                tick()
                conn.end(`${JSON.stringify(response)}\n`)
            })()
        })
        conn.on('error', () => {
            // Intentionally swallowed: the other terminal went away mid-request
        })
    })
    // Server event typings conflict between bun-types and @types/node here
    const serverEvents = server as unknown as NodeJS.EventEmitter
    serverEvents.on('error', () => {
        // Intentionally swallowed: without the socket the row still shows, answers fail there
    })
    if (process.platform !== 'win32') {
        try {
            fs.unlinkSync(sock)
        } catch {
            // Intentionally swallowed: no socket left from an earlier process with this pid
        }
    }
    server.listen(sock)
    server.unref()

    refreshGit()
    tick()
    const timer = setInterval(tick, TICK_MS)
    timer.unref?.()

    const cleanup = () => {
        if (stopped) return
        stopped = true
        clearInterval(timer)
        server.close()
        for (const target of [file, process.platform === 'win32' ? null : sock]) {
            if (!target) continue
            try {
                fs.unlinkSync(target)
            } catch {
                // Intentionally swallowed: already gone
            }
        }
    }
    process.once('exit', cleanup)
    return () => {
        process.off('exit', cleanup)
        cleanup()
    }
}
