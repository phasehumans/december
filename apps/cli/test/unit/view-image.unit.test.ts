import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import {
    createLocalViewImageTool,
    jpegConverters,
    type ProgramResult,
} from '../../src/utils/view-image'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const GIF = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2])

let dir = ''
beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-view-image-test-'))
    fs.writeFileSync(path.join(dir, 'shot.png'), PNG)
    fs.writeFileSync(path.join(dir, 'a.gif'), GIF)
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hi')
    const big = Buffer.alloc(3_700_001)
    PNG.copy(big)
    fs.writeFileSync(path.join(dir, 'big.png'), big)
})
afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true })
})

/** the context of a tool call; `model` is the model the user has now */
const contextFor = (model = 'claude-opus-4-6', provider = 'anthropic') =>
    ({
        operations: { env: { cwd: () => dir } },
        agent: { modelOptions: { model }, llm: { id: provider } },
    }) as any

/** a runner of programs: `results` says what each program does, and the last word is the output file */
const fakeRunner = (results: Record<string, ProgramResult>) => {
    const calls: Array<{ command: string; args: string[] }> = []
    return {
        calls,
        run: async (command: string, args: string[]) => {
            calls.push({ command, args })
            const result = results[command] ?? 'missing'
            if (result === 'ok') fs.writeFileSync(args[args.length - 1]!, JPEG)
            return result
        },
    }
}

describe('view_image in the terminal', () => {
    it('shows a png of the working folder, with no program', async () => {
        const runner = fakeRunner({})
        const tool = createLocalViewImageTool({ run: runner.run })
        const result: any = await tool.execute({ path: 'shot.png' }, contextFor())
        expect(result.text).toBe(`The image ${path.join(dir, 'shot.png')}.`)
        expect(result.images).toEqual([{ mediaType: 'image/png', data: PNG.toString('base64') }])
        expect(runner.calls).toEqual([])
    })

    it('tells a model that reads no pictures so, by the list of the providers', async () => {
        const tool = createLocalViewImageTool({ run: fakeRunner({}).run })
        const result = await tool.execute(
            { path: 'shot.png' },
            contextFor('deepseek-v4-pro', 'deepseek')
        )
        expect(typeof result).toBe('string')
        expect(result).toContain('this model does not read pictures')
        // a model of no list is not sent a picture it may refuse
        const unknown = await tool.execute({ path: 'shot.png' }, contextFor('my-local-model', ''))
        expect(unknown).toContain('this model does not read pictures')
    })

    it('scales a large file with ImageMagick and removes the copy', async () => {
        const runner = fakeRunner({ magick: 'ok' })
        const tool = createLocalViewImageTool({ run: runner.run, platform: 'linux' })
        const result: any = await tool.execute({ path: 'big.png' }, contextFor())
        expect(result.images).toEqual([{ mediaType: 'image/jpeg', data: JPEG.toString('base64') }])
        expect(runner.calls).toHaveLength(1)
        const { command, args } = runner.calls[0]!
        expect(command).toBe('magick')
        expect(args[0]).toBe(`${path.join(dir, 'big.png')}[0]`)
        expect(args).toContain('1568x1568>')
        expect(fs.existsSync(args[args.length - 1]!)).toBe(false)
    })

    it('goes to the next program when one is not on the computer', async () => {
        const runner = fakeRunner({ convert: 'ok' })
        const tool = createLocalViewImageTool({ run: runner.run, platform: 'linux' })
        const result: any = await tool.execute({ path: 'a.gif' }, contextFor())
        expect(result.images[0].mediaType).toBe('image/jpeg')
        expect(runner.calls.map((call) => call.command)).toEqual(['magick', 'convert'])
    })

    it('says the size and the limit when no program can scale a large file', async () => {
        const runner = fakeRunner({})
        const tool = createLocalViewImageTool({ run: runner.run, platform: 'win32' })
        const result = await tool.execute({ path: 'big.png' }, contextFor())
        expect(result).toContain('too large to show (3.7 MB, and the limit is 3.7 MB)')
        expect(result).toContain('no program to scale it down')
        // convert is another program on Windows
        expect(runner.calls.map((call) => call.command)).toEqual(['magick'])
    })

    it('says so when the file is not a picture', async () => {
        const tool = createLocalViewImageTool({
            run: fakeRunner({ magick: 'failed' }).run,
            platform: 'linux',
        })
        const result = await tool.execute({ path: 'notes.txt' }, contextFor())
        expect(result).toContain('is not an image this tool can show')
    })

    it('says so when the file is missing', async () => {
        const tool = createLocalViewImageTool({ run: fakeRunner({}).run })
        const result = await tool.execute({ path: 'no.png' }, contextFor())
        expect(result).toBe(`Error: could not read ${path.join(dir, 'no.png')}. Check the path.`)
    })

    it('uses sips on macOS, and scales only a large file with it', () => {
        const base = {
            platform: 'darwin' as const,
            path: '/a/b.webp',
            out: '/t/o.jpg',
            maxSide: 1568,
        }
        const small = jpegConverters({ ...base, scaleDown: false })
        expect(small.map((each) => each.command)).toEqual(['magick', 'convert', 'sips'])
        expect(small[2]!.args).toEqual(['-s', 'format', 'jpeg', '/a/b.webp', '--out', '/t/o.jpg'])
        const large = jpegConverters({ ...base, scaleDown: true })
        expect(large[2]!.args).toEqual([
            '-s',
            'format',
            'jpeg',
            '-Z',
            '1568',
            '/a/b.webp',
            '--out',
            '/t/o.jpg',
        ])
    })
})
