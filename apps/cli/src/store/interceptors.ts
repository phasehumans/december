import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

import { Agent } from '@december/agent'
import { extractTargetPaths, isDestructiveCommand, SessionWhitelistStore } from '@december/shared'
import {
    findMatchSpan,
    generateUnifiedDiff,
    normalizeEditArguments,
    normalizeToLF,
} from '@december/tools'

import { loadConfig } from '../config'
import { browserRunner } from '../utils/browser/browser-runner'
import {
    addPermissionRule,
    cleanupLegacyAllowRules,
    findAllowRule,
    getPermissionTarget,
    hasExactAllowRule,
} from '../utils/permission-rules'
import { guardToolCall } from '../utils/tool-guard'

export const globalSessionWhitelist = new SessionWhitelistStore()

let legacyRulesCleaned = false

/** the file after an edit_file call, or undefined when an edit does not match: the call then fails */
function applyEdits(content: string, input: any): string | undefined {
    const args = normalizeEditArguments(input)
    const edits: any[] = args.edits?.length ? args.edits : [args]
    const spans = edits.map(({ oldText, newText }) => {
        if (!oldText || typeof newText !== 'string') return undefined
        const { span } = findMatchSpan(content, normalizeToLF(oldText))
        return span && { ...span, newText: normalizeToLF(newText) }
    })
    if (!spans.every((span) => span !== undefined)) return undefined
    return spans
        .sort((a, b) => b.startIndex - a.startIndex)
        .reduce(
            (text, span) =>
                text.slice(0, span.startIndex) + span.newText + text.slice(span.endIndex),
            content
        )
}

async function computeToolCallDiff(toolCall: any, cwd: string): Promise<string | undefined> {
    if (typeof toolCall.input?.diff === 'string') {
        return toolCall.input.diff
    }

    const targetPath = extractTargetPaths(toolCall)[0]
    if (!targetPath) return undefined

    const resolved = path.resolve(cwd, targetPath)
    const relative = path.relative(cwd, resolved)

    let oldContent = ''
    try {
        oldContent = await fs.readFile(resolved, 'utf-8')
    } catch {
        // Intentionally swallowed: file does not exist yet (new file creation)
    }

    if (['write_file', 'write_to_file', 'write'].includes(toolCall.name)) {
        const newContent = toolCall.input?.CodeContent ?? toolCall.input?.content ?? ''
        return generateUnifiedDiff(relative, oldContent, newContent)
    }

    if (toolCall.name === 'edit_file' || toolCall.name === 'edit') {
        const content = normalizeToLF(oldContent)
        const newContent = applyEdits(content, toolCall.input)
        return newContent === undefined
            ? undefined
            : generateUnifiedDiff(relative, content, newContent)
    }

    if (toolCall.name === 'replace_file_content') {
        const targetContent = toolCall.input?.TargetContent
        const replacementContent = toolCall.input?.ReplacementContent ?? ''
        if (targetContent && oldContent.includes(targetContent)) {
            const newContent = toolCall.input?.AllowMultiple
                ? oldContent.replaceAll(targetContent, replacementContent)
                : oldContent.replace(targetContent, replacementContent)
            return generateUnifiedDiff(relative, oldContent, newContent)
        }
    }

    if (toolCall.name === 'multi_replace_file_content') {
        const replacements = toolCall.input?.Replacements
        if (Array.isArray(replacements)) {
            let newContent = oldContent
            for (const rep of replacements) {
                if (rep.TargetContent) {
                    newContent = rep.AllowMultiple
                        ? newContent.replaceAll(rep.TargetContent, rep.ReplacementContent ?? '')
                        : newContent.replace(rep.TargetContent, rep.ReplacementContent ?? '')
                }
            }
            return generateUnifiedDiff(relative, oldContent, newContent)
        }
    }

    return undefined
}

export function setupAgentInterceptors(agent: Agent, storeStateOrApp: any) {
    if (!agent.operations.ui) agent.operations.ui = {} as any

    if (!legacyRulesCleaned) {
        legacyRulesCleaned = true
        try {
            cleanupLegacyAllowRules(process.cwd())
        } catch {
            // Intentionally swallowed: cleanup is best-effort, matching ignores the bad rules anyway
        }
    }

    if (storeStateOrApp && typeof storeStateOrApp.askQuestion === 'function') {
        agent.operations.ui.askQuestion = (questions) => {
            return storeStateOrApp.askQuestion(questions)
        }
    } else if (storeStateOrApp && typeof storeStateOrApp.requestQuestions === 'function') {
        agent.operations.ui.askQuestion = (questions) => {
            return storeStateOrApp.requestQuestions(questions)
        }
    } else {
        agent.operations.ui.askQuestion = (questions) => {
            return new Promise((resolve) => {
                storeStateOrApp?.setAuthMode?.('ask_question')
                storeStateOrApp?.setPendingQuestions?.({ questions, resolve })
            })
        }
    }

    agent.operations.ui.requestPermission = async (rawToolCall: any) => {
        const config = await loadConfig()
        const cwd = agent.operations.env?.cwd?.() ?? process.cwd()

        // 1. PathGuard, non-workspace access and deny rules, in every permission mode. From
        // here the call is a copy with its input as an object: the loop passes a JSON string
        const {
            call: toolCall,
            classification,
            blocked,
        } = guardToolCall(rawToolCall, {
            cwd,
            workspaceDir: agent.workspaceDir,
            pathGuard: config.pathGuard,
            nonWorkspaceAccess: config.nonWorkspaceAccess,
            browserPage: browserRunner.pageLabel(),
        })
        if (blocked) return { block: true, error: blocked }
        // the value of a typed `$NAME` goes only to the site that the question names
        if (classification.secretEnvName) browserRunner.expectSecretPage(toolCall.input.page)

        // 2. Tier 1 (Safe Read & Inspect): Safe operations bypass UI prompts entirely, even in always-ask mode
        if (classification.tier === 'safe') {
            return { block: false }
        }

        // Command line, `<tool>: <path>`, or tool name, for allow-rule matching
        const cmdString = getPermissionTarget(toolCall)

        // Modifying operations check always-proceed, the session whitelist, and allow rules.
        // A destructive command and a secret file ask in every mode
        if (classification.tier === 'modifying' && !classification.isSecretAccess) {
            if ((config.toolPermission ?? 'always-proceed') === 'always-proceed')
                return { block: false }

            if (
                globalSessionWhitelist.isApproved(cmdString) ||
                findAllowRule(toolCall, process.cwd())
            ) {
                return { block: false }
            }
        }

        // "always" on a secret file covers this same call only, not a rule with a wildcard
        if (classification.tier === 'modifying' && hasExactAllowRule(cmdString, process.cwd())) {
            return { block: false }
        }

        // 3. Interactive Confirmation Dialogue
        try {
            const diff = await computeToolCallDiff(toolCall, cwd)
            if (diff) {
                toolCall.diff = diff
            }
        } catch {
            // Intentionally swallowed: fallback to displaying toolSummary without diff preview
        }

        let decision: 'approve' | 'always' | 'git_tracked' | 'deny' = 'approve'

        if (storeStateOrApp && typeof storeStateOrApp.requestToolPermission === 'function') {
            const diffLines = toolCall.diff ? toolCall.diff.split('\n') : undefined
            decision = await storeStateOrApp.requestToolPermission({
                toolName: toolCall.name,
                commandOrTarget: cmdString,
                diffLines,
            })
        } else {
            const result: any = await new Promise((resolve) => {
                storeStateOrApp?.setAuthMode?.('tool_permission')
                storeStateOrApp?.setPendingToolCall?.({ toolCall, resolve })
            })

            if (result?.block) decision = 'deny'
            else if (result?.allowAlways) decision = 'always'
            else if (result?.gitTrackedOnly) decision = 'git_tracked'
            else decision = 'approve'
        }

        if (decision === 'deny') {
            return { block: true, error: 'User denied permission' }
        }

        if (decision === 'always') {
            // Save only the exact command or `<tool>: <path>`, for this project. Saving the
            // bare tool name would approve every later call to the tool.
            if (!isDestructiveCommand(cmdString)) {
                globalSessionWhitelist.add(cmdString)
                try {
                    addPermissionRule('allow', 'project', cmdString, process.cwd())
                } catch {
                    // Intentionally swallowed: the session whitelist still covers this session
                }
            }
            return { block: false }
        }

        if (decision === 'git_tracked' || (decision as string) === 'git-tracked') {
            const targetPath = extractTargetPaths(toolCall)[0]
            if (targetPath) {
                const resolved = path.resolve(cwd, targetPath)
                const relative = path.relative(cwd, resolved)
                try {
                    execFileSync('git', ['ls-files', '--error-unmatch', '--', relative], {
                        cwd,
                        stdio: 'pipe',
                    })
                    return { block: false }
                } catch {
                    return {
                        block: true,
                        error: `Permission denied: ${relative} is not a git-tracked file.`,
                    }
                }
            }
        }

        return { block: false }
    }
}
