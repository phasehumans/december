import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { prisma } from '@december/database'
import { SCREEN_FILE_MAX_BYTES } from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import {
    setMockSandboxBytesWriter,
    setMockSandboxFileStreamer,
    setMockSandboxRunner,
} from '../../src/modules/platform/platform.utils'
import { authCookieToken, cleanupTestUser, getRandomIP, signInWithPassword } from '../helpers'

import type { SandboxCommandOptions } from '../../src/modules/platform/platform.utils'

// files in and out of the Computer tab's screen: RC5-A (drop on the Desktop) and RC6-A
// (the Downloads list and a download)
describe('/session/:id/screen files', () => {
    const stamp = Date.now()

    let ownerId: string
    let strangerId: string
    let ownerToken: string
    let strangerToken: string
    let runningId: string
    let pausedId: string
    let noMachineId: string

    const runningVm = `vm-screen-${stamp}`

    // each sandbox is a folder here: /home/user/Desktop is <machine>/home/user/Desktop
    const machinesDir = mkdtempSync(join(tmpdir(), 'december-screen-machines-'))
    const inMachine = (vmId: string, path: string) => join(machinesDir, vmId, path)
    const desktop = (name = '') => inMachine(runningVm, join('/home/user/Desktop', name))
    const downloads = (name = '') => inMachine(runningVm, join('/home/user/Downloads', name))

    let commands: SandboxCommandOptions[] = []
    let failWrite = false

    const auth = (req: request.Test, token: string) =>
        req.set('x-forwarded-for', getRandomIP()).set('Authorization', `Bearer ${token}`)

    const drop = (token: string, sessionId: string, name: string, body: Buffer) =>
        auth(
            request(app)
                .post(`/api/v1/session/${sessionId}/screen/files`)
                .query({ name })
                .set('Content-Type', 'application/octet-stream')
                .send(body),
            token
        )

    const list = (token: string, sessionId: string) =>
        auth(request(app).get(`/api/v1/session/${sessionId}/screen/downloads`), token)

    const download = (token: string, sessionId: string, encodedName: string) =>
        auth(
            request(app)
                .get(`/api/v1/session/${sessionId}/screen/downloads/${encodedName}`)
                .buffer(true)
                .parse((res, callback) => {
                    const chunks: Buffer[] = []
                    res.on('data', (chunk: Buffer) => chunks.push(chunk))
                    res.on('end', () => callback(null, Buffer.concat(chunks)))
                }),
            token
        )

    const makeUser = async (label: string) => {
        const email = `screen-files-${label}-${stamp}@example.com`
        const user = await prisma.user.create({
            data: { email, name: `Screen ${label}`, emailVerified: true, creditBalance: 5000 },
        })
        const token = authCookieToken(await signInWithPassword(app, email))
        return { id: user.id, token }
    }

    beforeAll(async () => {
        setMockSandboxBytesWriter(async (options) => {
            if (failWrite) throw new Error('sandbox is gone')
            const file = inMachine(String(options.sandboxId), options.path)
            mkdirSync(dirname(file), { recursive: true })
            writeFileSync(file, options.content)
        })
        setMockSandboxFileStreamer(async (options) => {
            const file = inMachine(String(options.sandboxId), options.path)
            return new Blob([readFileSync(file)]).stream()
        })
        setMockSandboxRunner(async (options) => {
            commands.push(options)
            const { sandboxId, command, envs = {} } = options
            const mapped: Record<string, string> = { ...envs }
            for (const key of ['DIR', 'TMP']) {
                if (envs[key]) mapped[key] = inMachine(String(sandboxId), envs[key])
            }
            const run = Bun.spawnSync(['bash', '-c', command], {
                env: { PATH: process.env.PATH, ...mapped },
            })
            return {
                exitCode: run.exitCode,
                stdout: run.stdout.toString(),
                stderr: run.stderr.toString(),
            }
        })

        const owner = await makeUser('owner')
        const stranger = await makeUser('stranger')
        ownerId = owner.id
        ownerToken = owner.token
        strangerId = stranger.id
        strangerToken = stranger.token

        const running = await prisma.session.create({
            data: { userId: ownerId, title: 'Screen', vmId: runningVm, sandboxStatus: 'RUNNING' },
        })
        runningId = running.id

        const paused = await prisma.session.create({
            data: {
                userId: ownerId,
                title: 'Paused',
                vmId: `vm-screen-paused-${stamp}`,
                sandboxStatus: 'PAUSED',
            },
        })
        pausedId = paused.id

        const none = await prisma.session.create({ data: { userId: ownerId, title: 'None' } })
        noMachineId = none.id
    })

    beforeEach(() => {
        commands = []
        failWrite = false
    })

    afterAll(async () => {
        setMockSandboxRunner(null)
        setMockSandboxBytesWriter(null)
        setMockSandboxFileStreamer(null)
        rmSync(machinesDir, { recursive: true, force: true })
        const ids = [ownerId, strangerId].filter(Boolean)
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) {
            await cleanupTestUser({ id })
        }
    })

    describe('POST /screen/files', () => {
        it('puts the file on the Desktop under a safe name and adds a chat row', async () => {
            const body = Buffer.from('%PDF-1.7 hello')
            const res = await drop(ownerToken, runningId, '../../etc/My Report!.pdf', body)

            expect(res.status).toBe(201)
            expect(res.body.data.name).toBe('My_Report.pdf')
            expect(res.body.data.path).toBe('/home/user/Desktop/My_Report.pdf')
            expect(readFileSync(desktop('My_Report.pdf'))).toEqual(body)
            // the upload left nothing beside the Desktop
            expect(readdirSync(desktop()).filter((name) => name.startsWith('.'))).toEqual([])

            const notice = res.body.data.notice
            expect(notice.role).toBe('SYSTEM')
            expect(notice.blocks).toEqual([
                {
                    type: 'notice',
                    kind: 'screen_file',
                    text: 'You put My_Report.pdf on the Desktop',
                    path: '/home/user/Desktop/My_Report.pdf',
                },
            ])

            const saved = await prisma.message.findUnique({ where: { id: notice.id } })
            expect(saved?.role).toBe('SYSTEM')
            expect(saved?.sessionId).toBe(runningId)
            expect(saved?.content).toBe(
                'The user put My_Report.pdf on the Desktop: /home/user/Desktop/My_Report.pdf'
            )
        })

        it('never overwrites: a taken name gets -2, then -3', async () => {
            const first = await drop(ownerToken, runningId, 'notes.txt', Buffer.from('one'))
            const second = await drop(ownerToken, runningId, 'notes.txt', Buffer.from('two'))
            const third = await drop(ownerToken, runningId, 'notes.txt', Buffer.from('three'))

            expect(first.body.data.name).toBe('notes.txt')
            expect(second.body.data.name).toBe('notes-2.txt')
            expect(third.body.data.name).toBe('notes-3.txt')
            expect(readFileSync(desktop('notes.txt'), 'utf8')).toBe('one')
            expect(readFileSync(desktop('notes-2.txt'), 'utf8')).toBe('two')
            expect(readFileSync(desktop('notes-3.txt'), 'utf8')).toBe('three')
            expect(third.body.data.notice.blocks[0].text).toBe('You put notes-3.txt on the Desktop')
        })

        it('skips a folder or a link that has the name', async () => {
            mkdirSync(desktop('photo.png'), { recursive: true })
            symlinkSync('/etc/passwd', desktop('photo-2.png'))
            symlinkSync('/nowhere/at/all', desktop('photo-3.png'))

            const res = await drop(ownerToken, runningId, 'photo.png', Buffer.from('png'))

            expect(res.status).toBe(201)
            expect(res.body.data.name).toBe('photo-4.png')
            expect(readFileSync(desktop('photo-4.png'), 'utf8')).toBe('png')
            expect(readdirSync(desktop('photo.png'))).toEqual([])
        })

        it('keeps a double extension together', async () => {
            await drop(ownerToken, runningId, 'site.tar.gz', Buffer.from('a'))
            const res = await drop(ownerToken, runningId, 'site.tar.gz', Buffer.from('b'))
            expect(res.body.data.name).toBe('site-2.tar.gz')
        })

        it('refuses an empty file, a file over the cap and a body that is not bytes', async () => {
            const empty = await drop(ownerToken, runningId, 'empty.txt', Buffer.alloc(0))
            expect(empty.status).toBe(400)

            // supertest under bun does not finish a body of this size, so this request goes
            // to a listening server
            const server = app.listen(0)
            try {
                const { port } = server.address() as { port: number }
                const big = await fetch(
                    `http://127.0.0.1:${port}/api/v1/session/${runningId}/screen/files?name=big.bin`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${ownerToken}`,
                            'Content-Type': 'application/octet-stream',
                            'x-forwarded-for': getRandomIP(),
                        },
                        body: Buffer.alloc(SCREEN_FILE_MAX_BYTES + 1),
                    }
                )
                expect(big.status).toBe(413)
                expect(((await big.json()) as { message: string }).message).toBe(
                    'the file is larger than 20 MB'
                )
            } finally {
                server.close()
            }
            expect(existsSync(desktop('big.bin'))).toBe(false)

            const json = await auth(
                request(app)
                    .post(`/api/v1/session/${runningId}/screen/files`)
                    .query({ name: 'a.txt' })
                    .send({ content: 'hi' }),
                ownerToken
            )
            expect(json.status).toBe(400)

            const noName = await drop(ownerToken, runningId, '', Buffer.from('x'))
            expect(noName.status).toBe(400)
        })

        it('is for the owner only', async () => {
            const res = await drop(strangerToken, runningId, 'evil.txt', Buffer.from('x'))
            expect(res.status).toBe(404)
            expect(existsSync(desktop('evil.txt'))).toBe(false)
            expect(commands).toHaveLength(0)

            const anonymous = await request(app)
                .post(`/api/v1/session/${runningId}/screen/files`)
                .query({ name: 'anon.txt' })
                .set('x-forwarded-for', getRandomIP())
                .set('Content-Type', 'application/octet-stream')
                .send(Buffer.from('x'))
            expect(anonymous.status).toBe(401)
        })

        it('says when there is no machine or it is paused', async () => {
            const none = await drop(ownerToken, noMachineId, 'a.txt', Buffer.from('x'))
            expect(none.status).toBe(409)
            expect(none.body.message).toBe(
                'This session has no machine. Send a message to start one.'
            )

            const paused = await drop(ownerToken, pausedId, 'a.txt', Buffer.from('x'))
            expect(paused.status).toBe(409)
            expect(paused.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(commands).toHaveLength(0)
        })

        it('gives a 502 and adds no row when the machine cannot take the file', async () => {
            failWrite = true
            const before = await prisma.message.count({ where: { sessionId: runningId } })
            const res = await drop(ownerToken, runningId, 'lost.txt', Buffer.from('x'))
            expect(res.status).toBe(502)
            expect(await prisma.message.count({ where: { sessionId: runningId } })).toBe(before)
        })
    })

    describe('GET /screen/downloads', () => {
        beforeAll(() => {
            mkdirSync(downloads('folder'), { recursive: true })
            writeFileSync(downloads('old.csv'), 'a,b')
            writeFileSync(downloads('new report.pdf'), 'pdf bytes')
            writeFileSync(downloads('.hidden'), 'x')
            writeFileSync(downloads('half.zip.crdownload'), 'x')
            symlinkSync('/etc/passwd', downloads('passwd'))
            utimesSync(downloads('old.csv'), new Date('2026-01-01'), new Date('2026-01-01'))
            utimesSync(downloads('new report.pdf'), new Date('2026-12-01'), new Date('2026-12-01'))
        })

        it('lists the regular files, newest first', async () => {
            const res = await list(ownerToken, runningId)
            expect(res.status).toBe(200)
            expect(res.body.data.files).toEqual([
                {
                    name: 'new report.pdf',
                    sizeBytes: 9,
                    modifiedAt: new Date('2026-12-01').toISOString(),
                },
                { name: 'old.csv', sizeBytes: 3, modifiedAt: new Date('2026-01-01').toISOString() },
            ])
        })

        it('is for the owner only, and needs a running machine', async () => {
            expect((await list(strangerToken, runningId)).status).toBe(404)
            expect((await list(ownerToken, pausedId)).status).toBe(409)
            expect((await list(ownerToken, noMachineId)).status).toBe(409)
        })

        it('sends a file as a download with safe headers', async () => {
            const res = await download(ownerToken, runningId, encodeURIComponent('new report.pdf'))
            expect(res.status).toBe(200)
            expect(Buffer.from(res.body).toString()).toBe('pdf bytes')
            expect(res.headers['content-type']).toBe('application/octet-stream')
            expect(res.headers['content-disposition']).toBe(
                `attachment; filename="new report.pdf"; filename*=UTF-8''new%20report.pdf`
            )
            expect(res.headers['x-content-type-options']).toBe('nosniff')
            expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
            expect(res.headers['content-length']).toBe('9')
        })

        it('refuses links, folders, missing files and names that leave the folder', async () => {
            expect((await download(ownerToken, runningId, 'passwd')).status).toBe(404)
            expect((await download(ownerToken, runningId, 'folder')).status).toBe(404)
            expect((await download(ownerToken, runningId, 'missing.txt')).status).toBe(404)
            // a bare .. (or %2E%2E) is folded away by the URL itself: it never reaches this
            // route, so no file goes out
            for (const name of ['..', '%2E%2E']) {
                const res = await download(ownerToken, runningId, name)
                expect(res.headers['content-disposition']).toBeUndefined()
            }
            expect(commands.some((command) => command.envs?.NAME?.includes('..'))).toBe(false)
            expect((await download(ownerToken, runningId, 'a..b')).status).toBe(400)
            expect((await download(ownerToken, runningId, '..%2Fx')).status).toBe(400)
            expect((await download(ownerToken, runningId, 'a%2Fb')).status).toBe(400)
            expect((await download(ownerToken, runningId, '.hidden')).status).toBe(400)
        })

        it('does not give a file to another user', async () => {
            const res = await download(strangerToken, runningId, 'old.csv')
            expect(res.status).toBe(404)
            expect((await download(ownerToken, pausedId, 'old.csv')).status).toBe(409)
        })
    })
})
