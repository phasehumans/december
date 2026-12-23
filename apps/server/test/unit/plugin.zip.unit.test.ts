import { describe, expect, it } from 'bun:test'

import { readServerSecrets, uploadPluginName } from '../../src/modules/plugin/plugin.utils'
import { readPluginZip } from '../../src/modules/plugin/plugin.zip'
import { makeZip } from '../support/plugin-zip'

const paths = (zip: Buffer) => readPluginZip(zip).files.map((file) => file.path)

describe('readPluginZip', () => {
    it('reads packed and stored files with their run bit', () => {
        const { files, folder } = readPluginZip(
            makeZip({
                'plugin.json': '{"name":"a"}',
                'bin/run.sh': { data: '#!/bin/sh', mode: 0o100755, store: true },
                'empty.txt': '',
            })
        )
        expect(folder).toBeNull()
        expect(files.map((file) => [file.path, file.mode, file.data.toString()])).toEqual([
            ['plugin.json', 0o644, '{"name":"a"}'],
            ['bin/run.sh', 0o755, '#!/bin/sh'],
            ['empty.txt', 0o644, ''],
        ])
    })

    it('takes off the folder around the plugin, but never a folder of the format', () => {
        const wrapped = readPluginZip(
            makeZip({ 'tools/plugin.json': '{}', 'tools/skills/a/SKILL.md': 'a' })
        )
        expect(wrapped.folder).toBe('tools')
        expect(wrapped.files.map((file) => file.path)).toEqual(['plugin.json', 'skills/a/SKILL.md'])
        expect(paths(makeZip({ 'skills/a/SKILL.md': 'a' }))).toEqual(['skills/a/SKILL.md'])
    })

    it('leaves out folders, git data and what macos adds', () => {
        expect(
            paths(
                makeZip({
                    'tools/': { data: '', mode: 0o040755 },
                    'tools/plugin.json': '{}',
                    'tools/.git/config': 'x',
                    'tools/.DS_Store': 'x',
                    '__MACOSX/tools/._plugin.json': 'x',
                })
            )
        ).toEqual(['plugin.json'])
    })

    it('reads windows paths', () => {
        expect(paths(makeZip({ 'plugin.json': '{}', 'skills\\a\\SKILL.md': 'a' }))).toEqual([
            'plugin.json',
            'skills/a/SKILL.md',
        ])
    })

    it('refuses paths that leave the folder', () => {
        for (const path of ['../x', 'a/../../x', '/etc/passwd', '..\\x']) {
            expect(() => readPluginZip(makeZip({ [path]: 'x' }))).toThrow('leaves its folder')
        }
    })

    it('refuses links, passwords and the same path twice', () => {
        expect(() =>
            readPluginZip(makeZip({ link: { data: '/etc/passwd', mode: 0o120777 } }))
        ).toThrow('is a link')
        expect(() => readPluginZip(makeZip({ a: { data: 'x', encrypted: true } }))).toThrow(
            'password'
        )
        expect(() =>
            readPluginZip(
                makeZip([
                    ['a', '1'],
                    ['a', '2'],
                ])
            )
        ).toThrow('could not be read')
    })

    it('refuses what is too big', () => {
        const mb = 1024 * 1024
        expect(() => readPluginZip(makeZip({ big: 'x'.repeat(mb + 1) }))).toThrow('over 1 MB')
        const four = Object.fromEntries([1, 2, 3, 4].map((n) => [`f${n}`, 'x'.repeat(mb)]))
        expect(() => readPluginZip(makeZip(four))).toThrow('over 3 MB')
        const many = Object.fromEntries(Array.from({ length: 301 }, (_, n) => [`f${n}`, 'x']))
        expect(() => readPluginZip(makeZip(many))).toThrow('more than 300 files')
    })

    it('stops a file that unzips to more, or less, than it claims', () => {
        const data = 'x'.repeat(2 * 1024 * 1024)
        expect(() => readPluginZip(makeZip({ bomb: { data, claimedSize: 10 } }))).toThrow(
            'could not be read'
        )
        expect(() => readPluginZip(makeZip({ a: { data: 'x', claimedSize: 10 } }))).toThrow(
            'could not be read'
        )
    })

    it('refuses a broken or empty zip', () => {
        const zip = makeZip({ 'plugin.json': '{}' })
        const badOffset = Buffer.from(zip)
        badOffset.writeUInt32LE(0xfffffff0, zip.length - 6)
        for (const bad of [Buffer.alloc(0), Buffer.from('hello'), zip.subarray(0, -5), badOffset]) {
            expect(() => readPluginZip(bad)).toThrow('could not be read')
        }
        expect(() => readPluginZip(makeZip({}))).toThrow('empty')
    })
})

describe('uploadPluginName', () => {
    it('uses the folder, then the .zip name, made safe', () => {
        expect(uploadPluginName({ fileName: 'x.zip', folder: 'tools' })).toBe('tools')
        expect(uploadPluginName({ fileName: 'My Tools (1).ZIP', folder: null })).toBe('My-Tools-1')
        expect(uploadPluginName({ fileName: '..zip', folder: null })).toBe('plugin')
    })
})

describe('readServerSecrets', () => {
    it('lists the names the servers read, without the plugin folder', () => {
        expect(
            readServerSecrets({
                a: {
                    command: 'node',
                    args: ['${CLAUDE_PLUGIN_ROOT}/a.js', '${DB_URL}'],
                    env: { T: '${TOKEN}' },
                },
                b: { url: 'https://${HOST}/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } },
            })
        ).toEqual(['DB_URL', 'HOST', 'TOKEN'])
    })
})
