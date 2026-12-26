import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { describe, expect, test } from 'bun:test'

import { sharedPromptOf } from '../src/features/home/shareTarget'

// the installed app's static parts: assets/manifest.webmanifest and the launch pictures in the head

const root = join(import.meta.dir, '..')
const manifest = JSON.parse(readFileSync(join(root, 'assets/manifest.webmanifest'), 'utf-8'))
const html = readFileSync(join(root, 'src/index.html'), 'utf-8')

/** "/assets/x.png" is the file assets/x.png (build.ts copies the folder as it is) */
const fileOf = (src: string) => join(root, src.replace(/^\//, ''))

/** width x height of a PNG or JPEG file */
const sizeOf = (src: string): string => {
    const bytes = readFileSync(fileOf(src))
    if (src.endsWith('.png')) return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`
    // JPEG: the first frame header (FFC0 to FFC2) holds the size
    let at = 2
    while (at < bytes.length) {
        const marker = bytes[at + 1]!
        if (marker >= 0xc0 && marker <= 0xc2) {
            return `${bytes.readUInt16BE(at + 7)}x${bytes.readUInt16BE(at + 5)}`
        }
        at += 2 + bytes.readUInt16BE(at + 2)
    }
    return ''
}

describe('the web app manifest', () => {
    test('each icon and screen is a file of the size the manifest gives', () => {
        const pictures = [
            ...manifest.icons,
            ...manifest.screenshots,
            ...manifest.shortcuts.flatMap((shortcut: { icons: object[] }) => shortcut.icons),
        ]
        for (const picture of pictures) {
            expect(existsSync(fileOf(picture.src))).toBe(true)
            expect(`${picture.src} ${sizeOf(picture.src)}`).toBe(`${picture.src} ${picture.sizes}`)
        }
    })

    test('has a one-colour icon for themed icons (W7-6)', () => {
        const purposes = manifest.icons.map((icon: { purpose: string }) => icon.purpose)
        expect(purposes).toEqual(['any', 'any', 'maskable', 'monochrome'])
    })

    test('press and hold on the icon opens three pages of the app (W5)', () => {
        const shortcuts = manifest.shortcuts.map((shortcut: { name: string; url: string }) => [
            shortcut.name,
            shortcut.url,
        ])
        expect(shortcuts).toEqual([
            ['New session', '/'],
            ['Sessions', '/sessions'],
            ['Pull requests', '/pull-requests'],
        ])
    })

    test('the install sheet shows phone screens of one shape (W6)', () => {
        expect(manifest.screenshots.length).toBeGreaterThanOrEqual(2)
        for (const screen of manifest.screenshots) {
            expect(screen.form_factor).toBe('narrow')
            expect(screen.sizes).toBe(manifest.screenshots[0].sizes)
            const [width, height] = screen.sizes.split('x').map(Number)
            // Chrome's limits: each side from 320 to 3840 px, the long side at most 2.3 times the short
            expect(width).toBeGreaterThanOrEqual(320)
            expect(height / width).toBeLessThanOrEqual(2.3)
        }
    })

    test('a share opens the root with the fields the app reads (H5)', () => {
        const { action, method, params } = manifest.share_target
        expect([action, method]).toEqual(['/', 'GET'])
        for (const name of [params.title, params.text, params.url]) {
            expect(sharedPromptOf(`?${name}=shared`)).toBe('shared')
        }
    })
})

describe('iPhone launch pictures (W7-5)', () => {
    const links = [
        ...html.matchAll(
            /<link\s+rel="apple-touch-startup-image"\s+media="([^"]+)"\s+href="([^"]+)"/g
        ),
    ]

    test('each picture is the size of its screen', () => {
        expect(links.length).toBeGreaterThan(0)
        for (const [, media, href] of links) {
            const [width, height, ratio] = [
                /device-width: (\d+)px/,
                /device-height: (\d+)px/,
                /device-pixel-ratio: (\d)/,
            ].map((pattern) => Number(media!.match(pattern)![1]))
            expect(`${href} ${sizeOf(href!)}`).toBe(
                `${href} ${width! * ratio!}x${height! * ratio!}`
            )
        }
    })

    test('the ground is the ground of the loader', () => {
        expect(html).toContain('background-color: #141414')
        for (const [, , href] of links) {
            // a PNG with a list of colours: the first colour of the list is the ground
            const bytes = readFileSync(fileOf(href!))
            const list = bytes.indexOf('PLTE')
            expect([...bytes.subarray(list + 4, list + 7)]).toEqual([0x14, 0x14, 0x14])
        }
    })
})
