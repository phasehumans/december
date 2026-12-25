import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'bun:test'

import {
    fileMention,
    isPastedPicture,
    pastedPicturesDir,
    removePastedPictures,
} from '../../src/pasted-pictures'

describe('pasted pictures of a terminal session', () => {
    it('keeps them in a temp folder of this process', () => {
        expect(pastedPicturesDir()).toBe(path.join(os.tmpdir(), `december-pictures-${process.pid}`))
        expect(isPastedPicture(path.join(pastedPicturesDir(), '1.png'))).toBe(true)
        expect(isPastedPicture(path.join(pastedPicturesDir(), 'deep', '1.png'))).toBe(false)
        expect(isPastedPicture(path.join(os.tmpdir(), 'december-pictures-1', '1.png'))).toBe(false)
        expect(isPastedPicture(path.join(os.tmpdir(), '1.png'))).toBe(false)
    })

    it('writes the mention as the user types it, in quotes when the path has a space', () => {
        expect(fileMention('/tmp/december-pictures-7/1.png')).toBe(
            '@/tmp/december-pictures-7/1.png'
        )
        expect(fileMention('C:\\Users\\Ada Byron\\Temp\\1.png')).toBe(
            '@"C:\\Users\\Ada Byron\\Temp\\1.png"'
        )
    })

    it('removes the folder when the session ends, and does not fail when there is none', () => {
        removePastedPictures()
        fs.mkdirSync(pastedPicturesDir(), { recursive: true })
        fs.writeFileSync(path.join(pastedPicturesDir(), '1.png'), 'x')
        removePastedPictures()
        expect(fs.existsSync(pastedPicturesDir())).toBe(false)
        removePastedPictures()
    })
})
