import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

const EMPTY = {
    commands: [],
    testCommand: null,
    lintCommand: null,
    typecheckCommand: null,
    devCommand: null,
}

// the setup commands of a repository (#661)
describe('repository setup', () => {
    const stamp = Date.now()
    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }

    const read = (token: string, query: Record<string, string>) =>
        request(app)
            .get('/api/v1/repository-setup')
            .query(query)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    const save = (token: string, body: Record<string, unknown>) =>
        request(app)
            .put('/api/v1/repository-setup')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body)

    const repo = { provider: 'GITHUB', repoFullName: 'Acme/Web' }

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `repo-setup-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `repo-setup-other-${stamp}@example.com` })
    })

    afterAll(async () => {
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: stranger.userId })
    })

    it('needs a sign-in', async () => {
        const get = await request(app).get('/api/v1/repository-setup').query(repo)
        expect(get.status).toBe(401)
        const put = await request(app)
            .put('/api/v1/repository-setup')
            .send({ ...repo, commands: [] })
        expect(put.status).toBe(401)
    })

    it('gives an empty setup for a repository with none', async () => {
        const res = await read(owner.token, repo)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual(EMPTY)
    })

    it('saves trimmed commands, in lower case of the repository, for this user only', async () => {
        const res = await save(owner.token, {
            ...repo,
            commands: ['  bun install ', 'cp .env.example .env'],
            testCommand: 'bun test',
            lintCommand: ' ',
        })
        expect(res.status).toBe(200)
        const saved = {
            ...EMPTY,
            commands: ['bun install', 'cp .env.example .env'],
            testCommand: 'bun test',
        }
        expect(res.body.data).toEqual(saved)

        const rows = await prisma.repositorySetup.findMany({ where: { userId: owner.userId } })
        expect(rows.map((row) => row.repoFullName)).toEqual(['acme/web'])
        const other = await read(owner.token, { ...repo, repoFullName: 'acme/web' })
        expect(other.body.data).toEqual(saved)
        expect((await read(stranger.token, repo)).body.data).toEqual(EMPTY)
        const gitlab = await read(owner.token, { ...repo, provider: 'GITLAB' })
        expect(gitlab.body.data).toEqual(EMPTY)
    })

    it('changes the same row and leaves the snapshot alone', async () => {
        const where = { userId: owner.userId, repoFullName: 'acme/web' }
        await prisma.repositorySetup.updateMany({
            where,
            data: { snapshotId: 'snap-1', snapshotKey: 'key-1', snapshotAt: new Date() },
        })
        const res = await save(owner.token, { ...repo, commands: ['npm ci'] })
        expect(res.body.data).toEqual({ ...EMPTY, commands: ['npm ci'] })

        const rows = await prisma.repositorySetup.findMany({ where })
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ snapshotId: 'snap-1', snapshotKey: 'key-1' })
        expect(rows[0]!.snapshotAt).not.toBeNull()
    })

    it('takes a GitLab repository in a nested group', async () => {
        const nested = { provider: 'GITLAB', repoFullName: 'group/team/infra' }
        expect((await save(owner.token, { ...nested, commands: ['make'] })).status).toBe(200)
        expect((await read(owner.token, nested)).body.data.commands).toEqual(['make'])
    })

    it('refuses what is not a setup', async () => {
        const bad: Record<string, unknown>[] = [
            { ...repo },
            { ...repo, commands: [' '] },
            { ...repo, commands: ['one\ntwo'] },
            { ...repo, commands: ['x'.repeat(501)] },
            { ...repo, commands: Array.from({ length: 21 }, () => 'ls') },
            { ...repo, commands: [], devCommand: 'x'.repeat(501) },
            { ...repo, commands: [], devCommand: 'one\ntwo' },
            { ...repo, commands: [], snapshotId: 'mine' },
            { ...repo, provider: 'BITBUCKET', commands: [] },
            { ...repo, repoFullName: 'web', commands: [] },
            { ...repo, repoFullName: 'acme/..', commands: [] },
            { ...repo, repoFullName: 'acme/team/web', commands: [] },
        ]
        for (const body of bad) {
            expect((await save(owner.token, body)).status).toBe(400)
        }
        expect((await read(owner.token, { provider: 'GITHUB' })).status).toBe(400)
    })
})
