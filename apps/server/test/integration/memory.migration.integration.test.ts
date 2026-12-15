import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { prisma } from '@december/database'
import { describe, it, expect, afterAll, beforeAll } from 'bun:test'

import { cleanupTestUser, createSignedInUser } from '../helpers'

// the migration that moves the account rules into memory (M1, M8, M10). the test database has
// it applied already, so the test puts a rule table back, fills it and runs the file again: it
// is written to be safe to run twice
const MIGRATION = join(
    import.meta.dir,
    '../../../../packages/database/prisma/migrations/20261215130000_merge_rules_into_memory/migration.sql'
)

/** the statements of the file, one by one: prisma runs one statement a call */
const statementsOf = (sql: string): string[] => {
    const statements: string[] = []
    let current = ''
    let inDollar = false
    for (const line of sql.split('\n')) {
        if (!inDollar && line.trim().startsWith('--')) continue
        current += `${line}\n`
        if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inDollar = !inDollar
        if (!inDollar && line.trim().endsWith(';')) {
            statements.push(current.trim())
            current = ''
        }
    }
    return statements.filter(Boolean)
}

const runMigration = async () => {
    for (const statement of statementsOf(readFileSync(MIGRATION, 'utf8'))) {
        await prisma.$executeRawUnsafe(statement)
    }
}

const tableExists = async (name: string) => {
    const rows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
        `SELECT count(*)::bigint AS count FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1`,
        name
    )
    return Number(rows[0]?.count ?? 0) > 0
}

describe('migration: rules into memory', () => {
    const stamp = Date.now()
    let userId: string

    beforeAll(async () => {
        const user = await createSignedInUser({
            email: `memory-migration-${stamp}@example.com`,
            name: 'Memory Migration',
        })
        userId = user.userId
        await prisma.$executeRawUnsafe(`
            CREATE TABLE IF NOT EXISTS "UserRule" (
                "id" TEXT NOT NULL,
                "userId" TEXT NOT NULL,
                "name" TEXT NOT NULL,
                "body" TEXT NOT NULL,
                "enabled" BOOLEAN NOT NULL DEFAULT true,
                "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
                "updatedAt" TIMESTAMP(3) NOT NULL,
                CONSTRAINT "UserRule_pkey" PRIMARY KEY ("id")
            )
        `)
    })

    afterAll(async () => {
        await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "UserRule"')
        await cleanupTestUser({ id: userId })
    })

    it('copies every rule as a memory from the user and drops the rule table', async () => {
        // 99 memories already: the 3 rules put the account over the cap, and none is lost
        await prisma.userMemory.createMany({
            data: Array.from({ length: 99 }, (_, i) => ({
                userId,
                content: `note ${i}`,
                source: 'agent',
            })),
        })
        const rules = [
            {
                id: crypto.randomUUID(),
                name: 'rule-a',
                body: 'Write commits in lowercase.',
                enabled: true,
            },
            {
                id: crypto.randomUUID(),
                name: 'rule-b',
                body: 'No em dashes.\nAnywhere.',
                enabled: false,
            },
            { id: crypto.randomUUID(), name: 'rule-c', body: 'Use bun.', enabled: true },
        ]
        const createdAt = new Date('2026-01-02T03:04:05.000Z')
        const updatedAt = new Date('2026-02-03T04:05:06.000Z')
        for (const rule of rules) {
            await prisma.$executeRawUnsafe(
                `INSERT INTO "UserRule" ("id", "userId", "name", "body", "enabled", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                rule.id,
                userId,
                rule.name,
                rule.body,
                rule.enabled,
                createdAt,
                updatedAt
            )
        }

        await runMigration()

        expect(await tableExists('UserRule')).toBe(false)
        expect(await prisma.userMemory.count({ where: { userId } })).toBe(102)
        const moved = await prisma.userMemory.findMany({
            where: { id: { in: rules.map((rule) => rule.id) } },
        })
        expect(moved).toHaveLength(3)
        for (const rule of rules) {
            const row = moved.find((memory) => memory.id === rule.id)
            expect(row).toMatchObject({
                userId,
                content: rule.body,
                source: 'user',
                enabled: rule.enabled,
                sessionId: null,
                sessionTitle: null,
            })
            // the name is dropped (M10-A): it is not in the text
            expect(row?.content).not.toContain(rule.name)
            expect(row?.createdAt.toISOString()).toBe(createdAt.toISOString())
            expect(row?.updatedAt.toISOString()).toBe(updatedAt.toISOString())
        }
        // the memories that were there keep their switch on
        expect(await prisma.userMemory.count({ where: { userId, enabled: false } })).toBe(1)
    })

    it('does nothing when it runs again', async () => {
        await runMigration()
        expect(await tableExists('UserRule')).toBe(false)
        expect(await prisma.userMemory.count({ where: { userId } })).toBe(102)
    })
})
