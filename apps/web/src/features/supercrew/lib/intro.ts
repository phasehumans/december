// the Super Crew page (/super-crew): a short intro on the first visit, then the join waitlist card.
// every word and every sample row the intro shows lives here. the rows are examples of what the crew
// will do, drawn in December's own styles; none of it is real data.

import type { WaitlistGoal } from '../api/waitlist'
import type { Role } from '../office/officeEngine'

export const INTRO_STEPS = ['meet', 'goal', 'work', 'checkin', 'join'] as const
export type IntroStep = (typeof INTRO_STEPS)[number]

export const LAST_STEP = INTRO_STEPS.length - 1

export const STEP_TEXT: Record<IntroStep, { title: string; line: string }> = {
    meet: { title: 'Super Crew', line: "Your own team of agents, working while you're away." },
    goal: { title: 'Give them a goal', line: 'Pick what the crew owns. They split it into tasks.' },
    work: { title: 'They work at the same time', line: 'Each one has its own sandbox and branch.' },
    checkin: {
        title: 'They check in with you',
        line: 'Questions and pull requests land in your inbox.',
    },
    join: { title: 'Join the waitlist', line: "We'll email you on launch day." },
}

export const JOINED_TEXT = { title: "You're on the list", line: "We'll email you on launch day." }

/** where the page opens: the intro on the first visit, the last card after that */
export const firstStep = (introSeen: boolean): number => (introSeen ? LAST_STEP : 0)

/** the steps the user can move to: never before the first or past the last */
export const clampStep = (step: number): number => Math.min(LAST_STEP, Math.max(0, step))

/**
 * the goal sent with the join: only when the user chose one on the goal screen (a click, or
 * Continue with the first one picked). skipping past that screen sends none.
 */
export const goalToSend = (chosen: boolean, index: number): WaitlistGoal | undefined =>
    chosen ? GOALS[index]?.id : undefined

export type CrewName = 'planner' | 'backend' | 'frontend' | 'reviewer' | 'ops' | 'biscuit'

export const ROLE_OF: Record<CrewName, Role> = {
    planner: 'plan',
    backend: 'backend',
    frontend: 'frontend',
    reviewer: 'review',
    ops: 'ops',
    biscuit: 'dog',
}

export const GOALS: { id: WaitlistGoal; label: string; crew: [CrewName, string][] }[] = [
    {
        id: 'ci',
        label: 'Keep CI green',
        crew: [
            ['ops', 'Watches every CI run'],
            ['backend', 'Fixes the failing test'],
            ['reviewer', 'Checks the fix'],
        ],
    },
    {
        id: 'bugs',
        label: 'Fix new bugs from issues',
        crew: [
            ['planner', 'Reads each new issue'],
            ['backend', 'Fixes server bugs'],
            ['frontend', 'Fixes UI bugs'],
            ['reviewer', 'Reviews each fix'],
        ],
    },
    {
        id: 'reviews',
        label: 'Review every pull request',
        crew: [
            ['reviewer', 'Reviews each pull request'],
            ['planner', 'Flags what needs you'],
        ],
    },
    {
        id: 'deps',
        label: 'Keep dependencies up to date',
        crew: [
            ['ops', 'Checks for new versions'],
            ['backend', 'Upgrades and runs the tests'],
            ['reviewer', 'Reviews the upgrade'],
        ],
    },
    {
        id: 'scratch',
        label: 'Start from scratch',
        crew: [['planner', 'Asks what the crew should own']],
    },
]

/** the meet screen's office: each tag says what that crew member is on */
export const WORK_TAGS: Record<Role, string> = {
    plan: 'planner · splitting tasks',
    backend: 'backend · auth.ts',
    frontend: 'frontend · LoginForm.tsx',
    review: 'reviewer · PR #412',
    ops: 'ops · CI',
    dog: 'biscuit · zz',
}

export type WorkStepKind = 'read' | 'create' | 'edit' | 'run' | 'commit' | 'push' | 'pr' | 'note'

/** live and done verbs, as the chat's step rows say them (chat/components/StepRows.tsx) */
export const WORK_VERBS: Record<WorkStepKind, [live: string, done: string]> = {
    read: ['Reading', 'Read'],
    create: ['Creating', 'Created'],
    edit: ['Editing', 'Edited'],
    run: ['Running', 'Ran'],
    commit: ['Committing', 'Committed'],
    push: ['Pushing', 'Pushed'],
    pr: ['Opening pull request', 'Opened pull request'],
    note: ['Checking', ''],
}

export interface WorkStep {
    kind: WorkStepKind
    target: string
    /** a command or a hash: shown in mono */
    mono?: boolean
    ms: number
    added?: number
    removed?: number
    /** output under a command; each line starts with ok, fail or plain */
    output?: [mark: 'ok' | 'fail' | '', text: string][]
}

export interface WorkBox {
    name: CrewName
    /** where the header clock starts, in seconds */
    startSeconds: number
    delayMs: number
    steps: WorkStep[]
}

export const WORK_BOXES: WorkBox[] = [
    {
        name: 'backend',
        startSeconds: 252,
        delayMs: 0,
        steps: [
            { kind: 'read', target: 'auth.ts', ms: 700 },
            { kind: 'read', target: 'auth.test.ts', ms: 600 },
            { kind: 'create', target: 'rateLimit.ts', ms: 1200, added: 41 },
            { kind: 'edit', target: 'auth.ts', ms: 1100, added: 24, removed: 3 },
            {
                kind: 'run',
                target: 'bun test',
                mono: true,
                ms: 1900,
                output: [
                    ['ok', '48 pass'],
                    ['', '  0 fail'],
                ],
            },
            { kind: 'commit', target: 'a3f9c21', mono: true, ms: 800 },
            { kind: 'pr', target: '#413', ms: 900 },
        ],
    },
    {
        name: 'frontend',
        startSeconds: 123,
        delayMs: 450,
        steps: [
            { kind: 'read', target: 'LoginForm.tsx', ms: 800 },
            { kind: 'edit', target: 'LoginForm.tsx', ms: 1300, added: 12, removed: 4 },
            { kind: 'edit', target: 'errors.ts', ms: 900, added: 3, removed: 1 },
            {
                kind: 'run',
                target: 'bun run lint',
                mono: true,
                ms: 1500,
                output: [['ok', 'no problems']],
            },
            {
                kind: 'run',
                target: 'bun test login',
                mono: true,
                ms: 1400,
                output: [['ok', '9 pass']],
            },
            { kind: 'push', target: 'crew/login-form', ms: 900 },
        ],
    },
    {
        name: 'ops',
        startSeconds: 400,
        delayMs: 200,
        steps: [
            {
                kind: 'run',
                target: 'gh run view',
                mono: true,
                ms: 1200,
                output: [
                    ['ok', 'build  1m12s'],
                    ['fail', 'test   0m48s'],
                ],
            },
            { kind: 'read', target: 'ci.yml', ms: 700 },
            { kind: 'edit', target: 'ci.yml', ms: 1000, added: 1, removed: 1 },
            {
                kind: 'run',
                target: 'gh run rerun',
                mono: true,
                ms: 2200,
                output: [['ok', 'test   0m51s']],
            },
            { kind: 'note', target: 'CI is green on main', ms: 900 },
        ],
    },
]

/** how long the finished boxes stay before the scene starts again */
export const WORK_HOLD_MS = 2600

export const formatClock = (seconds: number): string =>
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

export const INBOX_ROWS: { name: CrewName; kind: string; text: string; ago: string }[] = [
    {
        name: 'planner',
        kind: 'Needs a decision',
        text: 'Move auth into its own service, or keep it in the API?',
        ago: '2m',
    },
    {
        name: 'reviewer',
        kind: 'Pull request ready',
        text: '#412 Fix the flaky upload test',
        ago: '18m',
    },
]

export const SAMPLE_PR = {
    title: 'Fix the flaky upload test',
    number: 412,
    branch: 'crew/upload-retry',
}
