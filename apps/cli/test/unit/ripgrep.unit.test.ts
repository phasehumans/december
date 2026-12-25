import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { deflateRawSync, gzipSync } from 'node:zlib'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
    extractRipgrep,
    installRipgrep,
    installRipgrepNow,
    setupRipgrep,
} from '../../src/utils/ripgrep'

const tarFile = (name: string, text: string): Buffer => {
    const header = Buffer.alloc(512)
    header.write(name, 0)
    header.write(text.length.toString(8).padStart(11, '0'), 124)
    header.write('0', 156)
    const body = Buffer.alloc(Math.ceil(text.length / 512) * 512)
    body.write(text)
    return Buffer.concat([header, body])
}

const zipOf = (files: Record<string, string>): Buffer => {
    const locals: Buffer[] = []
    const list: Buffer[] = []
    let offset = 0
    for (const [name, text] of Object.entries(files)) {
        const data = deflateRawSync(text)
        const local = Buffer.alloc(30)
        local.writeUInt32LE(0x04034b50, 0)
        local.writeUInt16LE(name.length, 26)
        const entry = Buffer.alloc(46)
        entry.writeUInt32LE(0x02014b50, 0)
        entry.writeUInt16LE(8, 10)
        entry.writeUInt32LE(data.length, 20)
        entry.writeUInt16LE(name.length, 28)
        entry.writeUInt32LE(offset, 42)
        locals.push(local, Buffer.from(name), data)
        list.push(entry, Buffer.from(name))
        offset += 30 + name.length + data.length
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt32LE(offset, 16)
    return Buffer.concat([...locals, ...list, end])
}

describe('ripgrep for a computer that has none', () => {
    const KEYS = ['PATH', 'CI', 'NODE_ENV', 'DECEMBER_CONFIG_DIR'] as const
    let saved: Record<string, string | undefined>
    let dir: string

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-rg-'))
        saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))
        process.env.PATH = path.join(dir, 'empty')
        process.env.DECEMBER_CONFIG_DIR = dir
        process.env.NODE_ENV = 'production'
        delete process.env.CI
    })
    afterEach(() => {
        for (const key of KEYS) {
            if (saved[key] === undefined) delete process.env[key]
            else process.env[key] = saved[key]
        }
        fs.rmSync(dir, { recursive: true, force: true })
    })

    const setup = async () => {
        const folders: string[] = []
        let installed = 0
        await setupRipgrep({
            onInstalled: () => installed++,
            install: async ({ folder }) => {
                folders.push(folder)
                fs.mkdirSync(folder, { recursive: true })
                fs.writeFileSync(
                    path.join(folder, process.platform === 'win32' ? 'rg.exe' : 'rg'),
                    ''
                )
                return true
            },
        })
        return { folders, installed }
    }

    test('finds rg in the release files, not the files with a similar name', () => {
        const tar = Buffer.concat([
            tarFile('rg-1/complete/_rg', 'no'),
            tarFile('rg-1/doc/rg.1', 'no'),
            tarFile('rg-1/rg', 'program'),
            Buffer.alloc(1024),
        ])
        expect(extractRipgrep(gzipSync(tar), 'x.tar.gz').toString()).toBe('program')
        const zip = zipOf({ 'rg-1/doc/rg.1': 'no', 'rg-1/rg.exe': 'program' })
        expect(extractRipgrep(zip, 'x.zip').toString()).toBe('program')
        expect(() => extractRipgrep(zipOf({ 'a.txt': 'no' }), 'x.zip')).toThrow('no rg')
    })

    test('a download with a wrong checksum is not saved', async () => {
        const folder = path.join(dir, 'bin')
        const download = async () => zipOf({ 'rg-1/rg.exe': 'changed' })
        await expect(installRipgrep({ folder, system: 'win32-x64', download })).rejects.toThrow(
            'wrong checksum'
        )
        expect(fs.existsSync(folder)).toBe(false)
        expect(await installRipgrep({ folder, system: 'sunos-x64', download })).toBe(false)
    })

    test('installs once, then only puts the folder at the end of PATH', async () => {
        const first = await setup()
        expect(first).toMatchObject({ installed: 1 })
        const [folder] = first.folders
        expect(process.env.PATH!.split(path.delimiter).at(-1)).toBe(folder!)

        process.env.PATH = path.join(dir, 'empty')
        expect(await setup()).toEqual({ folders: [], installed: 0 })
        expect(process.env.PATH).toEndWith(folder!)
    })

    test('does nothing when rg is there, or on a CI machine', async () => {
        const own = path.join(dir, 'own')
        fs.mkdirSync(own)
        fs.writeFileSync(path.join(own, process.platform === 'win32' ? 'rg.exe' : 'rg'), '')
        process.env.PATH = own
        expect((await setup()).folders).toEqual([])
        expect(process.env.PATH).toBe(own)

        process.env.PATH = path.join(dir, 'empty')
        process.env.CI = '1'
        expect((await setup()).folders).toEqual([])
    })

    test('a failed download changes nothing', async () => {
        const before = process.env.PATH
        await setupRipgrep({
            onInstalled: () => {
                throw new Error('not installed')
            },
            install: async () => {
                throw new Error('offline')
            },
        })
        expect(process.env.PATH).toBe(before)
    })
    describe('the ripgrep step of the installers', () => {
        const program = process.platform === 'win32' ? 'rg.exe' : 'rg'
        const fakeInstall = (calls: string[]) => async (options: { folder: string }) => {
            calls.push(options.folder)
            fs.mkdirSync(options.folder, { recursive: true })
            fs.writeFileSync(path.join(options.folder, program), '')
            return true
        }

        test('downloads to the folder that the first start reads, so that start downloads nothing', async () => {
            const calls: string[] = []
            const line = await installRipgrepNow({ install: fakeInstall(calls) })
            expect(line).toMatch(/^ripgrep \d+\.\d+\.\d+ is ready$/)
            expect(calls).toHaveLength(1)
            expect(path.dirname(calls[0]!)).toBe(path.join(dir, 'bin'))

            const start = await setup()
            expect(start).toEqual({ folders: [], installed: 0 })
            expect(process.env.PATH!.split(path.delimiter).at(-1)).toBe(calls[0]!)
        })

        test('an update keeps the file, and downloads nothing when the version is the same', async () => {
            const calls: string[] = []
            await installRipgrepNow({ install: fakeInstall(calls) })
            expect(await installRipgrepNow({ install: fakeInstall(calls) })).toContain('is ready')
            expect(calls).toHaveLength(1)
            expect(fs.existsSync(path.join(calls[0]!, program))).toBe(true)
        })

        test('an update to another version replaces the old folder', async () => {
            const old = path.join(dir, 'bin', 'ripgrep-0.0.1')
            fs.mkdirSync(old, { recursive: true })
            fs.writeFileSync(path.join(old, program), '')
            fs.writeFileSync(path.join(dir, 'bin', 'december'), '')
            const calls: string[] = []
            await installRipgrepNow({ install: fakeInstall(calls) })
            expect(fs.existsSync(old)).toBe(false)
            expect(fs.readdirSync(path.join(dir, 'bin')).sort()).toEqual(
                ['december', path.basename(calls[0]!)].sort()
            )
        })

        test('the rg of the user is used, and nothing is downloaded', async () => {
            if (process.platform === 'win32') return
            const own = path.join(dir, 'own')
            fs.mkdirSync(own)
            fs.writeFileSync(path.join(own, 'rg'), '#!/bin/sh\n', { mode: 0o755 })
            process.env.PATH = own
            const calls: string[] = []
            expect(await installRipgrepNow({ install: fakeInstall(calls) })).toBe(
                'ripgrep found on your PATH'
            )
            expect(calls).toEqual([])
        })

        test('a failed download throws and leaves the old version in place', async () => {
            const old = path.join(dir, 'bin', 'ripgrep-0.0.1')
            fs.mkdirSync(old, { recursive: true })
            const install = async () => {
                throw new Error('the ripgrep download has a wrong checksum')
            }
            await expect(installRipgrepNow({ install })).rejects.toThrow('wrong checksum')
            expect(fs.existsSync(old)).toBe(true)
        })

        test('says so when the system has no file, and does not download on a CI machine', async () => {
            expect(await installRipgrepNow({ install: async () => false })).toContain(
                'ripgrep has no file for'
            )
            process.env.CI = '1'
            const calls: string[] = []
            expect(await installRipgrepNow({ install: fakeInstall(calls) })).toBe(
                'ripgrep is not downloaded on a CI machine'
            )
            expect(calls).toEqual([])
        })
    })
})
