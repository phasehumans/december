import os from 'node:os'
import path from 'node:path'

import { SHELL_TOOL_NAMES, shellCommandOf, typedSecretNameOf } from './permission-rules'
import { isInvalidToolInput, parseToolInput } from './utils/json'
import {
    isShell,
    isShellOnInput,
    parseShellCommands,
    programOf,
    type ShellCommand,
} from './utils/shell-command'
import { readToolPaths } from './utils/tool-paths'

export type PermissionTier = 'safe' | 'modifying' | 'destructive'

export interface OperationClassification {
    tier: PermissionTier
    isSystemBlocked?: boolean
    isSecretAccess?: boolean
    /** the call types the value of this environment variable into a page */
    secretEnvName?: string
    /** the input is not whole JSON: nobody can say what the call does, so it must not run */
    isInvalidInput?: boolean
    reason?: string
}

export interface PathGuardOptions {
    /** the folder the tools work in: a project can be in /var/www, or in /root in a container */
    cwd?: string
}

export interface ClassifyOptions extends PathGuardOptions {
    /** the setting of the user; the path and secret checks are on by default */
    pathGuard?: boolean
}

/**
 * System folders. A file tool cannot open them. A command can read them and run what is in
 * them (`/usr/bin/env node`), but not write to them.
 */
const SYSTEM_ROOT_PREFIXES = [
    '/etc',
    '/root',
    '/var',
    '/bin',
    '/usr',
    '/sbin',
    '/boot',
    '/lib',
    '/lib64',
    '/dev',
    '/proc',
    '/sys',
]

/** devices that every command may write to */
const PLAIN_DEVICES =
    /^\/dev\/(null|zero|full|random|urandom|tty|stdin|stdout|stderr|(fd|shm|tcp|udp)\/.*)$/

/** system files that hold passwords and keys: a command cannot read them either */
const SENSITIVE_SYSTEM_FILES =
    /\/etc\/(g?shadow|sudoers)\b|\/etc\/ssl\/private\b|\/proc\/[^/]+\/(environ|mem)\b/

const CREDENTIAL_PATTERNS = [
    /\.ssh($|\/)/i,
    // not `valid_rsa`
    /(?<![a-z0-9])id_(rsa|ed25519|dsa|ecdsa)/i,
    /\.pem$/i,
    /\.key$/i,
    /\.p12$/i,
    /\.pfx$/i,
]

const SECRET_PATTERNS = [
    // also inside code and `git show HEAD:.env`, but not the examples that are in git
    /(^|[\s/:'"`(=])\.env(?=$|[.*?\s'"`)\]},;:])(?![\w.-]*\.(example|sample|template|dist)\b)/i,
    /\.secret($|\.)/i,
    /credentials\.json$/i,
    /secrets\.json$/i,
    /\.aws\/credentials/i,
]

const SAFE_TOOLS = new Set([
    'read_file',
    'view_file',
    'view_image',
    'find_files',
    'find_by_name',
    'grep_search',
    'list_dir',
    'ls',
    'search_web',
    'read_url_content',
    'ask_question',
    'manage_task',
    'schedule',
    'update_plan',
])

// these read one command with its words joined, without the text it only searches or prints
const DESTRUCTIVE_COMMAND_REGEXES = [
    // not `docker run --rm`, and not `git rm --cached`, which keeps the files
    /(?<![\w-])rm\s+(?!(\S+\s+){0,50}?--cached\b)(\S+\s+){0,50}?(-[a-zA-Z]*[rf][a-zA-Z]*|--recursive|--force)(?=\s|$)/i,
    /\bgit\s+(-c\s+\S+\s+|-(?!c\s)\S+\s+)*reset\s+(\S+\s+){0,50}?--hard\b/i,
    // also --force-with-lease, and `+main`
    /\bgit\s+(-c\s+\S+\s+|-(?!c\s)\S+\s+)*push\s+(\S+\s+){0,50}?(--force\S*|-[a-zA-Z]*f[a-zA-Z]*|\+\S+)(?=\s|$)/i,
    /\bgit\s+(-c\s+\S+\s+|-(?!c\s)\S+\s+)*clean\s+(\S+\s+){0,50}?(-[a-zA-Z]*f[a-zA-Z]*|--force)(?=\s|$)/i,
    /\bmkfs\b/i,
    /\bdd\s+(\S+\s+){0,50}?if=/i,
    /\bdrop\s+table\b/i,
    /\bdrop\s+database\b/i,
    /\btruncate\s+table\b/i,
]

const SAFE_COMMAND_PREFIXES = [
    'git status',
    'git diff',
    'git log',
    'git show',
    'git branch',
    'ls',
    'dir',
    'grep',
    'pwd',
    'which',
    'where',
    'echo',
    'cat',
    'head',
    'tail',
    'find',
    'wc',
]

const FILE_PATH_KEYS = [
    'TargetFile',
    'AbsolutePath',
    'filePath',
    'file_path',
    'filepath',
    'path',
    'dirPath',
    'directory',
    'file',
]

/** the files and folders that a file tool names; a command is read by classifyOperation */
export function extractTargetPaths(toolCall: any): string[] {
    if (!toolCall || SHELL_TOOL_NAMES.has(toolCall.name)) return []
    // the loop passes the input as the JSON text of the model (#707)
    const input = parseToolInput(toolCall.input)
    const paths = FILE_PATH_KEYS.map((key) => input[key])
        .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
        .map((value) => value.trim())
    if (input.paths) paths.push(...readToolPaths({ paths: input.paths }))
    return paths
}

const cleanPath = (target: string, cwd?: string): string => {
    let file = target
        .replace(/\\/g, '/')
        .replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, () => os.homedir().replace(/\\/g, '/'))
    if (cwd && !file.startsWith('/') && !/^[a-z]:/i.test(file)) file = `${cwd}/${file}`
    // macos: /etc, /var and /tmp are links into /private
    return path.posix.normalize(file).replace(/^\/private(?=\/(etc|var|tmp)(\/|$))/, '')
}

const isInFolder = (file: string, folder: string): boolean =>
    file === folder || file.startsWith(`${folder}/`)

/** `dir`: where a relative path starts, when a command went to another folder with `cd` */
const isSystemPath = (target: string, cwd?: string, dir = cwd): boolean => {
    const file = cleanPath(target, dir)
    if (PLAIN_DEVICES.test(file)) return false
    if (!SYSTEM_ROOT_PREFIXES.some((prefix) => isInFolder(file, prefix))) return false
    const own = [cwd, os.homedir(), os.tmpdir(), '/var/tmp', '/var/folders']
    return !own.some((folder) => {
        const root = folder ? cleanPath(folder).replace(/\/$/, '') : ''
        return root !== '' && isInFolder(file, root)
    })
}

const isKeyFile = (target: string): boolean => {
    const file = target.replace(/\\/g, '/')
    return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(file))
}

const isSecretFile = (target: string): boolean => {
    const file = target.replace(/\\/g, '/')
    return SECRET_PATTERNS.some((pattern) => pattern.test(file))
}

export function checkPathGuard(
    targetPath: string,
    options: PathGuardOptions = {}
): {
    isSystemBlocked: boolean
    isSecretAccess: boolean
} {
    if (isSystemPath(targetPath, options.cwd) || isKeyFile(targetPath)) {
        return { isSystemBlocked: true, isSecretAccess: false }
    }
    return { isSystemBlocked: false, isSecretAccess: isSecretFile(targetPath) }
}

/** programs that print or test their words, and open no file that they name */
const PRINTERS = new Set(['echo', 'printf', 'test', '[', '[['])

/** programs that show the name of a file, not what is in it */
const NAME_READERS = new Set(['ls', 'stat'])
const GIT_NAME_READERS = new Set(['check-ignore', 'ls-files', 'status'])

/** programs that only copy a here-document: a script or a message is text, not a command */
const TEXT_READERS = new Set(['cat', 'tee', 'git', 'gh'])

const SQL_CLIENTS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'duckdb'])

/** options whose value names no file that the command shows */
const PLAIN_VALUE_OPTIONS =
    /^--(i?glob|include|exclude|exclude-dir|env-file|message|grep|body|title|notes)$/

/** the short options of a message or a search text */
const TEXT_OPTIONS = new Map<string, RegExp>([
    ['git', /^-([a-zA-Z]*m|[SG])$/],
    ['gh', /^-[bt]$/],
    ['find', /^-i?(name|path|wholename|regex)$/],
])

/** programs whose first word is a pattern or a script, not a file */
interface ScriptProgram {
    /** options that take a value */
    value: RegExp
    /** options that give the pattern or the script (or the file it is in) */
    script: RegExp
}
const GREP: ScriptProgram = {
    value: /^-[a-zA-Z]*[ABCmdD]$/,
    script: /^-[a-zA-Z]*[ef]$|^--(regexp|file)$/,
}
const SCRIPT_PROGRAMS = new Map<string, ScriptProgram>([
    ...['grep', 'egrep', 'fgrep', 'zgrep', 'ag', 'ack'].map((name) => [name, GREP] as const),
    [
        'rg',
        {
            value: /^-[a-zA-Z]*[ABCmgtTjMdEr]$|^--(type|type-not|replace|sort|max-depth|max-count|context)$/,
            script: /^-[a-zA-Z]*[ef]$|^--(regexp|file|files)$/,
        },
    ],
    ['sed', { value: /^-[a-zA-Z]*l$/, script: /^-[a-zA-Z]*[ef]$|^--(expression|file)$/ }],
    ['awk', { value: /^-[Fv]$/, script: /^-f$/ }],
    ['gawk', { value: /^-[Fv]$/, script: /^-f$/ }],
    ['jq', { value: /^$/, script: /^-f$|^--from-file$/ }],
    ['yq', { value: /^$/, script: /^$/ }],
])

/** the words of a git call after its own options: `git -C dir push` */
const gitWords = (args: string[]): string[] => {
    let i = 0
    while (args[i]?.startsWith('-')) i += /^-[cC]$/.test(args[i]!) ? 2 : 1
    return args.slice(i)
}

/**
 * The words of a command that can be a file, or code that it runs. A search pattern, a commit
 * message and the text of `echo` are left out, so they do not stop a normal command.
 * `inputRuns`: a program in the line runs its input, so printed text counts as code.
 */
function checkedWords(command: ShellCommand, inputRuns: boolean): string[] {
    const { name, args } = programOf(command)
    const files = [...command.reads, ...command.writes]
    const isText = !inputRuns && (TEXT_READERS.has(name) || PRINTERS.has(name))
    // parseShellCommands reads the text that a shell gets
    if (command.body && !isText && !isShell(name)) files.push(command.body)
    if (inputRuns) return [...args, ...files]
    if (PRINTERS.has(name)) return files

    const isGitGrep = name === 'git' && gitWords(args)[0] === 'grep'
    const script = isGitGrep ? GREP : SCRIPT_PROGRAMS.get(name)
    const text =
        name === 'find' && args.some((arg) => /^-(exec|execdir|ok|okdir|delete)$/.test(arg))
            ? undefined
            : TEXT_OPTIONS.get(name)
    const words: string[] = []
    let hasScript = false
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!
        const [option, value] = /^-[^=]*=/.test(arg)
            ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
            : [arg, undefined]
        const next = args[i + 1] ?? ''
        if (PLAIN_VALUE_OPTIONS.test(option) || (text?.test(option) && !next.startsWith('-'))) {
            if (value === undefined) i++
        } else if (!script) {
            words.push(arg, ...(value === undefined ? [] : [value]))
        } else if (script.script.test(option)) {
            hasScript = true
            if (value !== undefined || option === '--files') continue
            i++
            if (/f$|file$/.test(option)) words.push(next)
        } else if (script.value.test(option)) {
            i++
        } else if (arg.startsWith('-') && arg !== '-') {
            continue
        } else if (isGitGrep && arg === 'grep') {
            continue
        } else if (hasScript) {
            words.push(arg)
        } else {
            hasScript = true
        }
    }
    return [...words, ...files]
}

const WRITES_EACH = new Set(
    'rm rmdir unlink shred mv chmod chown chgrp touch mkdir truncate tee'.split(' ')
)
const WRITES_LAST = new Set(['cp', 'ln', 'install', 'rsync', 'scp'])

/** the paths that a command writes, moves or deletes, as far as its words say it */
export function writtenPaths(command: ShellCommand): string[] {
    const { name, args } = programOf(command)
    const plain = args.filter((arg) => !arg.startsWith('-'))
    const written = [...command.writes]
    if (
        WRITES_EACH.has(name) ||
        ((name === 'sed' || name === 'perl') && args.some((arg) => /^-[a-zA-Z]*i/.test(arg))) ||
        (name === 'find' && args.includes('-delete'))
    ) {
        written.push(...plain)
    } else if (WRITES_LAST.has(name)) {
        written.push(...plain.slice(-1))
    } else if (name === 'dd') {
        written.push(...args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3)))
    } else if (name === 'curl' || name === 'wget') {
        written.push(
            ...args.filter((_arg, i) =>
                /^(-[a-zA-Z]*[oO]|--output(-document)?)$/.test(args[i - 1] ?? '')
            )
        )
    }
    return written
}

const isUrl = (word: string): boolean => /^[a-z][\w+.-]*:\/\//i.test(word) && !/^file:/i.test(word)

const readsInputAsCode = (command: ShellCommand): boolean =>
    isShellOnInput(command) || SQL_CLIENTS.has(programOf(command).name)

/** the path in a command that the guard blocks, and the secret file that needs a question */
function guardCommand(
    commands: ShellCommand[],
    cwd: string | undefined
): { blocked?: string; secret?: string } {
    const inputRuns = commands.some(readsInputAsCode)
    let dir = cwd
    let secret: string | undefined
    for (const command of commands) {
        const { name, args } = programOf(command)
        const words = checkedWords(command, inputRuns).filter((word) => !isUrl(word))
        const blocked =
            words.find(
                (word) => isKeyFile(word) || SENSITIVE_SYSTEM_FILES.test(cleanPath(word, dir))
            ) ?? writtenPaths(command).find((file) => isSystemPath(file, cwd, dir))
        if (blocked !== undefined) return { blocked }
        const namesOnly =
            NAME_READERS.has(name) ||
            (name === 'git' && GIT_NAME_READERS.has(gitWords(args)[0] ?? ''))
        secret ??= (namesOnly ? command.writes : words).find(isSecretFile)
        if (name === 'cd' && args[0]) dir = cleanPath(args[0], dir)
    }
    return { secret }
}

const isDestructive = (commands: ShellCommand[]): boolean => {
    const inputRuns = commands.some(readsInputAsCode)
    return commands.some((command) => {
        const line = [programOf(command).name, ...checkedWords(command, inputRuns)].join(' ')
        return DESTRUCTIVE_COMMAND_REGEXES.some((regex) => regex.test(line))
    })
}

export function isDestructiveCommand(cmd: string): boolean {
    return isDestructive(parseShellCommands(cmd))
}

/** options that make a command of SAFE_COMMAND_PREFIXES write a file or run a program */
const UNSAFE_OPTIONS: Record<string, RegExp> = {
    find: /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/,
    'git branch': /^(?!-(a|r|v|vv)$|--(list|all|remotes|show-current|verbose)$)/,
    git: /^--(outp|ext-diff|textconv)/,
}

export function isSafeCommand(cmd: string): boolean {
    const commands = parseShellCommands(cmd)
    if (commands.length === 0 || isDestructive(commands)) return false
    return commands.every(({ words, writes }) => {
        const line = words.join(' ')
        const prefix = SAFE_COMMAND_PREFIXES.find((p) => line === p || line.startsWith(`${p} `))
        if (!prefix || !writes.every((file) => PLAIN_DEVICES.test(file))) return false
        const args = words.slice(prefix.split(' ').length)
        const unsafe = UNSAFE_OPTIONS[prefix] ?? UNSAFE_OPTIONS[words[0]!]
        return !unsafe || !args.some((arg) => unsafe.test(arg))
    })
}

export function classifyOperation(
    toolCall: any,
    options: ClassifyOptions = {}
): OperationClassification {
    const name = toolCall?.name || ''
    // the loop passes the input as the JSON text of the model (#707)
    const input = parseToolInput(toolCall?.input)
    if (isInvalidToolInput(input)) {
        return {
            tier: 'destructive',
            isInvalidInput: true,
            reason: 'The input of the call is not whole JSON',
        }
    }

    const isShellTool = SHELL_TOOL_NAMES.has(name)
    const cmd = isShellTool ? shellCommandOf(input) : ''
    const commands = parseShellCommands(cmd)

    let secret: string | undefined
    if (options.pathGuard !== false) {
        const paths = extractTargetPaths({ name, input })
        const checks = paths.map((file) => ({ file, ...checkPathGuard(file, options) }))
        // every path before the first question: a secret file next to a key file is blocked
        const guard = isShellTool
            ? guardCommand(commands, options.cwd)
            : {
                  blocked: checks.find((check) => check.isSystemBlocked)?.file,
                  secret: checks.find((check) => check.isSecretAccess)?.file,
              }
        if (guard.blocked !== undefined) {
            return {
                tier: 'destructive',
                isSystemBlocked: true,
                reason: `PathGuard restricted system or credential path: ${guard.blocked}`,
            }
        }
        secret = guard.secret
    }

    if (isDestructive(commands)) {
        return {
            tier: 'destructive',
            ...(secret === undefined ? {} : { isSecretAccess: true }),
            reason: `Destructive shell command: ${cmd}`,
        }
    }
    if (secret !== undefined) {
        return {
            tier: 'modifying',
            isSecretAccess: true,
            reason: `Access to workspace secret file: ${secret}`,
        }
    }

    // a page gets a value from the environment of the user: it asks as a secret file does,
    // also when the path guard is off
    const typedSecret = typedSecretNameOf({ name, input })
    if (typedSecret) {
        return {
            tier: 'modifying',
            isSecretAccess: true,
            secretEnvName: typedSecret,
            reason: `Types the value of $${typedSecret} into a page`,
        }
    }

    // Shell command classification
    if (isShellTool) {
        if (isSafeCommand(cmd)) {
            return {
                tier: 'safe',
                reason: `Read-only shell inspection command: ${cmd}`,
            }
        }
        return {
            tier: 'modifying',
            reason: `Modifying shell command: ${cmd}`,
        }
    }

    // Safe tools
    if (SAFE_TOOLS.has(name)) {
        return {
            tier: 'safe',
            reason: `Read-only tool: ${name}`,
        }
    }

    // Modifying file tools
    const modifyingTools = [
        'replace_file_content',
        'multi_replace_file_content',
        'write_to_file',
        'write',
        'write_file',
        'edit_file',
        'edit_diff',
    ]
    if (modifyingTools.includes(name)) {
        return {
            tier: 'modifying',
            reason: `File modification tool: ${name}`,
        }
    }

    return {
        tier: 'modifying',
        reason: `General tool: ${name}`,
    }
}

export class SessionWhitelistStore {
    private approvedPatterns: Set<string> = new Set()

    constructor(initialPatterns: string[] = []) {
        for (const p of initialPatterns) {
            this.add(p)
        }
    }

    public add(pattern: string): void {
        const trimmed = pattern.trim()
        // Destructive commands can NEVER be whitelisted
        if (isDestructiveCommand(trimmed)) {
            return
        }
        this.approvedPatterns.add(trimmed)
    }

    public isApproved(cmdOrTool: string): boolean {
        const target = cmdOrTool.trim()
        if (isDestructiveCommand(target)) {
            return false
        }

        for (const pattern of this.approvedPatterns) {
            if (pattern === target) return true

            // Wildcard prefix matching, e.g. "bun test*" matches "bun test" and "bun test packages/agent"
            if (pattern.endsWith('*')) {
                const prefix = pattern.slice(0, -1)
                if (target.startsWith(prefix)) return true
            }
        }

        return false
    }

    public getAll(): string[] {
        return Array.from(this.approvedPatterns)
    }

    public clear(): void {
        this.approvedPatterns.clear()
    }
}
