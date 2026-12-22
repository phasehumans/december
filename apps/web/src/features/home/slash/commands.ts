import { getCommandInfo, type ShortCommandName } from '@december/shared/commands'

export type SlashScope = 'home' | 'session'

/**
 * what a command does when it is picked
 * - model, effort: the menu shows a list of choices
 * - plan: turns on "Plan first" and shows a chip
 * - help: opens the help panel
 * - action: runs now, or takes text after its name
 */
export type SlashCommandKind = 'model' | 'effort' | 'plan' | 'help' | 'action'

export interface SlashCommand {
    name: string
    args?: string
    /** a few words, shown at the right of the row */
    description: string
    scopes: readonly SlashScope[]
    kind: SlashCommandKind
}

/**
 * the web fields of a command. the description is the short description from the
 * shared list in @december/shared/commands. args is set here because the web takes
 * arguments for fewer commands than the cli, and rename needs a title on the web.
 */
type SlashCommandSpec = Omit<SlashCommand, 'name' | 'description'> & { name: ShortCommandName }

const BOTH = ['home', 'session'] as const
const SESSION = ['session'] as const

// names and descriptions come from the shared list in packages/shared/src/commands, which
// the cli uses too. a command is here only when it changes how the agent runs or does a
// thing no button on the screen does. the rest of the cli list is not: a page of the app
// (/settings, /mcp, /docs ...) or a control already in view (/diff is the Changes tab,
// /rename is in the session menu, /voice is the microphone ...). REMOVED_COMMANDS names them.
const SLASH_COMMAND_SPECS: readonly SlashCommandSpec[] = [
    // run
    { name: 'plan', args: '[goal]', scopes: BOTH, kind: 'plan' },
    { name: 'effort', scopes: BOTH, kind: 'effort' },
    { name: 'model', scopes: BOTH, kind: 'model' },
    { name: 'review', args: '<link>', scopes: ['home'] as const, kind: 'action' },
    { name: 'btw', args: '<question>', scopes: SESSION, kind: 'action' },

    // session
    { name: 'context', scopes: SESSION, kind: 'action' },
    { name: 'compact', args: '[focus]', scopes: SESSION, kind: 'action' },
    { name: 'clear', scopes: SESSION, kind: 'action' },
    { name: 'rewind', scopes: SESSION, kind: 'action' },
    { name: 'fork', scopes: SESSION, kind: 'action' },

    // customize
    { name: 'learn', args: '[lesson]', scopes: SESSION, kind: 'action' },
    // the blocked tools are saved on the account, so Home has the command too
    { name: 'permissions', args: '[rule]', scopes: BOTH, kind: 'action' },

    // help
    { name: 'help', scopes: BOTH, kind: 'help' },
]

/**
 * names the web listed before and cli names with no use on the web. typed and sent, one
 * of them shows a note; it is not sent to the agent as a message.
 */
export const REMOVED_COMMANDS: ReadonlySet<string> = new Set([
    'check',
    'codesearch',
    'copy',
    'diff',
    'docs',
    'exit',
    'feedback',
    'github',
    'mcp',
    'memory',
    'new',
    'open',
    'plugin',
    'rename',
    'resume',
    'settings',
    'skills',
    'switch',
    'tasks',
    'usage',
    'voice',
])

export const SLASH_COMMANDS: readonly SlashCommand[] = SLASH_COMMAND_SPECS.map((spec) => ({
    ...spec,
    description: getCommandInfo(spec.name).shortDescription ?? '',
}))
