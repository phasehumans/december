import type { SandboxProcess } from '@/features/preview/api/terminal'

/** TM3-B: one chip in the Terminal bar per dev server, e.g. "http.server :3000" (review U1-B) */
export interface ProcessChip {
    /** the process the chip stands for: Stop ends it and its children */
    pid: number
    label: string
    /** the whole command, for the chip's hover text */
    command: string
    /** the ports of the process and its children, lowest first */
    ports: number[]
}

// a shell is where a chain of processes starts: the user's shell, or `bash -c` of a command
const SHELL = /^-?(\S*\/)?(ba|z|da|fi|k)?sh(\s|$)/
// December's own processes on the computer: the screen, the browser, the sandbox daemon
const OWN_PROCESS =
    /december-(browser-daemon|screencast|screen)|\bXvfb\b|x11vnc|websockify|xfce|xfwm|xfdesktop|\benvd\b|chrom(e|ium)|ms-playwright/i
// the VNC screen, its websocket, the browser's devtools port, the sandbox daemon
const OWN_PORTS = new Set([5900, 6080, 9222, 49982, 49983])
const MAX_LABEL = 32
// the program part of a chip: "next dev", "http.server"
const MAX_CHIP_NAME = 24
// runs a program named in its first argument: `python3 -m http.server`, `node server.js`
const INTERPRETER = /^(python[\d.]*|node|deno|ruby|php|perl)$/

const lastPart = (word: string): string => word.replace(/\/+$/, '').split('/').pop() || word

const cut = (text: string, max: number): string =>
    text.length > max ? `${text.slice(0, max - 1)}…` : text

/** a short command: paths become their last part, long text ends with "…" */
export const shortCommand = (command: string): string => {
    const short = command
        .trim()
        .split(/\s+/)
        .map((word) =>
            word.includes('/') ? word.replace(/\/+$/, '').split('/').pop() || word : word
        )
        .join(' ')
    return short.length > MAX_LABEL ? `${short.slice(0, MAX_LABEL - 1)}…` : short
}

/**
 * Review U1-B: what a chip calls a process, without the interpreter: `python3 -m http.server
 * 8000` is "http.server", `node node_modules/.bin/vite` is "vite"; `bun run dev` stays as it is.
 */
export const chipName = (command: string): string => {
    const words = command.trim().split(/\s+/).filter(Boolean)
    if (words.length > 1 && INTERPRETER.test(lastPart(words[0] ?? ''))) {
        const moduleAt = words.indexOf('-m')
        const named =
            moduleAt > 0 ? words[moduleAt + 1] : words.slice(1).find((w) => !w.startsWith('-'))
        if (named) return cut(lastPart(named), MAX_CHIP_NAME)
    }
    return cut(shortCommand(command), MAX_CHIP_NAME)
}

/**
 * The dev servers of the computer: each process that listens on a port, shown as the
 * command that started it (up to the shell it runs in), with all ports of that chain.
 */
export const processChips = (tasks: SandboxProcess[]): ProcessChip[] => {
    const byPid = new Map(tasks.map((task) => [task.pid, task]))
    const order = new Map(tasks.map((task, index) => [task.pid, index]))
    const chips = new Map<number, { root: SandboxProcess; ports: Set<number> }>()
    for (const task of tasks) {
        const ports = task.ports.filter((port) => !OWN_PORTS.has(port))
        if (ports.length === 0 || OWN_PROCESS.test(task.command)) continue
        let root = task
        for (let depth = 0; depth < 20; depth += 1) {
            const parent = root.parentPid ? byPid.get(root.parentPid) : undefined
            if (!parent || SHELL.test(parent.command) || OWN_PROCESS.test(parent.command)) break
            root = parent
        }
        const chip = chips.get(root.pid) ?? { root, ports: new Set<number>() }
        for (const port of ports) chip.ports.add(port)
        chips.set(root.pid, chip)
    }
    return Array.from(chips.values())
        .sort((a, b) => (order.get(a.root.pid) ?? 0) - (order.get(b.root.pid) ?? 0))
        .map(({ root, ports }) => {
            const sorted = Array.from(ports).sort((a, b) => a - b)
            return {
                pid: root.pid,
                label: `${chipName(root.command)} :${sorted[0]}`,
                command: root.command,
                ports: sorted,
            }
        })
}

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

/**
 * Review V5-B: the program running in a shell (a child of its process), e.g. "npm", or null
 * when the shell only waits at its prompt. Close asks first when there is one.
 */
export const runningInShell = (
    shellPid: number | undefined,
    tasks: SandboxProcess[]
): string | null => {
    if (!shellPid) return null
    const child = tasks.find((task) => task.parentPid === shellPid)
    if (!child) return null
    const first = child.command.trim().split(/\s+/)[0] ?? ''
    return cut(lastPart(first), MAX_CHIP_NAME) || null
}
