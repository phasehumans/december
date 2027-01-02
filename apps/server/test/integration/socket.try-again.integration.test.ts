import { createServer } from 'http'

import { prisma } from '@december/database'
import { getAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { io as connect } from 'socket.io-client'

import { sessionService } from '../../src/modules/session/session.service'
import { initSocket } from '../../src/socket'
import { cleanupTestUser, createSignedInUser } from '../helpers'

import type { AddressInfo } from 'net'
import type { Socket } from 'socket.io-client'

// #716: "Try again" after an error sends the message with its attached session, skills and
// file. what it sends is read from the saved message, as the chat does after a reload
describe('send_prompt for a message that is sent again', () => {
    const stamp = Date.now()
    const httpServer = createServer()
    const prompt = 'do the same here\n\n@session:login fix'

    let user: { userId: string; token: string }
    let sessionId: string
    let attachedId: string
    let fileId: string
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

    /** sends the prompt and gives the job the worker would take */
    const send = async (parts: {
        sessionMentions?: string[]
        skills?: string[]
        attachments?: string[]
    }) => {
        socket.emit('send_prompt', {
            sessionId,
            prompt,
            billingSource: 'CREDITS',
            effort: 'low',
            ...parts,
        })
        for (let tries = 0; tries < 100; tries += 1) {
            const jobs = await getAgentQueue().getJobs(['waiting', 'prioritized', 'delayed'])
            const job = jobs.find((item) => item?.data.sessionId === sessionId)
            if (job) {
                const data = job.data
                await job.remove()
                return data
            }
            await new Promise((resolve) => setTimeout(resolve, 50))
        }
        throw new Error('no job was queued')
    }

    beforeAll(async () => {
        user = await createSignedInUser({ email: `socket-try-again-${stamp}@example.com` })
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 1000 } })
        const attached = await prisma.session.create({
            data: {
                userId: user.userId,
                title: 'login fix',
                messages: {
                    create: [
                        { role: 'USER', content: 'fix the login redirect', sequence: 1 },
                        { role: 'ASSISTANT', content: 'It now goes to /home.', sequence: 2 },
                    ],
                },
            },
        })
        attachedId = attached.id
        const session = await prisma.session.create({
            data: { userId: user.userId, title: 'try again' },
        })
        sessionId = session.id
        const file = await prisma.messageAttachment.create({
            data: {
                sessionId,
                name: 'notes.txt',
                contentType: 'text/plain',
                sizeBytes: 5,
                fileKey: `sessions/${sessionId}/attachments/notes/notes.txt`,
            },
        })
        fileId = file.id

        initSocket(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
        // the server subscribes to redis when it starts: give that a moment
        await new Promise((resolve) => setTimeout(resolve, 300))
        socket = await open(user.token)
    })

    afterAll(async () => {
        socket?.disconnect()
        httpServer.close()
        if (user) {
            await prisma.session.deleteMany({ where: { userId: user.userId } })
            await cleanupTestUser({ id: user.userId })
        }
    })

    it('gives the second run the same session, skills and file as the first', async () => {
        const first = await send({
            sessionMentions: [attachedId],
            skills: ['deploy'],
            attachments: [fileId],
        })
        expect(first.prompt).toContain('fix the login redirect')
        expect(first.attachments).toHaveLength(1)

        // the run fails: its error is saved, and the session is free again
        await sessionService.releaseRun({ sessionId, runId: first.runId })
        await prisma.message.create({
            data: { sessionId, role: 'ASSISTANT', content: '', status: 'error', sequence: 2 },
        })

        const saved = await prisma.message.findFirstOrThrow({
            where: { sessionId, role: 'USER' },
            include: { attachments: true },
        })
        const [block] = saved.blocks as Array<{ sessions: string[]; skills: string[] }>
        const second = await send({
            sessionMentions: block!.sessions,
            skills: block!.skills,
            attachments: saved.attachments.map((file) => file.id),
        })
        await sessionService.releaseRun({ sessionId, runId: second.runId })

        expect(second.runId).not.toBe(first.runId)
        expect(second.prompt).toBe(first.prompt)
        expect(second.skills).toEqual(['deploy'])
        expect(second.attachments.map((file: { key: string }) => file.key)).toEqual(
            first.attachments.map((file: { key: string }) => file.key)
        )
        // the message of the second try shows the file too
        const messages = await prisma.message.findMany({
            where: { sessionId, role: 'USER' },
            include: { attachments: true },
        })
        expect(messages.map((message) => message.attachments.length)).toEqual([1, 1])
    })
})
