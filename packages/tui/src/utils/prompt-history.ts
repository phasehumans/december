import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** One prompt is one line of the file: a prompt with line breaks is written as a JSON string */
function encodeEntry(prompt: string): string {
    return prompt.includes('\n') ? JSON.stringify(prompt) : prompt
}

function decodeEntry(line: string): string {
    if (!line.startsWith('"') || !line.endsWith('"') || !line.includes('\\n')) return line
    try {
        const value: unknown = JSON.parse(line)
        return typeof value === 'string' ? value : line
    } catch {
        // Intentionally swallowed: a prompt that only looks like JSON is kept as typed
        return line
    }
}

export class PromptHistory {
    private historyPath: string
    private entries: string[] = []
    private cursor: number = -1
    private currentDraft: string = ''

    constructor(customPath?: string) {
        if (customPath) {
            this.historyPath = customPath
        } else {
            const home = process.env.HOME || process.env.USERPROFILE || os.homedir()
            const canonicalPath = path.join(home, '.december', 'history')
            const legacyPath = path.join(home, '.config', 'december', 'history')
            this.historyPath =
                fs.existsSync(canonicalPath) || !fs.existsSync(legacyPath)
                    ? canonicalPath
                    : legacyPath
        }
        this.load()
    }

    private load(): void {
        try {
            if (fs.existsSync(this.historyPath)) {
                const raw = fs.readFileSync(this.historyPath, 'utf8')
                this.entries = raw
                    .split(/\r?\n/)
                    .map((l) => decodeEntry(l.trim()))
                    .filter(Boolean)
            }
        } catch {
            // Intentionally swallowed: fallback to empty history if file is unreadable
            this.entries = []
        }
        this.cursor = this.entries.length
    }

    /** Every saved prompt, oldest first */
    public list(): readonly string[] {
        return this.entries
    }

    public append(prompt: string): void {
        const trimmed = prompt.trim()
        if (!trimmed) return

        this.entries.push(trimmed)
        this.cursor = this.entries.length
        this.currentDraft = ''

        try {
            const dir = path.dirname(this.historyPath)
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true })
            }
            fs.appendFileSync(this.historyPath, encodeEntry(trimmed) + '\n', {
                encoding: 'utf8',
                mode: 0o600,
            })
        } catch {
            // Intentionally swallowed: ignore write failures in read-only filesystems
        }
    }

    public getPrevious(draft: string): string {
        if (this.entries.length === 0) return draft

        if (this.cursor === this.entries.length) {
            this.currentDraft = draft
        }

        if (this.cursor > 0) {
            this.cursor--
            return this.entries[this.cursor] || draft
        }

        return this.entries[0] || draft
    }

    public getNext(): string {
        if (this.cursor < this.entries.length - 1) {
            this.cursor++
            return this.entries[this.cursor] || ''
        }

        this.cursor = this.entries.length
        return this.currentDraft
    }

    public resetCursor(): void {
        this.cursor = this.entries.length
        this.currentDraft = ''
    }

    public getEntries(): string[] {
        return [...this.entries]
    }
}

export const defaultPromptHistory = new PromptHistory()
