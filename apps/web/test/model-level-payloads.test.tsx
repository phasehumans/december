import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { waitFor } = await import('@testing-library/react')
const { generationAPI, getSharedSocket } = await import('../src/features/generation/api/generation')
const { useModelSelection } = await import('../src/features/home/model-selection')
const { sessionAPI } = await import('../src/features/sessions/api/session')

// what send_prompt and POST /session carry for the model and the reasoning level. the
// socket and the session API are mocked: nothing leaves the process

/** every send_prompt the socket sends from now on */
const capturePrompts = () => {
    const socket = getSharedSocket()
    Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
    const sent: any[] = []
    socket.emit = mock((event: string, data: any) => {
        if (event === 'send_prompt') sent.push(data)
    }) as any
    return sent
}

/** the body of the next POST /session */
const captureCreate = () => {
    const created: any[] = []
    spies.push(
        spyOn(sessionAPI, 'createSession').mockImplementation(async (data: any) => {
            created.push(data)
            return { id: 'session-new' } as any
        })
    )
    return created
}

const spies: Array<{ mockRestore: () => void }> = []

/** a message to a running session goes out at once, so its payload is easy to read */
const sendToRun = (data: Record<string, unknown> = {}) =>
    generationAPI.sendMessageToRun({
        sessionId: 'session-1',
        prompt: 'go on',
        clientMessageId: 'm1',
        ...data,
    })

beforeEach(() => {
    useModelSelection.getState().reset()
})

afterEach(() => {
    while (spies.length) spies.pop()!.mockRestore()
    useModelSelection.getState().reset()
})

describe('send_prompt on December credits', () => {
    test('a provider prefix is taken off the Claude model', () => {
        const sent = capturePrompts()
        sendToRun({ model: 'anthropic/claude-opus-5-5', billingSource: 'CREDITS' })
        expect(sent[0]).toEqual({
            sessionId: 'session-1',
            projectId: 'session-1',
            prompt: 'go on',
            model: 'claude-opus-5-5',
            billingSource: 'CREDITS',
            effort: 'medium',
            clientMessageId: 'm1',
        })
    })

    test('a model of another provider is not sent, and no provider either', () => {
        const sent = capturePrompts()
        sendToRun({ model: 'gpt-5.1', provider: 'openai', billingSource: 'CREDITS' })
        expect(sent[0].model).toBeUndefined()
        expect(sent[0].provider).toBeUndefined()
        expect(sent[0].billingSource).toBe('CREDITS')
    })

    test('with no model named it sends the Claude model picked in the prompt box and its level', () => {
        useModelSelection
            .getState()
            .select({ model: 'claude-haiku-5-5', provider: 'anthropic', source: 'CREDITS' })
        useModelSelection.getState().setLevel('max')
        const sent = capturePrompts()
        sendToRun({ billingSource: 'CREDITS' })
        expect(sent[0]).toMatchObject({
            model: 'claude-haiku-5-5',
            billingSource: 'CREDITS',
            effort: 'max',
        })
        expect('provider' in sent[0]).toBe(false)
    })

    test('the level of the run config wins over the level of the prompt box', () => {
        useModelSelection.getState().setLevel('low')
        const sent = capturePrompts()
        sendToRun({ billingSource: 'CREDITS', runConfig: { effort: 'xhigh' } })
        expect(sent[0].effort).toBe('xhigh')
    })

    test('auto takes the default Claude model', () => {
        const sent = capturePrompts()
        sendToRun({ model: 'auto', billingSource: 'CREDITS' })
        expect(sent[0].model).toBe('claude-sonnet-5-5')
    })
})

describe('send_prompt on your own key', () => {
    test('carries the model, the provider and the level', () => {
        const sent = capturePrompts()
        sendToRun({
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            runConfig: { effort: 'high' },
        })
        expect(sent[0]).toEqual({
            sessionId: 'session-1',
            projectId: 'session-1',
            prompt: 'go on',
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            effort: 'high',
            clientMessageId: 'm1',
        })
    })

    test('keeps a provider prefix on a key model as it is', () => {
        const sent = capturePrompts()
        sendToRun({
            model: 'openai/gpt-5.1',
            provider: 'openrouter',
            billingSource: 'OWN_KEY',
        })
        expect(sent[0]).toMatchObject({ model: 'openai/gpt-5.1', provider: 'openrouter' })
    })

    test('with no model named it sends the key model, provider and level of the prompt box', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        useModelSelection.getState().setLevel('low')
        const sent = capturePrompts()
        sendToRun()
        expect(sent[0]).toMatchObject({
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            effort: 'low',
        })
    })

    test('a model named with no source goes on the key when it is the model of the prompt box', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        const sent = capturePrompts()
        sendToRun({ model: 'gpt-5.1', provider: 'openai' })
        expect(sent[0]).toMatchObject({ billingSource: 'OWN_KEY', provider: 'openai' })
    })

    test('a model named with no source that is not the one of the prompt box runs on credits', () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        const sent = capturePrompts()
        sendToRun({ model: 'claude-opus-5-5', provider: 'anthropic' })
        expect(sent[0]).toMatchObject({ billingSource: 'CREDITS', model: 'claude-opus-5-5' })
        expect(sent[0].provider).toBeUndefined()
    })

    test('the automatic fix of a preview error uses the key, model and level of the prompt box', async () => {
        useModelSelection
            .getState()
            .select({ model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' })
        useModelSelection.getState().setLevel('high')
        const sent = capturePrompts()
        void generationAPI
            .applyProjectFix({
                sessionId: 'session-1',
                errorMessage: 'TypeError: x is undefined',
                onEvent: () => {},
            })
            .catch(() => {
                // Intentionally swallowed: the mocked socket never answers, only the payload counts
            })
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(sent[0]).toMatchObject({
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            effort: 'high',
        })
    })
})

describe('POST /session for a first prompt', () => {
    test('on credits it carries the bare Claude model and the level, with no source or provider', async () => {
        const created = captureCreate()
        const sent = capturePrompts()
        void generationAPI.generateProjectStream({
            prompt: 'build a cart',
            model: 'anthropic/claude-opus-5-5',
            provider: 'anthropic',
            billingSource: 'CREDITS',
            runConfig: { planFirst: true, effort: 'xhigh' },
            onEvent: () => {},
        })
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(created[0]).toEqual({
            prompt: 'build a cart',
            type: 'WEB',
            repoUrl: undefined,
            branch: undefined,
            gitRef: undefined,
            issueNumber: undefined,
            model: 'claude-opus-5-5',
            planFirst: true,
            effort: 'xhigh',
        })
        expect(sent[0]).toMatchObject({
            sessionId: 'session-new',
            model: 'claude-opus-5-5',
            billingSource: 'CREDITS',
            planFirst: true,
            effort: 'xhigh',
        })
        expect(sent[0].provider).toBeUndefined()
    })

    test('on credits with a model of another provider it sends no model', async () => {
        const created = captureCreate()
        const sent = capturePrompts()
        void generationAPI.generateProjectStream({
            prompt: 'build a cart',
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'CREDITS',
            onEvent: () => {},
        })
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(created[0].model).toBeUndefined()
        expect(created[0].provider).toBeUndefined()
        expect(created[0].billingSource).toBeUndefined()
        expect(created[0].effort).toBe('medium')
        expect(sent[0].model).toBeUndefined()
    })

    test('on your own key it carries the source, the provider, the model and the level', async () => {
        const created = captureCreate()
        const sent = capturePrompts()
        void generationAPI.generateProjectStream({
            prompt: 'build a cart',
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            runConfig: { planFirst: false, effort: 'low' },
            onEvent: () => {},
        })
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(created[0]).toEqual({
            prompt: 'build a cart',
            type: 'WEB',
            repoUrl: undefined,
            branch: undefined,
            gitRef: undefined,
            issueNumber: undefined,
            billingSource: 'OWN_KEY',
            provider: 'openai',
            model: 'gpt-5.1',
            planFirst: false,
            effort: 'low',
        })
        expect(sent[0]).toMatchObject({
            sessionId: 'session-new',
            model: 'gpt-5.1',
            provider: 'openai',
            billingSource: 'OWN_KEY',
            effort: 'low',
        })
    })

    test('with no run config level the session takes the level of the prompt box', async () => {
        useModelSelection.getState().setLevel('high')
        const created = captureCreate()
        const sent = capturePrompts()
        void generationAPI.generateProjectStream({
            prompt: 'build a cart',
            billingSource: 'CREDITS',
            onEvent: () => {},
        })
        await waitFor(() => expect(sent).toHaveLength(1))
        expect(created[0]).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'high' })
        expect(sent[0]).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'high' })
    })
})
