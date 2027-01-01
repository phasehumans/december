const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'])

/** TM4: the port of a link to the computer itself (http://localhost:3000/login), or null */
export const localhostPort = (uri: string): number | null => {
    let url: URL
    try {
        url = new URL(uri)
    } catch {
        // Intentionally swallowed: not a link
        return null
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!LOCAL_HOSTS.has(url.hostname)) return null
    const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
}

/** review U3-B: the Terminal's text size, 12px on a phone (about 52 columns at 390 wide) */
export const terminalFontSize = (isPhone: boolean): number => (isPhone ? 12 : 13)

/** TM5-A: the keys of the phone key row and what each sends to the shell */
export const PHONE_KEYS: ReadonlyArray<{ id: string; label: string; name: string; send?: string }> =
    [
        { id: 'esc', label: 'Esc', name: 'Escape', send: '\x1b' },
        { id: 'tab', label: 'Tab', name: 'Tab', send: '\t' },
        { id: 'ctrl', label: 'Ctrl', name: 'Control' },
        { id: 'up', label: '↑', name: 'Up', send: '\x1b[A' },
        { id: 'down', label: '↓', name: 'Down', send: '\x1b[B' },
        { id: 'left', label: '←', name: 'Left', send: '\x1b[D' },
        { id: 'right', label: '→', name: 'Right', send: '\x1b[C' },
    ]

/** a key typed after Ctrl on the phone row: ctrl+c is \x03; other text goes as it is */
export const withCtrl = (data: string): string => {
    if (data.length !== 1) return data
    const code = data.toUpperCase().charCodeAt(0)
    // @ A-Z [ \ ] ^ _
    if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
    if (data === ' ') return '\x00'
    if (data === '?') return '\x7f'
    return data
}

/** TM4: a terminal selection for the prompt box, as a code block */
export const selectionForChat = (text: string): string => {
    const body = text.replace(/\s+$/g, '').replace(/^\n+/, '')
    return body ? `\`\`\`\n${body}\n\`\`\`\n` : ''
}

/** TM1-B: long outputs fold after 40 lines */
export const FOLD_LINES = 40

/**
 * The lines of an output to show: the first 40 of a finished command, the last 40 of a
 * running one (the newest lines), and how many are hidden.
 */
export const foldOutput = (
    output: string,
    isRunning: boolean,
    isOpen: boolean
): { text: string; hidden: number } => {
    const lines = output.replace(/\n+$/, '').split('\n')
    if (isOpen || lines.length <= FOLD_LINES) return { text: lines.join('\n'), hidden: 0 }
    const hidden = lines.length - FOLD_LINES
    const shown = isRunning ? lines.slice(-FOLD_LINES) : lines.slice(0, FOLD_LINES)
    return { text: shown.join('\n'), hidden }
}

/** the keys a shortcut check reads: a KeyboardEvent, or a plain object in tests */
export interface KeyInfo {
    key: string
    ctrlKey: boolean
    metaKey: boolean
    shiftKey: boolean
    altKey: boolean
}

/** review V2-B: Find is ctrl+shift+f, or cmd+f on a Mac; plain ctrl+f goes to the shell */
export const isFindKey = (event: KeyInfo): boolean => {
    if (event.altKey || event.key.toLowerCase() !== 'f') return false
    if (event.metaKey && !event.ctrlKey && !event.shiftKey) return true
    return event.ctrlKey && event.shiftKey && !event.metaKey
}

/**
 * Review V3-B: ctrl+shift+c always copies; plain ctrl+c copies only while text is picked
 * (with nothing picked it is the shell's ctrl+c, which stops the program).
 */
export const isCopyKey = (event: KeyInfo, hasSelection: boolean): boolean => {
    if (event.altKey || event.metaKey || !event.ctrlKey || event.key.toLowerCase() !== 'c') {
        return false
    }
    return event.shiftKey || hasSelection
}

// more matches than the search marks show as "1000+"
const MAX_FIND_COUNT = 1000

/** review V1-B: "2 of 14", "1000+", "No results", or nothing while the field is empty */
export const findCountText = (
    term: string,
    results: { index: number; count: number } | null
): string => {
    if (!term || !results) return ''
    if (results.count === 0) return 'No results'
    if (results.index < 0) {
        return results.count >= MAX_FIND_COUNT ? `${MAX_FIND_COUNT}+` : `${results.count}`
    }
    return `${results.index + 1} of ${results.count >= MAX_FIND_COUNT ? `${MAX_FIND_COUNT}+` : results.count}`
}
