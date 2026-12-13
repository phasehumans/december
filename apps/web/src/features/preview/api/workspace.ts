import { apiRequest } from '@/shared/api/client'

/** one step of the agent's browser (GET /session/:id/browser-steps), newest last */
export interface BrowserStep {
    id: string
    action: string
    label: string
    url: string
    title: string
    at: number
    /** the tool call of the step, to match it to its chat row */
    toolCallId?: string | null
    /** where the agent's pointer was, in screen pixels */
    x?: number | null
    y?: number | null
    /** a picture was kept for the step */
    hasPicture?: boolean
}

/** the state of the session's computer as the terminal socket and the session say it */
export type MachineStatus = 'none' | 'starting' | 'paused' | 'ready'

const enc = encodeURIComponent

// the calls of the workspace tabs (Computer, Terminal). each one runs a
// command on the session's computer or reads what the worker saved; the server checks the
// owner and answers 409 when the session has no computer
export const workspaceAPI = {
    /** wakes a paused computer without a prompt */
    resume: (sessionId: string) =>
        apiRequest<{ sandboxStatus: 'STARTING' | 'RUNNING' }>(`/session/${enc(sessionId)}/resume`, {
            method: 'POST',
        }),

    /** `limit`: how many of the newest (the server's default 50, at most 300) */
    getBrowserSteps: async (sessionId: string, limit?: number): Promise<BrowserStep[]> => {
        const data = await apiRequest<{ steps: BrowserStep[] }>(
            `/session/${enc(sessionId)}/browser-steps${limit ? `?limit=${limit}` : ''}`
        )
        return Array.isArray(data?.steps) ? data.steps : []
    },

    getBrowserStepScreenshot: async (sessionId: string, stepId: string): Promise<string> => {
        const data = await apiRequest<{ screenshot: string }>(
            `/session/${enc(sessionId)}/browser-steps/${enc(stepId)}`
        )
        return data?.screenshot ?? ''
    },
}
