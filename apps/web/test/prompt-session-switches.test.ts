import { afterEach, describe, expect, it, spyOn } from 'bun:test'

const { saveSessionSwitches, usePromptConfig } = await import('../src/features/home/promptConfig')
const { sessionAPI } = await import('../src/features/sessions/api/session')

const fresh = () =>
    usePromptConfig.setState({ sessionSwitches: {}, sessionLoaded: {}, sessionEdits: {} })

describe('session switches of the + menu', () => {
    afterEach(fresh)

    // P1-A: a switch changed while the session loads is not lost, and does not reset the rest
    it('applies a change made before the load over the saved switches', () => {
        fresh()
        const config = usePromptConfig.getState()
        config.setPluginOff('release', true, 's1')
        config.setMcpOff('linear', false, 's1')
        config.loadSessionSwitches('s1', { pluginsOff: ['old'], mcpsOff: ['linear', 'sentry'] })
        const state = usePromptConfig.getState()
        expect(state.sessionSwitches.s1).toEqual({
            pluginsOff: ['old', 'release'],
            mcpsOff: ['sentry'],
        })
        expect(state.sessionLoaded.s1).toBe(true)
        expect(state.sessionEdits.s1).toBeUndefined()
    })

    it('reads the saved switches once: a later read keeps this tab', () => {
        fresh()
        const config = usePromptConfig.getState()
        config.loadSessionSwitches('s1', { pluginsOff: [], mcpsOff: [] })
        config.setMcpOff('linear', true, 's1')
        config.loadSessionSwitches('s1', { pluginsOff: [], mcpsOff: [] })
        expect(usePromptConfig.getState().sessionSwitches.s1?.mcpsOff).toEqual(['linear'])
        // a change after the load is no edit to merge: it is saved at once
        expect(usePromptConfig.getState().sessionEdits.s1).toBeUndefined()
    })

    // P2-a: saved at once, but only whole lists (after the load)
    it('saves the whole lists once the session is loaded', async () => {
        fresh()
        const save = spyOn(sessionAPI, 'saveSessionSwitches').mockResolvedValue({
            disabledPlugins: [],
            disabledMcps: ['linear'],
        })
        const config = usePromptConfig.getState()
        config.setMcpOff('linear', true, 's1')
        await saveSessionSwitches('s1')
        expect(save).not.toHaveBeenCalled()

        config.loadSessionSwitches('s1', { pluginsOff: ['old'], mcpsOff: [] })
        await saveSessionSwitches('s1')
        expect(save).toHaveBeenCalledWith('s1', {
            disabledPlugins: ['old'],
            disabledMcps: ['linear'],
        })
        save.mockRestore()
    })
})
