import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'bun:test'
import { Template } from 'e2b'

import { decemberDevTemplate } from '../../sandbox-template/template'
import {
    buildLookArchive,
    LOOK_ARCHIVE_PATH,
    LOOK_FILES_HASH,
    LOOK_NUMBER,
    LOOK_NUMBER_FILE,
    LOOK_SOURCES,
    lookApplyCommand,
    lookFilesHash,
    needsLookRefresh,
    readLookFiles,
    ScreenLook,
} from '../../src/screen-look'
import { LOOK_NUMBER_PATH } from '../../src/screen-machine'

const TEMPLATE_DIR = join(import.meta.dir, '../../sandbox-template')

// LG2-B: computers made before a change of the look get the new look at a screen start
describe('the look number', () => {
    it('old number -> copy, same number -> nothing', () => {
        expect(needsLookRefresh({ onComputer: LOOK_NUMBER - 1, shipped: LOOK_NUMBER })).toBe(true)
        expect(needsLookRefresh({ onComputer: LOOK_NUMBER, shipped: LOOK_NUMBER })).toBe(false)
    })

    it('a computer with no number was made before the numbers: copy', () => {
        expect(needsLookRefresh({ onComputer: null, shipped: LOOK_NUMBER })).toBe(true)
    })

    it('a newer look (from a newer worker) is never taken back', () => {
        expect(needsLookRefresh({ onComputer: LOOK_NUMBER + 1, shipped: LOOK_NUMBER })).toBe(false)
    })

    it('the file new images get holds the same number as the worker', () => {
        const baked = readFileSync(join(TEMPLATE_DIR, LOOK_NUMBER_FILE), 'utf8')
        expect(baked).toBe(`${LOOK_NUMBER}\n`)
        // the template copies files/xdg to /etc/xdg: that file is the number on the disk
        expect(`/etc/xdg/${LOOK_NUMBER_FILE.replace('files/xdg/', '')}`).toBe(LOOK_NUMBER_PATH)
    })

    it('every change of a look file comes with a new number', async () => {
        const hash = lookFilesHash(await readLookFiles())
        if (hash !== LOOK_FILES_HASH) {
            throw new Error(
                'A look file changed (sandbox-template/files or assets). In ' +
                    'apps/worker/src/screen-look.ts add 1 to LOOK_NUMBER, write the same number to ' +
                    `sandbox-template/${LOOK_NUMBER_FILE}, and set LOOK_FILES_HASH to '${hash}'.`
            )
        }
    })
})

describe('the look files', () => {
    it('go where the template copies them', async () => {
        const json = JSON.parse(await Template.toJSON(decemberDevTemplate, false))
        const copies = (json.steps as Array<{ type: string; args: string[] }>)
            .filter((step) => step.type === 'COPY')
            .map((step) => ({ from: step.args[0]!, to: step.args[1]!.replace(/\/$/, '') }))
        for (const source of LOOK_SOURCES) {
            expect(copies).toContainEqual({ from: source.from, to: source.to })
        }
        // every copy of the template is a look source, but the shell settings (not the look)
        const known = LOOK_SOURCES.map((source) => source.from)
        expect(copies.map((copy) => copy.from).filter((from) => !known.includes(from))).toEqual([
            'files/profile.d',
        ])
    })

    it('are the icons, the bar, the dock, the wallpaper and the scripts', async () => {
        const paths = (await readLookFiles()).map((file) => file.path)
        for (const path of [
            '/usr/local/bin/december-screen',
            '/usr/local/bin/december-desktop',
            '/usr/share/icons/december/index.theme',
            '/usr/share/icons/december/scalable/apps/december-blank.svg',
            '/usr/share/themes/december/gtk-3.0/gtk.css',
            '/usr/share/applications/december-chromium.desktop',
            '/etc/xdg/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml',
            '/usr/share/backgrounds/december/day.png',
        ]) {
            expect(paths).toContain(path)
        }
        // the number is written by the archive, last: not one of the hashed files
        expect(paths).not.toContain(LOOK_NUMBER_PATH)
        expect([...paths].sort()).toEqual(paths)
    })

    it('the archive unpacks to the same files, scripts runnable, the number last', async () => {
        const files = await readLookFiles()
        const archive = buildLookArchive({ files, number: LOOK_NUMBER })
        const dir = mkdtempSync(join(tmpdir(), 'december-look-'))
        const tgz = join(dir, 'look.tgz')
        writeFileSync(tgz, archive)

        const list = spawnSync('tar', ['-tzf', tgz], { encoding: 'utf8' })
        expect(list.status).toBe(0)
        const names = list.stdout.trim().split('\n')
        expect(names).toHaveLength(files.length + 1)
        expect(names[names.length - 1]).toBe(LOOK_NUMBER_PATH.slice(1))
        expect(names.every((name) => !name.startsWith('/') && !name.includes('..'))).toBe(true)

        const root = join(dir, 'root')
        const unpack = spawnSync('sh', [
            '-c',
            `mkdir -p "${root}" && tar -xzf "${tgz}" -C "${root}" --no-same-owner`,
        ])
        expect(unpack.status).toBe(0)
        for (const file of files) {
            expect(readFileSync(join(root, file.path)).equals(file.data)).toBe(true)
        }
        expect(statSync(join(root, '/usr/local/bin/december-screen')).mode & 0o777).toBe(0o755)
        expect(statSync(join(root, '/usr/share/icons/december/index.theme')).mode & 0o777).toBe(
            0o644
        )
        expect(readFileSync(join(root, LOOK_NUMBER_PATH), 'utf8')).toBe(`${LOOK_NUMBER}\n`)
    })

    it('the apply command unpacks as root and clears what hides the new look', async () => {
        const command = lookApplyCommand(await readLookFiles())
        expect(command.startsWith("sudo -n sh -c '")).toBe(true)
        expect(command).toContain(`tar -xzf ${LOOK_ARCHIVE_PATH} -C / --no-same-owner`)
        expect(command).toContain('gtk-update-icon-cache -f /usr/share/icons/december')
        // xfconf's own copy of the bar's settings would keep the old button
        expect(command).toContain(
            '/home/user/.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml'
        )
        expect(command.indexOf('pkill -u user -x xfconfd')).toBeLessThan(
            command.indexOf('xfce-perchannel-xml/xfce4-panel.xml')
        )
        expect(command).not.toContain('rm -rf')
    })
})

describe('the look refresh at a screen start', () => {
    const fakeSandbox = (options: { writeFails?: boolean; noFiles?: boolean } = {}) => {
        const written: Array<{ path: string; bytes: number }> = []
        const commands: string[] = []
        const sandbox: any = {
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    return { exitCode: 0, stdout: '', stderr: '' }
                },
            },
        }
        if (!options.noFiles) {
            sandbox.files = {
                write: async (path: string, data: ArrayBuffer) => {
                    if (options.writeFails) throw new Error('upload failed')
                    written.push({ path, bytes: data.byteLength })
                },
            }
        }
        return { sandbox, written, commands }
    }

    it('an old number: the archive goes up, then it is unpacked', async () => {
        const { sandbox, written, commands } = fakeSandbox()
        const result = await ScreenLook.refreshLook({
            sessionId: 's1',
            sandbox,
            lookRead: true,
            onComputer: LOOK_NUMBER - 1,
        })
        expect(result).toBe('copied')
        expect(written).toHaveLength(1)
        expect(written[0]!.path).toBe(LOOK_ARCHIVE_PATH)
        expect(written[0]!.bytes).toBeGreaterThan(10_000)
        expect(commands).toHaveLength(1)
        expect(commands[0]).toContain('tar -xzf')
    })

    it('no number on the disk: the same copy', async () => {
        const { sandbox, written } = fakeSandbox()
        expect(
            await ScreenLook.refreshLook({
                sessionId: 's1',
                sandbox,
                lookRead: true,
                onComputer: null,
            })
        ).toBe('copied')
        expect(written).toHaveLength(1)
    })

    it('the same number: nothing is sent and nothing runs', async () => {
        const { sandbox, written, commands } = fakeSandbox()
        expect(
            await ScreenLook.refreshLook({
                sessionId: 's1',
                sandbox,
                lookRead: true,
                onComputer: LOOK_NUMBER,
            })
        ).toBe('current')
        expect(written).toHaveLength(0)
        expect(commands).toHaveLength(0)
    })

    it('a computer that did not answer is left alone', async () => {
        const { sandbox, written, commands } = fakeSandbox()
        expect(
            await ScreenLook.refreshLook({
                sessionId: 's1',
                sandbox,
                lookRead: false,
                onComputer: null,
            })
        ).toBe('unknown')
        expect(written).toHaveLength(0)
        expect(commands).toHaveLength(0)
    })

    it('a copy that fails never fails the screen start, and nothing is unpacked', async () => {
        for (const options of [{ writeFails: true }, { noFiles: true }]) {
            const { sandbox, commands } = fakeSandbox(options)
            expect(
                await ScreenLook.refreshLook({
                    sessionId: 's1',
                    sandbox,
                    lookRead: true,
                    onComputer: 1,
                })
            ).toBe('failed')
            expect(commands).toHaveLength(0)
        }
    })
})

// LG1-D + LG3-A: the bar's left button is the word December, with no icon
describe('the December button of the bar', () => {
    const panel = readFileSync(
        join(TEMPLATE_DIR, 'files/xdg/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml'),
        'utf8'
    )

    it('says December and still opens the list of apps', () => {
        expect(panel).toContain('<property name="button-title" type="string" value="December"/>')
        expect(panel).toContain('<property name="show-button-title" type="bool" value="true"/>')
        expect(panel).toContain('value="applicationsmenu"')
        expect(panel).toContain('value="/etc/xdg/menus/december-apps.menu"')
        expect(panel).not.toContain('value="Apps"')
    })

    it('has an empty picture as its icon, and the theme takes its room away', () => {
        // an empty button-icon would show the plugin's default icon
        expect(panel).toContain(
            '<property name="button-icon" type="string" value="december-blank"/>'
        )
        const blank = readFileSync(
            join(TEMPLATE_DIR, 'files/icons/december/scalable/apps/december-blank.svg'),
            'utf8'
        )
        expect(blank).not.toMatch(/<(path|line|rect|circle|g)\b/)
        const css = readFileSync(
            join(TEMPLATE_DIR, 'files/themes/december/gtk-3.0/gtk.css'),
            'utf8'
        )
        expect(css).toMatch(/#applicationmenu-button image \{[^}]*margin-left: -16px/)
        // the snowflake stays in the icon folder
        expect(
            readFileSync(
                join(TEMPLATE_DIR, 'files/icons/december/scalable/apps/december-apps.svg'),
                'utf8'
            )
        ).toContain('<svg')
    })
})
