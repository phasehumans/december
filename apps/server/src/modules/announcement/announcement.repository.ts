import { prisma } from '@december/database'

const cardSelect = {
    id: true,
    title: true,
    body: true,
    actionLabel: true,
    actionUrl: true,
    pictureKey: true,
    priority: true,
    updatedAt: true,
} as const

/** live now: published, inside its dates, and not closed or clicked by this person. Highest priority first */
async function findNextForUser(data: { userId: string; now: Date }) {
    const { userId, now } = data
    return prisma.announcement.findFirst({
        where: {
            publishedAt: { not: null, lte: now },
            AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
            ],
            views: {
                none: { userId, OR: [{ closedAt: { not: null } }, { clickedAt: { not: null } }] },
            },
        },
        orderBy: [{ priority: 'desc' }, { publishedAt: 'desc' }],
        select: cardSelect,
    })
}

async function findUserOnboarding(userId: string) {
    return prisma.user.findUnique({
        where: { id: userId },
        select: { onboardingCompletedAt: true },
    })
}

async function findPublishedById(id: string) {
    return prisma.announcement.findFirst({
        where: { id, publishedAt: { not: null } },
        select: { id: true },
    })
}

async function findPicture(id: string) {
    return prisma.announcement.findUnique({
        where: { id },
        select: { pictureKey: true, pictureType: true, publishedAt: true },
    })
}

async function ensureView(data: { userId: string; announcementId: string }) {
    const { userId, announcementId } = data
    return prisma.announcementView.upsert({
        where: { userId_announcementId: { userId, announcementId } },
        create: { userId, announcementId },
        update: {},
        select: { id: true },
    })
}

async function setClosedAtIfEmpty(data: { userId: string; announcementId: string; at: Date }) {
    const { userId, announcementId, at } = data
    return prisma.announcementView.updateMany({
        where: { userId, announcementId, closedAt: null },
        data: { closedAt: at },
    })
}

async function setClickedAtIfEmpty(data: { userId: string; announcementId: string; at: Date }) {
    const { userId, announcementId, at } = data
    return prisma.announcementView.updateMany({
        where: { userId, announcementId, clickedAt: null },
        data: { clickedAt: at },
    })
}

// admin page

async function listAll() {
    return prisma.announcement.findMany({
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
        include: { _count: { select: { views: true } } },
    })
}

async function countClosedAndClicked(ids: string[]) {
    const [closed, clicked] = await Promise.all([
        prisma.announcementView.groupBy({
            by: ['announcementId'],
            where: { announcementId: { in: ids }, closedAt: { not: null } },
            _count: { _all: true },
        }),
        prisma.announcementView.groupBy({
            by: ['announcementId'],
            where: { announcementId: { in: ids }, clickedAt: { not: null } },
            _count: { _all: true },
        }),
    ])
    return { closed, clicked }
}

async function findById(id: string) {
    return prisma.announcement.findUnique({ where: { id } })
}

async function findByIdWithCount(id: string) {
    return prisma.announcement.findUnique({
        where: { id },
        include: { _count: { select: { views: true } } },
    })
}

async function create(data: {
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    priority: number
    startsAt: Date | null
    endsAt: Date | null
    createdById: string
}) {
    return prisma.announcement.create({ data })
}

async function update(
    id: string,
    data: Partial<{
        title: string
        body: string
        actionLabel: string
        actionUrl: string
        priority: number
        startsAt: Date | null
        endsAt: Date | null
        publishedAt: Date | null
        pictureKey: string | null
        pictureType: string | null
    }>
) {
    return prisma.announcement.update({ where: { id }, data })
}

async function remove(id: string) {
    return prisma.announcement.delete({ where: { id } })
}

export const announcementRepository = {
    findNextForUser,
    findUserOnboarding,
    findPublishedById,
    findPicture,
    ensureView,
    setClosedAtIfEmpty,
    setClickedAtIfEmpty,
    listAll,
    countClosedAndClicked,
    findById,
    findByIdWithCount,
    create,
    update,
    remove,
}
