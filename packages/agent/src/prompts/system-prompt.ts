import { formatSkillsCatalog } from '@december/shared'

import type { AssembleSystemPromptOptions } from './types'

export const DEFAULT_PI_IDENTITY = `You are an expert coding assistant operating inside the workspace. You help users by reading files, executing commands, editing code, and writing new files.`

export const DEFAULT_PI_RULES = `<rules>
- Use bash for file operations like ls, rg, find
- When tool calls do not depend on each other, make them all in one turn
- For a task of 3 or more steps, call update_plan first and keep it current
- Do not run the same command again when you already have its output
- Quote commit messages, file contents, and other facts exactly as the tool output shows them
- Be concise in your responses
- Do not paste code in the final reply unless the user asks for it
- Answer overview and explain questions in about 15 lines. Do not add tables, diagrams or run steps unless the user asks for them. Offer to go deeper instead
- Show file paths clearly when working with files
</rules>`

/**
 * ST2-B: a cloud run has nobody at the terminal, and a reply with no tool call ends it. So
 * it works until the task is done, and asks only when it cannot go on
 */
export const CLOUD_RUN_RULES = `<cloud_run>
Work until the task is done. Do not stop to report progress. Use ask_question only when you are blocked.
</cloud_run>`

export const BASE_IDENTITY = DEFAULT_PI_IDENTITY
export const LEAN_IDENTITY = DEFAULT_PI_IDENTITY

export function assembleSystemPrompt(options: AssembleSystemPromptOptions): string {
    const {
        baseSystemPrompt,
        workspaceDir,
        skills = [],
        rules = [],
        userRules,
        availableSecrets = [],
        runtime,
    } = options

    const effectiveRules = [...rules]
    if (userRules && userRules.trim()) {
        const trimmedUserRules = userRules.trim()
        const alreadyIncluded = effectiveRules.some((r) => r.content.trim() === trimmedUserRules)
        if (!alreadyIncluded) {
            effectiveRules.unshift({
                path: 'User Custom Rules',
                content: trimmedUserRules,
            })
        }
    }

    if (baseSystemPrompt) {
        let finalPrompt = baseSystemPrompt

        if (runtime === 'cloud') {
            finalPrompt += `\n\n${CLOUD_RUN_RULES}`
        }

        if (skills.length > 0) {
            finalPrompt += `\n\n${formatSkillsCatalog(skills)}`
        }

        if (effectiveRules.length > 0) {
            finalPrompt += `\n\n<project_context>\nThe user has provided the following project-specific instructions and guidelines from their .december workspace:\n`
            for (const rule of effectiveRules) {
                finalPrompt += `<project_instructions path="${rule.path}">\n${rule.content}\n</project_instructions>\n`
            }
            finalPrompt += `</project_context>`
        }

        if (availableSecrets.length > 0) {
            finalPrompt += `\n\n<injected_secrets>\nThe following user secrets are currently injected as environment variables in the sandbox:\n${availableSecrets.map((s) => `- $${s} (referenced in prompts as @secret:${s} or $${s})`).join('\n')}\n</injected_secrets>`
        }

        finalPrompt += `\n\n<cwd>\n${workspaceDir}\n</cwd>\nCurrent date: ${new Date().toISOString().split('T')[0]}`
        return finalPrompt
    }

    // Default Pi-style static-prefix system prompt
    const sections: string[] = [DEFAULT_PI_IDENTITY, DEFAULT_PI_RULES]
    if (runtime === 'cloud') sections.push(CLOUD_RUN_RULES)

    if (skills.length > 0) {
        sections.push(formatSkillsCatalog(skills))
    }

    if (effectiveRules.length > 0) {
        let contextSection = `<project_context>\nThe user has provided the following project-specific instructions and guidelines from their .december workspace:\n`
        for (const rule of effectiveRules) {
            contextSection += `<project_instructions path="${rule.path}">\n${rule.content}\n</project_instructions>\n`
        }
        contextSection += `</project_context>`
        sections.push(contextSection)
    }

    if (availableSecrets.length > 0) {
        sections.push(
            `<injected_secrets>\nThe following user secrets are currently injected as environment variables in the sandbox:\n${availableSecrets.map((s) => `- $${s} (referenced in prompts as @secret:${s} or $${s})`).join('\n')}\n</injected_secrets>`
        )
    }

    // Dynamic environment context placed strictly at the very end to keep static prefix identical for prompt caching
    sections.push(
        `<cwd>\n${workspaceDir}\n</cwd>\nCurrent date: ${new Date().toISOString().split('T')[0]}`
    )

    return sections.join('\n\n')
}
