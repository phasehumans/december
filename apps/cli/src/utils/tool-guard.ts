import os from 'node:os'
import path from 'node:path'

import {
    classifyOperation,
    extractTargetPaths,
    isPastedPicture,
    parseToolInput,
    SkillDiscoveryEngine,
    type OperationClassification,
} from '@december/shared'

import { typedSecretProblem } from './browser/typed-secret'
import { findRuleRoot } from './learn-target'
import { findDenyRule } from './permission-rules'

/**
 * The checks of every tool call in the terminal, with a user and without one (#707). The
 * input arrives as the JSON text of the model: it is parsed here, once, before all checks.
 */

const READ_FILE_TOOLS = new Set([
    'view_file',
    'read_file',
    'read',
    'list_dir',
    'find_files',
    'grep_search',
    'view_image',
])
const WRITE_FILE_TOOLS = new Set([
    'write_to_file',
    'write_file',
    'write',
    'replace_file_content',
    'multi_replace_file_content',
    'edit_file',
    'edit',
    'edit_diff',
])

const isInFolder = (file: string, folder: string): boolean => {
    const relative = path.relative(folder, file)
    return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The folders a file tool may use: the folder of the session, the git repository around it,
 * the worktree the agent is in, and the worktrees of its subagents. The repository does not
 * count with --scope, and not when it is the home folder (dotfiles).
 */
const workspaceFolders = (cwd: string, start: string): string[] => {
    const root = findRuleRoot(start)
    const isProject =
        path.resolve(start) === process.cwd() &&
        root !== path.resolve(os.homedir()) &&
        root !== path.parse(root).root
    return [start, ...(isProject ? [root] : []), cwd, path.join(os.tmpdir(), 'december-worktrees')]
}

/** files outside the project that December itself tells the model to read */
const isGivenFile = (file: string): boolean => {
    // the full text of a long result (truncateOutput), and a screenshot of the browser tool
    if (path.dirname(file) === path.resolve(os.tmpdir())) {
        return /^december-(output-[\w-]+\.log|screenshot-[\w-]+\.png)$/.test(path.basename(file))
    }
    // a picture that the user pasted into the prompt
    if (isPastedPicture(file)) return true
    return (
        new SkillDiscoveryEngine()
            .discoverAllSkills()
            // a skill that comes with December has no folder
            .some((skill) => skill.directoryPath !== '' && isInFolder(file, skill.directoryPath))
    )
}

const isOutside = (
    toolCall: { name: string; input: unknown },
    cwd: string,
    workspaceDir: string
): boolean => {
    const reads = READ_FILE_TOOLS.has(toolCall.name)
    if (!reads && !WRITE_FILE_TOOLS.has(toolCall.name)) return false
    const folders = workspaceFolders(cwd, workspaceDir)
    return extractTargetPaths(toolCall).some((target) => {
        const file = path.resolve(cwd, target)
        return !folders.some((folder) => isInFolder(file, folder)) && !(reads && isGivenFile(file))
    })
}

export interface GuardedToolCall<T> {
    /** the call with its input as an object, for everything that comes after the checks */
    call: T
    classification: OperationClassification
    /** why the call must not run, in every mode */
    blocked?: string
}

export function guardToolCall<T extends { name: string; input?: any }>(
    toolCall: T,
    options: {
        /** the folder the tools work in now */
        cwd: string
        /** the folder of the session */
        workspaceDir?: string
        pathGuard?: boolean
        nonWorkspaceAccess?: boolean
        /** the site in the browser now: the question about a typed `$NAME` names it */
        browserPage?: string
    }
): GuardedToolCall<T> {
    const { cwd, workspaceDir = process.cwd(), pathGuard, nonWorkspaceAccess } = options
    const call = { ...toolCall, input: parseToolInput(toolCall.input) }
    const classification = classifyOperation(call, { cwd, pathGuard })
    // the question and an "always" rule are for this name, this field and this site
    if (classification.secretEnvName) call.input = { ...call.input, page: options.browserPage }
    const result = { call, classification }

    if (classification.isInvalidInput) {
        return { ...result, blocked: 'The input is not whole JSON. Send the call again.' }
    }
    if (classification.isSystemBlocked) {
        return { ...result, blocked: `Access denied: ${classification.reason}` }
    }
    const secretProblem =
        classification.secretEnvName && typedSecretProblem(classification.secretEnvName)
    if (secretProblem) return { ...result, blocked: secretProblem }
    if (!nonWorkspaceAccess && isOutside(call, cwd, workspaceDir)) {
        return {
            ...result,
            blocked: 'Access denied: Non-workspace access is disabled in settings',
        }
    }
    // deny rules apply in every permission mode and for every tier
    const denyRule = findDenyRule(call, process.cwd())
    if (denyRule) {
        return {
            ...result,
            blocked: `Blocked by deny rule "${denyRule}" (manage rules with /permissions)`,
        }
    }
    return result
}
