// one-time clean-up after K1-A: before it, every `agent_jobs` job held the user's secret values,
// and redis kept finished jobs for good. this removes the values from every job that is not
// running, and removes finished jobs.
//
// run it after the new worker is live (it reads secrets from the database), so a job that
// still waits starts with its secrets:
//   REDIS_URL=redis://... bun scripts/strip-job-secrets.ts          (shows what it would do)
//   REDIS_URL=redis://... bun scripts/strip-job-secrets.ts --apply

import { Queue } from 'bullmq'
import Redis from 'ioredis'

const apply = process.argv.includes('--apply')
const redisUrl = process.env.REDIS_URL
if (!redisUrl) {
    console.error('Set REDIS_URL')
    process.exit(1)
}

const connection = new Redis(redisUrl, { maxRetriesPerRequest: null })
const queue = new Queue('agent_jobs', { connection })

// the fields that held a secret value or a token. a job that still waits keeps its git token
// (a review needs it, and it ends within the hour); a failed one never runs again
const SECRET_FIELDS = ['secrets', 'gitToken']
const WAITING_SECRET_FIELDS = ['secrets']

const holdsSecrets = (data: unknown, fields: readonly string[] = SECRET_FIELDS) =>
    Boolean(data && typeof data === 'object' && fields.some((field) => field in data))

const withoutSecrets = (data: Record<string, unknown>, fields: readonly string[]) => {
    const copy = { ...data }
    for (const field of fields) delete copy[field]
    return copy
}

let removed = 0
let stripped = 0

// finished jobs are not needed: they go
const completed = await queue.getJobs(['completed'], 0, -1)
for (const job of completed) {
    if (apply) await job.remove()
    removed++
}

// failed jobs stay for the admin page, without values. waiting jobs keep their place in the
// queue: the new worker reads their secrets from the database
const failed = await queue.getJobs(['failed'], 0, -1)
const waiting = await queue.getJobs(['waiting', 'delayed', 'prioritized', 'paused'], 0, -1)
for (const [jobs, fields] of [
    [failed, SECRET_FIELDS],
    [waiting, WAITING_SECRET_FIELDS],
] as const) {
    for (const job of jobs) {
        if (!holdsSecrets(job.data, fields)) continue
        if (apply) await job.updateData(withoutSecrets(job.data, fields))
        stripped++
    }
}

const active = await queue.getJobs(['active'], 0, -1)
const activeWithSecrets = active.filter((job) => holdsSecrets(job.data)).length

console.log(
    `${apply ? '' : '[dry run] '}finished jobs removed: ${removed}, jobs cleaned of secrets: ${stripped}`
)
if (activeWithSecrets > 0) {
    console.log(
        `${activeWithSecrets} running jobs still hold secrets: they are removed an hour after they finish`
    )
}
if (!apply) console.log('run again with --apply to do it')

await queue.close()
connection.disconnect()
