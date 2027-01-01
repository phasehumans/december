import { prisma } from '@december/database'
import { describe, it, expect, mock, afterEach, beforeEach } from 'bun:test'

import { sessionRepository } from '../../src/modules/session/session.repository'
import { sessionService } from '../../src/modules/session/session.service'
import { usageService } from '../../src/modules/usage/usage.service'
import { AppError } from '../../src/shared/appError'
import { appCache } from '../../src/shared/cache'

describe('Session Service - Unit Tests', () => {
    beforeEach(async () => {
        await appCache.clearAll()
    })
    const testUserId = '11111111-1111-1111-1111-111111111111'
    const otherUserId = '22222222-2222-2222-2222-222222222222'
    const testSessionId = '33333333-3333-3333-3333-333333333333'
    const testProjectId = '44444444-4444-4444-4444-444444444444'

    const originalFindSessionById = sessionRepository.findSessionById
    const originalCreateSession = sessionRepository.createSession
    const originalUpdateSession = sessionRepository.updateSession
    const originalFindManySessions = sessionRepository.findManySessions
    const originalFindSessionOwner = sessionRepository.findSessionOwner
    const originalFindSessionForPullRequest = sessionRepository.findSessionForPullRequest
    const originalCountPrismaSession = prisma.session.count
    const originalCreatePrismaMessage = prisma.message.create
    const originalBalance = usageService.hasMinimumBalance

    afterEach(() => {
        sessionRepository.findSessionById = originalFindSessionById
        sessionRepository.createSession = originalCreateSession
        sessionRepository.updateSession = originalUpdateSession
        sessionRepository.findManySessions = originalFindManySessions
        sessionRepository.findSessionOwner = originalFindSessionOwner
        sessionRepository.findSessionForPullRequest = originalFindSessionForPullRequest
        prisma.session.count = originalCountPrismaSession
        prisma.message.create = originalCreatePrismaMessage
        usageService.hasMinimumBalance = originalBalance
    })

    describe('createSession', () => {
        // the sessions here are not in the database: saving their config is mocked
        const originalSaveRunConfig = sessionRepository.saveSessionRunConfig
        beforeEach(() => {
            sessionRepository.saveSessionRunConfig = mock(async () => ({}) as any) as any
        })
        afterEach(() => {
            sessionRepository.saveSessionRunConfig = originalSaveRunConfig
        })

        it('should throw AppError 402 if user has insufficient balance (< $0.50)', async () => {
            const originalBalance = usageService.hasMinimumBalance
            usageService.hasMinimumBalance = mock(async () => false) as any

            try {
                await expect(
                    sessionService.createSession({
                        userId: testUserId,
                        title: 'Test Session',
                    })
                ).rejects.toThrow(
                    new AppError(
                        'Insufficient balance. A minimum balance of $0.50 is required to start a session.',
                        402
                    )
                )
            } finally {
                usageService.hasMinimumBalance = originalBalance
            }
        })

        it('should allow creating session when active sessions are below concurrency limit', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalCreateSession = sessionRepository.createSession
            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 1) as any // 1 active session running
            sessionRepository.createSession = mock(async () => ({
                id: 'sess-concurrent-1',
                userId: testUserId,
                title: 'Concurrent Session',
                type: 'WEB',
                vmStatus: 'STOPPED',
                createdAt: new Date(),
                updatedAt: new Date(),
            })) as any

            try {
                const res = await sessionService.createSession({
                    userId: testUserId,
                    title: 'Concurrent Session',
                })
                expect(res.id).toBe('sess-concurrent-1')
            } finally {
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
                sessionRepository.createSession = originalCreateSession
            }
        })

        it('should throw AppError 409 if active sessions reach or exceed per-user concurrency limit', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalEnvLimit = process.env.MAX_CONCURRENT_SESSIONS_PER_USER
            process.env.MAX_CONCURRENT_SESSIONS_PER_USER = '' // empty: the default, 3 (#668)
            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 3) as any

            try {
                await expect(
                    sessionService.createSession({
                        userId: testUserId,
                        title: 'Test Session',
                    })
                ).rejects.toThrow(
                    new AppError('Maximum concurrent active sessions limit (3) reached', 409)
                )
            } finally {
                if (originalEnvLimit === undefined) {
                    delete process.env.MAX_CONCURRENT_SESSIONS_PER_USER
                } else {
                    process.env.MAX_CONCURRENT_SESSIONS_PER_USER = originalEnvLimit
                }
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
            }
        })

        it('should respect custom configured concurrency limit via environment variable', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalEnvLimit = process.env.MAX_CONCURRENT_SESSIONS_PER_USER
            process.env.MAX_CONCURRENT_SESSIONS_PER_USER = '5'
            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 5) as any

            try {
                await expect(
                    sessionService.createSession({
                        userId: testUserId,
                        title: 'Test Session',
                    })
                ).rejects.toThrow(
                    new AppError('Maximum concurrent active sessions limit (5) reached', 409)
                )
            } finally {
                process.env.MAX_CONCURRENT_SESSIONS_PER_USER = originalEnvLimit
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
            }
        })

        it('should create standalone session successfully', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalCreateSession = sessionRepository.createSession
            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 0) as any
            sessionRepository.createSession = mock(async () => ({
                id: 'sess-123',
                userId: testUserId,
                title: 'Test Session',
                type: 'WEB',
                vmStatus: 'STOPPED',
                createdAt: new Date(),
                updatedAt: new Date(),
            })) as any

            try {
                const res = await sessionService.createSession({
                    userId: testUserId,
                    title: 'Test Session',
                })
                expect(res.id).toBe('sess-123')
            } finally {
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
                sessionRepository.createSession = originalCreateSession
            }
        })

        it('should create session and initial message if prompt is provided', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalCreateSession = sessionRepository.createSession
            const originalCreateMessage = prisma.message.create

            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 0) as any
            sessionRepository.createSession = mock(async (data: any) => ({
                id: testSessionId,
                ...data,
                createdAt: new Date(),
                updatedAt: new Date(),
            })) as any
            let createdMessageData: any = null
            prisma.message.create = mock(async ({ data }: any) => {
                createdMessageData = data
                return { id: 'msg-1', ...data }
            }) as any

            try {
                const session = await sessionService.createSession({
                    userId: testUserId,
                    title: 'New Chat Session',
                    prompt: 'Initial prompt message',
                })

                expect(session.id).toBe(testSessionId)
                expect(session.title).toBe('New Chat Session')
                expect(createdMessageData).not.toBeNull()
                expect(createdMessageData.content).toBe('Initial prompt message')
                expect(createdMessageData.role).toBe('USER')
            } finally {
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
                sessionRepository.createSession = originalCreateSession
                prisma.message.create = originalCreateMessage
            }
        })

        it('should pass repository, branch, gitRef, and issueNumber to createSession', async () => {
            const originalBalance = usageService.hasMinimumBalance
            const originalCount = prisma.session.count
            const originalCreateSession = sessionRepository.createSession

            usageService.hasMinimumBalance = mock(async () => true) as any
            prisma.session.count = mock(async () => 0) as any
            let capturedCreateData: any = null
            sessionRepository.createSession = mock(async (data: any) => {
                capturedCreateData = data
                return {
                    id: testSessionId,
                    ...data,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                }
            }) as any

            try {
                const session = await sessionService.createSession({
                    userId: testUserId,
                    repoUrl: 'https://github.com/phasehumans/december.git',
                    branch: 'feat/test',
                    gitRef: 'refs/heads/feat/test',
                    issueNumber: 583,
                })

                expect(session.id).toBe(testSessionId)
                expect(capturedCreateData).not.toBeNull()
                expect(capturedCreateData.repoUrl).toBe(
                    'https://github.com/phasehumans/december.git'
                )
                expect(capturedCreateData.branch).toBe('feat/test')
                expect(capturedCreateData.gitRef).toBe('refs/heads/feat/test')
                expect(capturedCreateData.issueNumber).toBe(583)
                expect(capturedCreateData.githubRepoOwner).toBe('phasehumans')
                expect(capturedCreateData.githubRepoName).toBe('december')
                expect(capturedCreateData.title).toBe('december #583')
            } finally {
                usageService.hasMinimumBalance = originalBalance
                prisma.session.count = originalCount
                sessionRepository.createSession = originalCreateSession
            }
        })
    })

    describe('getUserSessions', () => {
        it('should list sessions with saved PR, status, branch, author and fallback titles', async () => {
            const originalFindMany = sessionRepository.findManySessions
            sessionRepository.findManySessions = mock(async () => ({
                sessions: [
                    {
                        id: testSessionId,
                        title: 'Custom Title',
                        type: 'WEB',
                        isArchived: false,
                        tags: ['ai'],
                        createdAt: new Date(),
                        updatedAt: new Date(),
                        projectId: testProjectId,
                        project: { id: testProjectId, name: 'Project 1' },
                        messages: [{ content: 'Hello AI' }],
                        user: {
                            githubUsername: 'testuser',
                            email: 'test@example.com',
                            name: 'Test User',
                        },
                        vmStatus: 'RUNNING',
                        branch: 'feat/session-branch',
                        prNumber: 42,
                        prUrl: 'https://github.com/acme/web/pull/42',
                        prState: 'merged',
                        prTitle: 'PR 42 Title',
                        prBranch: 'feature-branch',
                    },
                    {
                        id: 'sess-2',
                        title: null,
                        type: 'CLI',
                        isArchived: true,
                        tags: [],
                        createdAt: new Date(),
                        updatedAt: new Date(),
                        projectId: null,
                        project: null,
                        // the newest message is the agent's answer: it does not name the row
                        messages: [{ content: 'Done. I changed three files.' }],
                        user: { githubUsername: null, email: 'fallback@example.com', name: null },
                        vmStatus: 'STOPPED',
                        prNumber: null,
                        prState: 'open',
                    },
                ],
                firstPrompts: {
                    'sess-2': 'First message text that is quite long and needs truncation',
                },
                pagination: { total: 2, page: 1, limit: 50, totalPages: 1 },
            })) as any

            try {
                const result = await sessionService.getUserSessions({ userId: testUserId })

                expect(result.sessions).toHaveLength(2)
                expect(result.sessions[0]?.title).toBe('Custom Title')
                expect(result.sessions[0]?.prNumber).toBe(42)
                expect(result.sessions[0]?.prState).toBe('merged')
                expect(result.sessions[0]?.prUrl).toBe('https://github.com/acme/web/pull/42')
                expect(result.sessions[0]?.prBranch).toBe('feature-branch')
                expect(result.sessions[0]?.vmStatus).toBe('RUNNING')
                expect(result.sessions[0]?.branch).toBe('feat/session-branch')
                expect(result.sessions[0]?.createdBy).toBe('@testuser')
                // no made-up line counts or repository names
                expect(result.sessions[0]).not.toHaveProperty('additions')
                expect(result.sessions[0]).not.toHaveProperty('repoName')

                // no pull request: every PR field stays null
                expect(result.sessions[1]?.prNumber).toBeNull()
                expect(result.sessions[1]?.prState).toBeNull()
                expect(result.sessions[1]?.prUrl).toBeNull()

                // the first prompt names an untitled row, cut at 50 characters
                expect(result.sessions[1]?.title).toBe(
                    'First message text that is quite long and needs tr...'
                )
                expect(result.sessions[1]?.lastMessage).toBe('Done. I changed three files.')
                expect(result.sessions[1]?.createdBy).toBe('@fallback')
                expect(result.sessions[1]?.createdByName).toBe('fallback@example.com')
            } finally {
                sessionRepository.findManySessions = originalFindMany
            }
        })
    })

    describe('getSession', () => {
        it('should throw AppError 404 if session not found', async () => {
            const originalFind = sessionRepository.findSessionWithMessages
            sessionRepository.findSessionWithMessages = mock(async () => null) as any

            try {
                await expect(
                    sessionService.getSession({ userId: testUserId, sessionId: 'nonexistent' })
                ).rejects.toThrow(new AppError('Session not found', 404))
            } finally {
                sessionRepository.findSessionWithMessages = originalFind
            }
        })

        it('the light read (messageLimit 0) loads no chat', async () => {
            const uniqueSessionId = `unit-test-light-${Date.now()}`
            const originalFind = sessionRepository.findSessionById
            const originalWithMessages = sessionRepository.findSessionWithMessages
            const withMessages = mock(async () => null)
            sessionRepository.findSessionWithMessages = withMessages as any
            sessionRepository.findSessionById = mock(async (sessionId: string, userId: string) => {
                if (sessionId === uniqueSessionId) {
                    return { id: uniqueSessionId, userId: testUserId, title: 'Light' }
                }
                return originalFind(sessionId, userId)
            }) as any

            try {
                const result = await sessionService.getSession({
                    userId: testUserId,
                    sessionId: uniqueSessionId,
                    messageLimit: 0,
                })
                expect(result.session.id).toBe(uniqueSessionId)
                expect(result.chatMessages).toEqual([])
                expect(withMessages).not.toHaveBeenCalled()
            } finally {
                sessionRepository.findSessionById = originalFind
                sessionRepository.findSessionWithMessages = originalWithMessages
            }
        })

        it('a message limit keeps the newest messages and says older ones exist', async () => {
            const uniqueSessionId = `unit-test-limit-${Date.now()}`
            const originalWithMessages = sessionRepository.findSessionWithMessages
            const row = (sequence: number) => ({
                id: `msg-${sequence}`,
                role: 'USER',
                content: `m${sequence}`,
                status: 'done',
                sequence,
                createdAt: new Date(),
                updatedAt: new Date(),
            })
            // the repository gives the limit + 1 newest, oldest first
            sessionRepository.findSessionWithMessages = mock(async () => ({
                id: uniqueSessionId,
                userId: testUserId,
                title: 'Limited',
                messages: [row(3), row(4), row(5)],
            })) as any

            try {
                const result = await sessionService.getSession({
                    userId: testUserId,
                    sessionId: uniqueSessionId,
                    messageLimit: 2,
                })
                expect(result.hasOlderMessages).toBe(true)
                expect(result.chatMessages.map((message) => message.id)).toEqual(['msg-4', 'msg-5'])
            } finally {
                sessionRepository.findSessionWithMessages = originalWithMessages
            }
        })

        it('should return session with formatted chatMessages', async () => {
            const uniqueSessionId = `unit-test-session-${Date.now()}`
            const originalFind = sessionRepository.findSessionWithMessages
            sessionRepository.findSessionWithMessages = mock(
                async (sessionId: string, userId: string) => {
                    if (sessionId === uniqueSessionId) {
                        return {
                            id: uniqueSessionId,
                            userId: testUserId,
                            title: 'Existing Session',
                            messages: [
                                {
                                    id: 'msg-1',
                                    role: 'USER',
                                    content: 'test',
                                    status: 'done',
                                    sequence: 1,
                                    blocks: { foo: 'bar' },
                                    createdAt: new Date(),
                                    updatedAt: new Date(),
                                },
                            ],
                        }
                    }
                    return originalFind(sessionId, userId)
                }
            ) as any

            try {
                const result = await sessionService.getSession({
                    userId: testUserId,
                    sessionId: uniqueSessionId,
                })

                expect(result.session.id).toBe(uniqueSessionId)
                expect(result.chatMessages).toHaveLength(1)
                expect(result.chatMessages[0]?.blocks).toEqual({ foo: 'bar' })
                // the chat goes out once
                expect('messages' in result.session).toBe(false)
                expect(result.hasOlderMessages).toBe(false)
            } finally {
                sessionRepository.findSessionWithMessages = originalFind
            }
        })
    })

    describe('renameSession, archiveSession, unarchiveSession, updateSessionTags', () => {
        it('renameSession throws 404 if session not found', async () => {
            const originalFind = sessionRepository.findSessionById
            sessionRepository.findSessionById = mock(async () => null) as any

            try {
                await expect(
                    sessionService.renameSession({
                        userId: testUserId,
                        sessionId: testSessionId,
                        title: 'New Title',
                    })
                ).rejects.toThrow(new AppError('Session not found', 404))
            } finally {
                sessionRepository.findSessionById = originalFind
            }
        })

        it('renameSession updates title when session is found', async () => {
            const originalFind = sessionRepository.findSessionById
            const originalUpdate = sessionRepository.updateSession
            sessionRepository.findSessionById = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
            })) as any
            sessionRepository.updateSession = mock(async (id, uId, data: any) => ({
                id,
                ...data,
            })) as any

            try {
                const updated = await sessionService.renameSession({
                    userId: testUserId,
                    sessionId: testSessionId,
                    title: 'New Title',
                })
                expect(updated.title).toBe('New Title')
            } finally {
                sessionRepository.findSessionById = originalFind
                sessionRepository.updateSession = originalUpdate
            }
        })

        it('archiveSession and unarchiveSession throw 404 when session not found', async () => {
            const originalFind = sessionRepository.findSessionById
            sessionRepository.findSessionById = mock(async () => null) as any

            try {
                await expect(
                    sessionService.archiveSession({ userId: testUserId, sessionId: testSessionId })
                ).rejects.toThrow(new AppError('Session not found', 404))
                await expect(
                    sessionService.unarchiveSession({
                        userId: testUserId,
                        sessionId: testSessionId,
                    })
                ).rejects.toThrow(new AppError('Session not found', 404))
            } finally {
                sessionRepository.findSessionById = originalFind
            }
        })

        it('updateSessionTags limits tags to at most 1 tag', async () => {
            const originalFind = sessionRepository.findSessionById
            const originalUpdate = sessionRepository.updateSession
            sessionRepository.findSessionById = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
            })) as any
            let savedTags: string[] = []
            sessionRepository.updateSession = mock(async (id, uId, data: any) => {
                savedTags = data.tags
                return { id, ...data }
            }) as any

            try {
                await sessionService.updateSessionTags({
                    userId: testUserId,
                    sessionId: testSessionId,
                    tags: ['first-tag', 'second-tag'],
                })
                expect(savedTags).toEqual(['first-tag'])
            } finally {
                sessionRepository.findSessionById = originalFind
                sessionRepository.updateSession = originalUpdate
            }
        })
    })

    describe('deleteSession', () => {
        it('throws 404 if session does not exist', async () => {
            const originalFindOwner = sessionRepository.findSessionOwner
            sessionRepository.findSessionOwner = mock(async () => null) as any

            try {
                await expect(
                    sessionService.deleteSession({ userId: testUserId, sessionId: testSessionId })
                ).rejects.toThrow(new AppError('Session not found', 404))
            } finally {
                sessionRepository.findSessionOwner = originalFindOwner
            }
        })

        it("answers 404 for another user's session, like a missing one", async () => {
            const originalFindOwner = sessionRepository.findSessionOwner
            sessionRepository.findSessionOwner = mock(async () => ({
                id: testSessionId,
                userId: otherUserId,
            })) as any

            try {
                await expect(
                    sessionService.deleteSession({ userId: testUserId, sessionId: testSessionId })
                ).rejects.toThrow(new AppError('Session not found', 404))
            } finally {
                sessionRepository.findSessionOwner = originalFindOwner
            }
        })

        it('deletes session successfully when called by owner', async () => {
            const originalFindOwner = sessionRepository.findSessionOwner
            const originalDelete = sessionRepository.deleteSession
            sessionRepository.findSessionOwner = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
            })) as any
            sessionRepository.deleteSession = mock(async () => ({ id: testSessionId })) as any

            try {
                const result = await sessionService.deleteSession({
                    userId: testUserId,
                    sessionId: testSessionId,
                })
                expect(result.message).toBe('session deleted successfully')
            } finally {
                sessionRepository.findSessionOwner = originalFindOwner
                sessionRepository.deleteSession = originalDelete
            }
        })
    })

    describe('caching behavior', () => {
        it('should cache getUserSessions and invalidate on renameSession', async () => {
            let repositoryCallCount = 0
            const originalFindMany = sessionRepository.findManySessions
            const originalFindById = sessionRepository.findSessionById
            const originalUpdate = sessionRepository.updateSession

            sessionRepository.findManySessions = (async () => {
                repositoryCallCount++
                return {
                    sessions: [
                        {
                            id: testSessionId,
                            title: 'Original Title',
                            type: 'WEB',
                            isArchived: false,
                            tags: [],
                            createdAt: new Date(),
                            updatedAt: new Date(),
                            messages: [],
                            user: { githubUsername: 'testuser' },
                        },
                    ],
                    firstPrompts: {},
                    pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
                }
            }) as any

            sessionRepository.findSessionById = (async () => ({
                id: testSessionId,
                userId: testUserId,
                title: 'Original Title',
                updatedAt: new Date(),
            })) as any

            sessionRepository.updateSession = (async (_id, _userId, data) => ({
                id: testSessionId,
                ...data,
            })) as any

            try {
                // First call: hits repository
                const res1 = await sessionService.getUserSessions({ userId: testUserId })
                expect(res1.sessions).toHaveLength(1)
                expect(repositoryCallCount).toBe(1)

                // Second call: hits cache
                const res2 = await sessionService.getUserSessions({ userId: testUserId })
                expect(res2.sessions).toHaveLength(1)
                expect(repositoryCallCount).toBe(1)

                // Rename session: invalidates cache
                await sessionService.renameSession({
                    userId: testUserId,
                    sessionId: testSessionId,
                    title: 'New Title',
                })

                // Third call: cache was invalidated, hits repository
                const res3 = await sessionService.getUserSessions({ userId: testUserId })
                expect(res3.sessions).toHaveLength(1)
                expect(repositoryCallCount).toBe(2)
            } finally {
                sessionRepository.findManySessions = originalFindMany
                sessionRepository.findSessionById = originalFindById
                sessionRepository.updateSession = originalUpdate
            }
        })
    })

    describe('list cache time', () => {
        const row = (vmStatus: string) => ({
            id: testSessionId,
            title: 't',
            type: 'WEB',
            isArchived: false,
            tags: [],
            createdAt: new Date(),
            updatedAt: new Date(),
            messages: [],
            user: { githubUsername: 'testuser' },
            vmStatus,
        })

        const ttlsOf = async (run: () => Promise<unknown>) => {
            const ttls: number[] = []
            const originalSet = appCache.set.bind(appCache)
            appCache.set = (async (key: string, value: unknown, ttl?: number) => {
                ttls.push(ttl as number)
                return originalSet(key, value, ttl)
            }) as any
            try {
                await run()
            } finally {
                appCache.set = originalSet
            }
            return ttls
        }

        it('keeps a list for 30 s, but only 4 s while a session in it works', async () => {
            const originalFindMany = sessionRepository.findManySessions
            let status = 'STOPPED'
            sessionRepository.findManySessions = (async () => ({
                sessions: [row(status)],
                firstPrompts: {},
                pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
            })) as any
            try {
                expect(
                    await ttlsOf(() => sessionService.getUserSessions({ userId: testUserId }))
                ).toEqual([30])
                await appCache.clearAll()
                status = 'PROVISIONING'
                expect(
                    await ttlsOf(() => sessionService.getUserSessions({ userId: testUserId }))
                ).toEqual([4])
            } finally {
                sessionRepository.findManySessions = originalFindMany
            }
        })

        it('keeps the counts for 4 s while something runs, else 30 s', async () => {
            const originalCount = sessionRepository.countSessions
            let running = 0
            sessionRepository.countSessions = (async () => ({
                running,
                openPullRequests: 0,
                merged: 0,
            })) as any
            try {
                expect(
                    await ttlsOf(() => sessionService.getSessionCounts({ userId: testUserId }))
                ).toEqual([30])
                await appCache.clearAll()
                running = 2
                expect(
                    await ttlsOf(() => sessionService.getSessionCounts({ userId: testUserId }))
                ).toEqual([4])
            } finally {
                sessionRepository.countSessions = originalCount
            }
        })
    })

    describe('getSessionDiff', () => {
        it('should throw AppError 404 if session is not found', async () => {
            sessionRepository.findSessionById = mock(async () => null) as any
            await expect(
                sessionService.getSessionDiff({
                    userId: testUserId,
                    sessionId: testSessionId,
                })
            ).rejects.toThrow('Session not found')
        })

        it('should return empty gitStatus and gitDiff when session exists but no cached diff is present', async () => {
            sessionRepository.findSessionById = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
            })) as any

            const res = await sessionService.getSessionDiff({
                userId: testUserId,
                sessionId: testSessionId,
            })
            expect(res).toEqual({
                gitStatus: '',
                gitDiff: '',
                updatedAt: null,
            })
        })
    })

    describe('getSessionFileContent', () => {
        const originalFindRunState = sessionRepository.findSessionRunState
        afterEach(() => {
            sessionRepository.findSessionRunState = originalFindRunState
        })

        it('should throw AppError 404 if session is not found', async () => {
            sessionRepository.findSessionRunState = mock(async () => null) as any
            await expect(
                sessionService.getSessionFileContent({
                    userId: testUserId,
                    sessionId: testSessionId,
                    path: 'src/app.ts',
                })
            ).rejects.toThrow('Session not found')
        })

        it('should throw AppError 409 when the session has no machine', async () => {
            sessionRepository.findSessionRunState = mock(async () => ({
                id: testSessionId,
                vmId: null,
                vmStatus: 'STOPPED',
                sandboxStatus: null,
            })) as any
            await expect(
                sessionService.getSessionFileContent({
                    userId: testUserId,
                    sessionId: testSessionId,
                    path: 'src/app.ts',
                })
            ).rejects.toThrow(
                new AppError('This session has no machine. Send a message to start one.', 409)
            )
        })
    })

    describe('getSessionPullRequests', () => {
        // the sessions here are not in the database: their pull request rows are mocked
        const originalFindRows = sessionRepository.findSessionPullRequestRows
        beforeEach(() => {
            sessionRepository.findSessionPullRequestRows = mock(async () => []) as any
        })
        afterEach(() => {
            sessionRepository.findSessionPullRequestRows = originalFindRows
        })

        it('should throw AppError 404 if session is not found', async () => {
            sessionRepository.findSessionForPullRequest = mock(async () => null) as any
            await expect(
                (sessionService as any).getSessionPullRequests({
                    userId: testUserId,
                    sessionId: testSessionId,
                })
            ).rejects.toThrow('Session not found')
        })

        it('should return null pullRequest when no PR is cached in Redis', async () => {
            sessionRepository.findSessionForPullRequest = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
            })) as any

            const res = await (sessionService as any).getSessionPullRequests({
                userId: testUserId,
                sessionId: testSessionId,
            })
            expect(res).toEqual({
                pullRequest: null,
                pullRequests: [],
                pushedBranch: null,
                pullRequestAsked: false,
                hasRepository: false,
            })
        })

        it('names the branch a run pushed when there is no pull request', async () => {
            sessionRepository.findSessionForPullRequest = mock(async () => ({
                id: testSessionId,
                userId: testUserId,
                settings: { config: { openPullRequest: false, pushedBranch: 'feat/cart' } },
            })) as any

            const res = await (sessionService as any).getSessionPullRequests({
                userId: testUserId,
                sessionId: testSessionId,
            })
            expect(res).toEqual({
                pullRequest: null,
                pullRequests: [],
                pushedBranch: 'feat/cart',
                pullRequestAsked: false,
                hasRepository: false,
            })
        })
    })
})
