import { secretRefName } from './secrets'
import { parseToolInput } from './utils/json'
import { readToolPaths } from './utils/tool-paths'

/**
 * Matching of allow and deny rules against tool calls, shared by the cli (rules in
 * config files) and cloud sessions (deny rules saved on the account, #632).
 *
 * A rule is an exact target or a prefix ending in `*`:
 * - shell commands: the command line, e.g. `bun test` or `bun test*`
 * - file tools: `<tool>: <path>`, e.g. `edit_file: src/index.ts`
 * - any tool by name, e.g. `web_fetch`
 */

/** shell tools. A bare allow rule for these would approve every command, so it is ignored. */
export const SHELL_TOOL_NAMES = new Set(['bash', 'run_command'])

// every name the file tools accept for the path (read, edit and write take the old
// names and the names other agents use): a rule must match whichever one the model sent
const FILE_TARGET_KEYS = [
    'TargetFile',
    'path',
    'filePath',
    'file_path',
    'AbsolutePath',
    'file',
] as const

/** the command of a shell tool, in the order the bash tool reads its names */
export const shellCommandOf = (input: Record<string, any>): string =>
    String(input.command || input.cmd || input.CommandLine || '').trim()

/** the name of a browser_action call that types only `$NAME`: the browser fills in the value */
export const typedSecretNameOf = (toolCall: { name: string; input?: any }): string | null => {
    if (toolCall.name !== 'browser_action') return null
    const input: Record<string, any> = parseToolInput(toolCall.input)
    return input.action === 'type' && typeof input.text === 'string'
        ? secretRefName(input.text)
        : null
}

/**
 * The string a rule is matched against: the command line for shell tools,
 * `<tool>: <path>` for file tools, otherwise the tool name. A typed `$NAME` has its own
 * target with the name, the field and the site, so a rule for the tool does not cover it.
 */
export function getPermissionTarget(toolCall: { name: string; input?: any }): string {
    const input: Record<string, any> = parseToolInput(toolCall.input)
    const typedSecret = typedSecretNameOf(toolCall)
    if (typedSecret) {
        const site = typeof input.page === 'string' && input.page ? ` on ${input.page}` : ''
        return `${toolCall.name}: type $${typedSecret} into ${input.selector ?? ''}${site}`
    }
    if (SHELL_TOOL_NAMES.has(toolCall.name)) {
        return shellCommandOf(input) || toolCall.name
    }
    if (input.paths) return `${toolCall.name}: ${readToolPaths(input).join(', ')}`
    for (const key of FILE_TARGET_KEYS) {
        if (input[key]) return `${toolCall.name}: ${input[key]}`
    }
    return toolCall.name
}

/** every target of a call: a read_file with several paths has one for each file */
function getPermissionTargets(toolCall: { name: string; input?: any }): string[] {
    const { paths } = parseToolInput(toolCall.input)
    if (SHELL_TOOL_NAMES.has(toolCall.name) || !paths) {
        return [getPermissionTarget(toolCall)]
    }
    return readToolPaths(toolCall.input).map((file) => `${toolCall.name}: ${file}`)
}

export function matchesRule(pattern: string, target: string): boolean {
    const p = pattern.trim()
    if (!p) return false
    if (p === target) return true
    if (p.endsWith('*')) return target.startsWith(p.slice(0, -1))
    return false
}

/**
 * The first rule in `patterns` that matches the tool call, if any. A call with several files
 * matches when one of them does (deny rules); with `everyTarget` all of them must (allow).
 */
export function findMatchingRule(
    patterns: string[],
    toolCall: { name: string; input?: any },
    options?: { allowBareShellName?: boolean; everyTarget?: boolean }
): string | undefined {
    const targets = getPermissionTargets(toolCall)
    const isShell = SHELL_TOOL_NAMES.has(toolCall.name)
    if (options?.everyTarget && targets.length > 1) {
        const rules = targets.map((target) => patterns.find((p) => matchesRule(p, target)))
        if (rules.every(Boolean)) return rules[0]
    }
    const matches = (pattern: string) =>
        options?.everyTarget && targets.length > 1
            ? false
            : targets.some((target) => matchesRule(pattern, target))
    for (const pattern of patterns) {
        if (matches(pattern)) return pattern
        // a rule naming the tool covers every call to it, except a bare shell tool
        // name in an allow list, which would approve any command
        if (pattern.trim() === toolCall.name && (!isShell || options?.allowBareShellName)) {
            return pattern
        }
    }
    return undefined
}
