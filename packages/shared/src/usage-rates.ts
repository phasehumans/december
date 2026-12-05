import { DEFAULT_WALLET_MODEL } from './reasoning'

export interface ModelRate {
    name: string
    inputRate: number // USD per 1M tokens
    outputRate: number // USD per 1M tokens
    /** USD per 1M tokens read from the prompt cache, when it is not 0.1x the input rate */
    cacheReadRate?: number
    /** the rates of a call whose prompt (input and cache tokens) is over aboveTokens */
    longPrompt?: { aboveTokens: number; inputRate: number; outputRate: number }
}

export const OFFICIAL_MODEL_RATES: Record<string, ModelRate> = {
    // Google Gemini
    'gemini-3.8-flash': { name: 'gemini-3.8-flash', inputRate: 0.1, outputRate: 0.4 },
    'gemini-3.7-flash': { name: 'gemini-3.7-flash', inputRate: 0.1, outputRate: 0.4 },
    'gemini-3.6-flash': { name: 'gemini-3.6-flash', inputRate: 0.1, outputRate: 0.4 },
    'gemini-3.5-flash': { name: 'gemini-3.5-flash', inputRate: 0.1, outputRate: 0.4 },
    'gemini-3.5-flash-lite': { name: 'gemini-3.5-flash-lite', inputRate: 0.05, outputRate: 0.2 },
    'gemini-2.5-flash': { name: 'gemini-2.5-flash', inputRate: 0.075, outputRate: 0.3 },
    'gemini-2.5-pro': { name: 'gemini-2.5-pro', inputRate: 1.25, outputRate: 5.0 },
    'gemini-3-pro-preview': { name: 'gemini-3-pro-preview', inputRate: 1.25, outputRate: 5.0 },
    'gemini-3.1-pro': { name: 'gemini-3.1-pro', inputRate: 1.25, outputRate: 5.0 },

    // Anthropic Claude
    'claude-3-7-sonnet': { name: 'claude-3-7-sonnet', inputRate: 3.0, outputRate: 15.0 },
    'claude-3-7-sonnet-latest': {
        name: 'claude-3-7-sonnet-latest',
        inputRate: 3.0,
        outputRate: 15.0,
    },
    'claude-3-5-sonnet': { name: 'claude-3-5-sonnet', inputRate: 3.0, outputRate: 15.0 },
    'claude-3-5-sonnet-latest': {
        name: 'claude-3-5-sonnet-latest',
        inputRate: 3.0,
        outputRate: 15.0,
    },
    'claude-3-5-haiku': { name: 'claude-3-5-haiku', inputRate: 0.8, outputRate: 4.0 },
    'claude-3-5-haiku-latest': {
        name: 'claude-3-5-haiku-latest',
        inputRate: 0.8,
        outputRate: 4.0,
    },
    'claude-3-opus': { name: 'claude-3-opus', inputRate: 15.0, outputRate: 75.0 },
    'claude-3-opus-latest': { name: 'claude-3-opus-latest', inputRate: 15.0, outputRate: 75.0 },
    // current Claude models (first-party API prices, USD per 1M tokens)
    'claude-fable-5-2': {
        name: 'claude-fable-5-2',
        inputRate: 8.0,
        outputRate: 40.0,
        cacheReadRate: 0.2,
    },
    'claude-fable-5-1': {
        name: 'claude-fable-5-1',
        inputRate: 10.0,
        outputRate: 50.0,
        cacheReadRate: 0.25,
    },
    'claude-fable-5': { name: 'claude-fable-5', inputRate: 10.0, outputRate: 50.0 },
    'claude-opus-5-5': {
        name: 'claude-opus-5-5',
        inputRate: 4.0,
        outputRate: 20.0,
        cacheReadRate: 0.2,
    },
    'claude-opus-5': { name: 'claude-opus-5', inputRate: 5.0, outputRate: 25.0 },
    'claude-opus-4-8': { name: 'claude-opus-4-8', inputRate: 5.0, outputRate: 25.0 },
    'claude-opus-4-7': { name: 'claude-opus-4-7', inputRate: 5.0, outputRate: 25.0 },
    'claude-opus-4-6': { name: 'claude-opus-4-6', inputRate: 5.0, outputRate: 25.0 },
    'claude-sonnet-5-5': {
        name: 'claude-sonnet-5-5',
        inputRate: 2.0,
        outputRate: 10.0,
        cacheReadRate: 0.1,
    },
    'claude-sonnet-5': { name: 'claude-sonnet-5', inputRate: 2.0, outputRate: 10.0 },
    'claude-sonnet-4-6': { name: 'claude-sonnet-4-6', inputRate: 3.0, outputRate: 15.0 },
    'claude-haiku-5-5': {
        name: 'claude-haiku-5-5',
        inputRate: 0.1,
        outputRate: 0.5,
        longPrompt: { aboveTokens: 100_000, inputRate: 0.5, outputRate: 2.5 },
    },
    'claude-haiku-4-5': { name: 'claude-haiku-4-5', inputRate: 1.0, outputRate: 5.0 },

    // OpenAI
    'gpt-4o': { name: 'gpt-4o', inputRate: 2.5, outputRate: 10.0 },
    'gpt-4o-mini': { name: 'gpt-4o-mini', inputRate: 0.15, outputRate: 0.6 },
    'gpt-4.5-preview': { name: 'gpt-4.5-preview', inputRate: 75.0, outputRate: 150.0 },
    'o3-mini': { name: 'o3-mini', inputRate: 1.1, outputRate: 4.4 },
    o1: { name: 'o1', inputRate: 15.0, outputRate: 60.0 },
    'o1-mini': { name: 'o1-mini', inputRate: 1.1, outputRate: 4.4 },

    // DeepSeek
    'deepseek-chat': { name: 'deepseek-chat', inputRate: 0.14, outputRate: 0.28 },
    'deepseek-v3': { name: 'deepseek-v3', inputRate: 0.14, outputRate: 0.28 },
    'deepseek-reasoner': { name: 'deepseek-reasoner', inputRate: 0.55, outputRate: 2.19 },
    'deepseek-r1': { name: 'deepseek-r1', inputRate: 0.55, outputRate: 2.19 },

    // Meta (Muse Spark)
    'muse-spark-1.3': { name: 'muse-spark-1.3', inputRate: 1.25, outputRate: 4.25 },
    'muse-spark-1.3-contributor': {
        name: 'muse-spark-1.3-contributor',
        inputRate: 0.1,
        outputRate: 0.2,
    },
    'muse-spark-1.2': { name: 'muse-spark-1.2', inputRate: 1.25, outputRate: 4.25 },
    'muse-spark-1.2-contributor': {
        name: 'muse-spark-1.2-contributor',
        inputRate: 0.1,
        outputRate: 0.2,
    },
    'muse-spark-1.1': { name: 'muse-spark-1.1', inputRate: 1.25, outputRate: 4.25 },

    // MiniMax
    'minimax-m3': { name: 'minimax-m3', inputRate: 0.3, outputRate: 1.2 },
    'minimax-m2.7': { name: 'minimax-m2.7', inputRate: 0.3, outputRate: 1.2 },
    'minimax-m2.7-highspeed': { name: 'minimax-m2.7-highspeed', inputRate: 0.6, outputRate: 2.4 },
    'minimax-m2.5': { name: 'minimax-m2.5', inputRate: 0.3, outputRate: 1.2 },
    'minimax-m2.5-highspeed': { name: 'minimax-m2.5-highspeed', inputRate: 0.6, outputRate: 2.4 },
    'minimax-m2.1': { name: 'minimax-m2.1', inputRate: 0.3, outputRate: 1.2 },
    'minimax-m2.1-highspeed': { name: 'minimax-m2.1-highspeed', inputRate: 0.6, outputRate: 2.4 },
    'minimax-m2': { name: 'minimax-m2', inputRate: 0.3, outputRate: 1.2 },
    'minimax-text-01': { name: 'minimax-text-01', inputRate: 0.15, outputRate: 1.2 },
    'minimax-vl-01': { name: 'minimax-vl-01', inputRate: 0.15, outputRate: 1.2 },

    // Moonshot AI / Kimi
    'kimi-k3': { name: 'kimi-k3', inputRate: 3.0, outputRate: 15.0 },
    'moonshotai/kimi-k3': { name: 'moonshotai/kimi-k3', inputRate: 3.0, outputRate: 15.0 },
    'kimi-k2.7-code': { name: 'kimi-k2.7-code', inputRate: 0.95, outputRate: 4.0 },
    'kimi-k2.7-code-highspeed': {
        name: 'kimi-k2.7-code-highspeed',
        inputRate: 1.9,
        outputRate: 8.0,
    },
    'kimi-k2.6': { name: 'kimi-k2.6', inputRate: 0.95, outputRate: 4.0 },
    'kimi-k2.5': { name: 'kimi-k2.5', inputRate: 0.95, outputRate: 4.0 },

    // Mistral AI
    'mistral-large-latest': { name: 'mistral-large-latest', inputRate: 0.5, outputRate: 1.5 },
    'mistral-large-2512': { name: 'mistral-large-2512', inputRate: 0.5, outputRate: 1.5 },
    'mistral-medium-latest': { name: 'mistral-medium-latest', inputRate: 1.5, outputRate: 7.5 },
    'mistral-medium-2604': { name: 'mistral-medium-2604', inputRate: 1.5, outputRate: 7.5 },
    'mistral-small-latest': { name: 'mistral-small-latest', inputRate: 0.15, outputRate: 0.6 },
    'mistral-small-2603': { name: 'mistral-small-2603', inputRate: 0.15, outputRate: 0.6 },
    'codestral-latest': { name: 'codestral-latest', inputRate: 0.3, outputRate: 0.9 },
    'codestral-2501': { name: 'codestral-2501', inputRate: 0.3, outputRate: 0.9 },
    'devstral-2512': { name: 'devstral-2512', inputRate: 0.4, outputRate: 2.0 },
    'devstral-latest': { name: 'devstral-latest', inputRate: 0.4, outputRate: 2.0 },
    'magistral-medium-latest': {
        name: 'magistral-medium-latest',
        inputRate: 2.0,
        outputRate: 5.0,
    },
    'magistral-small': { name: 'magistral-small', inputRate: 0.5, outputRate: 1.5 },
    'ministral-8b-latest': { name: 'ministral-8b-latest', inputRate: 0.1, outputRate: 0.1 },
    'ministral-3b-latest': { name: 'ministral-3b-latest', inputRate: 0.04, outputRate: 0.04 },
    'mistral-nemo': { name: 'mistral-nemo', inputRate: 0.15, outputRate: 0.15 },

    // Sarvam AI
    'sarvam-105b': { name: 'sarvam-105b', inputRate: 0.75, outputRate: 3.0 },
    'sarvam-30b': { name: 'sarvam-30b', inputRate: 0.25, outputRate: 1.0 },

    // StepFun
    'step-3.7-flash': { name: 'step-3.7-flash', inputRate: 0.1, outputRate: 0.4 },
    'step-3.5-flash': { name: 'step-3.5-flash', inputRate: 0.1, outputRate: 0.4 },
    'step-1-32k': { name: 'step-1-32k', inputRate: 0.2, outputRate: 0.8 },

    // Upstage Solar
    'solar-pro4': { name: 'solar-pro4', inputRate: 0.25, outputRate: 0.25 },
    'solar-pro3': { name: 'solar-pro3', inputRate: 0.25, outputRate: 0.25 },
    'solar-pro2': { name: 'solar-pro2', inputRate: 0.25, outputRate: 0.25 },
    'solar-mini': { name: 'solar-mini', inputRate: 0.15, outputRate: 0.15 },

    // Thinking Machines (Tinker)
    'thinkingmachines/inkling': {
        name: 'thinkingmachines/Inkling',
        inputRate: 2.0,
        outputRate: 6.0,
    },
    'thinkingmachines/inkling:peft:262144': {
        name: 'thinkingmachines/Inkling:peft:262144',
        inputRate: 2.5,
        outputRate: 7.5,
    },
    inkling: { name: 'thinkingmachines/Inkling', inputRate: 2.0, outputRate: 6.0 },

    // xAI (Grok)
    'grok-4.6': { name: 'grok-4.6', inputRate: 2.0, outputRate: 6.0 },
    'grok-4.5': { name: 'grok-4.5', inputRate: 2.0, outputRate: 6.0 },
    'grok-4.3': { name: 'grok-4.3', inputRate: 1.25, outputRate: 2.5 },
    'grok-4.20': { name: 'grok-4.20', inputRate: 1.25, outputRate: 2.5 },
    'grok-4.20-0309-reasoning': {
        name: 'grok-4.20-0309-reasoning',
        inputRate: 1.25,
        outputRate: 2.5,
    },
    'grok-4.20-0309-non-reasoning': {
        name: 'grok-4.20-0309-non-reasoning',
        inputRate: 1.25,
        outputRate: 2.5,
    },
    'grok-4.1-fast': { name: 'grok-4.1-fast', inputRate: 0.2, outputRate: 0.5 },
    'grok-4.1-fast-reasoning': { name: 'grok-4.1-fast-reasoning', inputRate: 0.2, outputRate: 0.5 },
    'grok-build-0.1': { name: 'grok-build-0.1', inputRate: 1.0, outputRate: 2.0 },

    // Zhipu AI (GLM)
    'glm-5.3-flash': { name: 'glm-5.3-flash', inputRate: 0.075, outputRate: 0.25 },
    'glm-5.3': { name: 'glm-5.3', inputRate: 1.4, outputRate: 4.4 },
    'glm-5.2': { name: 'glm-5.2', inputRate: 1.4, outputRate: 4.4 },
    'zai-org/glm-5.2': { name: 'zai-org/glm-5.2', inputRate: 1.4, outputRate: 4.4 },
    'glm-5.1': { name: 'glm-5.1', inputRate: 1.4, outputRate: 4.4 },
    'glm-5': { name: 'glm-5', inputRate: 1.0, outputRate: 3.2 },
    'glm-5-turbo': { name: 'glm-5-turbo', inputRate: 5.0, outputRate: 22.0 },
    'glm-5v-turbo': { name: 'glm-5v-turbo', inputRate: 5.0, outputRate: 22.0 },
    'glm-4.7': { name: 'glm-4.7', inputRate: 0.6, outputRate: 2.2 },
    'glm-4.7-flash': { name: 'glm-4.7-flash', inputRate: 0.0, outputRate: 0.0 },
    'glm-4.7-flashx': { name: 'glm-4.7-flashx', inputRate: 0.07, outputRate: 0.4 },
    'glm-4.6': { name: 'glm-4.6', inputRate: 0.6, outputRate: 2.2 },
    'glm-4.6v': { name: 'glm-4.6v', inputRate: 0.3, outputRate: 0.9 },
    'glm-4.5': { name: 'glm-4.5', inputRate: 0.6, outputRate: 2.2 },
    'glm-4.5-air': { name: 'glm-4.5-air', inputRate: 0.2, outputRate: 1.1 },
    'glm-4.5-flash': { name: 'glm-4.5-flash', inputRate: 0.0, outputRate: 0.0 },
    'glm-4.5v': { name: 'glm-4.5v', inputRate: 0.6, outputRate: 1.8 },
    'glm-4-plus': { name: 'glm-4-plus', inputRate: 1.4, outputRate: 4.4 },
    'glm-4-flash': { name: 'glm-4-flash', inputRate: 0.0, outputRate: 0.0 },

    // Xiaomi (MiMo)
    'mimo-v2.5': { name: 'mimo-v2.5', inputRate: 0.14, outputRate: 0.28 },
    'mimo-v2.5-pro': { name: 'mimo-v2.5-pro', inputRate: 0.435, outputRate: 0.87 },
    'mimo-v2.5-pro-ultraspeed': {
        name: 'mimo-v2.5-pro-ultraspeed',
        inputRate: 1.305,
        outputRate: 2.61,
    },
    'mimo-v2-flash': { name: 'mimo-v2-flash', inputRate: 0.14, outputRate: 0.28 },
    'mimo-v2-omni': { name: 'mimo-v2-omni', inputRate: 0.14, outputRate: 0.28 },
    'mimo-v2-pro': { name: 'mimo-v2-pro', inputRate: 0.435, outputRate: 0.87 },
    'xiaomi/mimo-v2.5': { name: 'xiaomi/mimo-v2.5', inputRate: 0.14, outputRate: 0.28 },
    'xiaomi/mimo-v2.5-pro': { name: 'xiaomi/mimo-v2.5-pro', inputRate: 0.435, outputRate: 0.87 },
    'xiaomi/mimo-v2.5-pro-ultraspeed': {
        name: 'xiaomi/mimo-v2.5-pro-ultraspeed',
        inputRate: 1.305,
        outputRate: 2.61,
    },
    'xiaomi/mimo-v2-flash': { name: 'xiaomi/mimo-v2-flash', inputRate: 0.14, outputRate: 0.28 },
    'xiaomi/mimo-v2-omni': { name: 'xiaomi/mimo-v2-omni', inputRate: 0.14, outputRate: 0.28 },
    'xiaomi/mimo-v2-pro': { name: 'xiaomi/mimo-v2-pro', inputRate: 0.435, outputRate: 0.87 },

    // Abliteration AI
    'abliterated-model': { name: 'abliterated-model', inputRate: 3.0, outputRate: 3.0 },
    'abliterated-model-large': { name: 'abliterated-model-large', inputRate: 5.0, outputRate: 5.0 },
    'abliterated-model-large-v2': {
        name: 'abliterated-model-large-v2',
        inputRate: 5.0,
        outputRate: 5.0,
    },
    'abliteration/abliterated-model': {
        name: 'abliteration/abliterated-model',
        inputRate: 3.0,
        outputRate: 3.0,
    },
    'abliteration/abliterated-model-large': {
        name: 'abliteration/abliterated-model-large',
        inputRate: 5.0,
        outputRate: 5.0,
    },
    'abliteration/abliterated-model-large-v2': {
        name: 'abliteration/abliterated-model-large-v2',
        inputRate: 5.0,
        outputRate: 5.0,
    },

    // Agnes AI
    'agnes-3.0-flash': { name: 'agnes-3.0-flash', inputRate: 0.05, outputRate: 0.15 },
    'agnes-2.5-pro': { name: 'agnes-2.5-pro', inputRate: 0.45, outputRate: 0.9 },
    'agnes-2.5-flash': { name: 'agnes-2.5-flash', inputRate: 0.05, outputRate: 0.15 },
    'agnes-2.5-pro-beta': { name: 'agnes-2.5-pro-beta', inputRate: 0.1, outputRate: 0.3 },
    'agnes/agnes-3.0-flash': { name: 'agnes/agnes-3.0-flash', inputRate: 0.05, outputRate: 0.15 },
    'agnes/agnes-2.5-pro': { name: 'agnes/agnes-2.5-pro', inputRate: 0.45, outputRate: 0.9 },
    'agnes/agnes-2.5-flash': { name: 'agnes/agnes-2.5-flash', inputRate: 0.05, outputRate: 0.15 },
    'agnes/agnes-2.5-pro-beta': {
        name: 'agnes/agnes-2.5-pro-beta',
        inputRate: 0.1,
        outputRate: 0.3,
    },

    // AI Router
    'gpt-5.6-luna': { name: 'gpt-5.6-luna', inputRate: 1.0, outputRate: 6.0 },
    'gpt-5.6-terra': { name: 'gpt-5.6-terra', inputRate: 2.5, outputRate: 15.0 },
    'gpt-5.6-sol': { name: 'gpt-5.6-sol', inputRate: 5.0, outputRate: 30.0 },
    'gpt-5.4': { name: 'gpt-5.4', inputRate: 2.5, outputRate: 15.0 },
    'gpt-5.5': { name: 'gpt-5.5', inputRate: 5.0, outputRate: 30.0 },

    // AI&
    'deepseek-ai/deepseek-v4-flash': {
        name: 'deepseek-ai/deepseek-v4-flash',
        inputRate: 0.15,
        outputRate: 0.25,
    },
    'deepseek-ai/deepseek-v4-pro': {
        name: 'deepseek-ai/deepseek-v4-pro',
        inputRate: 1.0,
        outputRate: 2.5,
    },
    'zai-org/glm-5.3': { name: 'zai-org/glm-5.3', inputRate: 1.0, outputRate: 4.0 },
    'moonshotai/kimi-k2.7-code': {
        name: 'moonshotai/kimi-k2.7-code',
        inputRate: 0.75,
        outputRate: 3.5,
    },
    'google/gemma-4-31b-it': { name: 'google/gemma-4-31b-it', inputRate: 0.2, outputRate: 0.5 },
    'openai/gpt-oss-120b': { name: 'openai/gpt-oss-120b', inputRate: 0.15, outputRate: 0.6 },
    'motif-technologies/motif-3': {
        name: 'motif-technologies/motif-3',
        inputRate: 0.5,
        outputRate: 2.0,
    },
    'qwen/qwen3.8-27b': { name: 'qwen/qwen3.8-27b', inputRate: 0.4, outputRate: 3.0 },
    'aiand/deepseek-ai/deepseek-v4-flash': {
        name: 'aiand/deepseek-ai/deepseek-v4-flash',
        inputRate: 0.15,
        outputRate: 0.25,
    },
    'aiand/deepseek-ai/deepseek-v4-pro': {
        name: 'aiand/deepseek-ai/deepseek-v4-pro',
        inputRate: 1.0,
        outputRate: 2.5,
    },
    'aiand/zai-org/glm-5.3': { name: 'aiand/zai-org/glm-5.3', inputRate: 1.0, outputRate: 4.0 },
    'aiand/zai-org/glm-5.2': { name: 'aiand/zai-org/glm-5.2', inputRate: 1.0, outputRate: 4.0 },
    'aiand/moonshotai/kimi-k2.7-code': {
        name: 'aiand/moonshotai/kimi-k2.7-code',
        inputRate: 0.75,
        outputRate: 3.5,
    },
    'aiand/moonshotai/kimi-k3': {
        name: 'aiand/moonshotai/kimi-k3',
        inputRate: 3.0,
        outputRate: 12.5,
    },
    'aiand/google/gemma-4-31b-it': {
        name: 'aiand/google/gemma-4-31b-it',
        inputRate: 0.2,
        outputRate: 0.5,
    },
    'aiand/openai/gpt-oss-120b': {
        name: 'aiand/openai/gpt-oss-120b',
        inputRate: 0.15,
        outputRate: 0.6,
    },
    'aiand/motif-technologies/motif-3': {
        name: 'aiand/motif-technologies/motif-3',
        inputRate: 0.5,
        outputRate: 2.0,
    },
    'aiand/qwen/qwen3.8-27b': { name: 'aiand/qwen/qwen3.8-27b', inputRate: 0.4, outputRate: 3.0 },

    // AKI.IO
    'deepseek-v4-flash-0731-284b': {
        name: 'deepseek-v4-flash-0731-284b',
        inputRate: 0.2,
        outputRate: 0.5,
    },
    'glm5.3-754b': { name: 'glm5.3-754b', inputRate: 1.0, outputRate: 3.5 },
    'gemma4-26b': { name: 'gemma4-26b', inputRate: 0.1, outputRate: 0.5 },
    'gpt-oss-120b': { name: 'gpt-oss-120b', inputRate: 0.15, outputRate: 0.55 },
    'mistral4-119b': { name: 'mistral4-119b', inputRate: 0.2, outputRate: 0.6 },
    'qwen3.8-27b': { name: 'qwen3.8-27b', inputRate: 0.3, outputRate: 2.2 },
    'qwen3.6-35b': { name: 'qwen3.6-35b', inputRate: 0.15, outputRate: 0.5 },
    'aki/deepseek-v4-flash-0731-284b': {
        name: 'aki/deepseek-v4-flash-0731-284b',
        inputRate: 0.2,
        outputRate: 0.5,
    },
    'aki/glm5.3-754b': { name: 'aki/glm5.3-754b', inputRate: 1.0, outputRate: 3.5 },
    'aki/gemma4-26b': { name: 'aki/gemma4-26b', inputRate: 0.1, outputRate: 0.5 },
    'aki/gpt-oss-120b': { name: 'aki/gpt-oss-120b', inputRate: 0.15, outputRate: 0.55 },
    'aki/mistral4-119b': { name: 'aki/mistral4-119b', inputRate: 0.2, outputRate: 0.6 },
    'aki/qwen3.8-27b': { name: 'aki/qwen3.8-27b', inputRate: 0.3, outputRate: 2.2 },
    'aki/qwen3.6-35b': { name: 'aki/qwen3.6-35b', inputRate: 0.15, outputRate: 0.5 },

    // Ambient
    'ambient/large': { name: 'ambient/large', inputRate: 0.6, outputRate: 2.0 },
    'z-ai/glm-5.2': { name: 'z-ai/glm-5.2', inputRate: 0.6, outputRate: 2.0 },
    'ambient/ambient/large': { name: 'ambient/ambient/large', inputRate: 0.6, outputRate: 2.0 },
    'ambient/z-ai/glm-5.2': { name: 'ambient/z-ai/glm-5.2', inputRate: 0.6, outputRate: 2.0 },
    'ambient/qwen/qwen3.6-27b': {
        name: 'ambient/qwen/qwen3.6-27b',
        inputRate: 0.32,
        outputRate: 3.2,
    },
    'ambient/qwen/qwen3.8-27b': {
        name: 'ambient/qwen/qwen3.8-27b',
        inputRate: 0.32,
        outputRate: 3.2,
    },
    'zai-org/GLM-5.2-FP8': { name: 'zai-org/GLM-5.2-FP8', inputRate: 0.6, outputRate: 2.0 },
    'ambient/zai-org/GLM-5.2-FP8': {
        name: 'ambient/zai-org/GLM-5.2-FP8',
        inputRate: 0.6,
        outputRate: 2.0,
    },

    // Auriko
    'auriko/claude-sonnet-4-6': {
        name: 'auriko/claude-sonnet-4-6',
        inputRate: 3.0,
        outputRate: 15.0,
    },
    'auriko/claude-opus-4-6': { name: 'auriko/claude-opus-4-6', inputRate: 5.0, outputRate: 25.0 },
    'auriko/claude-opus-4-7': { name: 'auriko/claude-opus-4-7', inputRate: 5.0, outputRate: 25.0 },
    'auriko/deepseek-v4-flash': {
        name: 'auriko/deepseek-v4-flash',
        inputRate: 0.14,
        outputRate: 0.28,
    },
    'auriko/deepseek-v4-pro': { name: 'auriko/deepseek-v4-pro', inputRate: 0.43, outputRate: 0.87 },
    'auriko/gemini-2.5-flash': { name: 'auriko/gemini-2.5-flash', inputRate: 0.3, outputRate: 2.5 },
    'auriko/gemini-2.5-pro': { name: 'auriko/gemini-2.5-pro', inputRate: 1.25, outputRate: 10.0 },
    'auriko/gemini-3.1-pro-preview': {
        name: 'auriko/gemini-3.1-pro-preview',
        inputRate: 2.0,
        outputRate: 12.0,
    },
    'auriko/glm-5.1': { name: 'auriko/glm-5.1', inputRate: 1.4, outputRate: 4.4 },
    'auriko/grok-4.3': { name: 'auriko/grok-4.3', inputRate: 1.25, outputRate: 2.5 },
    'auriko/kimi-k2.5': { name: 'auriko/kimi-k2.5', inputRate: 0.5, outputRate: 2.8 },
    'auriko/kimi-k2.6': { name: 'auriko/kimi-k2.6', inputRate: 0.95, outputRate: 4.0 },
    'auriko/minimax-m2-7': { name: 'auriko/minimax-m2-7', inputRate: 0.3, outputRate: 1.2 },
    'auriko/minimax-m2-7-highspeed': {
        name: 'auriko/minimax-m2-7-highspeed',
        inputRate: 0.6,
        outputRate: 2.4,
    },
    'auriko/qwen-3.6-plus': { name: 'auriko/qwen-3.6-plus', inputRate: 0.5, outputRate: 3.0 },

    // Baseten
    'baseten/deepseek-ai/deepseek-v4.1-flash': {
        name: 'baseten/deepseek-ai/deepseek-v4.1-flash',
        inputRate: 0.3,
        outputRate: 1.2,
    },
    'baseten/deepseek-ai/deepseek-v4-flash-0731': {
        name: 'baseten/deepseek-ai/deepseek-v4-flash-0731',
        inputRate: 0.13,
        outputRate: 0.26,
    },
    'baseten/deepseek-ai/deepseek-v4-pro': {
        name: 'baseten/deepseek-ai/deepseek-v4-pro',
        inputRate: 1.74,
        outputRate: 3.48,
    },
    'baseten/deepseek-ai/deepseek-v4-pro-0813': {
        name: 'baseten/deepseek-ai/deepseek-v4-pro-0813',
        inputRate: 1.32,
        outputRate: 3.96,
    },
    'baseten/deepseek-ai/deepseek-v3.1': {
        name: 'baseten/deepseek-ai/deepseek-v3.1',
        inputRate: 0.5,
        outputRate: 1.5,
    },
    'baseten/zai-org/glm-5.3': { name: 'baseten/zai-org/glm-5.3', inputRate: 1.4, outputRate: 4.4 },
    'baseten/zai-org/glm-5.3-fast': {
        name: 'baseten/zai-org/glm-5.3-fast',
        inputRate: 2.1,
        outputRate: 6.6,
    },
    'baseten/zai-org/glm-5.3-flash': {
        name: 'baseten/zai-org/glm-5.3-flash',
        inputRate: 0.15,
        outputRate: 0.5,
    },
    'baseten/zai-org/glm-5.2': { name: 'baseten/zai-org/glm-5.2', inputRate: 1.4, outputRate: 4.4 },
    'baseten/zai-org/glm-5.2-fast': {
        name: 'baseten/zai-org/glm-5.2-fast',
        inputRate: 2.1,
        outputRate: 6.6,
    },
    'baseten/zai-org/glm-5.1': { name: 'baseten/zai-org/glm-5.1', inputRate: 1.3, outputRate: 4.3 },
    'baseten/zai-org/glm-5': { name: 'baseten/zai-org/glm-5', inputRate: 0.95, outputRate: 3.15 },
    'baseten/zai-org/glm-4.7': { name: 'baseten/zai-org/glm-4.7', inputRate: 0.6, outputRate: 2.2 },
    'baseten/moonshotai/kimi-k2.7-code': {
        name: 'baseten/moonshotai/kimi-k2.7-code',
        inputRate: 0.95,
        outputRate: 4.0,
    },
    'baseten/moonshotai/kimi-k3': {
        name: 'baseten/moonshotai/kimi-k3',
        inputRate: 3.0,
        outputRate: 15.0,
    },
    'baseten/moonshotai/kimi-k2.6': {
        name: 'baseten/moonshotai/kimi-k2.6',
        inputRate: 0.95,
        outputRate: 4.0,
    },
    'baseten/moonshotai/kimi-k2.5': {
        name: 'baseten/moonshotai/kimi-k2.5',
        inputRate: 0.6,
        outputRate: 3.0,
    },
    'baseten/thinkingmachines/inkling': {
        name: 'baseten/thinkingmachines/inkling',
        inputRate: 1.0,
        outputRate: 4.05,
    },
    'baseten/thinkingmachines/inkling-small': {
        name: 'baseten/thinkingmachines/inkling-small',
        inputRate: 0.5,
        outputRate: 1.2,
    },
    'baseten/nvidia/nemotron-120b-a12b': {
        name: 'baseten/nvidia/nemotron-120b-a12b',
        inputRate: 0.3,
        outputRate: 0.75,
    },
    'baseten/nvidia/nvidia-nemotron-3-ultra-550b-a55b': {
        name: 'baseten/nvidia/nvidia-nemotron-3-ultra-550b-a55b',
        inputRate: 0.6,
        outputRate: 2.4,
    },
    'baseten/openai/gpt-oss-120b': {
        name: 'baseten/openai/gpt-oss-120b',
        inputRate: 0.1,
        outputRate: 0.5,
    },
}

export function resolveModelRate(
    modelName: string,
    customCache?: Map<string, ModelRate>
): ModelRate {
    const normalized = (modelName || '').trim().toLowerCase()
    const stripped = normalized.includes('/') ? normalized.split('/').pop()! : normalized

    if (customCache) {
        if (customCache.has(normalized)) return customCache.get(normalized)!
        if (customCache.has(stripped)) return customCache.get(stripped)!
    }

    if (OFFICIAL_MODEL_RATES[normalized]) return OFFICIAL_MODEL_RATES[normalized]
    if (OFFICIAL_MODEL_RATES[stripped]) return OFFICIAL_MODEL_RATES[stripped]

    const fallbackInput = parseFloat(process.env.FALLBACK_MODEL_INPUT_RATE ?? '2.00')
    const fallbackOutput = parseFloat(process.env.FALLBACK_MODEL_OUTPUT_RATE ?? '8.00')

    return {
        name: modelName,
        inputRate: isNaN(fallbackInput) ? 2.0 : fallbackInput,
        outputRate: isNaN(fallbackOutput) ? 8.0 : fallbackOutput,
    }
}

export function calculateGenerationCost(data: {
    modelName: string
    /** input tokens that were neither written to nor read from the prompt cache */
    inputTokens: number
    outputTokens: number
    /** tokens written to the prompt cache (anthropic): 1.25x the input price */
    cacheWriteTokens?: number
    /** tokens read from the prompt cache (anthropic): the model cache price, else 0.1x input */
    cacheReadTokens?: number
    customCache?: Map<string, ModelRate>
}): number {
    const { modelName, customCache, ...tokens } = data
    return costOfTokens(resolveModelRate(pricedModelName(modelName), customCache), tokens)
}

/** the model a usage row is priced at: auto is the default model of December credits */
export const pricedModelName = (modelName: string) =>
    modelName === 'auto' || modelName === 'december-auto' ? DEFAULT_WALLET_MODEL : modelName

/**
 * The cost of one model call in cents, at the price of its model. Cache writes cost 1.25x
 * the input price and cache reads the model's cache price (0.1x input when it has none).
 * A prompt over the model's long prompt size is priced at the long prompt rates.
 */
export function costOfTokens(
    rate: ModelRate,
    tokens: {
        /** input tokens that were neither written to nor read from the prompt cache */
        inputTokens: number
        outputTokens: number
        cacheWriteTokens?: number
        cacheReadTokens?: number
    }
): number {
    const { inputTokens, outputTokens, cacheWriteTokens = 0, cacheReadTokens = 0 } = tokens
    const promptTokens = inputTokens + cacheWriteTokens + cacheReadTokens
    if (promptTokens === 0 && outputTokens === 0) return 0

    const long = rate.longPrompt && promptTokens > rate.longPrompt.aboveTokens
    const inputRate = long ? rate.longPrompt!.inputRate : rate.inputRate
    const outputRate = long ? rate.longPrompt!.outputRate : rate.outputRate
    const cacheReadRate = (!long && rate.cacheReadRate) || inputRate * 0.1

    // usd per 1m tokens to cents per token: usd/1m * 100 / 1,000,000 = usd/1m / 10,000
    const rawCost =
        (inputTokens * inputRate +
            outputTokens * outputRate +
            cacheWriteTokens * inputRate * 1.25 +
            cacheReadTokens * cacheReadRate) /
        10_000

    if (rawCost <= 0) return 0
    // exact sub-cent precision rounded to 6 decimal places (micro-cent resolution)
    return Math.round(rawCost * 1_000_000) / 1_000_000
}

/**
 * The token counts of one model call, from a usage chunk or event. Anthropic counts cache
 * writes and reads apart from the prompt tokens (`promptTokensExcludeCache`); other
 * providers count them inside, so they are not charged a second time.
 */
export function readUsageTokens(usage: {
    promptTokens?: number
    completionTokens?: number
    cacheCreationInputTokens?: number
    cacheReadInputTokens?: number
    promptTokensExcludeCache?: boolean
}): {
    inputTokens: number
    outputTokens: number
    cacheWriteTokens: number
    cacheReadTokens: number
} {
    const cacheApart = usage.promptTokensExcludeCache === true
    return {
        inputTokens: Number(usage.promptTokens) || 0,
        outputTokens: Number(usage.completionTokens) || 0,
        cacheWriteTokens: cacheApart ? Number(usage.cacheCreationInputTokens) || 0 : 0,
        cacheReadTokens: cacheApart ? Number(usage.cacheReadInputTokens) || 0 : 0,
    }
}

export function startOfUtcMonth(date: Date = new Date()): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
}

export function startOfNextUtcMonth(date: Date = new Date()): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
}

export const PROVIDER_BILLING_LINKS: Record<string, string> = {
    december: 'https://app.trydecember.com/settings/billing',
    december_proxy: 'https://app.trydecember.com/settings/billing',
    google: 'https://aistudio.google.com/app/usage',
    gemini: 'https://aistudio.google.com/app/usage',
    anthropic: 'https://platform.claude.com/settings/billing',
    openai: 'https://platform.openai.com/usage',
    openrouter: 'https://openrouter.ai/settings/credits',
    deepseek: 'https://platform.deepseek.com/usage',
    groq: 'https://console.groq.com/usage',
    mistral: 'https://console.mistral.ai/billing/',
    mistralai: 'https://console.mistral.ai/billing/',
    'mistral-ai': 'https://console.mistral.ai/billing/',
    moonshot: 'https://platform.kimi.ai/console',
    moonshotai: 'https://platform.kimi.ai/console',
    'moonshot-ai': 'https://platform.kimi.ai/console',
    moonshoot: 'https://platform.kimi.ai/console',
    kimi: 'https://www.kimi.com/code/console',
    xai: 'https://console.x.ai/',
    zai: 'https://z.ai/manage-apikey/apikey-list',
    nvidia: 'https://build.nvidia.com/',
    sambanova: 'https://cloud.sambanova.ai/',
    cerebras: 'https://cloud.cerebras.ai/',
    siliconflow: 'https://cloud.siliconflow.cn/account/ak',
    together: 'https://api.together.ai/settings/billing',
    hyperbolic: 'https://app.hyperbolic.ai/settings',
    fireworks: 'https://app.fireworks.ai/settings/billing',
    perplexity: 'https://console.perplexity.ai/',
    cohere: 'https://dashboard.cohere.com/billing',
    huggingface: 'https://huggingface.co/settings/billing',
    agentrouter: 'https://agentrouter.org/console/token',
    arcee: 'https://platform.arcee.ai/api/api-keys',
    arceeai: 'https://platform.arcee.ai/api/api-keys',
    'arcee-ai': 'https://platform.arcee.ai/api/api-keys',
    meta: 'https://dev.meta.ai/',
    metaai: 'https://dev.meta.ai/',
    'meta-ai': 'https://dev.meta.ai/',
    minimax: 'https://platform.minimax.io/console/access',
    minimaxai: 'https://platform.minimax.io/console/access',
    'minimax-ai': 'https://platform.minimax.io/console/access',
    sakana: 'https://console.sakana.ai/api-keys',
    sarvam: 'https://indus.sarvam.ai/',
    stepfun: 'https://platform.stepfun.ai/interface-key',
    upstage: 'https://console.upstage.ai',
    thinkingmachines: 'https://tinker.thinkingmachines.ai/',
    xiaomi: 'https://platform.xiaomimimo.com/console/api-keys',
    mimo: 'https://platform.xiaomimimo.com/console/api-keys',
    zhipu: 'https://z.ai/manage-apikey/apikey-list',
    zhipuai: 'https://z.ai/manage-apikey/apikey-list',
    abliteration: 'https://abliteration.ai/console',
    'abliteration-ai': 'https://abliteration.ai/console',
    abliterationai: 'https://abliteration.ai/console',
    agnes: 'https://platform.agnes-ai.com/settings/apiKeys',
    'agnes-ai': 'https://platform.agnes-ai.com/settings/apiKeys',
    agnesai: 'https://platform.agnes-ai.com/settings/apiKeys',
    aiand: 'https://console.aiand.com/api-keys',
    aki: 'https://aki.io/admin/user-dashboard',
    'aki-io': 'https://aki.io/admin/user-dashboard',
    akiio: 'https://aki.io/admin/user-dashboard',
    ambient: 'https://app.ambient.xyz/keys',
    auriko: 'https://www.auriko.ai/dashboard',
    baseten: 'https://app.baseten.co/settings/api_keys',
}

export const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
    december: 'December Wallet',
    december_proxy: 'December Wallet',
    google: 'Google AI Studio',
    gemini: 'Google AI Studio',
    anthropic: 'Anthropic Console',
    openai: 'OpenAI Platform',
    openrouter: 'OpenRouter',
    deepseek: 'DeepSeek Platform',
    groq: 'GroqCloud Console',
    mistral: 'Mistral Console',
    mistralai: 'Mistral Console',
    'mistral-ai': 'Mistral Console',
    moonshot: 'Moonshot AI Platform',
    moonshotai: 'Moonshot AI Platform',
    'moonshot-ai': 'Moonshot AI Platform',
    moonshoot: 'Moonshot AI Platform',
    kimi: 'Moonshot Kimi Console',
    xai: 'xAI Console',
    zai: 'Zhipu AI',
    zhipu: 'Zhipu AI',
    zhipuai: 'Zhipu AI',
    nvidia: 'NVIDIA NIM Console',
    sambanova: 'SambaNova Cloud',
    cerebras: 'Cerebras Cloud',
    siliconflow: 'SiliconFlow Cloud',
    together: 'Together AI Console',
    hyperbolic: 'Hyperbolic Console',
    fireworks: 'Fireworks AI Console',
    perplexity: 'Perplexity Settings',
    cohere: 'Cohere Dashboard',
    huggingface: 'HuggingFace Settings',
    agentrouter: 'AgentRouter Token Console',
    arcee: 'Arcee AI',
    arceeai: 'Arcee AI',
    'arcee-ai': 'Arcee AI',
    meta: 'Meta',
    metaai: 'Meta',
    'meta-ai': 'Meta',
    minimax: 'MiniMax',
    minimaxai: 'MiniMax',
    'minimax-ai': 'MiniMax',
    sakana: 'Sakana AI',
    sarvam: 'Sarvam AI',
    stepfun: 'StepFun (Global)',
    upstage: 'Upstage Solar',
    thinkingmachines: 'Thinking Machines (Tinker)',
    xiaomi: 'Xiaomi',
    mimo: 'Xiaomi',
    abliteration: 'Abliteration AI',
    'abliteration-ai': 'Abliteration AI',
    abliterationai: 'Abliteration AI',
    agnes: 'Agnes AI',
    'agnes-ai': 'Agnes AI',
    agnesai: 'Agnes AI',
    aiand: 'AI&',
    aki: 'AKI.IO',
    'aki-io': 'AKI.IO',
    akiio: 'AKI.IO',
    ambient: 'Ambient',
    auriko: 'Auriko',
    baseten: 'Baseten',
}

export function formatInsufficientCreditsNotice(
    provider?: string,
    model?: string,
    rawErrorMsg?: string
): string {
    const rawLower = (rawErrorMsg || '').toLowerCase()
    let normalized = (provider || '').toLowerCase().trim()

    // Infer provider from model name if provider is generic (e.g. 'openai') or empty
    if (!normalized || normalized === 'openai') {
        const modelLower = (model || '').toLowerCase()
        if (
            modelLower.includes('trinity') ||
            modelLower.includes('inkling') ||
            modelLower.includes('arcee')
        ) {
            normalized = 'arcee'
        } else if (modelLower.includes('muse')) {
            normalized = 'meta'
        } else if (modelLower.includes('minimax')) {
            normalized = 'minimax'
        } else if (
            modelLower.includes('fugu') ||
            modelLower.includes('namazu') ||
            modelLower.includes('sakana')
        ) {
            normalized = 'sakana'
        } else if (modelLower.includes('deepseek')) {
            normalized = 'deepseek'
        } else if (modelLower.includes('kimi') || modelLower.includes('moonshot')) {
            normalized = 'moonshot'
        } else if (
            modelLower.includes('mistral') ||
            modelLower.includes('codestral') ||
            modelLower.includes('magistral') ||
            modelLower.includes('ministral') ||
            modelLower.includes('devstral')
        ) {
            normalized = 'mistral'
        } else if (modelLower.includes('grok')) {
            normalized = 'xai'
        } else if (modelLower.includes('glm') || modelLower.includes('zhipu')) {
            normalized = 'zai'
        } else if (modelLower.includes('mimo') || modelLower.includes('xiaomi')) {
            normalized = 'xiaomi'
        } else if (modelLower.includes('abliterated')) {
            normalized = 'abliteration'
        } else if (modelLower.includes('agnes')) {
            normalized = 'agnes'
        } else if (modelLower.includes('aiand')) {
            normalized = 'aiand'
        } else if (modelLower.includes('aki')) {
            normalized = 'aki'
        } else if (modelLower.includes('ambient')) {
            normalized = 'ambient'
        } else if (modelLower.includes('auriko')) {
            normalized = 'auriko'
        } else if (modelLower.includes('baseten')) {
            normalized = 'baseten'
        }
    }

    // Explicit December Wallet check or default december provider
    const isDecember =
        normalized === 'december' ||
        normalized === 'december_proxy' ||
        rawLower.includes('december wallet') ||
        rawLower.includes('trydecember.com')

    if (isDecember || (!normalized && !model)) {
        return 'Insufficient credits in December Wallet. Please add credits at https://app.trydecember.com/settings/billing or configure Bring Your Own Key (BYOK) via `/login` to continue using December.'
    }

    if (normalized === 'arcee' || normalized === 'arceeai' || normalized === 'arcee-ai') {
        return 'Insufficient credits in your Arcee AI account. Please add credits or top up your balance at https://platform.arcee.ai/api/api-keys'
    }

    if (normalized === 'meta' || normalized === 'metaai' || normalized === 'meta-ai') {
        return 'Insufficient credits in your Meta account. Please add credits or top up your balance at https://dev.meta.ai/'
    }

    if (normalized === 'minimax' || normalized === 'minimaxai' || normalized === 'minimax-ai') {
        return 'Insufficient credits in your MiniMax account. Please add credits or top up your balance at https://platform.minimax.io/console/access'
    }

    if (normalized === 'xiaomi' || normalized === 'mimo') {
        return 'Insufficient credits in your Xiaomi account. Please add credits or check your account at https://platform.xiaomimimo.com/console/api-keys'
    }

    if (
        normalized === 'abliteration' ||
        normalized === 'abliteration-ai' ||
        normalized === 'abliterationai'
    ) {
        return 'Insufficient credits in your Abliteration AI account. Please add credits or check your account at https://abliteration.ai/console'
    }

    if (normalized === 'agnes' || normalized === 'agnes-ai' || normalized === 'agnesai') {
        return 'Insufficient credits in your Agnes AI account. Please add credits or check your account at https://platform.agnes-ai.com/settings/apiKeys'
    }

    if (normalized === 'aiand') {
        return 'Insufficient credits in your AI& account. Please add credits or check your account at https://console.aiand.com/api-keys'
    }

    if (normalized === 'aki' || normalized === 'aki-io' || normalized === 'akiio') {
        return 'Insufficient credits in your AKI.IO account. Please add credits or check your account at https://aki.io/admin/user-dashboard'
    }

    if (normalized === 'ambient') {
        return 'Insufficient credits in your Ambient account. Please add credits or check your account at https://app.ambient.xyz/keys'
    }

    if (normalized === 'auriko') {
        return 'Insufficient credits in your Auriko account. Please add credits or check your account at https://www.auriko.ai/dashboard'
    }

    if (normalized === 'baseten') {
        return 'Insufficient credits in your Baseten account. Please add credits or check your account at https://app.baseten.co/settings/api_keys'
    }

    const displayName = PROVIDER_DISPLAY_NAMES[normalized] || normalized.toUpperCase()
    const billingLink = PROVIDER_BILLING_LINKS[normalized]

    if (billingLink) {
        return `Insufficient credits in your ${displayName} account. Please add credits or top up your balance at ${billingLink}`
    }

    return `Insufficient credits in your ${displayName} account. Please add credits or check your account billing status with your provider.`
}

export function formatRateLimitNotice(
    provider?: string,
    model?: string,
    rawError?: string
): string {
    const rawLower = (rawError || '').toLowerCase()
    let normalized = (provider || '').toLowerCase().trim()

    if (!normalized && model) {
        const modelLower = model.toLowerCase()
        if (modelLower.startsWith('agnes') || modelLower.includes('/agnes')) normalized = 'agnes'
        else if (modelLower.startsWith('claude') || modelLower.includes('/claude'))
            normalized = 'anthropic'
        else if (
            modelLower.startsWith('gpt') ||
            modelLower.startsWith('o1') ||
            modelLower.startsWith('o3')
        )
            normalized = 'openai'
        else if (modelLower.startsWith('gemini') || modelLower.includes('/gemini'))
            normalized = 'gemini'
        else if (modelLower.startsWith('deepseek') || modelLower.includes('/deepseek'))
            normalized = 'deepseek'
        else if (modelLower.startsWith('groq') || modelLower.includes('/groq')) normalized = 'groq'
        else if (
            modelLower.startsWith('mistral') ||
            modelLower.includes('/mistral') ||
            modelLower.startsWith('codestral')
        )
            normalized = 'mistral'
        else if (modelLower.startsWith('qwen') || modelLower.includes('/qwen'))
            normalized = 'dashscope'
        else if (modelLower.startsWith('sarvam') || modelLower.includes('/sarvam'))
            normalized = 'sarvam'
        else if (modelLower.startsWith('minimax') || modelLower.includes('/minimax'))
            normalized = 'minimax'
    }

    if (!normalized && rawLower) {
        if (
            rawLower.includes('agnes') ||
            rawLower.includes('agnes-ai') ||
            rawLower.includes('apihub.agnes-ai.com')
        )
            normalized = 'agnes'
        else if (rawLower.includes('anthropic') || rawLower.includes('claude'))
            normalized = 'anthropic'
        else if (rawLower.includes('openai') || rawLower.includes('api.openai.com'))
            normalized = 'openai'
        else if (rawLower.includes('deepseek') || rawLower.includes('api.deepseek.com'))
            normalized = 'deepseek'
        else if (rawLower.includes('groq') || rawLower.includes('console.groq.com'))
            normalized = 'groq'
        else if (rawLower.includes('openrouter') || rawLower.includes('openrouter.ai'))
            normalized = 'openrouter'
        else if (
            rawLower.includes('generativelanguage.googleapis.com') ||
            rawLower.includes('ai.google.dev')
        )
            normalized = 'gemini'
    }

    if (normalized === 'agnes' || normalized === 'agnes-ai' || normalized === 'agnesai') {
        return 'Rate limit or quota exhausted from Agnes AI. Please check your account limits at https://platform.agnes-ai.com/settings/apiKeys or switch models using /model.'
    }

    const displayName = PROVIDER_DISPLAY_NAMES[normalized]
    const billingLink = PROVIDER_BILLING_LINKS[normalized]

    if (displayName && billingLink) {
        return `Rate limit or quota exhausted from ${displayName}. Please check your account limits at ${billingLink} or switch models using /model.`
    }

    return 'Rate limit or quota exhausted from LLM provider. Please upgrade your API key tier with your provider (OpenAI, Anthropic, Gemini) or switch to December Cloud Subscription at https://app.trydecember.com/settings/billing'
}

export function getCleanProviderDisplayName(providerId?: string, model?: string): string {
    const id = (providerId || '').toLowerCase().trim()
    if (!id || id === 'mock' || id.startsWith('mock')) {
        return 'LLM Provider'
    }

    const cleanMap: Record<string, string> = {
        agnes: 'Agnes AI',
        'agnes-ai': 'Agnes AI',
        agnesai: 'Agnes AI',
        anthropic: 'Anthropic',
        claude: 'Anthropic',
        openai: 'OpenAI',
        chatgpt: 'OpenAI',
        codex: 'OpenAI',
        google: 'Google Gemini',
        gemini: 'Google Gemini',
        deepseek: 'DeepSeek',
        groq: 'Groq',
        mistral: 'Mistral AI',
        meta: 'Meta',
        minimax: 'MiniMax',
        moonshot: 'Moonshot AI',
        kimi: 'Moonshot AI',
        cohere: 'Cohere',
        perplexity: 'Perplexity',
        openrouter: 'OpenRouter',
        together: 'Together AI',
        fireworks: 'Fireworks AI',
        xai: 'xAI',
        zai: 'Zhipu AI',
        zhipu: 'Zhipu AI',
        zhipuai: 'Zhipu AI',
        cerebras: 'Cerebras',
        sambanova: 'SambaNova',
        upstage: 'Upstage Solar',
        arcee: 'Arcee AI',
        sakana: 'Sakana AI',
        sarvam: 'Sarvam AI',
        stepfun: 'StepFun',
        thinkingmachines: 'Thinking Machines',
        xiaomi: 'Xiaomi',
        mimo: 'Xiaomi',
        abliteration: 'Abliteration AI',
        'abliteration-ai': 'Abliteration AI',
        aiand: 'AI&',
        aki: 'AKI.IO',
        'aki-io': 'AKI.IO',
        ambient: 'Ambient',
        auriko: 'Auriko',
        baseten: 'Baseten',
    }

    if (cleanMap[id]) return cleanMap[id]

    if (model) {
        const m = model.toLowerCase()
        if (m.includes('agnes')) return 'Agnes AI'
        if (m.includes('claude')) return 'Anthropic'
        if (m.includes('gpt') || m.includes('o1') || m.includes('o3')) return 'OpenAI'
        if (m.includes('gemini')) return 'Google Gemini'
        if (m.includes('deepseek')) return 'DeepSeek'
    }

    const existing = PROVIDER_DISPLAY_NAMES[id]
    if (existing) {
        return existing.replace(
            / (Console|Platform|Cloud|Settings|Dashboard|Token Console|\(Global\)|\(Local\)|\(Tinker\))$/i,
            ''
        )
    }

    return id.charAt(0).toUpperCase() + id.slice(1)
}
