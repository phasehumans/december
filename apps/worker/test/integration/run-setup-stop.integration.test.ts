import { createPrismaClient, prisma } from '@december/database'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    mock,
    spyOn,
} from 'bun:test'
import { Sandbox } from 'e2b'

import { E2BSandboxService, SandboxWaitStoppedError } from '../../src/e2b-sandbox.service'
import { watchRunStop } from '../../src/run-stop'

import type { InterruptListener } from '../../src/run-stop'

const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

// other files in this run replace prisma.session methods with mocks and do not all put them
// back. this suite needs the real database
const fresh = createPrismaClient()
const useRealSessions = () => {
    const delegate = (fresh as any).session
    for (const method of Object.getOwnPropertyNames(delegate)) {
        if (typeof delegate[method] === 'function') {
            ;(prisma as any).session[method] = delegate[method].bind(delegate)
        }
    }
}

const until = async (done: () => boolean) => {
    const deadline = Date.now() + 5000
    while (!done()) {
        if (Date.now() > deadline) throw new Error('it did not happen')
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
}

/** true when the promise is settled now */
const isSettled = async (promise: Promise<unknown>) => {
    const pending = Symbol('pending')
    const first = await Promise.race([
        promise.then(
            () => null,
            () => null
        ),
        new Promise((resolve) => setTimeout(() => resolve(pending), 20)),
    ])
    return first !== pending
}

// #670: a stop during the setup of a run does not wait for the setup
describe('a stop during the setup of a run', () => {
    const env = { key: process.env.E2B_API_KEY, node: process.env.NODE_ENV }
    const realFetch = globalThis.fetch
    let userId: string
    let sessionId: string
    let killed: string[]
    let commands: string[]
    /** the answer of the sandbox to a command; undefined: an empty success */
    let answer: (command: string, sandboxId: string) => Promise<unknown> | undefined
    let interrupt: InterruptListener

    const row = () => prisma.session.findUniqueOrThrow({ where: { id: sessionId } })
    const watchStop = () =>
        watchRunStop({
            sessionId,
            subscribe: (listener) => {
                interrupt = listener
                return () => {}
            },
        })
    const press = () => interrupt({ sessionId, reason: 'user' })

    beforeAll(async () => {
        useRealSessions()
        const user = await prisma.user.create({
            data: { name: 'setup stop', email: `setup-stop-${stamp}@example.com` },
        })
        userId = user.id
    })

    beforeEach(async () => {
        E2BSandboxService.resetMockClient()
        process.env.E2B_API_KEY = 'test-key'
        globalThis.fetch = (async () => new Response('{}', { status: 404 })) as any
        killed = []
        commands = []
        answer = () => undefined
        const session = await prisma.session.create({
            data: {
                userId,
                title: 'Setup',
                // not a host December signs in to: no token, no image, no saved setup
                repoUrl: 'https://git.example.com/acme/web.git',
                branch: 'main',
                vmStatus: 'PROVISIONING',
            },
        })
        sessionId = session.id
        // no sandbox is started: E2B's create is replaced
        let made = 0
        spyOn(Sandbox, 'create').mockImplementation((async () => {
            made += 1
            const sandboxId = `sb-setup-${sessionId}-${made}`
            const run = async (command: string) => {
                commands.push(command)
                return (await answer(command, sandboxId)) ?? { exitCode: 0, stdout: '', stderr: '' }
            }
            return {
                sandboxId,
                commands: { run },
                files: {
                    read: async () => {
                        throw new Error('no such file')
                    },
                    write: async () => ({}),
                },
                kill: async () => void killed.push(sandboxId),
            }
        }) as never)
    })

    afterEach(() => {
        mock.restore()
        E2BSandboxService.resetMockClient()
        globalThis.fetch = realFetch
        process.env.NODE_ENV = env.node
        if (env.key === undefined) delete process.env.E2B_API_KEY
        else process.env.E2B_API_KEY = env.key
    })

    afterAll(async () => {
        await prisma.user.delete({ where: { id: userId } })
        await fresh.$disconnect()
    })

    const acquire = (stop: ReturnType<typeof watchStop>) =>
        E2BSandboxService.acquireSessionSandbox({
            sessionId,
            userId,
            isStopped: () => Boolean(stop.stoppedBy()),
            stopSignal: stop.signal,
        })

    it('ends the clone at once, and the next run starts from a new computer', async () => {
        const stop = watchStop()
        let cloned = () => {}
        answer = (command) =>
            command.startsWith('git clone')
                ? new Promise((resolve) => (cloned = () => resolve({ exitCode: 0, stdout: '' })))
                : undefined
        const start = acquire(stop)
        start.catch(() => undefined)
        await until(() => commands.some((command) => command.startsWith('git clone')))

        press()

        await expect(start).rejects.toBeInstanceOf(SandboxWaitStoppedError)
        // the half-made workspace is gone with its computer, and nobody knows its id
        expect(killed).toEqual([`sb-setup-${sessionId}-1`])
        expect(await row()).toMatchObject({ vmId: null, sandboxStatus: null })
        expect(E2BSandboxService.getActiveSandbox(sessionId)).toBeFalsy()
        // the late end of the clone changes nothing
        const before = commands.length
        cloned()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(commands.slice(before).filter((command) => command.includes('checkout'))).toEqual([])

        // the next run clones into a computer of its own
        answer = () => undefined
        const next = await acquire(watchStop())
        expect(next.sandboxId).toBe(`sb-setup-${sessionId}-2`)
        expect(killed).toHaveLength(1)
        expect(await row()).toMatchObject({ vmId: next.sandboxId, sandboxStatus: 'RUNNING' })
    })

    it('says stopped during the checkpoint, and closes the run after it', async () => {
        const { sandboxId } = await acquire(watchStop())
        const stop = watchStop()
        let checkpointed = () => {}
        answer = (command) =>
            command.includes('echo CHECKPOINT')
                ? new Promise(
                      (resolve) =>
                          (checkpointed = () => resolve({ exitCode: 0, stdout: 'CHECKPOINT' }))
                  )
                : undefined
        let modelCalls = 0
        // the real path of a run: the canned answer is only for tests
        process.env.NODE_ENV = 'development'
        const stream: AsyncGenerator<{ data: string }> = await E2BSandboxService.runAgentSession({
            sessionId,
            userId,
            sandboxId,
            prompt: 'add a health route',
            userMessageSequence: 1,
            model: 'claude-sonnet-5',
            llm: {
                id: 'anthropic',
                name: 'fake',
                stream: async function* () {
                    modelCalls += 1
                    yield { type: 'text', text: 'hi' }
                },
            } as any,
            stop,
        } as any)
        const types: string[] = []
        const read = (async () => {
            for await (const event of stream) types.push(JSON.parse(event.data).type)
        })()
        await until(() => commands.some((command) => command.includes('echo CHECKPOINT')))
        expect(types).toEqual([])

        press()

        // the normal end of a stopped run, with no wait for the checkpoint
        await until(() => types.includes('AgentEnd'))
        expect(types).toEqual(['AgentInterrupt', 'AgentEnd'])
        expect(modelCalls).toBe(0)
        // the run is not over: its checkpoint still works in the sandbox, so no other run may
        expect(await isSettled(read)).toBe(false)

        checkpointed()
        await read
        expect(types).toEqual(['AgentInterrupt', 'AgentEnd'])
    })
})
