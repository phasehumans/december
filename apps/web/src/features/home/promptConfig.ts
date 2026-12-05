import { create } from 'zustand'

/**
 * Configuration for one session. Plan first is turned on with /plan (a chip in the box
 * shows it) and is sent with the prompt (#632). Fast and Deep are the model control in the
 * footer. There is no pull request switch: December opens a pull request when asked.
 *
 * Every new session starts from these base values: there is no saved default.
 */
interface PromptConfigValues {
    planFirst: boolean
}

export const BASE_PROMPT_CONFIG: PromptConfigValues = {
    planFirst: false,
}

/** the plugins and MCP servers turned off in the + menu */
export interface SessionSwitches {
    pluginsOff: string[]
    mcpsOff: string[]
}

interface PromptConfigState {
    values: PromptConfigValues
    /** a new session: the switches it starts with */
    pluginsOff: string[]
    mcpsOff: string[]
    /** an open session: its own switches, by session id, sent with each message */
    sessionSwitches: Record<string, SessionSwitches>
    setValue: <K extends keyof PromptConfigValues>(key: K, value: PromptConfigValues[K]) => void
    /** everything back to the base values, after the first prompt of a new session */
    reset: () => void
    /** with a session id, the switch of that session; without, the one of a new session */
    setPluginOff: (name: string, off: boolean, sessionId?: string) => void
    setMcpOff: (name: string, off: boolean, sessionId?: string) => void
    /** the switches saved on a session. a change made in this tab is kept */
    loadSessionSwitches: (sessionId: string, switches: SessionSwitches) => void
}

const NO_NAMES: string[] = []

const toggleName = (list: string[], name: string, off: boolean) =>
    off ? [...new Set([...list, name])] : list.filter((item) => item !== name)

export const usePromptConfig = create<PromptConfigState>((set) => ({
    values: BASE_PROMPT_CONFIG,
    pluginsOff: [],
    mcpsOff: [],
    sessionSwitches: {},
    setValue: (key, value) => set((s) => ({ values: { ...s.values, [key]: value } })),
    reset: () => set({ values: BASE_PROMPT_CONFIG, pluginsOff: [], mcpsOff: [] }),
    setPluginOff: (name, off, sessionId) =>
        set((s) => {
            if (!sessionId) return { pluginsOff: toggleName(s.pluginsOff, name, off) }
            const current = s.sessionSwitches[sessionId] ?? { pluginsOff: [], mcpsOff: [] }
            return {
                sessionSwitches: {
                    ...s.sessionSwitches,
                    [sessionId]: {
                        ...current,
                        pluginsOff: toggleName(current.pluginsOff, name, off),
                    },
                },
            }
        }),
    setMcpOff: (name, off, sessionId) =>
        set((s) => {
            if (!sessionId) return { mcpsOff: toggleName(s.mcpsOff, name, off) }
            const current = s.sessionSwitches[sessionId] ?? { pluginsOff: [], mcpsOff: [] }
            return {
                sessionSwitches: {
                    ...s.sessionSwitches,
                    [sessionId]: { ...current, mcpsOff: toggleName(current.mcpsOff, name, off) },
                },
            }
        }),
    loadSessionSwitches: (sessionId, switches) =>
        set((s) =>
            s.sessionSwitches[sessionId]
                ? s
                : { sessionSwitches: { ...s.sessionSwitches, [sessionId]: switches } }
        ),
}))

/** the plugins turned off for an open session, or for a new one */
export const selectPluginsOff =
    (sessionId?: string) =>
    (s: PromptConfigState): string[] =>
        sessionId ? (s.sessionSwitches[sessionId]?.pluginsOff ?? NO_NAMES) : s.pluginsOff

/** the MCP servers turned off for an open session, or for a new one */
export const selectMcpsOff =
    (sessionId?: string) =>
    (s: PromptConfigState): string[] =>
        sessionId ? (s.sessionSwitches[sessionId]?.mcpsOff ?? NO_NAMES) : s.mcpsOff
