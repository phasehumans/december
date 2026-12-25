import { agentSkills, formatLoadedSkill, SkillDiscoveryEngine } from '@december/shared'
import { Type, type Static } from '@december/tools'

import { executeSkillInSubagent } from './skill-subagent'

import type { Tool, ToolExecuteContext, DiscoveredSkill } from '@december/shared'

const runSkillSchema = Type.Object({
    skillName: Type.String({
        description: 'The exact name of the skill to execute from the available skills catalog.',
    }),
    args: Type.Optional(
        Type.Array(Type.String(), {
            description: 'Positional arguments to pass to the skill.',
        })
    ),
    task: Type.Optional(
        Type.String({
            description: 'What to do with the skill, in one or two sentences.',
        })
    ),
    isolation: Type.Optional(
        Type.Union([Type.Literal('inherit'), Type.Literal('worktree')], {
            description:
                'Leave it out to load the skill into this conversation. "inherit" runs it in a subagent in this workspace, "worktree" in a subagent on its own git worktree branch. A subagent does not see this conversation: put everything it needs in `task`.',
        })
    ),
    worktreeLifecycle: Type.Optional(
        Type.Union([Type.Literal('keep'), Type.Literal('cleanup'), Type.Literal('merge')], {
            description:
                'Lifecycle action upon task completion: "keep" preserves branch, "cleanup" discards without trace, "merge" merges back into base branch.',
        })
    ),
})

export type RunSkillInput = Static<typeof runSkillSchema>

export function createRunSkillTool(skillResolver?: () => DiscoveredSkill[]): Tool<RunSkillInput> {
    return {
        name: 'run_skill',
        description:
            'Load a skill from the available skills list. Returns its steps, which you then follow in this conversation. Call it before you start a task that a skill matches.',
        inputSchema: runSkillSchema,
        execute: async (
            { skillName, args = [], task, isolation, worktreeLifecycle },
            context: ToolExecuteContext
        ) => {
            const parentAgent = context.agent
            if (!parentAgent) {
                return 'Error: Cannot invoke skill subagent without active agent context.'
            }

            const skills: DiscoveredSkill[] = skillResolver
                ? skillResolver()
                : new SkillDiscoveryEngine({
                      workspaceDir: parentAgent.workspaceDir || process.cwd(),
                  }).discoverAllSkills()

            const matchedSkill = skills.find(
                (s) => s.name.toLowerCase() === skillName.toLowerCase()
            )

            if (!matchedSkill) {
                const available = agentSkills(skills)
                    .map((s) => s.name)
                    .join(', ')
                return `Skill '${skillName}' not found. Available skills: ${available || 'none'}.`
            }

            // a skill is read into this conversation, where the agent has what the user said. it
            // runs in a subagent only when the skill or the call asks for one. a subagent loads
            // skills itself, so a skill that forks can never start itself again and again
            const inSubagent = parentAgent.sessionId?.startsWith('subagent-') === true
            const forks = matchedSkill.metadata.context === 'fork' || isolation !== undefined
            if (!forks || inSubagent) {
                try {
                    return formatLoadedSkill({ skill: matchedSkill, args, task })
                } catch (error) {
                    return `Error: could not read the skill '${skillName}': ${error instanceof Error ? error.message : String(error)}`
                }
            }

            const result = await executeSkillInSubagent({
                skill: matchedSkill,
                args,
                task,
                parentAgent,
                isolation,
                worktreeLifecycle,
                signal: context.signal,
                onEvent: (event) => {
                    if (event.type === 'ThinkingChunk') {
                        context.onStream?.(
                            `[Subagent: ${matchedSkill.name}] ${event.content.slice(0, 120)}...\n`
                        )
                    } else if (event.type === 'ToolCallStart') {
                        context.onStream?.(
                            `[Subagent: ${matchedSkill.name}] Tool: ${event.toolCall.name}\n`
                        )
                    }
                },
            })

            if (!result.success) {
                return `Subagent execution of skill '${skillName}' failed: ${result.error || result.summary}`
            }

            let output = `[Subagent: ${matchedSkill.name} completed]\n\n${result.summary}`
            if (result.worktreeBranch) {
                output += `\n\n- Workspace Branch: \`${result.worktreeBranch}\` (isolated git worktree)`
            }
            if (result.modifiedFiles && result.modifiedFiles.length > 0) {
                output += `\n- Modified Files: ${result.modifiedFiles.join(', ')}`
            }
            return output
        },
    }
}

export const RunSkillTool = createRunSkillTool()
