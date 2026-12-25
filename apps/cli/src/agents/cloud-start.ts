import { spawnSync } from 'node:child_process'

import { BYOK_PROVIDERS } from '@december/providers'
import { DEFAULT_WALLET_MODEL, resolveWalletModel, walletModelLabel } from '@december/shared'
import { io } from 'socket.io-client'

import { getDecemberServerUrl } from '../utils/december-credits'
import { getGithubAppStatus, parseGithubRemote } from '../utils/github-app'

import { CLI_USER_AGENT } from './cloud-sessions'

/**
 * `/cloud <task>`: starts a cloud session on the GitHub repository and branch of this
 * folder. The cloud computer clones the branch from GitHub, so work that is not pushed
 * stops the command. Nothing is created before the user says yes.
 */

const REQUEST_TIMEOUT_MS = 8_000
const CONNECT_TIMEOUT_MS = 6_000
/** the server answers a refused prompt with an `error` event; a taken prompt has no answer */
const REFUSAL_WAIT_MS = 1_000

export const CLOUD_USAGE = 'Usage: /cloud <task>'
export const CLOUD_ONE_PROMPT_REFUSAL =
    '/cloud needs an answer before it starts. Use it in an interactive session.'

/** runs git in the folder; undefined when git fails */
export type GitRunner = (args: string[]) => string | undefined

const gitIn =
    (cwd: string): GitRunner =>
    (args) => {
        const res = spawnSync('git', args, {
            cwd,
            encoding: 'utf-8',
            timeout: 5000,
            stdio: ['ignore', 'pipe', 'ignore'],
        })
        return res.status === 0 ? res.stdout.trim() : undefined
    }

export type CloudPlace = { repo: string; branch: string } | { refusal: string }

/**
 * The repository and branch a cloud session can start on, or the reason it cannot. It reads
 * the local git data only: the server asks GitHub about the branch when the session is made.
 */
export function readCloudPlace(git: GitRunner): CloudPlace {
    if (!git(['rev-parse', '--show-toplevel'])) {
        return { refusal: 'This folder is not a git repository.' }
    }
    const remotes = (git(['remote']) || '').split('\n').filter(Boolean)
    const ordered = remotes.includes('origin')
        ? ['origin', ...remotes.filter((r) => r !== 'origin')]
        : remotes
    let remote: string | undefined
    let repo: string | undefined
    for (const name of ordered) {
        const url = git(['remote', 'get-url', name])
        repo = url ? parseGithubRemote(url) : undefined
        if (repo) {
            remote = name
            break
        }
    }
    if (!remote || !repo) return { refusal: 'This folder has no GitHub remote.' }

    const branch = git(['symbolic-ref', '--short', '-q', 'HEAD'])
    if (!branch) {
        return { refusal: 'No branch is checked out (detached HEAD). Check out a branch first.' }
    }
    if (
        git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`]) === undefined
    ) {
        return { refusal: `Branch ${branch} is not on GitHub. Push it first.` }
    }
    const ahead = Number(git(['rev-list', '--count', `${remote}/${branch}..HEAD`]) ?? '0')
    if (ahead > 0) {
        return {
            refusal: `${ahead} commit${ahead === 1 ? ' is' : 's are'} not pushed. Push first: the cloud session starts from GitHub.`,
        }
    }
    const changed = (git(['status', '--porcelain']) || '').split('\n').filter(Boolean).length
    if (changed > 0) {
        return {
            refusal: `${changed} file${changed === 1 ? ' is' : 's are'} not committed. Commit and push first: the cloud session starts from GitHub.`,
        }
    }
    return { repo, branch }
}

export interface CloudRun {
    billingSource: 'CREDITS' | 'OWN_KEY'
    model: string
    provider?: string
    /** the model as the question names it */
    modelLabel: string
    /** the sentence of the question about who pays */
    paidBy: string
}

/**
 * The model and the payer of the cloud session. A key of this computer never leaves it: the
 * cloud uses a key only when the December account has one saved for the same provider.
 * Without one, December credits pay, and credits run Claude models only.
 */
export function pickCloudRun(data: {
    authMethod?: string
    provider?: string
    model?: string
    /** the providers with a key saved on the December account */
    accountKeys: string[]
    modelLabel?: (model: string, provider?: string) => string
}): CloudRun {
    const { authMethod, provider, model, accountKeys, modelLabel } = data
    if (authMethod !== 'december' && provider && model && accountKeys.includes(provider)) {
        const name = BYOK_PROVIDERS.find((p) => p.id === provider)?.name || provider
        return {
            billingSource: 'OWN_KEY',
            provider,
            model,
            modelLabel: modelLabel?.(model, provider) || model,
            paidBy: `It uses your ${name} key, not credits.`,
        }
    }
    const walletModel = resolveWalletModel(model) ?? DEFAULT_WALLET_MODEL
    return {
        billingSource: 'CREDITS',
        model: walletModel,
        modelLabel: walletModelLabel(walletModel),
        paidBy: 'It uses December credits.',
    }
}

export const cloudQuestion = (place: { repo: string; branch: string }, run: CloudRun): string =>
    `Start a cloud session on ${place.repo}, branch ${place.branch}, with ${run.modelLabel}? ${run.paidBy}`

/** the part of a socket that the start uses */
export interface CloudSocket {
    connected?: boolean
    on(event: string, listener: (...args: any[]) => void): unknown
    emit(event: string, ...args: any[]): unknown
    disconnect(): unknown
}

export interface CloudApi {
    /** the providers with a key saved on the account */
    accountKeys(): Promise<string[]>
    /** `POST /sessions`: the id of the new session */
    createSession(body: Record<string, unknown>): Promise<string>
    /** gives the first prompt to the session; an error sentence when the run did not start */
    sendPrompt(payload: Record<string, unknown>): Promise<string | void>
}

export interface CloudApiOptions {
    token: string
    serverUrl?: string
    fetchImpl?: typeof fetch
    openSocket?: (serverUrl: string, token: string) => CloudSocket
    refusalWaitMs?: number
}

const defaultSocket = (serverUrl: string, token: string): CloudSocket =>
    io(serverUrl, {
        path: '/socket.io/',
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { 'User-Agent': CLI_USER_AGENT },
    })

export function createCloudApi(options: CloudApiOptions): CloudApi {
    const serverUrl = options.serverUrl ?? getDecemberServerUrl()
    const fetchImpl = options.fetchImpl ?? fetch
    const request = async (pathname: string, init?: RequestInit): Promise<any> => {
        const res = await fetchImpl(`${serverUrl}/api/v1${pathname}`, {
            ...init,
            headers: {
                Authorization: `Bearer ${options.token}`,
                'User-Agent': CLI_USER_AGENT,
                ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (res.status === 401) throw new Error('Sign in again to use December cloud (/login).')
        const body: any = await res.json().catch(() => null)
        if (!res.ok || body?.success === false) {
            throw new Error(body?.message || `December cloud answered ${res.status}.`)
        }
        return body?.data
    }

    return {
        async accountKeys() {
            const data = await request('/byok')
            const rows: { provider?: unknown }[] = Array.isArray(data?.credentials)
                ? data.credentials
                : []
            return rows.map((row) => String(row.provider ?? '')).filter(Boolean)
        },

        async createSession(body) {
            const data = await request('/sessions', { method: 'POST', body: JSON.stringify(body) })
            const id = data?.session?.id
            if (typeof id !== 'string' || !id) throw new Error('December cloud made no session.')
            return id
        },

        sendPrompt(payload) {
            const socket = (options.openSocket ?? defaultSocket)(serverUrl, options.token)
            return new Promise<string | void>((resolve) => {
                let settled = false
                const finish = (error?: string) => {
                    if (settled) return
                    settled = true
                    clearTimeout(connectTimer)
                    socket.disconnect()
                    resolve(error)
                }
                const connectTimer = setTimeout(
                    () => finish('December cloud is not reachable right now.'),
                    CONNECT_TIMEOUT_MS
                )
                socket.on('connect_error', () =>
                    finish('December cloud is not reachable right now.')
                )
                socket.on('error', (event: any) =>
                    finish(String(event?.message || 'December cloud refused the task.'))
                )
                const send = () => {
                    clearTimeout(connectTimer)
                    socket.emit('send_prompt', payload)
                    // the run goes on after the socket closes; wait only for a refusal
                    setTimeout(() => finish(), options.refusalWaitMs ?? REFUSAL_WAIT_MS)
                }
                if (socket.connected) send()
                else socket.on('connect', send)
            })
        },
    }
}

export interface CloudCommandInput {
    task: string
    cwd: string
    /** the December sign-in of this computer */
    token?: string
    /** how the terminal session pays now: december, byok, subscription or env */
    authMethod?: string
    provider?: string
    model?: string
    modelLabel?: (model: string, provider?: string) => string
    /** the y/n question to the user */
    confirm: (question: string) => Promise<boolean>
    git?: GitRunner
    api?: CloudApi
    fetchImpl?: typeof fetch
}

export interface CloudCommandResult {
    ok: boolean
    /** the user answered no */
    cancelled?: boolean
    /** one line for the user */
    message: string
    sessionId?: string
}

const refuse = (message: string): CloudCommandResult => ({ ok: false, message })

export async function runCloudCommand(input: CloudCommandInput): Promise<CloudCommandResult> {
    const task = input.task.trim()
    if (!task) return refuse(CLOUD_USAGE)
    if (!input.token) return refuse('Sign in with December first (/login).')

    const place = readCloudPlace(input.git ?? gitIn(input.cwd))
    if ('refusal' in place) return refuse(place.refusal)

    const app = await getGithubAppStatus({
        inGitRepo: true,
        repo: place.repo,
        token: input.token,
        fetchImpl: input.fetchImpl,
    })
    if (app.state === 'signed_out') return refuse('Sign in again to use December cloud (/login).')
    if (app.state === 'not_installed' || app.state === 'not_on_repo') {
        return refuse(
            `December cannot reach ${place.repo}. Install the GitHub App on it (/github).`
        )
    }
    if (app.state !== 'installed') {
        return refuse(`December cloud could not check ${place.repo}. ${app.error ?? ''}`.trim())
    }

    const api = input.api ?? createCloudApi({ token: input.token, fetchImpl: input.fetchImpl })
    let accountKeys: string[] = []
    if (input.authMethod !== 'december') {
        // a failed read means no key is used: the question then names credits
        accountKeys = await api.accountKeys().catch(() => [])
    }
    const run = pickCloudRun({
        authMethod: input.authMethod,
        provider: input.provider,
        model: input.model,
        accountKeys,
        modelLabel: input.modelLabel,
    })

    if (!(await input.confirm(cloudQuestion(place, run)))) {
        return { ok: false, cancelled: true, message: 'No cloud session was started.' }
    }

    const billing = {
        billingSource: run.billingSource,
        model: run.model,
        ...(run.provider ? { provider: run.provider } : {}),
    }
    let sessionId: string
    try {
        sessionId = await api.createSession({
            type: 'WEB',
            prompt: task,
            repoUrl: `https://github.com/${place.repo}`,
            branch: place.branch,
            ...billing,
        })
    } catch (err: any) {
        return refuse(err?.message || 'The cloud session did not start.')
    }

    const error = await api.sendPrompt({
        sessionId,
        projectId: sessionId,
        prompt: task,
        ...billing,
    })
    if (error) {
        return {
            ok: false,
            sessionId,
            message: `The session is in /agents, but the task did not start: ${error}`,
        }
    }
    return {
        ok: true,
        sessionId,
        message: `Started a cloud session on ${place.repo} (${place.branch}). See it in /agents.`,
    }
}
