import { createServer } from 'http'

import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { io as connect } from 'socket.io-client'

import { sessionService } from '../../src/modules/session/session.service'
import { initSocket } from '../../src/socket'
import { cleanupTestUser, createSignedInUser } from '../helpers'

import type { AddressInfo } from 'net'
import type { Socket } from 'socket.io-client'

// send_prompt on December credits: a model of another provider is refused before the
// prompt is saved or a job is queued
describe('send_prompt with a model December credits do not run', () => {
    const stamp = Date.now()
    const httpServer = createServer()

    let user: { userId: string; token: string }
    let sessionId: string
    let socket: Socket

    const open = (token: string) =>
        new Promise<Socket>((resolve, reject) => {
            const { port } = httpServer.address() as AddressInfo
            const client = connect(`http://127.0.0.1:${port}`, {
                auth: { token },
                transports: ['websocket'],
                forceNew: true,
                reconnection: false,
            })
            client.once('connect', () => resolve(client))
            client.once('connect_error', reject)
        })

    const once = <T>(event: string) =>
        new Promise<T>((resolve) => socket.once(event, (payload: T) => resolve(payload)))

    const savedConfig = async () =>
        (await prisma.sessionSettings.findUnique({ where: { sessionId } }))?.config

    beforeAll(async () => {
        user = await createSignedInUser({ email: `socket-wallet-model-${stamp}@example.com` })
        // credits, so the prompt passes the balance check and reaches the model check
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 1000 } })
        const session = await prisma.session.create({
            data: { userId: user.userId, title: 'wallet model' },
        })
        sessionId = session.id
        await prisma.sessionSettings.create({
            data: {
                sessionId,
                config: { planFirst: false, effort: 'low', model: 'claude-opus-5-5' },
            },
        })

        initSocket(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
        // the server subscribes to redis when it starts: give that a moment
        await new Promise((resolve) => setTimeout(resolve, 300))
        socket = await open(user.token)
    })

    afterAll(async () => {
        socket?.disconnect()
        httpServer.close()
        if (sessionId) await prisma.session.deleteMany({ where: { id: sessionId } })
        if (user) await cleanupTestUser({ id: user.userId })
    })

    it('answers with the refusal, saves no message and leaves the session free', async () => {
        const configBefore = await savedConfig()
        const error = once<{ message: string }>('error')
        socket.emit('send_prompt', {
            sessionId,
            prompt: 'build a todo app',
            billingSource: 'CREDITS',
            model: 'gpt-4o',
            provider: 'openai',
            effort: 'max',
            planFirst: true,
        })

        const { message } = await error
        expect(message).toContain('Claude')
        expect(message).toContain('gpt-4o')

        expect(await prisma.message.count({ where: { sessionId } })).toBe(0)
        // the level and plan first sent with the refused prompt are not saved
        expect(await savedConfig()).toEqual(configBefore)
        // the run this prompt claimed was given back: a new prompt can start one
        const runId = await sessionService.claimSessionRun({ sessionId })
        expect(typeof runId).toBe('string')
        await sessionService.releaseRun({ sessionId, runId: runId! })
    })
})
