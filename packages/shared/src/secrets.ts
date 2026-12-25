// the rules of a user's secret (the Secrets settings page). the server checks every save
// with them, the web checks a form before it sends it, and the worker drops a name that
// breaks them before it puts a value in a sandbox.

/** the longest name, in characters */
export const SECRET_NAME_MAX = 128
/** the longest value, in characters. far below the 128 KiB limit of one environment value */
export const SECRET_VALUE_MAX = 16 * 1024
/** the longest note, in characters */
export const SECRET_NOTE_MAX = 200
/** the most secrets a user keeps, over all repositories. keeps the sandbox environment small */
export const SECRETS_PER_USER_MAX = 100

/** a new name: capital letters, digits and _, and not a digit first */
const SECRET_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/
/** a name a shell can export, in any letter case (older rows) */
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

// names the shell, the loader, git or December use in the sandbox. a secret with one of
// these names would change how the sandbox runs, or what December's own commands do
const RESERVED_NAMES = new Set([
    '_',
    'BASH_ENV',
    'BASHOPTS',
    'CDPATH',
    'COLORTERM',
    'ENV',
    'GIT_ASKPASS',
    'GIT_DIR',
    'GIT_EXEC_PATH',
    'GIT_INDEX_FILE',
    'GIT_SSH',
    'GIT_SSH_COMMAND',
    'GIT_TERMINAL_PROMPT',
    'GIT_WORK_TREE',
    'GLOBIGNORE',
    'HISTFILE',
    'HOME',
    'HOSTNAME',
    'IFS',
    'LANG',
    'LC_ALL',
    'LOGNAME',
    'MAIL',
    'OLDPWD',
    'PATH',
    'PROMPT_COMMAND',
    'PS1',
    'PS2',
    'PS3',
    'PS4',
    'PWD',
    'SHELL',
    'SHELLOPTS',
    'SSH_ASKPASS',
    'SSH_AUTH_SOCK',
    'TERM',
    'TMPDIR',
    'USER',
])
const RESERVED_PREFIXES = ['BASH_FUNC_', 'DECEMBER_', 'E2B_', 'GIT_CONFIG', 'LD_']

/** true for a name the sandbox keeps for itself (PATH, LD_PRELOAD, DECEMBER_...) */
export const isReservedSecretName = (name: string): boolean => {
    const upper = name.toUpperCase()
    return RESERVED_NAMES.has(upper) || RESERVED_PREFIXES.some((prefix) => upper.startsWith(prefix))
}

/** why a new name is refused, or null when it is good */
export const checkSecretName = (name: string): string | null => {
    if (!name) return 'Add a name.'
    if (name.length > SECRET_NAME_MAX) return `Use ${SECRET_NAME_MAX} characters or fewer.`
    if (!SECRET_NAME_PATTERN.test(name)) {
        return /^[0-9]/.test(name)
            ? 'Start the name with a letter or _.'
            : 'Use only A-Z, 0-9 and _ in the name.'
    }
    if (isReservedSecretName(name)) return `${name} is a system name. Use a different name.`
    return null
}

/** why a value is refused, or null when it is good */
export const checkSecretValue = (value: string): string | null => {
    if (!value.trim()) return 'Add a value.'
    if (value.length > SECRET_VALUE_MAX) {
        return `Use ${SECRET_VALUE_MAX.toLocaleString('en-US')} characters or fewer.`
    }
    // an environment value cannot hold a NUL character
    if (value.includes('\0')) return 'Remove the NUL characters from the value.'
    return null
}

/**
 * true when a stored secret may go into a sandbox: a name a shell can export that is not a
 * system name. Older rows were saved before the name rules, so the letter case is free here.
 */
export const isSandboxSecretName = (name: string): boolean =>
    ENV_NAME_PATTERN.test(name) && name.length <= SECRET_NAME_MAX && !isReservedSecretName(name)

/** a typed name in the form of a secret name: capital letters, and _ for other characters */
export const toSecretName = (raw: string): string =>
    raw
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_')

/** the most secrets one save may hold (a test login saves two or three) */
export const SECRETS_PER_SAVE_MAX = 10

// a test login for the user's own app or site (Secrets > Add secret > Test login). the cloud
// agent signs in with these values and makes a 2FA code from the TOTP key with oathtool
export const TEST_LOGIN_EMAIL = 'TEST_LOGIN_EMAIL'
export const TEST_LOGIN_PASSWORD = 'TEST_LOGIN_PASSWORD'
export const TEST_LOGIN_TOTP = 'TEST_LOGIN_TOTP'

/** a TOTP key: base32 letters, at least 80 bits (16 characters is the usual length) */
const TOTP_SECRET_PATTERN = /^[A-Z2-7]{16,}$/

/**
 * The base32 key of a 2FA app from what a site shows when 2FA is set up: the setup key (in
 * any case, with spaces or dashes), or the otpauth:// link of its QR code.
 */
export const toTotpSecret = (raw: string): string => {
    let key = raw.trim()
    if (/^otpauth:\/\//i.test(key)) {
        try {
            key = new URL(key).searchParams.get('secret') ?? ''
        } catch {
            // Intentionally swallowed: a link that does not parse has no key, and the check says so
            key = ''
        }
    }
    return key.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
}

/** why a TOTP key (after toTotpSecret) is refused, or null when it is good */
export const checkTotpSecret = (key: string): string | null => {
    if (!key) return 'Add the setup key.'
    if (!TOTP_SECRET_PATTERN.test(key)) {
        return 'Use the setup key of the 2FA app: 16 or more letters A-Z and digits 2-7.'
    }
    return null
}

// a value this short is too likely to be in other text: it is not masked
const MASK_MIN_LENGTH = 4

/**
 * The text with each secret value in it written as `$NAME`, so a typed password or a test
 * login never shows in a step label or a tool result. Longer values go first.
 */
export const maskSecretValues = (
    text: string,
    envs: Record<string, string> | undefined
): string => {
    if (!text || !envs) return text
    const entries = Object.entries(envs)
        .filter(([, value]) => typeof value === 'string' && value.length >= MASK_MIN_LENGTH)
        .sort(([, a], [, b]) => b.length - a.length)
    let masked = text
    for (const [name, value] of entries) masked = masked.split(value).join(`$${name}`)
    return masked
}

// `$NAME` or `${NAME}`, the whole text: the agent types a secret by its name
const SECRET_REF = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/

/** the name in a text that is only `$NAME` or `${NAME}`, else null */
export const secretRefName = (text: string): string | null => {
    const match = SECRET_REF.exec(text.trim())
    return match ? (match[1] ?? match[2] ?? null) : null
}
