import { parseToolInput, type CommandBlock } from '@/features/chat/lib/toolSteps'

/**
 * The agent's steps on the screen in the chat (DT2-B): `browser_action` (the browser) and
 * `computer` (the desktop). A turn's steps share one "Used the computer" row.
 */

const SCREEN_TOOLS = new Set(['browser_action', 'computer'])

export const isComputerTool = (name?: string): boolean =>
    SCREEN_TOOLS.has((name || '').toLowerCase())

const APP_NAMES: Record<string, string> = {
    chromium: 'Chrome',
    files: 'Files',
    terminal: 'Terminal',
    'text-editor': 'Text editor',
    'image-viewer': 'Image viewer',
    'pdf-viewer': 'PDF viewer',
}

const TEXT_MAX = 30

const clip = (text: string, max = TEXT_MAX) =>
    text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** the part of a url a person reads: the host and path, without the scheme */
const shortUrl = (url: string): string => {
    try {
        const parsed = new URL(url)
        const path = `${parsed.pathname}${parsed.search}`
        return `${parsed.host}${path === '/' ? '' : path}`
    } catch {
        // Intentionally swallowed: not a full url, shown as given
        return url
    }
}

const point = (x: unknown, y: unknown) =>
    Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && x !== undefined && y !== undefined
        ? `${Number(x)}, ${Number(y)}`
        : ''

/** "Opened localhost:3000/import", "Clicked at 412, 300": the words of one screen step */
export const computerStepWords = (block: CommandBlock): { verb: string; target: string } => {
    const input = parseToolInput(block.toolInput)
    const action = String(input.action || '')
    if ((block.toolName || '').toLowerCase() === 'browser_action') {
        const target = String(input.selector || '').trim()
        switch (action) {
            case 'navigate':
                return { verb: 'Opened', target: shortUrl(String(input.url || '')) }
            case 'click':
                return { verb: 'Clicked', target: clip(target) }
            case 'type':
                return { verb: target ? 'Typed in' : 'Typed', target: clip(target) }
            case 'screenshot':
                return { verb: 'Took a screenshot', target: '' }
            case 'get_console_errors':
                return { verb: 'Checked for errors', target: '' }
            default:
                return { verb: 'Browser', target: action }
        }
    }
    // several steps in one call
    if (!action && Array.isArray(input.actions) && input.actions.length > 0) {
        return { verb: 'Did', target: `${input.actions.length} steps` }
    }
    switch (action) {
        case 'screenshot':
            return { verb: 'Took a screenshot', target: '' }
        case 'left_click':
            return { verb: 'Clicked at', target: point(input.x, input.y) }
        case 'double_click':
            return { verb: 'Double-clicked at', target: point(input.x, input.y) }
        case 'right_click':
            return { verb: 'Right-clicked at', target: point(input.x, input.y) }
        case 'move':
            return { verb: 'Moved to', target: point(input.x, input.y) }
        case 'drag': {
            const from = point(input.x, input.y)
            const to = point(input.to_x, input.to_y)
            return { verb: 'Dragged', target: from && to ? `${from} to ${to}` : '' }
        }
        case 'type': {
            const text = String(input.text || '').replace(/\s+/g, ' ')
            return { verb: 'Typed', target: text ? `'${clip(text)}'` : '' }
        }
        case 'key':
            return { verb: 'Pressed', target: clip(String(input.keys || '').trim()) }
        case 'scroll':
            return {
                verb: 'Scrolled',
                target: [input.direction, input.amount].filter(Boolean).join(' '),
            }
        case 'wait':
            return { verb: 'Waited', target: input.seconds ? `${Number(input.seconds)} s` : '' }
        case 'open_app':
            return {
                verb: 'Opened',
                target: APP_NAMES[String(input.app || '')] ?? String(input.app || ''),
            }
        default:
            return { verb: 'Computer', target: action }
    }
}
