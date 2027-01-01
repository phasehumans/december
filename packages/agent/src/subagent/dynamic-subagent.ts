import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { Agent } from '../agent'
import { runAgentLoop } from '../agent-loop'
import { forwardSubagentUsage } from '../usage-sink'

import {
    createGitWorktree,
    getWorktreeChanges,
    cleanupGitWorktree,
    mergeGitWorktree,
    type WorktreeInfo,
} from './workspace-worktree'

const execFileAsync = promisify(execFile)

import type { SpawnSubagentOptions, SubagentRollupSummary, SubagentStatus } from './subagent-types'
import type { Tool } from '@december/shared'

const READ_ONLY_TOOLS = new Set([
    'read_file',
    'ls',
    'list_dir',
    'grep',
    'grep_search',
    'find_files',
    'code_intelligence',
    'search_tools',
    'web_search',
    'web_fetch',
    'browser',
    'diff_preview',
])

const TEST_TOOLS = new Set([
    'bash',
    'read_file',
    'ls',
    'list_dir',
    'grep',
    'grep_search',
    'find_files',
    'code_intelligence',
    'search_tools',
])

/** the main agent talks to the user: the prompt of a subagent says that it does not ask */
const USER_TOOLS = new Set(['ask_question'])

const SUBAGENT_RECURSIVE_TOOLS = new Set(['invoke_subagent', 'spawn_subagent', 'run_skill'])

/**
 * The system prompt of a subagent: the main agent's whole prompt (its rules, the project's
 * AGENTS.md, the environment), then a block that says what is different for a subagent.
 * The task itself is the first message, not part of the prompt. A subagent used to get ten
 * fixed lines and none of the project's rules, so its work ignored them.
 */
export function buildSubagentSystemPrompt(data: {
    parentSystemPrompt?: string
    role: string
    depth: number
    maxDepth: number
    workspaceDir?: string
    worktreeBranch?: string
}): string {
    const { parentSystemPrompt, role, depth, maxDepth, workspaceDir, worktreeBranch } = data
    const lines = [
        '<subagent>',
        `You are a subagent of December with the role "${role}" (delegation depth ${depth} of ${maxDepth}). The main agent gave you one task: it is the first message. The user does not read your messages. Your final message goes back to the main agent as the result of the task.`,
        '- Do that task and nothing else. Use the tools you have: when a rule above names a tool you do not have, that rule does not apply to you.',
        '- Do not ask the user questions. Decide, and name the decision in your report.',
        '- End with a report for the main agent: what you found or changed (file paths and line numbers), what you ran to check it and the result, and what is still open. Facts only. This report takes the place of the final message described above.',
        depth < maxDepth
            ? '- You may hand a self-contained part to a child subagent with invoke_subagent when it needs a context of its own.'
            : '- You are at the deepest delegation level: do the work yourself, do not start subagents.',
    ]
    if (workspaceDir) {
        lines.push(
            `- Your working directory is ${workspaceDir}${worktreeBranch ? `, a separate git worktree on branch ${worktreeBranch}` : ''}. It takes the place of the working directory named above.`
        )
    }
    lines.push('</subagent>')
    const block = lines.join('\n')
    const base = parentSystemPrompt?.trim()
    return base ? `${base}\n\n${block}` : block
}

export function resolveScopedTools(
    allTools: Tool[],
    role: string,
    explicitTools?: string[],
    currentDepth: number = 1,
    maxDepth: number = 5
): Tool[] {
    const roleLower = role.toLowerCase()
    const ownTools = allTools.filter((t) => !USER_TOOLS.has(t.name))

    if (explicitTools && explicitTools.length > 0) {
        const allowedSet = new Set(explicitTools)
        return ownTools.filter((t) => allowedSet.has(t.name))
    }

    let candidateTools = ownTools

    if (
        roleLower.includes('research') ||
        roleLower.includes('review') ||
        roleLower.includes('audit') ||
        roleLower.includes('explore')
    ) {
        candidateTools = candidateTools.filter((t) => {
            if (READ_ONLY_TOOLS.has(t.name)) return true
            if (
                currentDepth < maxDepth &&
                (t.name === 'invoke_subagent' ||
                    t.name === 'spawn_subagent' ||
                    t.name === 'manage_subagent')
            )
                return true
            return false
        })
    } else if (
        roleLower.includes('test') ||
        roleLower.includes('verify') ||
        roleLower.includes('verifier') ||
        roleLower.includes('adversar')
    ) {
        candidateTools = candidateTools.filter((t) => {
            if (TEST_TOOLS.has(t.name)) return true
            if (
                currentDepth < maxDepth &&
                (t.name === 'invoke_subagent' ||
                    t.name === 'spawn_subagent' ||
                    t.name === 'manage_subagent')
            )
                return true
            return false
        })
    }

    // Exclude recursive spawning tools only when currentDepth reaches or exceeds maxDepth
    if (currentDepth >= maxDepth) {
        return candidateTools.filter((t) => !SUBAGENT_RECURSIVE_TOOLS.has(t.name))
    }

    return candidateTools
}

export function formatRollupReport(
    summary: Omit<SubagentRollupSummary, 'formattedReport'>
): string {
    const durationSeconds = (summary.durationMs / 1000).toFixed(1)
    const statusHeader =
        summary.status === 'completed'
            ? 'COMPLETED'
            : summary.status === 'killed'
              ? 'CANCELLED'
              : 'FAILED'

    const lines: string[] = [
        `### [SubAgent: ${summary.role} (${summary.subagentId})] - ${statusHeader}`,
        `- **Role**: ${summary.role}`,
        `- **Subagent**: ${summary.role}`,
        `- **SubAgent**: ${summary.role}`,
        `- **Task**: ${summary.task}`,
        `- **Depth**: ${summary.depth}`,
        `- **Total Turns**: ${summary.totalTurns}`,
        `- **Tool Calls**: ${summary.toolCallsCount}`,
        `- **Duration**: ${durationSeconds}s`,
        `- **Status**: ${summary.status} (${summary.totalTurns} turns, ${summary.toolCallsCount} tool calls, ${durationSeconds}s)`,
    ]

    if (summary.model) {
        lines.push(`- **Model**: \`${summary.model}\``)
    }

    if (summary.worktreeBranch) {
        lines.push(`- **Workspace Branch**: \`${summary.worktreeBranch}\` (isolated worktree)`)
    }

    if (summary.modifiedFiles && summary.modifiedFiles.length > 0) {
        lines.push('- **Modified Files**:')
        for (const file of summary.modifiedFiles) {
            lines.push(`  - ${file}`)
        }
    }

    lines.push('')

    if (summary.error) {
        lines.push('#### Error:')
        lines.push(summary.error)
        lines.push('')
    }

    lines.push('#### Rollup Summary & Findings:')
    lines.push(summary.summary || 'Subagent execution finished without output.')

    return lines.join('\n')
}

export async function executeDynamicSubagent(
    options: SpawnSubagentOptions
): Promise<SubagentRollupSummary> {
    const {
        role,
        task,
        model,
        tools,
        workspace = 'inherit',
        maxTurns,
        timeoutMs,
        parentAgent,
        signal,
        onEvent,
        onStream,
        subagentId = `subagent-${role.replace(/[^a-zA-Z0-9_-]/g, '_')}-${Date.now()}`,
    } = options

    const startTime = Date.now()
    const parentDepth = parentAgent.depth ?? 0
    const maxDepth = options.maxDepth ?? parentAgent.maxDepth ?? 5
    const childDepth = options.depth ?? parentDepth + 1
    const effectiveModel = model || (parentAgent.modelOptions as any)?.model

    // Recursion safety check: Reject spawning beyond maxDepth
    if (childDepth > maxDepth || parentDepth >= maxDepth) {
        const errMsg = `Maximum delegation depth (${maxDepth}) reached; must execute directly using available tools.`
        const failResult: Omit<SubagentRollupSummary, 'formattedReport'> = {
            subagentId,
            role,
            task,
            depth: childDepth,
            model: effectiveModel,
            status: 'failed',
            totalTurns: 0,
            toolCallsCount: 0,
            durationMs: 0,
            summary: errMsg,
            error: errMsg,
        }
        return {
            ...failResult,
            formattedReport: formatRollupReport(failResult),
        }
    }

    let worktreeInfo: WorktreeInfo | null = null
    let effectiveWorkspaceDir = parentAgent.workspaceDir

    if (workspace === 'worktree' || workspace === 'branch') {
        const baseDir = parentAgent.workspaceDir || process.cwd()
        worktreeInfo = await createGitWorktree(baseDir, subagentId)
        if (worktreeInfo) {
            effectiveWorkspaceDir = worktreeInfo.worktreePath
        }
    }

    const scopedTools = resolveScopedTools(
        Array.from(parentAgent.tools.values()),
        role,
        tools,
        childDepth,
        maxDepth
    )

    const childModelOptions = model
        ? { ...(parentAgent.modelOptions || {}), model }
        : parentAgent.modelOptions

    const childSystemPrompt = buildSubagentSystemPrompt({
        parentSystemPrompt: parentAgent.systemPrompt,
        role,
        depth: childDepth,
        maxDepth,
        workspaceDir: effectiveWorkspaceDir,
        worktreeBranch: worktreeInfo?.branchName,
    })

    const childAgent = new Agent({
        sessionId: subagentId,
        systemPrompt: childSystemPrompt,
        tools: scopedTools,
        deferredRegistry: parentAgent.deferredRegistry,
        llm: parentAgent.llm,
        operations: parentAgent.operations,
        workspaceDir: effectiveWorkspaceDir,
        modelOptions: childModelOptions,
        thinkingLevel: parentAgent.thinkingLevel,
        depth: childDepth,
        maxDepth,
    })
    childAgent.networkWaitMs = parentAgent.networkWaitMs
    childAgent.parallelReads = parentAgent.parallelReads
    childAgent.compactAtRatio = parentAgent.compactAtRatio
    // the same guard: what a subagent changes is December's own change
    childAgent.fileGuard = parentAgent.fileGuard
    // the user is asked one question at a time, whoever asks
    childAgent.askPermission = parentAgent.askPermission

    // Attach child agent reference so manager or steering can access it
    ;(options as any)._childAgent = childAgent

    let totalTurns = 0
    let toolCallsCount = 0
    let status: SubagentStatus = 'completed'
    let error: string | undefined
    let isTimeout = false

    const abortController = new AbortController()

    let timeoutTimer: NodeJS.Timeout | undefined
    if (timeoutMs && timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
            isTimeout = true
            abortController.abort()
            childAgent.abort()
        }, timeoutMs)
    }

    try {
        if (signal) {
            if (signal.aborted) {
                abortController.abort()
                childAgent.abort()
                status = 'killed'
            } else {
                signal.addEventListener(
                    'abort',
                    () => {
                        abortController.abort()
                        childAgent.abort()
                    },
                    { once: true }
                )
            }
        }

        abortController.signal.addEventListener('abort', () => childAgent.abort(), { once: true })

        onStream?.(`[SubAgent:d${childDepth}:${role}] starting: ${task.slice(0, 60)}\n`)

        const effectiveMaxTurns = maxTurns && maxTurns > 0 ? maxTurns : undefined

        for await (const event of runAgentLoop(childAgent, task)) {
            onEvent?.(event)
            if (event.type === 'AgentUsage') {
                forwardSubagentUsage({ parent: parentAgent, event, kind: 'subagent', subagentId })
            }

            if (event.type === 'TurnEnd') {
                totalTurns++
                if (effectiveMaxTurns && totalTurns >= effectiveMaxTurns) {
                    childAgent.abort()
                    break
                }
            } else if (event.type === 'ToolCallStart') {
                toolCallsCount++
                let argStr = ''
                if (event.toolCall.input) {
                    try {
                        const parsed =
                            typeof event.toolCall.input === 'string'
                                ? JSON.parse(event.toolCall.input)
                                : event.toolCall.input
                        const primaryArg =
                            parsed.path ||
                            parsed.filePath ||
                            parsed.TargetFile ||
                            parsed.targetFile ||
                            parsed.pattern ||
                            parsed.query ||
                            parsed.command ||
                            ''
                        if (primaryArg) {
                            const cleanArg = String(primaryArg).replace(/\r?\n/g, ' ').trim()
                            argStr = `(${cleanArg.length > 35 ? cleanArg.slice(0, 32) + '...' : cleanArg})`
                        }
                    } catch {
                        // Intentionally swallowed: input not json
                    }
                }
                onStream?.(
                    `[SubAgent:d${childDepth}:${role}] tool: ${event.toolCall.name}${argStr} (turn ${totalTurns + 1})\n`
                )
            } else if (event.type === 'ThinkingChunk') {
                const raw = event.content.replace(/^[#*•\s-]+/, '').trim()
                const firstLine = raw.split(/\r?\n/)[0] || ''
                if (firstLine.length > 5) {
                    onStream?.(
                        `[SubAgent:d${childDepth}:${role}] thinking: ${firstLine.slice(0, 50)}\n`
                    )
                }
            } else if (event.type === 'StreamChunk') {
                onStream?.(event.content)
            } else if (event.type === 'AgentStatus') {
                onStream?.(`[SubAgent:d${childDepth}:${role}] status: ${event.message}\n`)
            } else if (event.type === 'AgentInterrupt') {
                status = 'killed'
            } else if (event.type === 'AgentError') {
                status = 'failed'
                error = event.error
            }
        }

        if (signal?.aborted || isTimeout) {
            status = 'killed'
            if (isTimeout) {
                error = `Subagent execution timed out after ${timeoutMs}ms`
            }
        }
    } catch (err: any) {
        const isAbort =
            signal?.aborted ||
            isTimeout ||
            err.name === 'AbortError' ||
            err.message?.toLowerCase().includes('aborted')
        status = isAbort ? 'killed' : 'failed'
        error = isTimeout ? `Subagent execution timed out after ${timeoutMs}ms` : err.message
    } finally {
        if (timeoutTimer) {
            clearTimeout(timeoutTimer)
        }
    }

    let modifiedFiles: string[] = []
    let diff = ''
    if (worktreeInfo) {
        const changes = await getWorktreeChanges(worktreeInfo.worktreePath)
        modifiedFiles = changes.modifiedFiles
        diff = changes.diff

        const lifecycle = options.worktreeLifecycle
        const baseDir = parentAgent.workspaceDir || process.cwd()

        if (lifecycle === 'cleanup' || (status !== 'completed' && !lifecycle)) {
            await cleanupGitWorktree(baseDir, worktreeInfo.worktreePath, {
                deleteBranch: true,
                branchName: worktreeInfo.branchName,
            })
        } else if (lifecycle === 'merge' && status === 'completed') {
            if (modifiedFiles.length > 0) {
                try {
                    await execFileAsync('git', ['add', '-A'], { cwd: worktreeInfo.worktreePath })
                    await execFileAsync(
                        'git',
                        ['commit', '-m', `worktree changes from subagent ${role}`],
                        {
                            cwd: worktreeInfo.worktreePath,
                        }
                    )
                } catch {
                    // Intentionally swallowed: commit fallback
                }
            }
            await mergeGitWorktree(baseDir, worktreeInfo.branchName)
            await cleanupGitWorktree(baseDir, worktreeInfo.worktreePath, {
                deleteBranch: true,
                branchName: worktreeInfo.branchName,
            })
        } else if (lifecycle === 'keep') {
            await cleanupGitWorktree(baseDir, worktreeInfo.worktreePath, {
                deleteBranch: false,
            })
        }
    }

    const assistantMsgs = childAgent.messages.filter(
        (m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim()
    )
    const lastAssistant = assistantMsgs[assistantMsgs.length - 1]
    const summary =
        status === 'failed' && error
            ? `Subagent failed: ${error}`
            : lastAssistant?.content ||
              (status === 'completed'
                  ? `Subagent '${role}' executed task successfully.`
                  : `Subagent '${role}' ${status}.`)

    const rollup: Omit<SubagentRollupSummary, 'formattedReport'> = {
        subagentId,
        role,
        task,
        depth: childDepth,
        model: effectiveModel,
        status,
        totalTurns,
        toolCallsCount,
        durationMs: Date.now() - startTime,
        summary,
        workspaceDir: effectiveWorkspaceDir,
        worktreeBranch: worktreeInfo?.branchName,
        worktreeLifecycle: options.worktreeLifecycle,
        modifiedFiles,
        diff,
        error,
    }

    return {
        ...rollup,
        formattedReport: formatRollupReport(rollup),
    }
}
