import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { loadConfig } from '../../src/config'

// M1: the level menu has Fast, Medium and Deep. A level that the user picked must be the
// level of the next start: the load used to turn a saved "medium" into "deep".
describe('the saved thinking level', () => {
    let root: string
    let savedCwd: string
    const previousConfigDir = process.env.DECEMBER_CONFIG_DIR

    beforeEach(() => {
        root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-level-')))
        fs.mkdirSync(path.join(root, 'config'), { recursive: true })
        fs.mkdirSync(path.join(root, 'project'), { recursive: true })
        process.env.DECEMBER_CONFIG_DIR = path.join(root, 'config')
        savedCwd = process.cwd()
        process.chdir(path.join(root, 'project'))
    })

    afterEach(() => {
        process.chdir(savedCwd)
        if (previousConfigDir === undefined) delete process.env.DECEMBER_CONFIG_DIR
        else process.env.DECEMBER_CONFIG_DIR = previousConfigDir
        fs.rmSync(root, { recursive: true, force: true })
    })

    const loadWith = async (thinkingLevel?: string) => {
        fs.writeFileSync(
            path.join(root, 'config', 'config.json'),
            JSON.stringify(thinkingLevel === undefined ? {} : { thinkingLevel })
        )
        return (await loadConfig()).thinkingLevel
    }

    it('keeps medium as medium', async () => {
        expect(await loadWith('medium')).toBe('medium')
    })

    it('reads the old and the long names onto the shared levels', async () => {
        expect(await loadWith('deep')).toBe('high')
        expect(await loadWith('high')).toBe('high')
        expect(await loadWith('xhigh')).toBe('xhigh')
        expect(await loadWith('max')).toBe('max')
        expect(await loadWith('fast')).toBe('low')
        expect(await loadWith('low')).toBe('low')
        expect(await loadWith('off')).toBe('off')
    })

    it('no saved level stays unset, so the session starts at the default of the model', async () => {
        expect(await loadWith(undefined)).toBeUndefined()
    })
})
