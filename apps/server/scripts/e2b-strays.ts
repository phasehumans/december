// one-time clean-up after E3: computers made before the env tag carry no metadata, so the
// daily stray sweep never sees them. this lists every running and paused computer on the E2B
// key that no session of this database holds, and deletes them with --apply.
//
// use the E2B key and the database of the same December (prod key with the prod database):
//   E2B_API_KEY=... DATABASE_URL=... bun apps/server/scripts/e2b-strays.ts            (shows what it would do)
//   E2B_API_KEY=... DATABASE_URL=... bun apps/server/scripts/e2b-strays.ts --apply
//
// a computer tagged for another env (dev on a shared key) is never deleted, and neither is one
// started in the last hour (its session may not have saved it yet).

import { prisma } from '@december/database'
import { e2bEnvTag } from '@december/shared'
import { Sandbox } from 'e2b'

const apply = process.argv.includes('--apply')
const apiKey = process.env.E2B_API_KEY
if (!apiKey || !process.env.DATABASE_URL) {
    console.error('Set E2B_API_KEY and DATABASE_URL')
    process.exit(1)
}

const GRACE_MS = 60 * 60 * 1000
const tag = e2bEnvTag()

type Computer = { id: string; state: string; startedAt: Date; env: string | null }

const listComputers = async (): Promise<Computer[]> => {
    const pages = Sandbox.list({ apiKey, limit: 100, query: { state: ['running', 'paused'] } })
    const found: Computer[] = []
    while (pages.hasNext) {
        for (const item of await pages.nextItems()) {
            found.push({
                id: item.sandboxId,
                state: item.state,
                startedAt: new Date(item.startedAt),
                env: (item.metadata as Record<string, string> | undefined)?.env ?? null,
            })
        }
    }
    return found
}

const computers = await listComputers()
const rows = await prisma.session.findMany({
    where: { vmId: { in: computers.map((computer) => computer.id) } },
    select: { vmId: true },
})
const owned = new Set(rows.map((row) => row.vmId))
const now = Date.now()
const strays = computers.filter(
    (computer) =>
        !owned.has(computer.id) &&
        (computer.env === null || computer.env === tag) &&
        now - computer.startedAt.getTime() > GRACE_MS
)

console.log(
    `${computers.length} computers on the key (${computers.filter((c) => c.state === 'paused').length} paused), ${strays.length} with no session (env ${tag} or untagged)`
)
for (const computer of strays) {
    console.log(
        `  ${computer.id}  ${computer.state}  started ${computer.startedAt.toISOString().slice(0, 10)}  env ${computer.env ?? '-'}`
    )
}

if (strays.some((computer) => computer.env === null)) {
    console.log(
        'Untagged computers have no env: if another December (prod or dev) uses this E2B key, run this only with its database.'
    )
}

if (!apply) {
    console.log('Nothing deleted. Run again with --apply to delete these.')
} else {
    let deleted = 0
    for (const computer of strays) {
        try {
            await Sandbox.kill(computer.id, { apiKey })
            deleted++
        } catch (error) {
            console.warn(`could not delete ${computer.id}:`, (error as Error)?.message || error)
        }
    }
    console.log(`Deleted ${deleted} of ${strays.length}.`)
}

await prisma.$disconnect()
