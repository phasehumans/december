import { reasoningLevelsFor } from '@december/shared'

import catalogData from './model-catalog.json' with { type: 'json' }

import type {
    LLMProvider,
    Message,
    ProviderTool,
    ProviderStreamChunk,
    ModelCatalog,
} from './types.ts'

export const MODEL_CATALOG: ModelCatalog = catalogData as ModelCatalog

const catalogWindows: Record<string, number> = {}
for (const p of Object.values(MODEL_CATALOG.providers)) {
    for (const m of p.models) {
        if (m.id && typeof m.contextWindow === 'number') {
            catalogWindows[m.id] = m.contextWindow
        }
    }
}

const STATIC_MODEL_CONTEXT_WINDOWS: Record<string, number> = {
    'december-auto': 1000000,
    'humans-r1': 1000000,
    'gemini-3.8-flash': 1000000,
    'gemini-3.7-flash': 1000000,
    'gemini-3.6-flash': 1000000,
    'gemini-3.5-flash': 1000000,
    'gemini-3.5-flash-lite': 1000000,
    'gemini-3.1-pro-preview': 1000000,
    'gemini-3.1-flash-lite': 1000000,
    'gemini-3-pro-preview': 1000000,
    'gemini-2.5-pro': 1000000,
    'gemini-2.5-flash': 1000000,
    'gemini-2.5-flash-lite': 1000000,
    'gemini-1.5-pro': 1000000,
    'gemini-1.5-flash': 1000000,
    'claude-opus-5': 1000000,
    'claude-sonnet-5': 1000000,
    'claude-fable-5-1': 1000000,
    'claude-fable-5.1': 1000000,
    'claude-fable-5': 1000000,
    'claude-haiku-4.5': 200000,
    'claude-haiku-4-5': 200000,
    'claude-opus-4.8': 1000000,
    'claude-opus-4-8': 1000000,
    'claude-opus-4.7': 1000000,
    'claude-opus-4-7': 1000000,
    'claude-sonnet-4.6': 1000000,
    'claude-sonnet-4-6': 1000000,
    'claude-opus-4.6': 1000000,
    'claude-opus-4-6': 1000000,
    'claude-opus-4.5': 200000,
    'claude-opus-4-5': 200000,
    'claude-sonnet-4.5': 1000000,
    'claude-sonnet-4-5': 1000000,
    'gpt-5.6-sol': 1050000,
    'gpt-5.6-terra': 1050000,
    'gpt-5.6-luna': 1050000,
    'gpt-5.5-pro': 1050000,
    'gpt-5.5': 1050000,
    'gpt-5.4-pro': 1050000,
    'gpt-5.4': 1050000,
    'gpt-5.4-mini': 400000,
    'gpt-5.4-nano': 400000,
    'gpt-6-luna': 1050000,
    'gpt-6-sol': 1050000,
    'o4-mini': 200000,
    'o3-pro': 200000,
    o3: 200000,
    'o3-mini': 200000,
    'o1-pro': 200000,
    'gpt-4.1': 1047576,
    'gpt-4.1-mini': 1047576,
    'gpt-4.1-nano': 1047576,
    'gpt-4o': 128000,
    'gpt-4o-mini': 128000,
    'deepseek-v4-pro': 1000000,
    'deepseek-v4-flash': 1000000,
    'deepseek-chat': 128000,
    'deepseek-reasoner': 128000,
    'glm-5.3-flash': 1000000,
    'glm-5.3': 1000000,
    'glm-5.2': 1000000,
    'glm-5.1': 200000,
    'glm-5': 204800,
    'glm-5-turbo': 200000,
    'glm-5v-turbo': 200000,
    'glm-4.7': 204800,
    'glm-4.7-flash': 200000,
    'glm-4.7-flashx': 200000,
    'glm-4.6': 204800,
    'glm-4.6v': 128000,
    'glm-4.5': 131072,
    'glm-4.5-air': 131072,
    'glm-4.5-flash': 131072,
    'glm-4.5v': 64000,
    'glm-4-plus': 128000,
    'glm-4-flash': 128000,
    'MiniMax-M3': 1000000,
    'MiniMax-M2.7': 204800,
    'MiniMax-M2.7-highspeed': 204800,
    'MiniMax-M2.5': 204800,
    'MiniMax-M2.5-highspeed': 204800,
    'MiniMax-M2.1': 204800,
    'MiniMax-M2.1-highspeed': 204800,
    'MiniMax-M2': 204800,
    'MiniMax-Text-01': 1000000,
    'MiniMax-VL-01': 1000000,
    'qwen3.8-max': 1000000,
    'qwen3.8-flash-next': 262144,
    'qwen3.7-max': 1000000,
    'qwen3-coder-30b-a3b-instruct': 262144,
    'grok-4.6': 500000,
    'grok-4.5': 500000,
    'grok-4.3': 1000000,
    'grok-4.20': 1000000,
    'grok-4.20-0309-reasoning': 1000000,
    'grok-4.20-0309-non-reasoning': 1000000,
    'grok-4.1-fast': 2000000,
    'grok-4.1-fast-reasoning': 2000000,
    'grok-build-0.1': 256000,
    'mimo-v2.5': 1048576,
    'mimo-v2.5-pro': 1048576,
    'mimo-v2.5-pro-ultraspeed': 1048576,
    'mimo-v2-flash': 262144,
    'mimo-v2-omni': 262144,
    'mimo-v2-pro': 1048576,
    'xiaomi/mimo-v2.5': 1048576,
    'xiaomi/mimo-v2.5-pro': 1048576,
    'xiaomi/mimo-v2.5-pro-ultraspeed': 1048576,
    'xiaomi/mimo-v2-flash': 262144,
    'xiaomi/mimo-v2-omni': 262144,
    'xiaomi/mimo-v2-pro': 1048576,

    'sonar-deep-research': 128000,
    'sonar-reasoning-pro': 128000,
    'sonar-pro': 200000,
    sonar: 128000,
    'perplexity/sonar-pro': 200000,
    'command-a-plus-05-2026': 128000,
    'command-a-reasoning-08-2025': 256000,
    'trinity-large-thinking': 262144,
    'thinkingmachines/inkling-small': 262144,
    'deepseek/deepseek-v4-flash-latest': 1000000,
    'deepseek/deepseek-v4-pro-0813': 1000000,
    'deepseek/deepseek-v4-pro': 1000000,
    'zai-org/glm-5.2': 262144,
    'moonshotai/kimi-k3': 1000000,
    'kimi-k3': 1048576,
    'kimi-k2.7-code': 262144,
    'kimi-k2.7-code-highspeed': 262144,
    'kimi-k2.6': 262144,
    'kimi-k2.5': 262144,
    'codestral-latest': 256000,
    'codestral-2501': 256000,
    'devstral-2512': 262144,
    'devstral-latest': 262144,
    'devstral-medium-latest': 262144,
    'devstral-medium-2507': 128000,
    'devstral-small-2505': 128000,
    'devstral-small-2507': 128000,
    'labs-devstral-small-2512': 256000,
    'mistral-large-latest': 262144,
    'mistral-large-2512': 262144,
    'mistral-large-2411': 131072,
    'mistral-medium-latest': 262144,
    'mistral-medium-2604': 262144,
    'mistral-medium-2508': 262144,
    'mistral-medium-2505': 131072,
    'mistral-small-latest': 256000,
    'mistral-small-2603': 256000,
    'mistral-small-2506': 128000,
    'magistral-medium-latest': 128000,
    'magistral-small': 128000,
    'ministral-8b-latest': 128000,
    'ministral-3b-latest': 128000,
    'mistral-nemo': 128000,
    'open-mistral-nemo': 128000,
    'open-mixtral-8x22b': 64000,
    'open-mixtral-8x7b': 32000,
    'open-mistral-7b': 8000,
    'pixtral-large-latest': 128000,
    'pixtral-12b': 128000,
    'voxtral-small-latest': 32000,
    'mistral-embed': 8000,
    'mistral/codestral-latest': 256000,
    'mistral/codestral-2501': 256000,
    'mistral/devstral-2512': 262144,
    'mistral/devstral-latest': 262144,
    'mistral/devstral-medium-latest': 262144,
    'mistral/devstral-small-2505': 128000,
    'mistral/devstral-small-2507': 128000,
    'mistral/mistral-large-latest': 262144,
    'mistral/mistral-large-2512': 262144,
    'mistral/mistral-large-2411': 131072,
    'mistral/mistral-medium-latest': 262144,
    'mistral/mistral-medium-2604': 262144,
    'mistral/mistral-medium-2508': 262144,
    'mistral/mistral-medium-2505': 131072,
    'mistral/mistral-small-latest': 256000,
    'mistral/mistral-small-2603': 256000,
    'mistral/mistral-small-2506': 128000,
    'mistral/magistral-medium-latest': 128000,
    'mistral/magistral-small': 128000,
    'mistral/ministral-8b-latest': 128000,
    'mistral/ministral-3b-latest': 128000,
    'mistral/mistral-nemo': 128000,
    'mistral/open-mistral-nemo': 128000,
    'mistral/open-mixtral-8x22b': 64000,
    'mistral/open-mixtral-8x7b': 32000,
    'mistral/open-mistral-7b': 8000,
    'mistral/pixtral-large-latest': 128000,
    'mistral/pixtral-12b': 128000,
    'mistralai/mistral-nemotron': 128000,
    'mistralai/mistral-7b-instruct-v0.3': 65536,
    'mistralai/mistral-large-3-675b-instruct-2512': 262144,
    'mistralai/magistral-small-2506': 128000,
    'mistralai/mistral-small-4-119b-2603': 256000,
    'mistralai/mixtral-8x7b-instruct': 32768,
    'mistralai/mistral-medium-3.5-128b': 262144,
    'mistralai/ministral-14b-instruct-2512': 262144,
    'mistralai/mixtral-8x22b-instruct': 65536,
    'mistralai/mistral-medium-3-instruct': 131072,
    'mistralai/Pixtral-12B-2409': 128000,
    'mistralai/Ministral-8B-Instruct-2410': 128000,
    'mistralai/Codestral-22B-v0.1': 128000,
    'muse-spark-1.3': 1048576,
    'muse-spark-1.3-contributor': 1048576,
    'muse-spark-1.2': 1048576,
    'muse-spark-1.2-contributor': 1048576,
    'muse-spark-1.1': 1048576,
    'laguna-s-2.1': 1048576,
    'laguna-m.1': 262144,
    'laguna-xs-2.1': 262144,
    fugu: 1000000,
    'fugu-ultra': 1000000,
    'fugu-ultra-v1.1': 1000000,
    'fugu-ultra-v1.0': 1000000,
    'fugu-ultra-20260615': 1000000,
    'fugu-cyber': 1000000,
    'fugu-cyber-v1.0': 1000000,
    'sakana-namazu': 262144,
    'sakana-namazu-v1.0': 262144,
    'sakana/fugu': 1000000,
    'sakana/fugu-ultra': 1000000,
    'sakana/sakana-namazu': 262144,
    'solar-pro4': 524288,
    'solar-pro3': 131072,
    'solar-pro2': 65536,
    'solar-mini': 32768,
    'upstage/solar-pro4': 524288,
    'upstage/solar-pro3': 131072,
    'upstage/solar-pro2': 65536,
    'upstage/solar-mini': 32768,
    'thinkingmachines/Inkling': 131072,
    'thinkingmachines/Inkling:peft:262144': 262144,
    inkling: 131072,

    // Abliteration AI
    'abliterated-model': 262144,
    'abliterated-model-large': 1000000,
    'abliterated-model-large-v2': 1000000,
    'abliteration/abliterated-model': 262144,
    'abliteration/abliterated-model-large': 1000000,
    'abliteration/abliterated-model-large-v2': 1000000,

    // Agnes AI
    'agnes-3.0-flash': 512000,
    'agnes-2.5-pro': 1000000,
    'agnes-2.5-flash': 512000,
    'agnes-2.5-pro-beta': 1000000,
    'agnes/agnes-3.0-flash': 512000,
    'agnes/agnes-2.5-pro': 1000000,
    'agnes/agnes-2.5-flash': 512000,
    'agnes/agnes-2.5-pro-beta': 1000000,

    // AI&
    'deepseek-ai/deepseek-v4-flash': 1050000,
    'deepseek-ai/deepseek-v4-pro': 1050000,
    'aiand/deepseek-ai/deepseek-v4-flash': 1050000,
    'aiand/deepseek-ai/deepseek-v4-pro': 1050000,
    'aiand/zai-org/glm-5.3': 1050000,
    'aiand/zai-org/glm-5.2': 1050000,
    'aiand/moonshotai/kimi-k2.7-code': 262144,
    'aiand/moonshotai/kimi-k3': 1050000,
    'aiand/google/gemma-4-31b-it': 262144,
    'aiand/openai/gpt-oss-120b': 131072,
    'aiand/motif-technologies/motif-3': 262144,
    'aiand/qwen/qwen3.8-27b': 262144,

    // AKI.IO
    'deepseek-v4-flash-0731-284b': 1050000,
    'glm5.3-754b': 524288,
    'gemma4-26b': 256000,
    'mistral4-119b': 262144,
    'qwen3.6-35b': 256000,
    'aki/deepseek-v4-flash-0731-284b': 1050000,
    'aki/glm5.3-754b': 524288,
    'aki/gemma4-26b': 256000,
    'aki/gpt-oss-120b': 128000,
    'aki/mistral4-119b': 262144,
    'aki/qwen3.8-27b': 262144,
    'aki/qwen3.6-35b': 256000,

    // Ambient
    'ambient/large': 202000,
    'z-ai/glm-5.2': 202000,
    'qwen/qwen3.6-27b': 32768,
    'qwen/qwen3.8-27b': 32768,
    'ambient/ambient/large': 202000,
    'ambient/z-ai/glm-5.2': 202000,
    'ambient/qwen/qwen3.6-27b': 32768,
    'ambient/qwen/qwen3.8-27b': 32768,
    'zai-org/GLM-5.2-FP8': 202000,
    'ambient/zai-org/GLM-5.2-FP8': 202000,
    'auriko/claude-opus-4-6': 1000000,
    'auriko/claude-opus-4-7': 1000000,
    'auriko/claude-sonnet-4-6': 1000000,
    'auriko/deepseek-v4-flash': 1000000,
    'auriko/deepseek-v4-pro': 1000000,
    'auriko/gemini-2.5-flash': 1048576,
    'auriko/gemini-2.5-pro': 1048576,
    'auriko/gemini-3.1-pro-preview': 1048576,
    'auriko/glm-5.1': 200000,
    'auriko/grok-4.3': 1000000,
    'auriko/kimi-k2.5': 262144,
    'auriko/kimi-k2.6': 262144,
    'auriko/minimax-m2-7': 204800,
    'auriko/minimax-m2-7-highspeed': 204800,
    'auriko/qwen-3.6-plus': 1000000,
    'baseten/deepseek-ai/DeepSeek-V3.1': 164000,
    'baseten/deepseek-ai/DeepSeek-V4-Flash-0731': 1048576,
    'baseten/deepseek-ai/DeepSeek-V4-Pro': 1048576,
    'baseten/deepseek-ai/DeepSeek-V4-Pro-0813': 1048576,
    'baseten/deepseek-ai/DeepSeek-V4.1-Flash': 1048576,
    'baseten/zai-org/GLM-4.7': 200000,
    'baseten/zai-org/GLM-5': 202800,
    'baseten/zai-org/GLM-5.1': 202800,
    'baseten/zai-org/GLM-5.2': 1048576,
    'baseten/zai-org/GLM-5.2-Fast': 1048576,
    'baseten/zai-org/GLM-5.3': 1048576,
    'baseten/zai-org/GLM-5.3-Fast': 1048576,
    'baseten/zai-org/GLM-5.3-Flash': 1048576,
    'baseten/thinkingmachines/inkling': 1048576,
    'baseten/thinkingmachines/inkling-small': 1048576,
    'baseten/moonshotai/Kimi-K2.5': 262000,
    'baseten/moonshotai/Kimi-K2.6': 262000,
    'baseten/moonshotai/Kimi-K2.7-Code': 262000,
    'baseten/moonshotai/Kimi-K3': 1048576,
    'baseten/nvidia/Nemotron-120B-A12B': 202800,
    'baseten/nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B': 202800,
    'baseten/openai/gpt-oss-120b': 128072,

    // Models.dev BYOK Providers
    'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8': 1048576,
    'abacus/meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8': 1048576,
    'abacus/claude-sonnet-4-6': 1000000,
    'abacus/claude-opus-5': 1000000,
    'abacus/claude-opus-4-6': 1000000,
    'abacus/claude-opus-4-7': 1000000,
    'abacus/claude-fable-5': 1000000,
    'abacus/claude-opus-4-8': 1000000,
    'abacus/claude-sonnet-5': 1000000,
    'above/mimo-v2.5-pro': 1048576,
    'deepseek-v4-flash-vision-exp': 1000000,
    'above/deepseek-v4-flash-vision-exp': 1000000,
    'above/glm-5.2': 1000000,
    'above/deepseek-v4-flash': 1000000,
    'glm-5.2-fast': 1000000,
    'above/glm-5.2-fast': 1000000,
    'above/glm-5.3-flash': 1000000,
    'above/qwen3.8-max': 1000000,
    'above/deepseek-v4-pro': 1000000,
    'jamba-large': 256000,
    'ai21/jamba-large': 256000,
    'jamba-mini': 256000,
    'ai21/jamba-mini': 256000,
    'claude-opus-4-7-think': 1000000,
    'claude-sonnet-4-6-think': 1000000,
    'Kimi-K3': 262144,
    'openai/gpt-4.1-mini': 1047576,
    'DeepSeek-V4-Flash': 1048576,
    'amd/DeepSeek-V4-Flash': 1048576,
    'DeepSeek-V4.1-Flash': 1048576,
    'amd/DeepSeek-V4.1-Flash': 1048576,
    'DeepSeek-V4-Flash-Vision-Exp': 1000000,
    'amd/DeepSeek-V4-Flash-Vision-Exp': 1000000,
    'Qwen3.8-Flash-Next': 262144,
    'amd/Qwen3.8-Flash-Next': 262144,
    'Qwen3.8-27B': 131072,
    'amd/Qwen3.8-27B': 131072,
    'MiniCPM5-2B': 131072,
    'amd/MiniCPM5-2B': 131072,
    'anthropic/claude-sonnet-4-6': 1000000,
    'anyapi/anthropic/claude-sonnet-4-6': 1000000,
    'anthropic/claude-opus-4-6': 1000000,
    'anyapi/anthropic/claude-opus-4-6': 1000000,
    'anthropic/claude-opus-4-7': 1000000,
    'anyapi/anthropic/claude-opus-4-7': 1000000,
    'deepseek/deepseek-r1': 1000000,
    'anyapi/deepseek/deepseek-r1': 1000000,
    'deepseek/deepseek-chat': 1000000,
    'anyapi/deepseek/deepseek-chat': 1000000,
    'anthropic/claude-haiku-4-5': 200000,
    'anyapi/anthropic/claude-haiku-4-5': 200000,
    'anthropic/claude-sonnet-4-5': 200000,
    'anyapi/anthropic/claude-sonnet-4-5': 200000,
    'openai/gpt-5.4': 1050000,
    'anyapi/openai/gpt-5.4': 1050000,
    'Ling-1T': 128000,
    'Ring-1T': 128000,
    'mistralai/Mistral-Small-3.2-24B-Instruct-2506': 32000,
    'berget/mistralai/Mistral-Small-3.2-24B-Instruct-2506': 32000,
    'zai-org/GLM-5.2': 524288,
    'berget/zai-org/GLM-5.2': 524288,
    'zai-org/GLM-5.3-Flash': 524288,
    'berget/zai-org/GLM-5.3-Flash': 524288,
    'moonshotai/Kimi-K3': 327680,
    'berget/moonshotai/Kimi-K3': 327680,
    'Qwen/Qwen3.8-27B-FP8': 262144,
    'berget/Qwen/Qwen3.8-27B-FP8': 262144,
    'google/gemma-4-31B-it': 128000,
    'berget/google/gemma-4-31B-it': 128000,
    'Qwen3.6-27B': 196608,
    'blueclaw/Qwen3.6-27B': 196608,
    'Qwen/Qwen3.6-35B-A3B-FP8': 131072,
    'blueclaw/Qwen/Qwen3.6-35B-A3B-FP8': 131072,
    'deepseek-v4-pro-0813': 1000000,
    'deepseek-v4-flash-0731': 1000000,
    'nemotron-3-ultra-550b-a55b:free': 1000000,
    'gemma-4-31b-it:free': 262144,
    'deepseek-ai/DeepSeek-V4-Flash-0731-TEE': 1048576,
    'chutes/deepseek-ai/DeepSeek-V4-Flash-0731-TEE': 1048576,
    'zai-org/GLM-5.2-TEE': 1048576,
    'chutes/zai-org/GLM-5.2-TEE': 1048576,
    'moonshotai/Kimi-K3-TEE': 1048576,
    'chutes/moonshotai/Kimi-K3-TEE': 1048576,
    'Qwen/Qwen3.8-27B-TEE': 262144,
    'chutes/Qwen/Qwen3.8-27B-TEE': 262144,
    'Qwen/Qwen3.6-27B-TEE': 262144,
    'chutes/Qwen/Qwen3.6-27B-TEE': 262144,
    'Qwen/Qwen3.5-397B-A17B-TEE': 262144,
    'chutes/Qwen/Qwen3.5-397B-A17B-TEE': 262144,
    'Qwen/Qwen3-235B-A22B-Thinking-2507-TEE': 262144,
    'chutes/Qwen/Qwen3-235B-A22B-Thinking-2507-TEE': 262144,
    'moonshotai/Kimi-K2.6-TEE': 262144,
    'chutes/moonshotai/Kimi-K2.6-TEE': 262144,
    'qwen/qwenCoder/models/Qwen3-Coder-30B-A3B-Instruct': 262144,
    'clarifai/qwen/qwenCoder/models/Qwen3-Coder-30B-A3B-Instruct': 262144,
    'qwen/qwenLM/models/Qwen3-30B-A3B-Instruct-2507': 262144,
    'clarifai/qwen/qwenLM/models/Qwen3-30B-A3B-Instruct-2507': 262144,
    'moonshotai/chat-completion/models/Kimi-K2_6': 262144,
    'clarifai/moonshotai/chat-completion/models/Kimi-K2_6': 262144,
    'minimaxai/chat-completion/models/MiniMax-M2_5-high-throughput': 204800,
    'clarifai/minimaxai/chat-completion/models/MiniMax-M2_5-high-throughput': 204800,
    'openai/chat-completion/models/gpt-oss-120b-high-throughput': 131072,
    'clarifai/openai/chat-completion/models/gpt-oss-120b-high-throughput': 131072,
    'openai/chat-completion/models/gpt-oss-20b': 131072,
    'clarifai/openai/chat-completion/models/gpt-oss-20b': 131072,
    'qwen/qwenLM/models/Qwen3-30B-A3B-Thinking-2507': 262144,
    'clarifai/qwen/qwenLM/models/Qwen3-30B-A3B-Thinking-2507': 262144,
    'mistralai/completion/models/Ministral-3-14B-Reasoning-2512': 262144,
    'clarifai/mistralai/completion/models/Ministral-3-14B-Reasoning-2512': 262144,
    'meta-llama/Llama-3.3-70B-Instruct': 70000,
    'cloudferro-sherlock/meta-llama/Llama-3.3-70B-Instruct': 70000,
    'speakleash/Bielik-11B-v2.6-Instruct': 32000,
    'cloudferro-sherlock/speakleash/Bielik-11B-v2.6-Instruct': 32000,
    'speakleash/Bielik-11B-v3.0-Instruct': 32000,
    'cloudferro-sherlock/speakleash/Bielik-11B-v3.0-Instruct': 32000,
    'MiniMaxAI/MiniMax-M2.5': 196000,
    'cloudferro-sherlock/MiniMaxAI/MiniMax-M2.5': 196000,
    'openai/gpt-oss-120b': 131000,
    'cloudferro-sherlock/openai/gpt-oss-120b': 131000,
    'anthropic/claude-opus-4.8': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-opus-4.8': 1000000,
    'anthropic/claude-opus-4.7': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-opus-4.7': 1000000,
    'anthropic/claude-opus-5': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-opus-5': 1000000,
    'anthropic/claude-sonnet-4.6': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-sonnet-4.6': 1000000,
    'anthropic/claude-opus-4.6': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-opus-4.6': 1000000,
    'anthropic/claude-fable-5': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-fable-5': 1000000,
    'anthropic/claude-sonnet-4.5': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-sonnet-4.5': 1000000,
    'anthropic/claude-sonnet-5': 1000000,
    'cloudflare-ai-gateway/anthropic/claude-sonnet-5': 1000000,
    'glm-5.3-flash-fp4': 1048576,
    'coralbricks/glm-5.3-flash-fp4': 1048576,
    'glm-5.3-fp4': 1048576,
    'coralbricks/glm-5.3-fp4': 1048576,
    'deepseek-v4.1-flash-fast-fp4': 1048576,
    'coralbricks/deepseek-v4.1-flash-fast-fp4': 1048576,
    'gpt-oss-120b': 131072,
    'coralbricks/gpt-oss-120b': 131072,
    'cortecs/claude-opus-5': 1000000,
    'claude-opus4-6': 1000000,
    'cortecs/claude-opus4-6': 1000000,
    'claude-opus4-7': 1000000,
    'cortecs/claude-opus4-7': 1000000,
    'claude-opus4-8': 1000000,
    'cortecs/claude-opus4-8': 1000000,
    'claude-4-6-sonnet': 1000000,
    'cortecs/claude-4-6-sonnet': 1000000,
    'cortecs/claude-sonnet-5': 1000000,
    'cortecs/qwen3-coder-30b-a3b-instruct': 262144,
    'qwen3-30b-a3b-instruct-2507': 262000,
    'cortecs/qwen3-30b-a3b-instruct-2507': 262000,
    'crof/mimo-v2.5-pro': 1048576,
    'crof/deepseek-v4-flash-vision-exp': 1000000,
    'crof/deepseek-v4-pro-0813': 1000000,
    'crof/deepseek-v4-flash-0731': 1000000,
    'crof/glm-5.2': 1000000,
    'crof/deepseek-v4-flash': 1000000,
    'crof/kimi-k3': 1000000,
    'crof/glm-5.3-flash': 1000000,
    'crossmodel/anthropic/claude-sonnet-4-6': 1000000,
    'anthropic/claude-opus-5-5': 1000000,
    'crossmodel/anthropic/claude-opus-5-5': 1000000,
    'crossmodel/anthropic/claude-opus-5': 1000000,
    'anthropic/claude-fable-5-1': 1000000,
    'crossmodel/anthropic/claude-fable-5-1': 1000000,
    'crossmodel/anthropic/claude-opus-4-7': 1000000,
    'crossmodel/anthropic/claude-fable-5': 1000000,
    'anthropic/claude-opus-4-8': 1000000,
    'crossmodel/anthropic/claude-opus-4-8': 1000000,
    'crossmodel/anthropic/claude-sonnet-5': 1000000,
    'Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'crusoe/Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'crusoe/meta-llama/Llama-3.3-70B-Instruct': 128000,
    'zai/GLM-5.2': 1000000,
    'crusoe/zai/GLM-5.2': 1000000,
    'nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B': 262144,
    'crusoe/nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B': 262144,
    'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B': 262144,
    'crusoe/nvidia/NVIDIA-Nemotron-3-Super-120B-A12B': 262144,
    'google/gemma-4-31b-it': 262144,
    'crusoe/google/gemma-4-31b-it': 262144,
    'moonshotai/Kimi-K2.6': 262144,
    'crusoe/moonshotai/Kimi-K2.6': 262144,
    'nvidia/Nemotron-3-Nano-Omni-Reasoning-30B-A3B': 256000,
    'crusoe/nvidia/Nemotron-3-Nano-Omni-Reasoning-30B-A3B': 256000,
    'claude-haiku-4-5-20251001': 200000,
    'meta-llama/Llama-4-Scout-17B-16E-Instruct': 327680,
    'deepinfra/meta-llama/Llama-4-Scout-17B-16E-Instruct': 327680,
    'Qwen/Qwen3-Coder-480B-A35B-Instruct-Turbo': 262144,
    'deepinfra/Qwen/Qwen3-Coder-480B-A35B-Instruct-Turbo': 262144,
    'deepinfra/Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'Qwen/Qwen3-VL-235B-A22B-Instruct': 262144,
    'deepinfra/Qwen/Qwen3-VL-235B-A22B-Instruct': 262144,
    'Qwen/Qwen3-Next-80B-A3B-Instruct': 262144,
    'deepinfra/Qwen/Qwen3-Next-80B-A3B-Instruct': 262144,
    'deepseek-ai/DeepSeek-R1-0528': 163840,
    'deepinfra/deepseek-ai/DeepSeek-R1-0528': 163840,
    'nvidia/Llama-3.3-Nemotron-Super-49B-v1.5': 131072,
    'deepinfra/nvidia/Llama-3.3-Nemotron-Super-49B-v1.5': 131072,
    'meta-llama/Llama-3.3-70B-Instruct-Turbo': 131072,
    'deepinfra/meta-llama/Llama-3.3-70B-Instruct-Turbo': 131072,
    'anthropic-claude-fable-5': 1000000,
    'digitalocean/anthropic-claude-fable-5': 1000000,
    'anthropic-claude-opus-5.5': 1000000,
    'digitalocean/anthropic-claude-opus-5.5': 1000000,
    'anthropic-claude-5-sonnet': 1000000,
    'digitalocean/anthropic-claude-5-sonnet': 1000000,
    'anthropic-claude-sonnet-4': 1000000,
    'digitalocean/anthropic-claude-sonnet-4': 1000000,
    'anthropic-claude-opus-4.8': 1000000,
    'digitalocean/anthropic-claude-opus-4.8': 1000000,
    'anthropic-claude-fable-5.1': 1000000,
    'digitalocean/anthropic-claude-fable-5.1': 1000000,
    'anthropic-claude-opus-5': 1000000,
    'digitalocean/anthropic-claude-opus-5': 1000000,
    'qwen3-coder-flash': 262144,
    'digitalocean/qwen3-coder-flash': 262144,
    'dinference/glm-5.2': 1000000,
    'dinference/glm-4.7': 200000,
    'minimax-m2.5': 200000,
    'dinference/minimax-m2.5': 200000,
    'dinference/glm-5': 200000,
    'dinference/glm-5.1': 200000,
    'dinference/gpt-oss-120b': 131072,
    'public/deepseek-r1': 131072,
    'drun/public/deepseek-r1': 131072,
    'public/minimax-m25': 204800,
    'drun/public/minimax-m25': 204800,
    'public/deepseek-v3': 131072,
    'drun/public/deepseek-v3': 131072,
    'DeepSeek-V4-Pro': 1000000,
    'Kimi-K2.6': 262144,
    'GLM-5.1': 200000,
    echo: 262144,
    'qwen/qwen3-coder-plus': 1000000,
    'edenai/qwen/qwen3-coder-plus': 1000000,
    'qwen/qwen3-coder-flash': 1000000,
    'edenai/qwen/qwen3-coder-flash': 1000000,
    'edenai/anthropic/claude-sonnet-4-6': 1000000,
    'anthropic/claude-fable-latest': 1000000,
    'edenai/anthropic/claude-fable-latest': 1000000,
    'edenai/anthropic/claude-opus-5-5': 1000000,
    'edenai/anthropic/claude-opus-5': 1000000,
    'edenai/anthropic/claude-fable-5-1': 1000000,
    'edenai/anthropic/claude-opus-4-6': 1000000,
    'muse-spark-1-2': 1048576,
    'empiriolabs/muse-spark-1-2': 1048576,
    'muse-spark-1-1': 1048576,
    'empiriolabs/muse-spark-1-1': 1048576,
    'muse-spark-1-3': 1048576,
    'empiriolabs/muse-spark-1-3': 1048576,
    'step-5-preview': 1024000,
    'empiriolabs/step-5-preview': 1024000,
    'empiriolabs/deepseek-v4-pro-0813': 1000000,
    'empiriolabs/deepseek-v4-flash-0731': 1000000,
    'qwen3-8-max-0902': 1000000,
    'empiriolabs/qwen3-8-max-0902': 1000000,
    'qwen3-7-plus': 1000000,
    'empiriolabs/qwen3-7-plus': 1000000,
    'nvidia/Llama-3.3-70B-Instruct-FP8': 128000,
    'evroc/nvidia/Llama-3.3-70B-Instruct-FP8': 128000,
    'evroc/zai-org/GLM-5.2': 524288,
    'evroc/roc': 262144,
    'mistralai/Mistral-Medium-3.5-128B': 262144,
    'evroc/mistralai/Mistral-Medium-3.5-128B': 262144,
    'google/gemma-4-26B-A4B-it': 262144,
    'evroc/google/gemma-4-26B-A4B-it': 262144,
    'Qwen/Qwen3.8-27B': 262144,
    'evroc/Qwen/Qwen3.8-27B': 262144,
    'Qwen/Qwen3.6-35B-A3B': 262144,
    'evroc/Qwen/Qwen3.6-35B-A3B': 262144,
    'evroc/moonshotai/Kimi-K2.6': 262144,
    'fastrouter/anthropic/claude-opus-4.8': 1000000,
    'fastrouter/anthropic/claude-sonnet-4.6': 1000000,
    'qwen/qwen3-coder': 262144,
    'fastrouter/qwen/qwen3-coder': 262144,
    'anthropic/claude-opus-4.1': 200000,
    'fastrouter/anthropic/claude-opus-4.1': 200000,
    'anthropic/claude-sonnet-4': 200000,
    'fastrouter/anthropic/claude-sonnet-4': 200000,
    'openai/gpt-5.5-pro': 1050000,
    'fastrouter/openai/gpt-5.5-pro': 1050000,
    'openai/gpt-5.5': 1050000,
    'fastrouter/openai/gpt-5.5': 1050000,
    'google/gemini-3.1-pro-preview': 1048576,
    'fastrouter/google/gemini-3.1-pro-preview': 1048576,
    'freemodel/claude-sonnet-4-6': 1000000,
    'freemodel/claude-opus-4-6': 1000000,
    'freemodel/claude-opus-4-7': 1000000,
    'freemodel/claude-fable-5': 1000000,
    'freemodel/claude-opus-4-8': 1000000,
    'freemodel/claude-haiku-4-5-20251001': 200000,
    'freemodel/gpt-5.4': 1050000,
    'freemodel/gpt-5.5': 1050000,
    'zai-org/GLM-5.3': 1048576,
    'friendli/zai-org/GLM-5.3': 1048576,
    'friendli/zai-org/GLM-5.2': 1048576,
    'friendli/zai-org/GLM-5.3-Flash': 1048576,
    'friendli/google/gemma-4-31B-it': 262144,
    'zai-org/GLM-5.1': 202752,
    'friendli/zai-org/GLM-5.1': 202752,
    'friendli/MiniMaxAI/MiniMax-M2.5': 196608,
    'deepseek-ai/DeepSeek-V3.2': 163840,
    'friendli/deepseek-ai/DeepSeek-V3.2': 163840,
    'frogbot/claude-sonnet-4-6': 200000,
    'frogbot/claude-opus-4-6': 200000,
    'frogbot/claude-opus-4-7': 200000,
    'frogbot/claude-haiku-4-5': 200000,
    'grok-4-1-fast-non-reasoning': 2000000,
    'frogbot/grok-4-1-fast-non-reasoning': 2000000,
    'grok-4-1-fast-reasoning': 2000000,
    'frogbot/grok-4-1-fast-reasoning': 2000000,
    'gemini-3-flash-preview': 1048576,
    'frogbot/gemini-3-flash-preview': 1048576,
    'frogbot/gemini-2.5-pro': 1048576,
    'deepseek-ai/DeepSeek-V4-Pro': 1048576,
    'MiniMaxAI/MiniMax-M3': 1048576,
    'deepseek-ai/DeepSeek-V4-Flash': 1048575,
    'qwen3-235b-a22b-instruct-2507': 262144,
    'devstral-2-123b-instruct-2512': 200000,
    'mistral-small-3.2-24b-instruct-2506': 128000,
    'llama-3.3-70b-instruct': 100000,
    'glm-5.2-caveman-ultra': 1000000,
    'qwen3-coder': 262144,
    'helicone/qwen3-coder': 262144,
    'helicone/qwen3-coder-30b-a3b-instruct': 262144,
    'qwen3-next-80b-a3b-instruct': 262000,
    'helicone/qwen3-next-80b-a3b-instruct': 262000,
    'qwen3-vl-235b-a22b-instruct': 256000,
    'helicone/qwen3-vl-235b-a22b-instruct': 256000,
    'claude-3-haiku-20240307': 200000,
    'helicone/claude-3-haiku-20240307': 200000,
    'claude-opus-4-1-20250805': 200000,
    'helicone/claude-opus-4-1-20250805': 200000,
    'claude-4.5-opus': 200000,
    'helicone/claude-4.5-opus': 200000,
    'claude-3.5-sonnet-v2': 200000,
    'helicone/claude-3.5-sonnet-v2': 200000,
    'hetzner/Qwen3.8-27B': 262144,
    'hetzner/Qwen/Qwen3.6-35B-A3B-FP8': 262144,
    'hpc-ai/anthropic/claude-opus-4.7': 1000000,
    'hpc-ai/openai/gpt-5.5': 1050000,
    'hpc-ai/zai-org/glm-5.2': 1048576,
    'hpc-ai/deepseek/deepseek-v4-flash': 1048576,
    'hpc-ai/deepseek/deepseek-v4-pro': 1002000,
    'moonshotai/kimi-k2.7-code': 256000,
    'hpc-ai/moonshotai/kimi-k2.7-code': 256000,
    'moonshotai/kimi-k2.5': 256000,
    'hpc-ai/moonshotai/kimi-k2.5': 256000,
    'zai-org/glm-5.1': 202000,
    'hpc-ai/zai-org/glm-5.1': 202000,
    'deepseek-v4.1-flash': 1048576,
    'hyper/deepseek-v4.1-flash': 1048576,
    'hyper/kimi-k3': 1048576,
    'hyper/glm-5.3-flash': 1048576,
    'hyper/inkling': 1048576,
    'hyper/qwen3.7-max': 1000000,
    'hyper/deepseek-v4-pro-0813': 1000000,
    'hyper/deepseek-v4-flash-0731': 1000000,
    'qwen3.8-27b': 1000000,
    'hyper/qwen3.8-27b': 1000000,
    'qwen3-coder-plus': 256000,
    'qwen3-235b-a22b-instruct': 256000,
    'deepseek-r1': 128000,
    'qwen3-235b-a22b-thinking-2507': 256000,
    'kimi-k2-0905': 256000,
    'qwen3-vl-plus': 256000,
    'qwen3-max-preview': 256000,
    'qwen3-max': 256000,
    'anthropic/claude-opus-4-5': 200000,
    'mercury-2.5': 260000,
    'inception/mercury-2.5': 260000,
    'mercury-2': 128000,
    'inception/mercury-2': 128000,
    'mercury-edit-2': 32000,
    'inception/mercury-edit-2': 32000,
    'deepseek-ai/DeepSeek-V4-Flash-0731': 1048576,
    'moonshotai/Kimi-K2.7-Code': 262144,
    'kimi-k3:fast': 1048576,
    'inco/kimi-k3:fast': 1048576,
    'minimax-m3': 1048576,
    'inco/minimax-m3': 1048576,
    'minimax-m3:fast': 1048576,
    'inco/minimax-m3:fast': 1048576,
    'deepseek-v4.1-flash:fast': 1000000,
    'inco/deepseek-v4.1-flash:fast': 1000000,
    'glm-5.3:fast': 1000000,
    'inco/glm-5.3:fast': 1000000,
    'glm-5.3-flash:fast': 1000000,
    'inco/glm-5.3-flash:fast': 1000000,
    'inco/glm-5.3': 1000000,
    'infer/gpt-5.6-sol:official': 271999,
    'infer/gpt-6-astra:official': 271999,
    'qwen/qwen-2.5-7b-vision-instruct': 125000,
    'meta/llama-3.1-8b-instruct': 16000,
    'meta/llama-3.2-3b-instruct': 16000,
    'meta/llama-3.2-1b-instruct': 16000,
    'meta/llama-3.2-11b-vision-instruct': 16000,
    'mistral/mistral-nemo-12b-instruct': 16000,
    'google/gemma-3': 125000,
    'osmosis/osmosis-structure-0.6b': 4000,
    'Qwen3-Coder-Next-FP8-no-thinking': 260000,
    'Qwen3-Coder-Next-FP8': 256144,
    'Devstral-2-123B-Instruct-2512-int4-AutoRound': 128000,
    'mimo-v25': 1000000,
    'gemma-4-31B-it-fp8': 262144,
    'Qwen3.6-27B-FP8': 262144,
    'Agents-A1': 262000,
    'io-net/meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8': 430000,
    'io-net/Qwen/Qwen3-Next-80B-A3B-Instruct': 262144,
    'io-net/deepseek-ai/DeepSeek-R1-0528': 128000,
    'mistralai/Mistral-Large-Instruct-2411': 128000,
    'io-net/mistralai/Mistral-Large-Instruct-2411': 128000,
    'mistralai/Mistral-Nemo-Instruct-2407': 128000,
    'io-net/mistralai/Mistral-Nemo-Instruct-2407': 128000,
    'io-net/meta-llama/Llama-3.3-70B-Instruct': 128000,
    'Intel/Qwen3-Coder-480B-A35B-Instruct-int4-mixed-ar': 106000,
    'io-net/Intel/Qwen3-Coder-480B-A35B-Instruct-int4-mixed-ar': 106000,
    'moonshotai/Kimi-K2-Instruct-0905': 32768,
    'io-net/moonshotai/Kimi-K2-Instruct-0905': 32768,
    'minimax/minimax-m3': 1048576,
    'iteracompute/minimax/minimax-m3': 1048576,
    'iteracompute/deepseek/deepseek-v4-pro-0813': 1048576,
    'iteracompute/moonshotai/kimi-k3': 1048576,
    'z-ai/glm-5.3-flash': 1048576,
    'iteracompute/z-ai/glm-5.3-flash': 1048576,
    'z-ai/glm-5.3': 1048576,
    'iteracompute/z-ai/glm-5.3': 1048576,
    'qwen/qwen3.8-2.4t-a95b': 970000,
    'iteracompute/qwen/qwen3.8-2.4t-a95b': 970000,
    'iteracompute/deepseek/deepseek-v4-flash-0731': 970000,
    'iteracompute/qwen/qwen3.8-27b': 327680,
    'Qwen3-VL-235B-A22B-Instruct': 129024,
    'jalapeno/Qwen3-VL-235B-A22B-Instruct': 129024,
    'Qwen3-Next-80B-A3B-Instruct': 129024,
    'jalapeno/Qwen3-Next-80B-A3B-Instruct': 129024,
    'jalapeno/DeepSeek-V4-Flash': 1048576,
    'GLM-5.2': 1048576,
    'jalapeno/GLM-5.2': 1048576,
    'jalapeno/Kimi-K3': 1048576,
    'jalapeno/DeepSeek-V4-Pro': 1048576,
    'jalapeno/MiniMax-M3': 524288,
    'Kimi-K2.7-Code': 271360,
    'jalapeno/Kimi-K2.7-Code': 271360,
    'gpt-5-chat-latest': 400000,
    'qwen/qwen3-coder-next': 262144,
    'qwen/qwen3-coder-480b-a35b-instruct': 262144,
    'claude-opus-4-20250514': 200000,
    'claude-sonnet-4-5-20250929': 1000000,
    'claude-sonnet-4-20250514': 200000,
    'gpt-5-6-terra': 1050000,
    'gpt-5-6-sol': 1050000,
    'kilo/qwen/qwen3-coder-plus': 1000000,
    'kilo/qwen/qwen3-coder-flash': 1000000,
    '~anthropic/claude-fable-latest': 1000000,
    'kilo/~anthropic/claude-fable-latest': 1000000,
    '~anthropic/claude-opus-latest': 1000000,
    'kilo/~anthropic/claude-opus-latest': 1000000,
    '~anthropic/claude-sonnet-latest': 1000000,
    'kilo/~anthropic/claude-sonnet-latest': 1000000,
    'kilo/anthropic/claude-opus-4.8': 1000000,
    'kilo/anthropic/claude-opus-4.7': 1000000,
    'kilo/anthropic/claude-opus-5': 1000000,
    'kimi-for-coding': 1048576,
    'kimi-code-plan-cn/kimi-for-coding': 1048576,
    k3: 1048576,
    'kimi-code-plan-cn/k3': 1048576,
    'kimi-for-coding-highspeed': 262144,
    'kimi-code-plan-cn/kimi-for-coding-highspeed': 262144,
    'k3-256k': 262144,
    'kimi-code-plan-cn/k3-256k': 262144,
    'kimi-code-plan-global/kimi-for-coding': 1048576,
    'kimi-code-plan-global/k3': 1048576,
    'kimi-code-plan-global/kimi-for-coding-highspeed': 262144,
    'kimi-code-plan-global/k3-256k': 262144,
    'kimi-code-plan/kimi-for-coding': 1048576,
    'kimi-code-plan/k3': 1048576,
    'kimi-code-plan/kimi-for-coding-highspeed': 262144,
    'kimi-code-plan/k3-256k': 262144,
    'kosmik/qwen/qwen3.8-27b': 262144,
    'minimaxai/minimax-m3': 1048576,
    'moonshotai/kimi-k2.6': 262144,
    'cerebras-llama-4-scout-17b-16e-instruct': 128000,
    'llama-4-maverick-17b-128e-instruct-fp8': 128000,
    'groq-llama-4-maverick-17b-128e-instruct': 128000,
    'llama-4-scout-17b-16e-instruct-fp8': 128000,
    'cerebras-llama-4-maverick-17b-128e-instruct': 128000,
    'llama-3.3-8b-instruct': 128000,
    'llmgateway/claude-sonnet-4-6': 1000000,
    'llmgateway/qwen3-coder-plus': 1000000,
    'llmgateway/qwen3-coder-flash': 1000000,
    'claude-opus-5-5': 1000000,
    'llmgateway/claude-opus-5-5': 1000000,
    'llmgateway/claude-opus-5': 1000000,
    'llmgateway/claude-fable-5-1': 1000000,
    'llmgateway/claude-opus-4-6': 1000000,
    'llmgateway/claude-opus-4-7': 1000000,
    'vertex-anthropic/claude-sonnet-4-6': 1000000,
    'llmgateway-providers/vertex-anthropic/claude-sonnet-4-6': 1000000,
    'vertex-anthropic/claude-opus-4-6': 1000000,
    'llmgateway-providers/vertex-anthropic/claude-opus-4-6': 1000000,
    'vertex-anthropic/claude-opus-4-7': 1000000,
    'llmgateway-providers/vertex-anthropic/claude-opus-4-7': 1000000,
    'vertex-anthropic/claude-sonnet-5': 1000000,
    'llmgateway-providers/vertex-anthropic/claude-sonnet-5': 1000000,
    'alibaba/qwen3-coder-plus': 1000000,
    'llmgateway-providers/alibaba/qwen3-coder-plus': 1000000,
    'alibaba/qwen3-coder-flash': 1000000,
    'llmgateway-providers/alibaba/qwen3-coder-flash': 1000000,
    'aws-bedrock/claude-sonnet-4-6': 1000000,
    'llmgateway-providers/aws-bedrock/claude-sonnet-4-6': 1000000,
    'aws-bedrock/claude-opus-5': 1000000,
    'llmgateway-providers/aws-bedrock/claude-opus-5': 1000000,
    'nvidia/Qwen3.8-27B-NVFP4': 262144,
    'publicai/apertus-8b-instruct': 65536,
    'publicai/apertus-70b-instruct': 65536,
    'google/gemini-2.5-flash-lite': 1048576,
    'meta/muse-spark-1.2-contributor': 1048576,
    'qwen/qwen3.6-plus': 1000000,
    'qwen/qwen-flash': 1000000,
    'LongCat-2.0': 1000000,
    'longcat/LongCat-2.0': 1000000,
    'lucidquery-nexus-coder': 250000,
    'lucidquery-agi-01-frontier': 300000,
    'lucidquery-agi-01-swift': 300000,
    'lucidnova-rf1-100b': 120000,
    'Qwen/Qwen2.5-VL-32B-Instruct': 16384,
    'Qwen/Qwen3.5-Plus': 1000000,
    'moonshotai/Kimi-K2-Thinking': 262144,
    'moonshotai/Kimi-K2.5': 262144,
    'deepseek-r1-0528': 164000,
    'merge-gateway/qwen/qwen3-coder-plus': 1000000,
    'merge-gateway/qwen/qwen3-coder-flash': 1000000,
    'merge-gateway/anthropic/claude-sonnet-4-6': 1000000,
    'merge-gateway/anthropic/claude-opus-5-5': 1000000,
    'merge-gateway/anthropic/claude-opus-5': 1000000,
    'merge-gateway/anthropic/claude-fable-5-1': 1000000,
    'merge-gateway/anthropic/claude-opus-4-6': 1000000,
    'merge-gateway/anthropic/claude-opus-4-7': 1000000,
    'qwen/qwen3.5-9b': 262144,
    'qwen/qwen3.5-27b': 262144,
    'qwen/qwen3.5-35b-a3b': 262144,
    'qwen/qwen3.5-397b-a17b': 262144,
    'qwen/qwen3.5-122b-a10b': 262144,
    'GLM-4.7': 204800,
    'thinkingmachines/Inkling-NVFP4': 1048576,
    'modal/thinkingmachines/Inkling-NVFP4': 1048576,
    'modal/moonshotai/Kimi-K3': 1048576,
    'Qwen/Qwen3.8-2.4T-A95B': 1010000,
    'modal/Qwen/Qwen3.8-2.4T-A95B': 1010000,
    'modal/zai-org/GLM-5.3-Flash': 1000000,
    'Qwen/Qwen3-30B-A3B-Instruct-2507': 262144,
    'modelscope/Qwen/Qwen3-30B-A3B-Instruct-2507': 262144,
    'Qwen/Qwen3-Coder-30B-A3B-Instruct': 262144,
    'modelscope/Qwen/Qwen3-Coder-30B-A3B-Instruct': 262144,
    'modelscope/Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'Qwen/Qwen3-235B-A22B-Thinking-2507': 262144,
    'modelscope/Qwen/Qwen3-235B-A22B-Thinking-2507': 262144,
    'Qwen/Qwen3-30B-A3B-Thinking-2507': 262144,
    'modelscope/Qwen/Qwen3-30B-A3B-Thinking-2507': 262144,
    'ZhipuAI/GLM-4.6': 202752,
    'modelscope/ZhipuAI/GLM-4.6': 202752,
    'ZhipuAI/GLM-4.5': 131072,
    'modelscope/ZhipuAI/GLM-4.5': 131072,
    'morph-v3-large': 32000,
    'morph/morph-v3-large': 32000,
    auto: 32000,
    'morph/auto': 32000,
    'morph-v3-fast': 16000,
    'morph/morph-v3-fast': 16000,
    'glm5.3': 1000000,
    'glm5.3-flash': 1000000,
    'qwen3.6': 262144,
    gemma4: 262144,
    'qwen3.8-flash': 262144,
    'openai/gpt-chat-latest': 1050000,
    'nano-gpt/openai/gpt-chat-latest': 1050000,
    'nano-gpt/anthropic/claude-opus-4.8': 1000000,
    'anthropic/claude-sonnet-4:thinking:8192': 1000000,
    'nano-gpt/anthropic/claude-sonnet-4:thinking:8192': 1000000,
    'anthropic/claude-opus-4.6:thinking': 1000000,
    'nano-gpt/anthropic/claude-opus-4.6:thinking': 1000000,
    'anthropic/claude-sonnet-4:thinking:1024': 1000000,
    'nano-gpt/anthropic/claude-sonnet-4:thinking:1024': 1000000,
    'nano-gpt/anthropic/claude-fable-latest': 1000000,
    'nano-gpt/anthropic/claude-opus-4.7': 1000000,
    'nano-gpt/anthropic/claude-opus-5': 1000000,
    'nearai/anthropic/claude-sonnet-4-6': 1000000,
    'nearai/anthropic/claude-opus-4-7': 1000000,
    'nearai/anthropic/claude-opus-4-6': 200000,
    'nearai/anthropic/claude-haiku-4-5': 200000,
    'nearai/anthropic/claude-sonnet-4-5': 200000,
    'Qwen/Qwen3-VL-30B-A3B-Instruct': 16384,
    'nearai/Qwen/Qwen3-VL-30B-A3B-Instruct': 16384,
    'nearai/openai/gpt-5.4': 1050000,
    'nearai/openai/gpt-5.5': 1050000,
    'nebius/Qwen/Qwen3-30B-A3B-Instruct-2507': 262144,
    'nebius/Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'nebius/deepseek-ai/DeepSeek-V4-Pro': 1048576,
    'nvidia/Nemotron-3_5-Lightning': 1048576,
    'nebius/nvidia/Nemotron-3_5-Lightning': 1048576,
    'nvidia/Nemotron-3-Ultra-550b-a55b': 1048576,
    'nebius/nvidia/Nemotron-3-Ultra-550b-a55b': 1048576,
    'nebius/zai-org/GLM-5.2': 1048576,
    'nebius/MiniMaxAI/MiniMax-M3': 1048576,
    'nebius/moonshotai/Kimi-K3': 1048576,
    'neosmith.intelligent-maestro': 1000000,
    'neosmith.intelligent-basic': 1000000,
    'neosmith.intelligent-pro': 1000000,
    'neosmith.neolite': 512000,
    'glm-5.3-flash-flex': 1048560,
    'glm-5.3-flex': 1048560,
    'glm-5.2-flex': 1048560,
    'deepseek-v4-flash-speed': 1048560,
    'novita-ai/qwen/qwen3-coder-next': 262144,
    'novita-ai/qwen/qwen3-coder-480b-a35b-instruct': 262144,
    'kwaipilot/kat-coder-pro': 256000,
    'novita-ai/kwaipilot/kat-coder-pro': 256000,
    'deepseek/deepseek-r1-0528': 163840,
    'novita-ai/deepseek/deepseek-r1-0528': 163840,
    'qwen/qwen3-coder-30b-a3b-instruct': 160000,
    'novita-ai/qwen/qwen3-coder-30b-a3b-instruct': 160000,
    'qwen/qwen3-next-80b-a3b-instruct': 131072,
    'novita-ai/qwen/qwen3-next-80b-a3b-instruct': 131072,
    'qwen/qwen3-vl-8b-instruct': 131072,
    'novita-ai/qwen/qwen3-vl-8b-instruct': 131072,
    'qwen/qwen3-vl-30b-a3b-instruct': 131072,
    'novita-ai/qwen/qwen3-vl-30b-a3b-instruct': 131072,
    'bailian/qwen3-coder-plus': 1048576,
    'ofox/bailian/qwen3-coder-plus': 1048576,
    'ofox/qwen/qwen3-coder-plus': 1000000,
    'ofox/qwen/qwen3-coder-flash': 1000000,
    'bailian/qwen3-coder-flash': 1000000,
    'ofox/bailian/qwen3-coder-flash': 1000000,
    'ofox/anthropic/claude-opus-4.8': 1000000,
    'ofox/anthropic/claude-opus-4.7': 1000000,
    'ofox/anthropic/claude-opus-5': 1000000,
    'ofox/anthropic/claude-sonnet-4.6': 1000000,
    'deepseek-v4-flash:0731': 1048576,
    'ollama-cloud/deepseek-v4-flash:0731': 1048576,
    'ollama-cloud/deepseek-v4-flash': 1048576,
    'deepseek-v4-pro:0813': 1048576,
    'ollama-cloud/deepseek-v4-pro:0813': 1048576,
    'ollama-cloud/deepseek-v4.1-flash': 1048576,
    'nemotron-3-nano:30b': 1048576,
    'ollama-cloud/nemotron-3-nano:30b': 1048576,
    'ollama-cloud/kimi-k3': 1048576,
    'ollama-cloud/deepseek-v4-pro': 1048576,
    'ollama-cloud/glm-5.3': 1048576,
    'opencode/claude-sonnet-4-6': 1000000,
    'opencode/claude-opus-5-5': 1000000,
    'opencode/claude-opus-5': 1000000,
    'opencode/claude-fable-5-1': 1000000,
    'opencode/claude-opus-4-6': 1000000,
    'opencode/claude-opus-4-7': 1000000,
    'opencode/claude-fable-5': 1000000,
    'opencode/claude-sonnet-4-5': 1000000,
    'opencode-go/gpt-5.6-luna': 1050000,
    'opencode-go/muse-spark-1.2-contributor': 1048576,
    'mimo-v2.6-pro': 1048576,
    'opencode-go/mimo-v2.6-pro': 1048576,
    'opencode-go/kimi-k3': 1048576,
    'opencode-go/muse-spark-1.3-contributor': 1048576,
    'opencode-go/mimo-v2-pro': 1048576,
    'mimo-v2.6-flash': 1048576,
    'opencode-go/mimo-v2.6-flash': 1048576,
    'opencode-go/mimo-v2.5-pro': 1048576,
    'deepseek-ai/deepseek-v4-flash-0731': 1000000,
    'openreason/deepseek-ai/deepseek-v4-flash-0731': 1000000,
    'openreason/moonshotai/kimi-k2.7-code': 262144,
    'openreason/openai/gpt-oss-120b': 131072,
    'opper/claude-sonnet-4-6': 1000000,
    'opper/claude-opus-5': 1000000,
    'opper/claude-fable-5-1': 1000000,
    'opper/claude-opus-4-6': 1000000,
    'opper/claude-opus-4-7': 1000000,
    'opper/claude-fable-5': 1000000,
    'opper/claude-opus-4-8': 1000000,
    'opper/claude-sonnet-5': 1000000,
    'orcarouter/anthropic/claude-opus-4.8': 1000000,
    'orcarouter/anthropic/claude-opus-4.7': 1000000,
    'orcarouter/anthropic/claude-opus-5': 1000000,
    'orcarouter/anthropic/claude-sonnet-4.6': 1000000,
    'orcarouter/anthropic/claude-opus-4.6': 1000000,
    'orcarouter/anthropic/claude-fable-5': 1000000,
    'orcarouter/anthropic/claude-sonnet-4.5': 1000000,
    'orcarouter/anthropic/claude-sonnet-5': 1000000,
    'ovhcloud/qwen3-coder-30b-a3b-instruct': 262144,
    'ovhcloud/mistral-small-3.2-24b-instruct-2506': 131072,
    'meta-llama-3_3-70b-instruct': 131072,
    'ovhcloud/meta-llama-3_3-70b-instruct': 131072,
    'mistral-nemo-instruct-2407': 65536,
    'ovhcloud/mistral-nemo-instruct-2407': 65536,
    'mistral-7b-instruct-v0.3': 65536,
    'ovhcloud/mistral-7b-instruct-v0.3': 65536,
    'qwen3.5-9b': 262144,
    'ovhcloud/qwen3.5-9b': 262144,
    'ovhcloud/qwen3.8-27b': 262144,
    'qwen3.5-397b-a17b': 262144,
    'ovhcloud/qwen3.5-397b-a17b': 262144,
    'qwen3-coder:30b': 262144,
    'pendra/qwen3-coder:30b': 262144,
    'pendra/deepseek-v4-flash': 1000000,
    'qwen3.6:27b': 262144,
    'pendra/qwen3.6:27b': 262144,
    'pendra/glm-4.7-flash': 200000,
    'gpt-oss:120b': 131072,
    'pendra/gpt-oss:120b': 131072,
    'llama3.3:70b': 128000,
    'pendra/llama3.3:70b': 128000,
    'perplexity-agent/anthropic/claude-opus-4-7': 1000000,
    'perplexity-agent/anthropic/claude-sonnet-4-6': 200000,
    'perplexity-agent/anthropic/claude-opus-4-5': 200000,
    'perplexity-agent/anthropic/claude-opus-4-6': 200000,
    'perplexity-agent/anthropic/claude-haiku-4-5': 200000,
    'perplexity-agent/anthropic/claude-sonnet-4-5': 200000,
    'xai/grok-4-1-fast-non-reasoning': 2000000,
    'perplexity-agent/xai/grok-4-1-fast-non-reasoning': 2000000,
    'perplexity-agent/openai/gpt-5.4': 1050000,
    'pioneer/claude-sonnet-4-6': 1000000,
    'claude-opus-5-fast': 1000000,
    'pioneer/claude-opus-5-fast': 1000000,
    'pioneer/claude-opus-5': 1000000,
    'pioneer/claude-opus-4-6': 1000000,
    'pioneer/claude-opus-4-7': 1000000,
    'pioneer/claude-fable-5': 1000000,
    'claude-3-7-sonnet-latest': 200000,
    'pioneer/claude-3-7-sonnet-latest': 1000000,
    'pioneer/claude-sonnet-4-5': 1000000,
    'poe/anthropic/claude-opus-4.8': 1048576,
    'poe/anthropic/claude-opus-4.7': 1048576,
    'poe/anthropic/claude-sonnet-4.6': 983040,
    'poe/anthropic/claude-opus-4.6': 983040,
    'poe/anthropic/claude-sonnet-4.5': 983040,
    'poe/anthropic/claude-sonnet-4': 983040,
    'anthropic/claude-sonnet-3.7': 196608,
    'poe/anthropic/claude-sonnet-3.7': 196608,
    'poe/anthropic/claude-opus-4.1': 196608,
    'claude-opus-4-5-20251101': 200000,
    'gpt-5.2-codex': 400000,
    'gpt-5.2': 400000,
    'qiniu-ai/qwen3-235b-a22b-instruct-2507': 262144,
    'qwen3-coder-480b-a35b-instruct': 262000,
    'qiniu-ai/qwen3-coder-480b-a35b-instruct': 262000,
    'claude-3.5-sonnet': 200000,
    'qiniu-ai/claude-3.5-sonnet': 200000,
    'qiniu-ai/claude-4.5-opus': 200000,
    'claude-4.0-opus': 200000,
    'qiniu-ai/claude-4.0-opus': 200000,
    'claude-4.1-opus': 200000,
    'qiniu-ai/claude-4.1-opus': 200000,
    'claude-3.5-haiku': 200000,
    'qiniu-ai/claude-3.5-haiku': 200000,
    'claude-3.7-sonnet': 200000,
    'qiniu-ai/claude-3.7-sonnet': 200000,
    'gemma4-31b': 262144,
    'qvac/gemma4-31b': 262144,
    'qwen3.6-27b': 262144,
    'qvac/qwen3.6-27b': 262144,
    'qwen3.6-35b-a3b': 262144,
    'qvac/qwen3.6-35b-a3b': 262144,
    'gpt-oss-20b': 131072,
    'qvac/gpt-oss-20b': 131072,
    'qvac/gpt-oss-120b': 131072,
    'qvac/qwen3.5-9b': 32768,
    'qwen3.5-0.8b': 32768,
    'qvac/qwen3.5-0.8b': 32768,
    'qwen3.5-4b': 32768,
    'qvac/qwen3.5-4b': 32768,
    'qwen3-coder-next': 262144,
    'regolo-ai/qwen3-coder-next': 262144,
    'regolo-ai/llama-3.3-70b-instruct': 128000,
    'regolo-ai/qwen3.5-9b': 262144,
    'qwen3.5-122b': 262144,
    'regolo-ai/qwen3.5-122b': 262144,
    'mistral-small-4-119b': 256000,
    'regolo-ai/mistral-small-4-119b': 256000,
    'regolo-ai/gpt-oss-20b': 128000,
    'regolo-ai/gpt-oss-120b': 128000,
    'regolo-ai/qwen3.8-27b': 120000,
    'requesty/claude-sonnet-4-6': 1000000,
    'claude-opus-4-7@eu': 1000000,
    'requesty/claude-opus-4-7@eu': 1000000,
    'requesty/claude-opus-5-5': 1000000,
    'claude-fable-5.1@eu': 1000000,
    'requesty/claude-fable-5.1@eu': 1000000,
    'claude-opus-4-6@eu': 1000000,
    'requesty/claude-opus-4-6@eu': 1000000,
    'requesty/claude-opus-5': 1000000,
    'claude-sonnet-5@eu': 1000000,
    'requesty/claude-sonnet-5@eu': 1000000,
    'claude-fable-5@eu': 1000000,
    'requesty/claude-fable-5@eu': 1000000,
    'runinfra/deepseek-ai/DeepSeek-V4-Flash-0731': 1048576,
    'deepseek-ai/DeepSeek-V4-Pro-0813': 1048576,
    'runinfra/deepseek-ai/DeepSeek-V4-Pro-0813': 1048576,
    'runinfra/zai-org/GLM-5.3-Flash': 1048576,
    'ornith-ai/Ornith-1.5-35B-A3B': 262144,
    'runinfra/ornith-ai/Ornith-1.5-35B-A3B': 262144,
    'Inferact/Qwen3.8-2.4T-A95B-NVFP4': 262144,
    'runinfra/Inferact/Qwen3.8-2.4T-A95B-NVFP4': 262144,
    'nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16': 262144,
    'runinfra/nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16': 262144,
    'runinfra/Qwen/Qwen3.8-27B': 262144,
    'salad-cloud/qwen3.6-35b-a3b': 262144,
    'scaleway/qwen3-235b-a22b-instruct-2507': 260000,
    'scaleway/qwen3-coder-30b-a3b-instruct': 128000,
    'scaleway/mistral-small-3.2-24b-instruct-2506': 128000,
    'scaleway/llama-3.3-70b-instruct': 100000,
    'gemma-4-26b-a4b-it': 256000,
    'scaleway/gemma-4-26b-a4b-it': 256000,
    'scaleway/deepseek-v4-flash-0731': 256000,
    'scaleway/glm-5.2': 256000,
    'scaleway/qwen3.5-397b-a17b': 256000,
    'Qwen3.8-Max': 1000000,
    'Qwen/Qwen3-VL-235B-A22B-Instruct-FP8': 218000,
    'stackit/Qwen/Qwen3-VL-235B-A22B-Instruct-FP8': 218000,
    'cortecs/Llama-3.3-70B-Instruct-FP8-Dynamic': 128000,
    'stackit/cortecs/Llama-3.3-70B-Instruct-FP8-Dynamic': 128000,
    'Qwen/Qwen3.6-27B': 262144,
    'stackit/Qwen/Qwen3.6-27B': 262144,
    'openai/gpt-oss-20b': 131072,
    'stackit/openai/gpt-oss-20b': 131072,
    'stackit/openai/gpt-oss-120b': 131000,
    'intfloat/e5-mistral-7b-instruct': 4096,
    'stackit/intfloat/e5-mistral-7b-instruct': 4096,
    'google/gemma-3-27b-it': 37000,
    'stackit/google/gemma-3-27b-it': 37000,
    'Qwen/Qwen3-VL-Embedding-8B': 32000,
    'stackit/Qwen/Qwen3-VL-Embedding-8B': 32000,
    standardcompute: 1000000,
    'standardcompute/standardcompute': 1000000,
    'subconscious/glm-5.2': 1000000,
    'subconscious/tim-qwen3.6-27b': 8192,
    'submodel/Qwen/Qwen3-235B-A22B-Instruct-2507': 262144,
    'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8': 262144,
    'submodel/Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8': 262144,
    'submodel/deepseek-ai/DeepSeek-R1-0528': 75000,
    'submodel/Qwen/Qwen3-235B-A22B-Thinking-2507': 262144,
    'zai-org/GLM-4.5-Air': 131072,
    'submodel/zai-org/GLM-4.5-Air': 131072,
    'zai-org/GLM-4.5-FP8': 131072,
    'submodel/zai-org/GLM-4.5-FP8': 131072,
    'submodel/openai/gpt-oss-120b': 131072,
    'deepseek-ai/DeepSeek-V3-0324': 75000,
    'submodel/deepseek-ai/DeepSeek-V3-0324': 75000,
    'hf:deepseek-ai/DeepSeek-V4.1-Flash': 524288,
    'synthetic/hf:deepseek-ai/DeepSeek-V4.1-Flash': 524288,
    'hf:MiniMaxAI/MiniMax-M3': 524288,
    'synthetic/hf:MiniMaxAI/MiniMax-M3': 524288,
    'hf:moonshotai/Kimi-K3': 524288,
    'synthetic/hf:moonshotai/Kimi-K3': 524288,
    'hf:zai-org/GLM-5.2': 524288,
    'synthetic/hf:zai-org/GLM-5.2': 524288,
    'hf:zai-org/GLM-5.3-Flash': 524288,
    'synthetic/hf:zai-org/GLM-5.3-Flash': 524288,
    'hf:moonshotai/Kimi-K2.7-Code': 262144,
    'synthetic/hf:moonshotai/Kimi-K2.7-Code': 262144,
    'hf:Qwen/Qwen3.6-27B': 262144,
    'synthetic/hf:Qwen/Qwen3.6-27B': 262144,
    'hf:nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4': 262144,
    'synthetic/hf:nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4': 262144,
    'hy4-preview': 1024000,
    'tencent-tokenhub/hy4-preview': 1024000,
    hy3: 256000,
    'tencent-tokenhub/hy3': 256000,
    'hy3-preview': 256000,
    'tencent-tokenhub/hy3-preview': 256000,
    'deepseek/deepseek-v4.1-flash': 1048576,
    'agent-max': 1000000,
    'the-grid-ai/agent-max': 1000000,
    'text-max': 1000000,
    'the-grid-ai/text-max': 1000000,
    'code-max': 1000000,
    'the-grid-ai/code-max': 1000000,
    'agent-prime': 196608,
    'the-grid-ai/agent-prime': 196608,
    'code-prime': 196608,
    'the-grid-ai/code-prime': 196608,
    'text-prime': 196608,
    'the-grid-ai/text-prime': 196608,
    'text-standard': 128000,
    'the-grid-ai/text-standard': 128000,
    'code-standard': 128000,
    'the-grid-ai/code-standard': 128000,
    'deepseek-v4-1-flash': 1048576,
    'tinfoil/deepseek-v4-1-flash': 1048576,
    'glm-5-3': 1048576,
    'tinfoil/glm-5-3': 1048576,
    'glm-5-3-flash': 1048576,
    'tinfoil/glm-5-3-flash': 1048576,
    'tinfoil/gemma4-31b': 262144,
    'tinfoil/kimi-k3': 262144,
    'gpt-oss-safeguard-120b': 131072,
    'tinfoil/gpt-oss-safeguard-120b': 131072,
    'tinfoil/gpt-oss-120b': 131072,
    'llama3-3-70b': 131072,
    'tinfoil/llama3-3-70b': 131072,
    'z-ai/glm-5.3-free': 1000000,
    'umans-coder': 1048576,
    'umans-kimi-k3': 1048576,
    'umans-deepseek-v4-flash-0731': 1048576,
    'umans-glm-5.3-flash': 1048576,
    'umans-deepseek-v4-pro-0813': 1048576,
    'umans-flash': 262144,
    'gpt-5.4:free': 1050000,
    'gpt-5.5:free': 1050000,
    'venice/claude-sonnet-4-6': 1000000,
    'venice/claude-opus-5-5': 1000000,
    'venice/claude-opus-5-fast': 1000000,
    'venice/claude-opus-5': 1000000,
    'venice/claude-fable-5-1': 1000000,
    'venice/claude-opus-4-6': 1000000,
    'venice/claude-opus-4-7': 1000000,
    'venice/claude-fable-5': 1000000,
    'vercel/alibaba/qwen3-coder-plus': 1000000,
    'vercel/anthropic/claude-opus-4.8': 1000000,
    'anthropic/claude-opus-5-fast': 1000000,
    'vercel/anthropic/claude-opus-5-fast': 1000000,
    'vercel/anthropic/claude-opus-4.7': 1000000,
    'vercel/anthropic/claude-opus-5': 1000000,
    'anthropic/claude-opus-5.5-fast': 1000000,
    'vercel/anthropic/claude-opus-5.5-fast': 1000000,
    'vercel/anthropic/claude-sonnet-4.6': 1000000,
    'anthropic/claude-opus-5.5': 1000000,
    'vercel/anthropic/claude-opus-5.5': 1000000,
    'vivgrid/claude-opus-5': 1000000,
    'vivgrid/claude-fable-5-1': 1000000,
    'vivgrid/claude-fable-5': 1000000,
    'vivgrid/claude-sonnet-5': 1000000,
    'vivgrid/gpt-5.6-sol': 1050000,
    'gpt-6-astra': 1050000,
    'vivgrid/gpt-6-astra': 1050000,
    'vivgrid/gpt-5.6-luna': 1050000,
    'vivgrid/gpt-5.6-terra': 1050000,
    'deepseek-v4-pro-ga-260813': 1000000,
    'volcengine/deepseek-v4-pro-ga-260813': 1000000,
    'glm-5-2-260617': 1000000,
    'volcengine/glm-5-2-260617': 1000000,
    'glm-5-3-flash-260828': 1000000,
    'volcengine/glm-5-3-flash-260828': 1000000,
    'deepseek-v4-flash-ga-260731': 1000000,
    'volcengine/deepseek-v4-flash-ga-260731': 1000000,
    'doubao-seed-2-0-code-preview-260215': 262144,
    'volcengine/doubao-seed-2-0-code-preview-260215': 262144,
    'doubao-seed-2-0-lite-260428': 256000,
    'volcengine/doubao-seed-2-0-lite-260428': 256000,
    'doubao-seed-character-260628': 256000,
    'volcengine/doubao-seed-character-260628': 256000,
    'doubao-seed-2-0-mini-260428': 256000,
    'volcengine/doubao-seed-2-0-mini-260428': 256000,
    'XiaomiMiMo/MiMo-V2.5-Pro': 1048576,
    'vultr/XiaomiMiMo/MiMo-V2.5-Pro': 1048576,
    'vultr/deepseek-ai/DeepSeek-V4-Flash': 1000000,
    'vultr/zai-org/GLM-5.2-FP8': 393216,
    'nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16': 262144,
    'vultr/nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16': 262144,
    'nvidia/Nemotron-Cascade-2-30B-A3B': 262144,
    'vultr/nvidia/Nemotron-Cascade-2-30B-A3B': 262144,
    'Qwen/Qwen3.5-397B-A17B': 262144,
    'vultr/Qwen/Qwen3.5-397B-A17B': 262144,
    'vultr/Qwen/Qwen3.6-27B': 262144,
    'vultr/moonshotai/Kimi-K2.6': 262144,
    'glm5.2-fast': 1048576,
    'wafer.ai/glm5.2-fast': 1048576,
    'wafer.ai/GLM-5.2': 1048576,
    'wafer.ai/MiniMax-M3': 1048576,
    'wafer.ai/Kimi-K2.6': 262144,
    'wafer.ai/GLM-5.1': 202752,
    'meta-llama/Llama-3.1-8B-Instruct': 131072,
    'meta-llama/Llama-3.1-70B-Instruct': 131072,
    'JetBrains/Mellum2-12B-A2.5B-Instruct': 131072,
    'OpenPipe/Qwen3-14B-Instruct': 32768,
    'deepseek-ai/DeepSeek-V4.1-Flash': 1048576,
    'mistralai/mistral-small-3-1-24b-instruct-2503': 131072,
    'watsonx/mistralai/mistral-small-3-1-24b-instruct-2503': 131072,
    'meta-llama/llama-4-maverick-17b-128e-instruct-fp8': 131072,
    'watsonx/meta-llama/llama-4-maverick-17b-128e-instruct-fp8': 131072,
    'meta-llama/llama-3-3-70b-instruct': 131072,
    'watsonx/meta-llama/llama-3-3-70b-instruct': 131072,
    'ibm/granite-4-h-small': 131072,
    'watsonx/ibm/granite-4-h-small': 131072,
    'watsonx/openai/gpt-oss-120b': 131072,
    zdev: 1000000,
    'alibaba/qwen3.6-35b-a3b': 262144,
    'anthropic/claude-sonnet-5-free': 1000000,

    // Additional curated BYOK and models.dev mappings
    'DeepSeek-R1': 128000,
    'DeepSeek-V3': 128000,
    'deepseek-ai/DeepSeek-R1': 128000,
    'deepseek-ai/DeepSeek-V3': 128000,
    'deepseek-ai/DeepSeek-V3.1': 128000,
    'Meta-Llama-3.1-405B-Instruct': 128000,
    'Meta-Llama-3.1-8B-Instruct': 128000,
    'Meta-Llama-3.3-70B-Instruct': 128000,
    'Qwen/Qwen2.5-72B-Instruct': 131072,
    'Qwen/Qwen2.5-Coder-32B-Instruct': 131072,
    'Qwen2.5-Coder-32B-Instruct': 131072,
    'accounts/fireworks/models/deepseek-r1': 160000,
    'accounts/fireworks/models/deepseek-v3': 160000,
    'accounts/fireworks/models/deepseek-v4-flash-0731': 1048576,
    'accounts/fireworks/models/deepseek-v4-pro-0813': 1048576,
    'accounts/fireworks/models/glm-5p3-flash': 1048576,
    'accounts/fireworks/models/gpt-oss-120b': 131072,
    'accounts/fireworks/models/kimi-k3': 1048576,
    'accounts/fireworks/models/llama-v3p1-405b-instruct': 131072,
    'accounts/fireworks/models/llama-v3p3-70b-instruct': 131072,
    'accounts/fireworks/models/minimax-m3': 1048576,
    'accounts/fireworks/models/qwen2p5-72b-instruct': 131072,
    'accounts/fireworks/models/qwen2p5-coder-32b-instruct': 131072,
    'command-a-03-2025': 256000,
    'command-r-08-2024': 128000,
    'command-r-plus-08-2024': 128000,
    'gemma-4-31b': 262144,
    'groq/compound': 131072,
    'groq/compound-mini': 131072,
}

export const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
    ...catalogWindows,
    ...STATIC_MODEL_CONTEXT_WINDOWS,
}

export function getModelContextWindow(value: string): number {
    if (!value) return 100000
    if (MODEL_CONTEXT_WINDOWS[value]) {
        return MODEL_CONTEXT_WINDOWS[value]
    }
    const lower = value.toLowerCase()
    if (lower.includes('december-auto') || lower.includes('humans-r1')) return 1000000
    if (lower.includes('gemini')) return 1000000
    if (
        lower.includes('claude-5') ||
        lower.includes('opus-5') ||
        lower.includes('sonnet-5') ||
        lower.includes('fable-5') ||
        lower.includes('opus-4.8') ||
        lower.includes('opus-4-8') ||
        ((lower.includes('claude-4.7') ||
            lower.includes('claude-4-7') ||
            lower.includes('claude-4.6') ||
            lower.includes('claude-4-6') ||
            lower.includes('claude-4.5') ||
            lower.includes('claude-4-5')) &&
            !lower.includes('haiku'))
    ) {
        return 1000000
    }
    if (lower.includes('claude')) return 200000
    if (lower.includes('grok-4.1-fast')) return 2000000
    if (lower.includes('grok-4.3') || lower.includes('grok-4.20')) return 1000000
    if (lower.includes('grok-build')) return 256000
    if (lower.includes('grok')) return 500000
    if (lower.includes('mimo-v2-flash') || lower.includes('mimo-v2-omni')) return 262144
    if (lower.includes('mimo')) return 1048576
    if (lower.includes('abliterated-model-large')) return 1000000
    if (lower.includes('abliterated-model')) return 262144
    if (lower.includes('agnes-2.5-pro') || lower.includes('agnes-2.5-pro-beta')) return 1000000
    if (lower.includes('agnes-3.0-flash') || lower.includes('agnes-2.5-flash')) return 512000
    if (lower.startsWith('agnes-') || lower.startsWith('agnes/')) return 512000
    if (
        lower.includes('ambient/large') ||
        lower.includes('glm-5.2-fp8') ||
        lower.includes('z-ai/glm-5.2')
    )
        return 202000
    if (lower.includes('glm5.3-754b')) return 524288

    // Solar / Upstage models
    if (lower.includes('solar-pro4')) return 524288
    if (lower.includes('solar-pro3')) return 131072
    if (lower.includes('solar-pro2')) return 65536
    if (lower.includes('solar-mini')) return 32768
    if (lower.includes('solar')) return 131072

    // Mistral family exceptions before generic mistral defaults
    if (lower.includes('mistral-large-2411')) return 131072
    if (lower.includes('mistral-medium-2505')) return 131072
    if (lower.includes('mistral-small-2506')) return 128000
    if (lower.includes('devstral-small')) return 128000
    if (lower.includes('devstral-medium-2507')) return 128000
    if (lower.includes('open-mixtral-8x22b') || lower.includes('mixtral-8x22b')) return 64000
    if (lower.includes('open-mixtral-8x7b') || lower.includes('mixtral-8x7b')) return 32000
    if (lower.includes('open-mistral-7b')) return 8000
    if (lower.includes('pixtral')) return 128000
    if (lower.includes('voxtral')) return 32000

    if (
        lower.includes('codestral') ||
        lower.includes('mistral-large') ||
        lower.includes('devstral') ||
        lower.includes('mistral-medium') ||
        lower.includes('mistral-small') ||
        lower.includes('command-a') ||
        lower.includes('qwen3.8-flash-next') ||
        lower.includes('qwen3-coder') ||
        lower.includes('trinity') ||
        lower.includes('inkling') ||
        lower.includes('kimi-k2') ||
        lower.includes('kimi-for-coding')
    ) {
        if (lower.includes('command-a-plus-05-2026')) return 128000
        return 262144
    }
    if (lower.includes('muse-spark') || lower.includes('muse')) return 1048576
    if (lower.includes('laguna-s')) return 1048576
    if (lower.includes('laguna')) return 262144
    if (lower.includes('fugu')) return 1000000
    if (lower.includes('namazu')) return 262144
    if (lower.includes('gpt-6')) return 1050000
    if (lower.includes('gpt-5.6') || lower.includes('gpt-5.5')) return 1050000
    if (lower.includes('gpt-5.4-mini') || lower.includes('gpt-5.4-nano')) return 400000
    if (lower.includes('gpt-5.4')) return 1050000
    if (lower.includes('gpt-5')) return 200000
    if (lower.includes('gpt-4.1')) return 1047576
    if (lower.includes('o4') || lower.includes('o3') || lower.includes('o1')) return 200000
    if (lower.includes('deepseek-v4')) return 1000000
    if (lower.includes('glm-5')) return 1000000
    if (lower.includes('qwen3.8-max') || lower.includes('qwen3.7-max') || lower.includes('kimi'))
        return 1000000
    if (
        lower.includes('minimax-m3') ||
        lower.includes('minimax-text-01') ||
        lower.includes('minimax-vl-01')
    )
        return 1000000
    if (lower.includes('minimax')) return 204800
    if (lower.includes('gpt-4.5')) return 128000
    if (lower.includes('gpt-4')) return 128000
    if (lower.includes('gpt-3.5')) return 16385
    if (lower.includes('sonar-pro')) return 200000
    if (lower.includes('deepseek') || lower.includes('glm')) return 128000
    if (
        lower.includes('llama-4') ||
        lower.includes('llama-3.3') ||
        lower.includes('llama-3.1') ||
        lower.includes('llama3.3') ||
        lower.includes('llama3.1') ||
        lower.includes('mistral-nemo') ||
        lower.includes('magistral') ||
        lower.includes('ministral') ||
        lower.includes('gpt-oss') ||
        lower.includes('sonar')
    ) {
        return 128000
    }
    if (
        lower.includes('qwen3') ||
        lower.includes('qwen2.5-coder') ||
        lower.includes('qwen2.5') ||
        lower.includes('qwen')
    ) {
        return 32768
    }
    if (lower.includes('codellama')) return 16384
    if (lower.includes('128k')) return 131072
    if (lower.includes('32k')) return 32768
    if (lower.includes('8192')) return 8192
    if (lower.includes('8k')) return 8192
    return 100000
}

export function supportsModelThinking(model?: string): boolean {
    if (!model) return false
    let lower = model.toLowerCase().replace(/\s+/g, '-')
    if (lower.startsWith('openai/')) {
        lower = lower.slice('openai/'.length)
    }
    if (lower.startsWith('anthropic/')) {
        lower = lower.slice('anthropic/'.length)
    }
    if (lower.startsWith('google/')) {
        lower = lower.slice('google/'.length)
    }
    if (lower.startsWith('deepseek/')) {
        lower = lower.slice('deepseek/'.length)
    }

    // Claude: the levels of the model, the same list the prompt box shows
    if (lower.startsWith('claude')) {
        return reasoningLevelsFor({ provider: 'anthropic', model: lower }).length > 0
    }

    // Explicit non-thinking models first
    if (
        lower.includes('claude-3-5') ||
        lower.includes('claude-3.5') ||
        lower.includes('claude-3-opus') ||
        lower.includes('claude-3-haiku') ||
        lower.includes('claude-2')
    ) {
        return false
    }

    if (
        lower === 'gpt-4o' ||
        lower === 'gpt-4o-mini' ||
        lower.startsWith('gpt-4o') ||
        lower.startsWith('gpt-4') ||
        lower.startsWith('gpt-3.5')
    ) {
        return false
    }

    if (
        lower.includes('gemini-1.5') ||
        lower.includes('gemini-1.0') ||
        lower === 'gemini-pro' ||
        lower === 'gemini-flash' ||
        (lower.includes('gemini-2.0-flash') && !lower.includes('thinking'))
    ) {
        return false
    }

    if (
        lower.includes('llama') ||
        lower.includes('mistral') ||
        lower.includes('codestral') ||
        lower.includes('ministral') ||
        lower.includes('magistral') ||
        lower.includes('devstral') ||
        lower.includes('sarvam') ||
        lower.includes('minimax') ||
        lower.includes('gemma') ||
        lower.includes('command-r')
    ) {
        if (
            !lower.includes('thinking') &&
            !lower.includes('reasoning') &&
            !lower.includes('reasoner')
        ) {
            return false
        }
    }

    // Known thinking / reasoning models. GPT-5 and gpt-oss take a reasoning effort
    if (lower.startsWith('gpt-5') || lower.startsWith('gpt-oss')) {
        return true
    }

    if (
        lower.startsWith('o1') ||
        lower.startsWith('o3') ||
        lower.startsWith('o4') ||
        lower.includes('/o1') ||
        lower.includes('/o3') ||
        lower.includes('/o4')
    ) {
        return true
    }

    if (
        lower.includes('claude-3-7') ||
        lower.includes('claude-3.7') ||
        lower.includes('claude-4') ||
        lower.includes('claude-opus-4') ||
        lower.includes('claude-sonnet-4') ||
        lower.includes('claude-haiku-4') ||
        lower.includes('claude-5') ||
        lower.includes('claude-fable-5') ||
        lower.includes('sonnet-5') ||
        lower.includes('opus-5')
    ) {
        return true
    }

    if (
        lower.includes('gemini-2.5') ||
        lower.includes('gemini-3') ||
        /^gemini-(flash|pro)(-lite)?-latest$/.test(lower) ||
        lower.includes('december-auto') ||
        lower.includes('humans-r1')
    ) {
        return true
    }

    if (
        lower.includes('deepseek-reasoner') ||
        lower.includes('deepseek-r1') ||
        lower.includes('r1-1776') ||
        lower.includes('deepseek-v4')
    ) {
        return true
    }

    if (
        lower.includes('glm-5') ||
        lower.includes('glm5') ||
        lower.includes('abliterated-model-large-v2')
    ) {
        return true
    }

    if (lower.includes('qwq')) {
        return true
    }

    if (lower.includes('thinking') || lower.includes('reasoning') || lower.includes('reasoner')) {
        return true
    }

    return false
}

export function isFixedReasoningModel(model?: string): boolean {
    if (!model) return false
    const lower = model.toLowerCase().replace(/\s+/g, '-')
    return (
        lower.includes('deepseek-reasoner') ||
        lower.includes('deepseek-r1') ||
        lower.includes('r1-1776') ||
        lower.includes('qwq')
    )
}

export function getReasoningSupportType(
    model?: string,
    baseURL?: string
): 'controllable' | 'fixed' | 'none' {
    if (!model) return 'none'
    if (!supportsModelThinking(model)) return 'none'
    if (isFixedReasoningModel(model)) return 'fixed'
    if (
        baseURL &&
        (baseURL.includes('deepseek.com') ||
            baseURL.includes('groq.com') ||
            baseURL.includes('mistral.ai') ||
            baseURL.includes('together.xyz') ||
            baseURL.includes('hyperbolic.xyz') ||
            baseURL.includes('hyperbolic.ai'))
    ) {
        return 'none'
    }
    return 'controllable'
}

export interface ProviderConfig<T> {
    id: string
    name: string
    baseUrl?: string
    auth?: Record<string, string>
    models: any[]
    api: T
}

export function createProvider<T>(
    config: ProviderConfig<T>,
    streamImpl: (
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ) => AsyncGenerator<ProviderStreamChunk, void, unknown>
): LLMProvider {
    return {
        id: config.id,
        api: config.api,
        stream: streamImpl,
    }
}

/**
 * D5 without a live list: the catalog default, else the first catalog model,
 * never one of `exclude` (the model that just failed). The cli refines this with the live list.
 */
export function pickCatalogModel(provider?: string, exclude: string[] = []): string | undefined {
    const normalized = (provider || '').toLowerCase().trim()
    const excluded = new Set(exclude.map((m) => m.toLowerCase().trim()))
    if (normalized === 'december' || normalized === 'december_proxy') {
        return excluded.has('december-auto') ? undefined : 'december-auto'
    }
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const entry = MODEL_CATALOG.providers[canonical]
    const candidates = [entry?.defaultModel, ...(entry?.models || []).map((m) => m?.id)]
    return candidates.find((id) => id && !excluded.has(id.toLowerCase()))
}

export function getDefaultModelForProvider(provider?: string): string {
    const normalized = (provider || '').toLowerCase().trim()
    if (normalized === 'december' || normalized === 'december_proxy') {
        return 'december-auto'
    }
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const entry = MODEL_CATALOG.providers[canonical]
    if (entry && entry.defaultModel) {
        return entry.defaultModel
    }
    if (entry && Array.isArray(entry.models) && entry.models.length > 0 && entry.models[0]) {
        return entry.models[0].id
    }
    return 'gemini-3.8-flash'
}
