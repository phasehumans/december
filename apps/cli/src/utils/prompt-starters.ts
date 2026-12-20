import { execFile } from 'node:child_process'

// A0.4 / A1-C: a new session sometimes opens with a grey starter prompt in the box.
// Q2-a: when the repo has uncommitted changes, the starter is about them.

/** About 1 in 3 new sessions gets a starter */
export const STARTER_CHANCE = 1 / 3

export const STARTER_PROMPTS: readonly string[] = [
    'explain this codebase',
    'summarize the recent commits',
    'find a bug in this repo and fix it',
    'suggest tests for the code that has none',
]

export const UNCOMMITTED_STARTER = 'review my uncommitted changes'

interface PickStarterData {
    hasUncommittedChanges: boolean
    /** A number in [0, 1), Math.random in the app */
    roll: number
    /** A second number in [0, 1) that picks from the list */
    pick: number
}

/** The starter for a new session, or undefined in the sessions that get none */
export function pickStarterPrompt(data: PickStarterData): string | undefined {
    const { hasUncommittedChanges, roll, pick } = data
    if (roll >= STARTER_CHANCE) return undefined
    if (hasUncommittedChanges) return UNCOMMITTED_STARTER
    return STARTER_PROMPTS[Math.floor(pick * STARTER_PROMPTS.length)] ?? STARTER_PROMPTS[0]
}

/** True when `git status` lists changes. False outside a repo, on error or after 1.5s. */
export function hasUncommittedChanges(cwd: string): Promise<boolean> {
    return new Promise((resolve) => {
        execFile(
            'git',
            ['status', '--porcelain', '--untracked-files=no'],
            { cwd, timeout: 1500, maxBuffer: 1024 * 1024 },
            (err, stdout) => {
                if (err) {
                    resolve(false)
                    return
                }
                resolve(String(stdout).trim().length > 0)
            }
        )
    })
}
