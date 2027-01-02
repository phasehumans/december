import { prisma } from '@december/database'

const attachmentSelect = {
    id: true,
    name: true,
    contentType: true,
    sizeBytes: true,
    fileKey: true,
} as const

/** the session, only when it belongs to this user */
async function findOwnedSession(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true },
    })
}

async function sumSessionBytes(sessionId: string) {
    // a file sent again with "Try again" has a row for each message, and is stored once
    const files = await prisma.messageAttachment.groupBy({
        by: ['fileKey'],
        where: { sessionId },
        _max: { sizeBytes: true },
    })
    return files.reduce((total, file) => total + (file._max.sizeBytes ?? 0), 0)
}

async function createAttachment(data: {
    id: string
    sessionId: string
    name: string
    contentType: string
    sizeBytes: number
    fileKey: string
}) {
    return prisma.messageAttachment.create({ data, select: attachmentSelect })
}

/** one file of a session, only when the session belongs to this user */
async function findOwnedAttachment(data: {
    sessionId: string
    userId: string
    attachmentId: string
}) {
    const { sessionId, userId, attachmentId } = data
    return prisma.messageAttachment.findFirst({
        where: { id: attachmentId, sessionId, session: { userId } },
        select: { id: true, fileKey: true, messageId: true },
    })
}

/** removes a file that no message has. gives the count: 0 when a prompt took it first */
async function deleteWaitingAttachment(data: { sessionId: string; attachmentId: string }) {
    const { sessionId, attachmentId } = data
    const result = await prisma.messageAttachment.deleteMany({
        where: { id: attachmentId, sessionId, messageId: null },
    })
    return result.count
}

/** the user message with this sequence, only in a session of this user */
async function findOwnedUserMessage(data: { sessionId: string; userId: string; sequence: number }) {
    const { sessionId, userId, sequence } = data
    return prisma.message.findFirst({
        where: { sessionId, sequence, role: 'USER', session: { userId } },
        select: { id: true },
    })
}

/**
 * Ties files to the message of their prompt, and gives them. A file that another message of
 * this session has ("Try again" sends the same files) stays there, and this message gets a
 * row of its own for the same stored bytes. An id of another session or user changes nothing.
 */
async function claimForMessage(data: { sessionId: string; ids: string[]; messageId: string }) {
    const { sessionId, ids, messageId } = data
    return prisma.$transaction(async (tx) => {
        await tx.messageAttachment.updateMany({
            where: { id: { in: ids }, sessionId, messageId: null },
            data: { messageId },
        })
        const named = await tx.messageAttachment.findMany({
            where: { id: { in: ids }, sessionId },
            select: { ...attachmentSelect, messageId: true, createdAt: true },
        })
        const fileKeys = named.map((file) => file.fileKey)
        const ofMessage = await tx.messageAttachment.findMany({
            where: { sessionId, messageId, fileKey: { in: fileKeys } },
            select: { fileKey: true },
        })
        const has = new Set(ofMessage.map((file) => file.fileKey))
        const again = named.filter((file) => !has.has(file.fileKey))
        if (again.length > 0) {
            await tx.messageAttachment.createMany({
                data: again.map(({ name, contentType, sizeBytes, fileKey, createdAt }) => ({
                    sessionId,
                    messageId,
                    name,
                    contentType,
                    sizeBytes,
                    fileKey,
                    createdAt,
                })),
            })
        }
        return tx.messageAttachment.findMany({
            where: { sessionId, messageId, fileKey: { in: fileKeys } },
            select: attachmentSelect,
            orderBy: { createdAt: 'asc' },
        })
    })
}

/** the files of a session that a message carries, oldest first */
async function findSentBySession(sessionId: string) {
    return prisma.messageAttachment.findMany({
        where: { sessionId, messageId: { not: null } },
        select: { ...attachmentSelect, messageId: true },
        orderBy: { createdAt: 'asc' },
    })
}

export const attachmentRepository = {
    findOwnedSession,
    sumSessionBytes,
    createAttachment,
    findOwnedAttachment,
    deleteWaitingAttachment,
    findOwnedUserMessage,
    claimForMessage,
    findSentBySession,
}
