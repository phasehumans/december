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

    describe('the commands the agent suggests (#692)', () => {
        const setup = {
            commands: ['bun install'],
            testCommand: 'bun test',
            lintCommand: null,
            typecheckCommand: null,
            devCommand: null,
        }

        const sessionOn = async (name: string | null) =>
            (
                await prisma.session.create({
                    data: {
                        userId: owner.userId,
                        title: 'suggestion',
                        ...(name ? { githubRepoOwner: 'Acme', githubRepoName: name } : {}),
                    },
                })
            ).id

        const state = (token: string, sessionId: string) =>
            request(app)
                .get('/api/v1/repository-setup/suggestion')
                .query({ sessionId })
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)

        const answer = (token: string, body: Record<string, unknown>) =>
            request(app)
                .post('/api/v1/repository-setup/suggestion')
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)
                .send(body)

        it('saves the approved commands for later sessions', async () => {
            const sessionId = await sessionOn('Approve')
            // the row a kept image made has no commands and is no answer
            await prisma.repositorySetup.create({
                data: { userId: owner.userId, repoFullName: 'acme/approve', snapshotId: 'snap-2' },
            })
            expect((await state(owner.token, sessionId)).body.data).toEqual({
                answered: false,
                setup: EMPTY,
            })
            const res = await answer(owner.token, { sessionId, accepted: true, setup })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ answered: true, setup })
            const saved = await read(owner.token, { ...repo, repoFullName: 'acme/approve' })
            expect(saved.body.data).toEqual(setup)
        })

        it('saves no command after a refusal, and an old card cannot save later', async () => {
            const sessionId = await sessionOn('Refuse')
            const refused = await answer(owner.token, { sessionId, accepted: false })
            expect(refused.body.data).toEqual({ answered: true, setup: EMPTY })
            const late = await answer(owner.token, { sessionId, accepted: true, setup })
            expect(late.body.data).toEqual({ answered: true, setup: EMPTY })
        })

        it('never replaces a setup the user saved in settings', async () => {
            const sessionId = await sessionOn('Own')
            await save(owner.token, { ...repo, repoFullName: 'acme/own', commands: ['make'] })
            const late = await answer(owner.token, { sessionId, accepted: true, setup })
            expect(late.body.data).toEqual({
                answered: true,
                setup: { ...EMPTY, commands: ['make'] },
            })
        })

        it('is for the owner of a session with a repository, and for real commands', async () => {
            const sessionId = await sessionOn('Guard')
            expect((await state(stranger.token, sessionId)).status).toBe(404)
            const stolen = await answer(stranger.token, { sessionId, accepted: true, setup })
            expect(stolen.status).toBe(404)
            const bare = await sessionOn(null)
            expect((await answer(owner.token, { sessionId: bare, accepted: false })).status).toBe(
                400
            )
            const bad = [
                { sessionId },
                { sessionId, accepted: true },
                { sessionId, accepted: true, setup: { commands: [] } },
                { sessionId, accepted: true, setup: { commands: ['one\ntwo'] } },
                { sessionId, accepted: true, setup: { commands: ['ls \u202e# hidden'] } },
            ]
            for (const body of bad) {
                expect((await answer(owner.token, body)).status).toBe(400)
            }
            expect((await state(owner.token, sessionId)).body.data.answered).toBe(false)
        })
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
