import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { accountSkill, accountSkillsFilePath } from '../../src/skills/account'
import { SkillDiscoveryEngine } from '../../src/skills/discovery'
import { formatLoadedSkill } from '../../src/skills/formatter'

// the skills of the December account in the terminal: read from the copy of the account
describe('account skills in the skill discovery', () => {
    let workspace: string
    let home: string

    beforeEach(() => {
        workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-account-ws-'))
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-account-home-'))
    })

    afterEach(() => {
        fs.rmSync(workspace, { recursive: true, force: true })
        fs.rmSync(home, { recursive: true, force: true })
    })

    const row = (name: string, fields: Record<string, unknown> = {}) => ({
        name,
        description: `${name} from the account`,
        body: `Steps of ${name} from the account.`,
        runs: 'agent',
        enabled: true,
        ...fields,
    })

    const writeConfig = (config: Record<string, unknown>) => {
        fs.mkdirSync(path.join(home, '.december'), { recursive: true })
        fs.writeFileSync(path.join(home, '.december', 'config.json'), JSON.stringify(config))
    }

    const writeCopy = (skills: unknown[]) => {
        const file = accountSkillsFilePath(path.join(home, '.december'))
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify({ owner: 'x', skills }))
    }

    const localSkill = (dir: string, name: string) => {
        const skillDir = path.join(dir, name)
        fs.mkdirSync(skillDir, { recursive: true })
        fs.writeFileSync(
            path.join(skillDir, 'SKILL.md'),
            `---\nname: ${name}\ndescription: ${name} on this machine\n---\n\nLocal steps.`
        )
    }

    const discover = () =>
        new SkillDiscoveryEngine({ workspaceDir: workspace, homeDir: home }).discoverAllSkills()

    test('a signed-in user gets the account skills, with their source', () => {
        writeConfig({ decemberToken: 'token' })
        writeCopy([row('release-notes'), row('only-me', { runs: 'user' })])

        const skills = discover()
        expect(skills.map((skill) => [skill.name, skill.origin])).toEqual([
            ['only-me', 'account'],
            ['release-notes', 'account'],
        ])
        expect(skills[0]!.metadata.userOnly).toBe(true)
        expect(skills[1]!.metadata.userOnly).toBeUndefined()
        expect(formatLoadedSkill({ skill: skills[1]!, args: [] })).toContain(
            'Steps of release-notes from the account.'
        )
    })

    test('a skill of the project or of the user wins over an account skill of the same name', () => {
        writeConfig({ decemberToken: 'token' })
        writeCopy([row('deploy'), row('review'), row('notes')])
        localSkill(path.join(workspace, '.december', 'skills'), 'deploy')
        localSkill(path.join(home, '.december', 'skills'), 'review')

        const byName = new Map(discover().map((skill) => [skill.name, skill]))
        expect(byName.get('deploy')?.origin).toBe('workspace')
        expect(byName.get('deploy')?.metadata.description).toBe('deploy on this machine')
        expect(byName.get('review')?.origin).toBe('global')
        expect(byName.get('notes')?.origin).toBe('account')
    })

    test('no account skills when nobody is signed in, or when the switch is off', () => {
        writeCopy([row('release-notes')])
        expect(discover()).toEqual([])

        writeConfig({})
        expect(discover()).toEqual([])

        writeConfig({ decemberToken: 'token', accountSkills: false })
        expect(discover()).toEqual([])

        writeConfig({ decemberToken: 'token', accountSkills: true })
        expect(discover().map((skill) => skill.name)).toEqual(['release-notes'])
    })

    test('a skill that is off, or a row that is not a skill, is skipped', () => {
        writeConfig({ decemberToken: 'token' })
        writeCopy([row('off', { enabled: false }), { name: 'broken' }, null, row('good')])
        expect(discover().map((skill) => skill.name)).toEqual(['good'])

        fs.writeFileSync(accountSkillsFilePath(path.join(home, '.december')), 'not json')
        expect(discover()).toEqual([])
    })

    test('a cloud run builds the same skill with its own source', () => {
        const skill = accountSkill(row('deploy', { runs: 'user' }), 'global')
        expect(skill).toMatchObject({
            name: 'deploy',
            origin: 'global',
            content: 'Steps of deploy from the account.',
            entryFilePath: '',
            metadata: { name: 'deploy', description: 'deploy from the account', userOnly: true },
        })
    })
})
