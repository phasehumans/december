import os from 'node:os'
import path from 'node:path'

import {
    parseShellCommands,
    parseToolInput,
    programOf,
    readToolPaths,
    writtenPaths,
} from '@december/shared'

import { isReadOnlyBashCall } from './read-only-command'

import type { ToolCall } from '@december/shared'

/**
 * #678: notices when the agent opens one file again and again and changes nothing. A run once
 * looked at crops of one design picture about 40 times and wrote no file.
 *
 * The rule: after 10 calls of one tool on one file, with no file change in between, the model
 * gets a note with the result, and another one after each 10 more. The run goes on, and nobody
 * is asked. What counts:
 * - a picture, a file read, and an edit that failed. Commands and task checks do not count: to
 *   run the tests again, or to wait for a task, is normal
 * - pictures that the agent makes itself (crops, screenshots) are one target, whatever their
 *   names are
 * - a read that shows new lines is progress, so paging through a large file does not count
 * - an edit, or a command that writes a file of the project, starts the count again. A picture
 *   or a file in the temp folder is not a change: a crop is one
 */

export const REPEAT_NOTE_EVERY = 10

const READ_TOOLS = new Set(['read_file', 'read', 'view_file'])
const EDIT_TOOLS = new Set(['edit_file', 'edit', 'edit_diff', 'write_file', 'write'])
/** tools that hand the work to another agent or another folder: files can change there */
const DELEGATE_TOOLS = new Set([
    'invoke_subagent',
    'spawn_subagent',
    'manage_subagent',
    'run_skill',
    'enter_worktree',
    'exit_worktree',
])

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i
const OWN_PICTURES = 'pictures that you made'

/** commands that change files, but do not name them as a file they write */
const CHANGES_FILES =
    /\bgit\s+(-\S+\s+)*(apply|am|checkout|switch|restore|reset|merge|rebase|pull|cherry-pick|revert|stash)\b|\s--(write|fix)\b/
/** code that writes a file: `python3 -c "open('a.ts', 'w')..."` */
const WRITES_IN_CODE = /\bwrite_(text|bytes)\(|\bwriteFile|\bopen\([^)]*,\s*(mode=)?['"][wax]/

const commandOf = (toolCall: ToolCall): string => {
    const { command, cmd } = parseToolInput(toolCall.input)
    return String(command ?? cmd ?? '')
}

export class RepeatGuard {
    private readonly counts = new Map<string, number>()
    /** the lines of each file that the model has seen since the last change */
    private readonly seen = new Map<string, Map<number, string>>()
    /** the commands of this run that can make a file */
    private readonly commands: string[] = []

    /** a new prompt of the user starts from zero */
    public reset(): void {
        this.fileChanged()
        this.commands.length = 0
    }

    /** the note for the model that goes with this result, if it is time for one */
    public after(
        toolCall: ToolCall,
        result: { content: string; isError?: boolean },
        workspaceDir?: string
    ): string | undefined {
        const { name } = toolCall
        const files = readToolPaths(toolCall.input)
        if (name === 'bash') {
            if (isReadOnlyBashCall(toolCall.input)) return undefined
            const command = commandOf(toolCall)
            this.commands.push(command)
            if (this.writesProject(command, workspaceDir)) this.fileChanged()
            return undefined
        }
        if (DELEGATE_TOOLS.has(name)) {
            this.fileChanged()
            return undefined
        }
        if (EDIT_TOOLS.has(name) && !result.isError) {
            // a script in the temp folder that makes the next crop is not progress
            if (files.some((file) => this.isProjectFile(file, workspaceDir))) this.fileChanged()
            return undefined
        }
        if (name !== 'view_image' && !READ_TOOLS.has(name) && !EDIT_TOOLS.has(name)) {
            return undefined
        }

        let repeated: { target: string; count: number } | undefined
        for (const file of files) {
            // one file has one count, with a relative path or an absolute one
            const id = workspaceDir ? path.resolve(workspaceDir, file) : file
            const isOwn = name === 'view_image' && this.isOwnPicture(file, workspaceDir)
            const target = isOwn ? OWN_PICTURES : file
            const isProgress =
                READ_TOOLS.has(name) && files.length === 1 && this.showsNewLines(id, result.content)
            const key = `${name} ${isOwn ? target : id}`
            const count = isProgress ? 1 : (this.counts.get(key) ?? 0) + 1
            this.counts.set(key, count)
            if (count % REPEAT_NOTE_EVERY === 0) repeated = { target, count }
        }
        return (
            repeated &&
            `[Note from December: you called ${name} ${repeated.count} times on ${repeated.target}, and no file changed in between. One more look rarely helps. Work with what you know: make the change now and check it after, or say in your final message what blocks you. If you have a clear reason to go on, go on.]`
        )
    }

    private fileChanged(): void {
        this.counts.clear()
        this.seen.clear()
    }

    /** lines after the last one seen, lines that are different now, or mostly unseen ones */
    private showsNewLines(file: string, content: string): boolean {
        const seen = this.seen.get(file) ?? new Map<number, string>()
        this.seen.set(file, seen)
        let last = 0
        for (const line of seen.keys()) last = Math.max(last, line)
        let shown = 0
        let fresh = 0
        let isNew = false
        for (const [, number, text] of content.matchAll(/^(\d+)\t(.*)$/gm)) {
            const line = Number(number)
            const before = seen.get(line)
            shown++
            if (before === undefined) fresh++
            if (line > last || (before !== undefined && before !== text)) isNew = true
            seen.set(line, text!)
        }
        return isNew || (shown > 0 && fresh * 2 >= shown)
    }

    private isTemp(file: string, workspaceDir?: string): boolean {
        const isIn = (folder: string) => file === folder || file.startsWith(`${folder}/`)
        return [os.tmpdir(), '/tmp', '/var/tmp'].some(isIn) && !(workspaceDir && isIn(workspaceDir))
    }

    private isProjectFile(file: string, workspaceDir?: string): boolean {
        return !this.isTemp(file, workspaceDir) && !PICTURE.test(file) && !file.startsWith('/dev/')
    }

    /** made by a command of this run, by its name or by its folder (`crops/${i}.png`) */
    private isOwnPicture(file: string, workspaceDir?: string): boolean {
        if (this.isTemp(file, workspaceDir)) return true
        const names = [path.basename(file)]
        const folder = path.basename(path.dirname(file))
        if (folder && path.dirname(file) !== workspaceDir) names.push(`${folder}/`)
        return this.commands.some((command) => names.some((name) => command.includes(name)))
    }

    private writesProject(command: string, workspaceDir?: string): boolean {
        if (CHANGES_FILES.test(command) || WRITES_IN_CODE.test(command)) return true
        return parseShellCommands(command)
            .filter((each) => !['mkdir', 'touch', 'chmod'].includes(programOf(each).name))
            .flatMap(writtenPaths)
            .some((file) => this.isProjectFile(file, workspaceDir))
    }
}
