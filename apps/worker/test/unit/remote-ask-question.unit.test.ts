import { PARKED_QUESTION_RESULT } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import {
    NO_ONE_TO_ASK_RESULT,
    RemotePlatformAdapter,
    STOPPED_BEFORE_ANSWER_RESULT,
} from '../../src/remote-operations'

describe('RemotePlatformAdapter UI ask_question Bridge (Ticket #590 - Seam 1)', () => {
    it('publishes AskQuestionPrompt event to Redis and resolves when answer is received', async () => {
        const sessionId = 'sess-question-123'
        const publishedEvents: Array<{ channel: string; message: string }> = []
        let messageHandler: ((channel: string, message: string) => void) | null = null

        const mockRedis = {
            status: 'ready',
            publish: mock(async (channel: string, message: string) => {
                publishedEvents.push({ channel, message })
            }),
            set: mock(async () => 'OK'),
            del: mock(async () => 1),
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async (_channel: string, cb?: any) => {
                    if (cb) cb(null, 1)
                }),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock((event: string, handler: any) => {
                    if (event === 'message') {
                        messageHandler = handler
                    }
                }),
            }),
        }

        const adapter = new RemotePlatformAdapter('mock-vm-1', {
            sessionId,
            redisClient: mockRedis as any,
            timeoutMs: 2000,
        })

        const questions = [
            {
                question: 'Which styling solution do you prefer?',
                options: ['Tailwind CSS', 'CSS Modules', 'Styled Components'],
                is_multi_select: false,
            },
        ]

        // Start asking question in background
        const questionPromise = adapter.ui.askQuestion(questions)
        await new Promise((r) => setTimeout(r, 10))

        // Verify AskQuestionPrompt event was published to session_events
        expect(mockRedis.publish).toHaveBeenCalled()
        const promptEvent = publishedEvents.find((e) => e.channel === `session_events:${sessionId}`)
        expect(promptEvent).toBeDefined()

        const parsedPrompt = JSON.parse(promptEvent!.message)
        expect(parsedPrompt.type).toBe('AskQuestionPrompt')
        expect(parsedPrompt.sessionId).toBe(sessionId)
        expect(parsedPrompt.questionId).toBeDefined()
        expect(parsedPrompt.questions).toEqual(questions)

        // Simulate user answering through Redis answer channel
        expect(messageHandler).not.toBeNull()
        messageHandler!(
            `session_question_answer:${sessionId}`,
            JSON.stringify({
                sessionId,
                questionId: parsedPrompt.questionId,
                answer: 'Tailwind CSS',
            })
        )

        const result = await questionPromise
        expect(result).toBe('Tailwind CSS')
    })

    it('formats multiple selected options as comma-separated string', async () => {
        const sessionId = 'sess-multi-select'
        let messageHandler: ((channel: string, message: string) => void) | null = null

        const mockRedis = {
            status: 'ready',
            publish: mock(async () => 1),
            set: mock(async () => 'OK'),
            del: mock(async () => 1),
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async () => 1),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock((event: string, handler: any) => {
                    if (event === 'message') messageHandler = handler
                }),
            }),
        }

        const adapter = new RemotePlatformAdapter('mock-vm-2', {
            sessionId,
            redisClient: mockRedis as any,
            timeoutMs: 2000,
        })

        const questions = [
            {
                question: 'Select components to generate:',
                options: ['Header', 'Sidebar', 'Footer'],
                is_multi_select: true,
            },
        ]

        const questionPromise = adapter.ui.askQuestion(questions)
        await new Promise((r) => setTimeout(r, 10))

        messageHandler!(
            `session_question_answer:${sessionId}`,
            JSON.stringify({
                sessionId,
                answer: ['Header', 'Footer'],
            })
        )

        const result = await questionPromise
        expect(result).toBe('Header, Footer')
    })

    it('ST6-B: with no answer in time the question parks: no answer is picked for the user', async () => {
        const settled = mock(async () => undefined)
        const del = mock(async () => 1)
        const mockRedis = {
            status: 'ready',
            publish: mock(async () => 1),
            set: mock(async () => 'OK'),
            del,
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async () => 1),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock(() => undefined),
            }),
        }

        const adapter = new RemotePlatformAdapter('mock-vm-timeout', {
            sessionId: 'sess-timeout',
            redisClient: mockRedis as any,
            timeoutMs: 20,
            onQuestionSettled: settled,
        })

        const result = await adapter.ui.askQuestion(
            [{ question: 'Pick one', options: ['A', 'B'] }],
            {
                questionId: 'call-9',
            }
        )
        expect(result).toBe(PARKED_QUESTION_RESULT)
        expect(result).not.toBe('A')
        expect(adapter.getParkedQuestionId()).toBe('call-9')
        // the "needs answer" mark stays until the user answers
        expect(settled).not.toHaveBeenCalled()
        expect(del).toHaveBeenCalled()
    })

    it('ST6-B: the card answers with the id of the ask_question call', async () => {
        const published: string[] = []
        let messageHandler: ((channel: string, message: string) => void) | null = null
        const mockRedis = {
            status: 'ready',
            publish: mock(async (_channel: string, message: string) => {
                published.push(message)
            }),
            set: mock(async () => 'OK'),
            del: mock(async () => 1),
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async () => 1),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock((event: string, handler: any) => {
                    if (event === 'message') messageHandler = handler
                }),
            }),
        }
        const adapter = new RemotePlatformAdapter('mock-vm-id', {
            sessionId: 'sess-id',
            redisClient: mockRedis as any,
            timeoutMs: 2000,
        })
        const answer = adapter.ui.askQuestion(
            [{ question: 'Approve this plan?', options: ['Approve'] }],
            {
                questionId: 'toolu_1',
            }
        )
        await new Promise((r) => setTimeout(r, 10))
        expect(JSON.parse(published[0]!).questionId).toBe('toolu_1')

        // an answer to another card is not this one, an empty answer is no answer
        messageHandler!(
            'session_question_answer:sess-id',
            JSON.stringify({ questionId: 'x', answer: 'No' })
        )
        messageHandler!(
            'session_question_answer:sess-id',
            JSON.stringify({ questionId: 'toolu_1', answer: '' })
        )
        messageHandler!(
            'session_question_answer:sess-id',
            JSON.stringify({ questionId: 'toolu_1', answer: 'Approve' })
        )
        expect(await answer).toBe('Approve')
        expect(adapter.getParkedQuestionId()).toBeNull()
    })

    it('ST5-B: a shutdown parks the question that waits', async () => {
        const mockRedis = {
            status: 'ready',
            publish: mock(async () => 1),
            set: mock(async () => 'OK'),
            del: mock(async () => 1),
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async () => 1),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock(() => undefined),
            }),
        }
        const adapter = new RemotePlatformAdapter('mock-vm-park', {
            sessionId: 'sess-park',
            redisClient: mockRedis as any,
            timeoutMs: 60_000,
        })
        expect(await adapter.parkQuestionNow()).toBe(false)
        const answer = adapter.ui.askQuestion([{ question: 'Pick one', options: ['A'] }], {
            questionId: 'q-shutdown',
        })
        await new Promise((r) => setTimeout(r, 5))
        expect(await adapter.parkQuestionNow()).toBe(true)
        expect(await answer).toBe(PARKED_QUESTION_RESULT)
        expect(adapter.getParkedQuestionId()).toBe('q-shutdown')
    })

    it('a stop ends the wait with no answer picked', async () => {
        const controller = new AbortController()
        const settled = mock(async () => undefined)
        const mockRedis = {
            status: 'ready',
            publish: mock(async () => 1),
            set: mock(async () => 'OK'),
            del: mock(async () => 1),
            duplicate: () => ({
                status: 'ready',
                subscribe: mock(async () => 1),
                unsubscribe: mock(async () => 1),
                quit: mock(async () => 'OK'),
                on: mock(() => undefined),
            }),
        }
        const adapter = new RemotePlatformAdapter('mock-vm-stop', {
            sessionId: 'sess-stop',
            redisClient: mockRedis as any,
            timeoutMs: 60_000,
            signal: controller.signal,
            onQuestionSettled: settled,
        })
        const answer = adapter.ui.askQuestion([{ question: 'Pick one', options: ['A', 'B'] }])
        await new Promise((r) => setTimeout(r, 5))
        controller.abort()
        expect(await answer).toBe(STOPPED_BEFORE_ANSWER_RESULT)
        expect(settled).toHaveBeenCalledTimes(1)
        expect(adapter.getParkedQuestionId()).toBeNull()
    })

    it('with no way to reach the user, no answer is picked', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-no-redis', {
            timeoutMs: 100,
        })

        const questions = [
            {
                question: 'Choose database',
                options: ['(Recommended) PostgreSQL', 'SQLite'],
            },
        ]

        const result = await adapter.ui.askQuestion(questions)
        expect(result).toBe(NO_ONE_TO_ASK_RESULT)
    })
})
