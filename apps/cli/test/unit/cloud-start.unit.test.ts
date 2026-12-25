import { COMMANDS } from '@december/tui'
import { describe, expect, it } from 'bun:test'

import { cloudRow } from '../../src/agents/agents-source'
import { keepCloudSession, type CloudSessionItem } from '../../src/agents/cloud-sessions'
import {
    CLOUD_USAGE,
    createCloudApi,
    pickCloudRun,
    readCloudPlace,
    runCloudCommand,
    type CloudApi,
    type CloudSocket,
    type GitRunner,
} from '../../src/agents/cloud-start'

/** a clean, pushed checkout of acme/shop on main; `over` changes single answers */
const fakeGit =
    (over: Record<string, string | undefined> = {}): GitRunner =>
    (args) => {
        const key = args.join(' ')
        if (key in over) return over[key]
        if (key === 'rev-parse --show-toplevel') return '/work/shop'
        if (key === 'remote') return 'origin'
        if (key === 'remote get-url origin') return 'git@github.com:acme/shop.git'
        if (key === 'symbolic-ref --short -q HEAD') return 'main'
        if (key === 'rev-parse --verify --quiet refs/remotes/origin/main') return 'abc123'
        if (key === 'rev-list --count origin/main..HEAD') return '0'
        if (key === 'status --porcelain') return ''
        return undefined
    }

const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify({ success: status < 400, data }), { status })

/** the GitHub App answers of the server: installed, and it sees acme/shop */
const appFetch = (over: { installed?: boolean; repos?: string[]; status?: number } = {}) =>
    (async (url: any) => {
        const target = String(url)
        if (over.status) return json(null, over.status)
        if (target.includes('/githubapp/status')) {
            return json({ installed: over.installed ?? true, accountLogin: 'acme' })
        }
        if (target.includes('/githubapp/repos')) {
            return json((over.repos ?? ['acme/shop']).map((fullName) => ({ fullName })))
        }
        return json(null, 404)
    }) as unknown as typeof fetch

function fakeApi(over: Partial<CloudApi> = {}) {
    const calls: { created: any[]; sent: any[]; keyReads: number } = {
        created: [],
        sent: [],
        keyReads: 0,
    }
    const api: CloudApi = {
        accountKeys: async () => {
            calls.keyReads += 1
            return []
        },
        createSession: async (body) => {
            calls.created.push(body)
            return 'session-1'
        },
        sendPrompt: async (payload) => {
            calls.sent.push(payload)
        },
        ...over,
    }
    return { api, calls }
}

const base = (over: Partial<Parameters<typeof runCloudCommand>[0]> = {}) => {
    const questions: string[] = []
    const { api, calls } = fakeApi()
    return {
        questions,
        calls,
        input: {
            task: 'fix the cart total',
            cwd: '/work/shop',
            token: 'token',
            authMethod: 'december',
            provider: 'december',
            model: 'claude-sonnet-5-5',
            git: fakeGit(),
            fetchImpl: appFetch(),
            api,
            confirm: async (question: string) => {
                questions.push(question)
                return true
            },
            ...over,
        },
    }
}

/** the command stopped before the question, and nothing was created */
async function expectRefusal(over: Partial<Parameters<typeof runCloudCommand>[0]>) {
    const { input, questions, calls } = base(over)
    const result = await runCloudCommand(input)
    expect(result.ok).toBe(false)
    expect(result.message).not.toContain('\n')
    expect(questions).toEqual([])
    expect(calls.created).toEqual([])
    expect(calls.sent).toEqual([])
    return result.message
}

describe('/cloud refuses before it asks', () => {
    it('with no task', async () => {
        expect(await expectRefusal({ task: '  ' })).toBe(CLOUD_USAGE)
    })

    it('with no December sign-in', async () => {
        expect(await expectRefusal({ token: undefined })).toBe(
            'Sign in with December first (/login).'
        )
    })

    it('outside a git repository', async () => {
        const git = fakeGit({ 'rev-parse --show-toplevel': undefined })
        expect(await expectRefusal({ git })).toBe('This folder is not a git repository.')
    })

    it('with no GitHub remote', async () => {
        const git = fakeGit({ 'remote get-url origin': 'git@gitlab.com:acme/shop.git' })
        expect(await expectRefusal({ git })).toBe('This folder has no GitHub remote.')
    })

    it('when the GitHub App is not installed', async () => {
        const message = await expectRefusal({ fetchImpl: appFetch({ installed: false }) })
        expect(message).toBe(
            'December cannot reach acme/shop. Install the GitHub App on it (/github).'
        )
    })

    it('when the GitHub App does not see the repository', async () => {
        const message = await expectRefusal({ fetchImpl: appFetch({ repos: ['acme/other'] }) })
        expect(message).toContain('December cannot reach acme/shop.')
    })

    it('when the sign-in is too old', async () => {
        const message = await expectRefusal({ fetchImpl: appFetch({ status: 401 }) })
        expect(message).toBe('Sign in again to use December cloud (/login).')
    })

    it('when the server cannot be asked', async () => {
        const message = await expectRefusal({ fetchImpl: appFetch({ status: 500 }) })
        expect(message).toContain('December cloud could not check acme/shop.')
    })

    it('on a detached HEAD', async () => {
        const git = fakeGit({ 'symbolic-ref --short -q HEAD': undefined })
        expect(await expectRefusal({ git })).toContain('detached HEAD')
    })

    it('on a branch that is not on the remote', async () => {
        const git = fakeGit({ 'rev-parse --verify --quiet refs/remotes/origin/main': undefined })
        expect(await expectRefusal({ git })).toBe('Branch main is not on GitHub. Push it first.')
    })

    it('with commits that are not pushed', async () => {
        const git = fakeGit({ 'rev-list --count origin/main..HEAD': '2' })
        expect(await expectRefusal({ git })).toBe(
            '2 commits are not pushed. Push first: the cloud session starts from GitHub.'
        )
    })

    it('with files that are not committed', async () => {
        const git = fakeGit({ 'status --porcelain': ' M src/cart.ts' })
        expect(await expectRefusal({ git })).toBe(
            '1 file is not committed. Commit and push first: the cloud session starts from GitHub.'
        )
    })
})

describe('readCloudPlace', () => {
    it('takes the first GitHub remote when origin is another host', () => {
        const git = fakeGit({
            remote: 'origin\nupstream',
            'remote get-url origin': 'https://gitlab.com/acme/shop.git',
            'remote get-url upstream': 'https://github.com/acme/shop.git',
            'rev-parse --verify --quiet refs/remotes/upstream/main': 'abc123',
            'rev-list --count upstream/main..HEAD': '0',
        })
        expect(readCloudPlace(git)).toEqual({ repo: 'acme/shop', branch: 'main' })
    })
})

describe('the model and the payer of a cloud session', () => {
    it('keeps the Claude model of a credits session', () => {
        const run = pickCloudRun({
            authMethod: 'december',
            provider: 'december',
            model: 'claude-sonnet-5-5',
            accountKeys: ['openai'],
        })
        expect(run).toMatchObject({
            billingSource: 'CREDITS',
            model: 'claude-sonnet-5-5',
            modelLabel: 'Claude Sonnet 5.5',
            paidBy: 'It uses December credits.',
        })
        expect(run.provider).toBeUndefined()
    })

    it('uses the key saved on the account for the same provider', () => {
        const run = pickCloudRun({
            authMethod: 'byok',
            provider: 'openai',
            model: 'gpt-5',
            accountKeys: ['openai'],
            modelLabel: () => 'GPT-5',
        })
        expect(run).toMatchObject({
            billingSource: 'OWN_KEY',
            provider: 'openai',
            model: 'gpt-5',
            modelLabel: 'GPT-5',
            paidBy: 'It uses your OpenAI key, not credits.',
        })
    })

    it('falls back to credits and the default Claude model with no key on the account', () => {
        const run = pickCloudRun({
            authMethod: 'byok',
            provider: 'openai',
            model: 'gpt-5',
            accountKeys: [],
        })
        expect(run).toMatchObject({ billingSource: 'CREDITS', model: 'claude-opus-5-5' })
    })
})

describe('/cloud asks, then starts', () => {
    it('names the repository, the branch and the model, and says that credits pay', async () => {
        const { input, questions, calls } = base()
        await runCloudCommand(input)
        expect(questions).toEqual([
            'Start a cloud session on acme/shop, branch main, with Claude Sonnet 5.5? It uses December credits.',
        ])
        // a credits session does not read the saved keys
        expect(calls.keyReads).toBe(0)
    })

    it('says that the key pays when the account has the key of the provider', async () => {
        const { api, calls } = fakeApi({ accountKeys: async () => ['openai'] })
        const { input, questions } = base({
            api,
            authMethod: 'byok',
            provider: 'openai',
            model: 'gpt-5',
        })
        const result = await runCloudCommand(input)
        expect(questions[0]).toBe(
            'Start a cloud session on acme/shop, branch main, with gpt-5? It uses your OpenAI key, not credits.'
        )
        expect(result.ok).toBe(true)
        expect(calls.created[0]).toMatchObject({
            billingSource: 'OWN_KEY',
            provider: 'openai',
            model: 'gpt-5',
        })
        expect(calls.sent[0]).toMatchObject({ billingSource: 'OWN_KEY', provider: 'openai' })
    })

    it('starts nothing after a no', async () => {
        const { input, calls } = base({ confirm: async () => false })
        const result = await runCloudCommand(input)
        expect(result).toEqual({
            ok: false,
            cancelled: true,
            message: 'No cloud session was started.',
        })
        expect(calls.created).toEqual([])
        expect(calls.sent).toEqual([])
    })

    it('creates the session and gives it the task after a yes', async () => {
        const { input, calls } = base()
        const result = await runCloudCommand(input)
        expect(calls.created).toEqual([
            {
                type: 'WEB',
                prompt: 'fix the cart total',
                repoUrl: 'https://github.com/acme/shop',
                branch: 'main',
                billingSource: 'CREDITS',
                model: 'claude-sonnet-5-5',
            },
        ])
        expect(calls.sent).toEqual([
            {
                sessionId: 'session-1',
                projectId: 'session-1',
                prompt: 'fix the cart total',
                billingSource: 'CREDITS',
                model: 'claude-sonnet-5-5',
            },
        ])
        expect(result).toEqual({
            ok: true,
            sessionId: 'session-1',
            message: 'Started a cloud session on acme/shop (main). See it in /agents.',
        })
    })

    it('gives the reason of the server when the session is refused', async () => {
        const { api, calls } = fakeApi({
            createSession: async () => {
                throw new Error('Insufficient balance.')
            },
        })
        const result = await runCloudCommand(base({ api }).input)
        expect(result).toEqual({ ok: false, message: 'Insufficient balance.' })
        expect(calls.sent).toEqual([])
    })

    it('says so when the session was made and the task did not start', async () => {
        const { api } = fakeApi({ sendPrompt: async () => 'Session not found' })
        const result = await runCloudCommand(base({ api }).input)
        expect(result.ok).toBe(false)
        expect(result.sessionId).toBe('session-1')
        expect(result.message).toBe(
            'The session is in /agents, but the task did not start: Session not found'
        )
    })
})

describe('the cloud api of /cloud', () => {
    const fakeSocket = (script: (emitTo: (event: string, arg?: unknown) => void) => void) => {
        const listeners = new Map<string, ((...args: any[]) => void)[]>()
        const emitted: { event: string; payload: unknown }[] = []
        let closed = false
        const socket: CloudSocket = {
            on(event, listener) {
                listeners.set(event, [...(listeners.get(event) ?? []), listener])
                return socket
            },
            emit(event, payload) {
                emitted.push({ event, payload })
                if (event === 'send_prompt') {
                    queueMicrotask(() =>
                        script((name, arg) => {
                            for (const l of listeners.get(name) ?? []) l(arg)
                        })
                    )
                }
                return socket
            },
            disconnect() {
                closed = true
                return socket
            },
        }
        const connect = () => {
            for (const l of listeners.get('connect') ?? []) l()
        }
        return { socket, emitted, connect, isClosed: () => closed }
    }

    it('posts the session with the sign-in and reads its id', async () => {
        const seen: { url: string; init: any }[] = []
        const api = createCloudApi({
            token: 'token',
            serverUrl: 'http://server.test',
            fetchImpl: (async (url: any, init: any) => {
                seen.push({ url: String(url), init })
                return json({ session: { id: 'new-id' } }, 201)
            }) as unknown as typeof fetch,
        })
        expect(await api.createSession({ prompt: 'x' })).toBe('new-id')
        expect(seen[0]!.url).toBe('http://server.test/api/v1/sessions')
        expect(seen[0]!.init.method).toBe('POST')
        expect(seen[0]!.init.headers.Authorization).toBe('Bearer token')
        expect(JSON.parse(seen[0]!.init.body)).toEqual({ prompt: 'x' })
    })

    it('reads the providers of the saved keys', async () => {
        const api = createCloudApi({
            token: 'token',
            serverUrl: 'http://server.test',
            fetchImpl: (async () =>
                json({ credentials: [{ provider: 'openai' }, { provider: 'groq' }] })) as any,
        })
        expect(await api.accountKeys()).toEqual(['openai', 'groq'])
    })

    it('sends the prompt on the socket and closes it', async () => {
        const fake = fakeSocket(() => {})
        const api = createCloudApi({
            token: 'token',
            serverUrl: 'http://server.test',
            openSocket: () => fake.socket,
            refusalWaitMs: 5,
        })
        const done = api.sendPrompt({ sessionId: 's', prompt: 'x' })
        fake.connect()
        expect(await done).toBeUndefined()
        expect(fake.emitted).toEqual([
            { event: 'send_prompt', payload: { sessionId: 's', prompt: 'x' } },
        ])
        expect(fake.isClosed()).toBe(true)
    })

    it('returns the refusal of the server', async () => {
        const fake = fakeSocket((emitTo) => emitTo('error', { message: 'Session not found' }))
        const api = createCloudApi({
            token: 'token',
            serverUrl: 'http://server.test',
            openSocket: () => fake.socket,
            refusalWaitMs: 50,
        })
        const done = api.sendPrompt({ sessionId: 's', prompt: 'x' })
        fake.connect()
        expect(await done).toBe('Session not found')
    })
})

describe('/cloud in the lists', () => {
    it('is in the command list with its argument', () => {
        const command = COMMANDS.find((c) => c.name === 'cloud')
        expect(command?.args).toBe('<task>')
        expect(command?.description.length).toBeLessThanOrEqual(45)
    })

    it('a new cloud session is a row of /agents before its computer starts', () => {
        const now = Date.now()
        const item: CloudSessionItem = {
            id: 'session-1',
            title: 'fix the cart total',
            updatedAt: new Date(now).toISOString(),
            needsAnswer: false,
            vmStatus: 'STOPPED',
            branch: 'main',
            githubRepoName: 'shop',
        }
        expect(keepCloudSession(item, now)).toBe(true)
        expect(cloudRow({ item }, undefined)).toMatchObject({
            id: 'cloud:session-1',
            place: 'cloud',
            repo: 'shop',
            branch: 'main',
        })
    })
})
