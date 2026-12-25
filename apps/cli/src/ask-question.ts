import type { Agent } from '@december/agent'

/**
 * #706: questions wait in the same line as permission questions, so the menu of one never
 * replaces the menu of the other (a background subagent can ask for a permission while a
 * question is open). A question whose turn was stopped while it waited is not shown.
 *
 * Call it after the interceptors, which connect askQuestion to the terminal.
 */
export function askOneAtATime(agent: Agent): void {
    const { ui } = agent.operations
    if (!ui?.askQuestion) return
    const ask = ui.askQuestion
    ui.askQuestion = (questions, options) => {
        const signal = agent.activeAbortController?.signal
        return agent.askPermission(async () => (signal?.aborted ? '' : ask(questions, options)))
    }
}
