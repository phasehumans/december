import { apiRequest } from '@/shared/api/client'

// the call runs a command on the session's computer; the server checks the owner and answers
// 409 when it is paused or off
export const terminalAPI = {
    /** every TCP port something listens on now (GET /session/:id/tasks) */
    getListeningPorts: async (sessionId: string): Promise<number[]> => {
        const data = await apiRequest<{ listening?: number[]; tasks?: { ports?: number[] }[] }>(
            `/session/${encodeURIComponent(sessionId)}/tasks`
        )
        if (Array.isArray(data?.listening)) return data.listening
        // an older server: only the ports of the processes it lists
        return (data?.tasks ?? []).flatMap((task) => task.ports ?? [])
    },
}
