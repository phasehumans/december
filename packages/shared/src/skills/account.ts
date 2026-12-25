import fs from 'node:fs'
import path from 'node:path'

import type { DiscoveredSkill, SkillOrigin } from './types'

/** a skill saved on the account (the Skills tab of Connections) */
export type AccountSkillRow = {
    name: string
    description: string
    body: string
    /** agent: the agent may run it by itself; user: only when the user picks it */
    runs: string
    enabled: boolean
}

/**
 * A saved skill as the agent loads it: its text is in memory, not in a file. A cloud run
 * builds it from the database, the terminal from its copy of the account.
 */
export const accountSkill = (row: AccountSkillRow, origin: SkillOrigin): DiscoveredSkill => ({
    name: row.name,
    metadata: {
        name: row.name,
        description: row.description,
        // "Only you" on the Skills tab: the agent does not start it by itself
        ...(row.runs === 'agent' ? {} : { userOnly: true }),
    },
    directoryPath: '',
    entryFilePath: '',
    content: row.body,
    origin,
    scripts: [],
    references: [],
})

/** the folder of the terminal's copy of the account, inside the December folder of the user */
export const ACCOUNT_COPY_DIR = 'account'
export const ACCOUNT_SKILLS_FILE = 'skills.json'

export const accountSkillsFilePath = (decemberDir: string): string =>
    path.join(decemberDir, ACCOUNT_COPY_DIR, ACCOUNT_SKILLS_FILE)

const isRow = (value: unknown): value is AccountSkillRow => {
    const row = value as Partial<AccountSkillRow> | null
    return (
        Boolean(row) &&
        typeof row?.name === 'string' &&
        row.name.trim().length > 0 &&
        typeof row.description === 'string' &&
        typeof row.body === 'string' &&
        typeof row.runs === 'string'
    )
}

/**
 * The account skills of the terminal's copy that are on. No file, or a file that cannot be
 * read, gives none.
 */
export const readAccountSkillsCopy = (decemberDir: string): DiscoveredSkill[] => {
    try {
        const parsed = JSON.parse(fs.readFileSync(accountSkillsFilePath(decemberDir), 'utf8'))
        const rows: unknown[] = Array.isArray(parsed?.skills) ? parsed.skills : []
        return rows
            .filter(isRow)
            .filter((row) => row.enabled !== false)
            .map((row) => accountSkill(row, 'account'))
    } catch {
        // Intentionally swallowed: no copy means no account skills
        return []
    }
}
