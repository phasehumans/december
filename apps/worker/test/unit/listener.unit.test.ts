import { prisma } from '@december/database'
import { afterAll, describe, it, expect, mock } from 'bun:test'

import {
    MUTATING_TOOL_NAMES,
    pickErrorFacts,
    processGrpcStream,
    updateSandboxGitDiff,
} from '../../src/listener'

// restored after the suite so later database tests in the same run get the real client
const realSessionUpdate = prisma.session.update
const realSessionFindUnique = prisma.session.findUnique
const realUsageCreate = prisma.usageEvent.create
const realUserUpdate = prisma.user.update
const realQueryRaw = prisma.$queryRaw
const realTransaction = prisma.$transaction

describe('Worker Listener Unit Tests', () => {
    afterAll(() => {
        prisma.session.update = realSessionUpdate
        prisma.session.findUnique = realSessionFindUnique
        prisma.usageEvent.create = realUsageCreate
        prisma.user.update = realUserUpdate
        prisma.$queryRaw = realQueryRaw
        prisma.$transaction = realTransaction
    })

    it('should process grpc stream, publish to Redis, and set session status to STOPPED on success', async () => {
        const updateMock = mock(async () => ({}) as any)
        prisma.session.update = updateMock as any

        const fakeEvents = [
            { data: JSON.stringify({ type: 'AgentStart' }) },
            { data: JSON.stringify({ type: 'TurnStart' }) },
            { data: JSON.stringify({ type: 'TurnEnd' }) },
            { data: JSON.stringify({ type: 'AgentEnd' }) },
        ]

        const streamGenerator = (async function* () {
            for (const ev of fakeEvents) {
                yield ev
            }
        })()

        await processGrpcStream('sess-listener-success', streamGenerator)

        expect(updateMock).toHaveBeenCalledWith({
            where: { id: 'sess-listener-success' },
            data: {
                vmStatus: 'STOPPED',
                status: 'PARKED',
                leaseOwner: null,
                leaseExpiresAt: null,
            },
        })
    })

    it('should set session status to FAILED when AgentError event is encountered in stream', async () => {
        const updateMock = mock(async () => ({}) as any)
        prisma.session.update = updateMock as any

        const fakeEvents = [
            { data: JSON.stringify({ type: 'AgentStart' }) },
            { data: JSON.stringify({ type: 'AgentError', error: 'Container Out of Memory' }) },
            { data: JSON.stringify({ type: 'AgentEnd' }) },
        ]

        const streamGenerator = (async function* () {
            for (const ev of fakeEvents) {
                yield ev
            }
        })()

        await processGrpcStream('sess-listener-fail', streamGenerator)

        expect(updateMock).toHaveBeenCalledWith({
            where: { id: 'sess-listener-fail' },
            data: {
                vmStatus: 'FAILED',
                status: 'FAILED',
                leaseOwner: null,
                leaseExpiresAt: null,
            },
        })
    })

    // R4: a run that ends with messages nobody took is followed by a run for them at once
    it('keeps the session RUNNING when a run for waiting messages follows (R4)', async () => {
        const updateMock = mock(async () => ({}) as any)
        prisma.session.update = updateMock as any
        const order: string[] = []
        const steering = {
            hasWaiting: async () => {
                order.push('count')
                return true
            },
            end: async ({ discard }: { discard: boolean }) => {
                order.push(`end, discard: ${discard}`)
            },
        } as any

        const streamGenerator = (async function* () {
            yield { data: JSON.stringify({ type: 'AgentStart' }) }
            yield { data: JSON.stringify({ type: 'AgentEnd' }) }
        })()

        await processGrpcStream('sess-listener-follows', streamGenerator, undefined, { steering })

        const writes = (updateMock.mock.calls as any[]).map((call) => call[0]?.data?.vmStatus)
        expect(writes).toContain('RUNNING')
        expect(writes).not.toContain('STOPPED')
        // the status is written before the run mark is closed
        expect(order).toEqual(['count', 'end, discard: false'])
    })

    it('a stopped run ends STOPPED even with waiting messages (R4)', async () => {
        const updateMock = mock(async () => ({}) as any)
        prisma.session.update = updateMock as any
        const steering = {
            hasWaiting: async () => true,
            end: async () => undefined,
        } as any

        const streamGenerator = (async function* () {
            yield { data: JSON.stringify({ type: 'AgentStart' }) }
            yield { data: JSON.stringify({ type: 'AgentEnd', stopped: true }) }
        })()

        await processGrpcStream('sess-listener-stopped', streamGenerator, undefined, { steering })

        const writes = (updateMock.mock.calls as any[]).map((call) => call[0]?.data?.vmStatus)
        expect(writes).toContain('STOPPED')
        expect(writes).not.toContain('RUNNING')
    })

    it('should record UsageEvent in Prisma when AgentUsage event is processed', async () => {
        const createUsageMock = mock(async () => ({}) as any)
        const updateUserMock = mock(async () => ({}) as any)
        prisma.usageEvent.create = createUsageMock as any
        prisma.user.update = updateUserMock as any
        prisma.session.findUnique = mock(async () => ({ userId: 'usr-usage-1' }) as any) as any
        prisma.session.update = mock(async () => ({}) as any) as any
        prisma.$queryRaw = mock(async () => [{ creditBalance: 500 }] as any) as any
        prisma.$transaction = mock(async (cb: any) => cb(prisma)) as any

        const fakeEvents = [
            {
                data: JSON.stringify({
                    type: 'AgentUsage',
                    model: 'gemini-3.6-flash',
                    promptTokens: 500,
                    completionTokens: 100,
                }),
            },
        ]

        const streamGenerator = (async function* () {
            for (const ev of fakeEvents) {
                yield ev
            }
        })()

        await processGrpcStream('sess-usage-1', streamGenerator)

        expect(createUsageMock).toHaveBeenCalled()
        expect(updateUserMock).toHaveBeenCalled()
    })

    describe('Ticket #586: Native Git Diff & Mutating Tool Filtering', () => {
        it('MUTATING_TOOL_NAMES includes mutating tools and strictly excludes read-only tools', () => {
            expect(MUTATING_TOOL_NAMES.has('write_file')).toBe(true)
            expect(MUTATING_TOOL_NAMES.has('edit_file')).toBe(true)
            expect(MUTATING_TOOL_NAMES.has('create_file')).toBe(true)
            expect(MUTATING_TOOL_NAMES.has('replace_file_content')).toBe(true)

            // Read-only tools must never be flagged as mutating
            expect(MUTATING_TOOL_NAMES.has('read_file')).toBe(false)
            expect(MUTATING_TOOL_NAMES.has('grep')).toBe(false)
            expect(MUTATING_TOOL_NAMES.has('grep_search')).toBe(false)
            expect(MUTATING_TOOL_NAMES.has('find')).toBe(false)
            expect(MUTATING_TOOL_NAMES.has('find_files')).toBe(false)
            expect(MUTATING_TOOL_NAMES.has('ls')).toBe(false)
        })

        it('updateSandboxGitDiff queries git status and diff from sandbox commands', async () => {
            const executedCommands: string[] = []
            const mockSandbox = {
                commands: {
                    run: mock(async (cmd: string) => {
                        executedCommands.push(cmd)
                        if (cmd.includes('git status --porcelain')) {
                            return { stdout: ' M src/App.tsx\n?? new.ts\n' }
                        }
                        if (cmd.includes('git diff')) {
                            return { stdout: 'diff --git a/src/App.tsx b/src/App.tsx\n+new line\n' }
                        }
                        return { stdout: '' }
                    }),
                },
            }

            const result = await updateSandboxGitDiff('sess-git-diff-test', mockSandbox)
            expect(result).not.toBeNull()
            expect(result?.gitStatus).toContain('M src/App.tsx')
            expect(result?.gitDiff).toContain('diff --git a/src/App.tsx')
            expect(executedCommands.some((c) => c.includes('git status --porcelain'))).toBe(true)
            expect(executedCommands.some((c) => c.includes('git diff'))).toBe(true)
        })

        it('updateSandboxGitDiff reads once more for a burst of calls, not once per call', async () => {
            let statusReads = 0
            const mockSandbox = {
                commands: {
                    run: mock(async (cmd: string) => {
                        if (cmd.includes('git status --porcelain')) {
                            statusReads += 1
                            await new Promise((resolve) => setTimeout(resolve, 5))
                            return { stdout: `read ${statusReads}\n` }
                        }
                        return { stdout: '' }
                    }),
                },
            }

            const results = await Promise.all(
                Array.from({ length: 5 }, () =>
                    updateSandboxGitDiff('sess-git-diff-burst', mockSandbox, 'main')
                )
            )
            expect(statusReads).toBe(2)
            expect(results[0]?.gitStatus).toBe('read 1\n')
            // the calls that came during the first read get the read after it
            expect(results.slice(1).map((r) => r?.gitStatus)).toEqual(Array(4).fill('read 2\n'))
        })
    })
})

describe('the facts saved on an error block', () => {
    it('keeps the code, the provider and the key failure, and nothing else', () => {
        expect(
            pickErrorFacts({
                type: 'AgentError',
                error: 'Overloaded',
                code: 'OVERLOADED',
                provider: 'anthropic',
                providerName: 'Anthropic',
                keyFailure: '',
                hint: 'Retry',
            })
        ).toEqual({ code: 'OVERLOADED', provider: 'anthropic', providerName: 'Anthropic' })
    })
})
