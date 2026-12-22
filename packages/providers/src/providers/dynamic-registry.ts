import { PROVIDER_REGISTRY } from '@december/shared'

import { azureProvider } from './azure.ts'
import { bedrockProvider } from './bedrock.ts'
import { cloudflareProvider } from './cloudflare.ts'
import { OpenAIProvider, openaiProvider } from './openai.ts'
import { vertexProvider } from './vertex.ts'
import { watsonxProvider } from './watsonx.ts'

import type { LLMProvider } from '../types.ts'

export interface DynamicEndpoint {
    id: string
    baseURL: string
    envVar?: string
    defaultHeaders?: Record<string, string>
    sessionHeader?: string
}

const REGISTRY_DYNAMIC_ENDPOINTS: Record<string, DynamicEndpoint> = {}
for (const entry of PROVIDER_REGISTRY) {
    if (
        entry.baseURL &&
        (entry.protocol === 'openai' ||
            entry.protocol === 'anthropic' ||
            entry.protocol === 'watsonx') &&
        entry.id !== 'openai' &&
        entry.id !== 'anthropic' &&
        entry.id !== 'ollama'
    ) {
        REGISTRY_DYNAMIC_ENDPOINTS[entry.id] = {
            id: entry.id,
            baseURL: entry.baseURL,
            ...(entry.envVar ? { envVar: entry.envVar } : {}),
            ...(entry.defaultHeaders ? { defaultHeaders: entry.defaultHeaders } : {}),
            ...(entry.sessionHeader ? { sessionHeader: entry.sessionHeader } : {}),
        }
    }
}

export const DYNAMIC_ENDPOINTS: Record<string, DynamicEndpoint> = {
    ...REGISTRY_DYNAMIC_ENDPOINTS,
    'kimi-code-plan-cn': {
        id: 'kimi-code-plan-cn',
        baseURL: 'https://api.kimi.com/coding/v1',
        envVar: 'KIMI_API_KEY',
    },
    'kimi-code-plan-global': {
        id: 'kimi-code-plan-global',
        baseURL: 'https://api.kimi.ai/coding/v1',
        envVar: 'KIMI_API_KEY',
    },
    'kimi-code-plan': {
        id: 'kimi-code-plan',
        baseURL: 'https://api.kimi.ai/coding/v1',
        envVar: 'KIMI_API_KEY',
    },
    'perplexity-agent': {
        id: 'perplexity-agent',
        baseURL: 'https://api.perplexity.ai/v1',
        envVar: 'PERPLEXITY_API_KEY',
    },
    'alibaba-coding-plan-cn': {
        id: 'alibaba-coding-plan-cn',
        baseURL: 'https://coding.dashscope.aliyuncs.com/v1',
        envVar: 'ALIBABA_CODING_PLAN_API_KEY',
    },
    'xiaomi-token-plan-cn': {
        id: 'xiaomi-token-plan-cn',
        baseURL: 'https://token-plan-cn.xiaomimimo.com/v1',
        envVar: 'XIAOMI_API_KEY',
    },
    'xiaomi-token-plan-ams': {
        id: 'xiaomi-token-plan-ams',
        baseURL: 'https://token-plan-ams.xiaomimimo.com/v1',
        envVar: 'XIAOMI_API_KEY',
    },
    'minimax-cn-coding-plan': {
        id: 'minimax-cn-coding-plan',
        baseURL: 'https://api.minimax.cn/anthropic',
        envVar: 'MINIMAX_API_KEY',
    },
    // Common aliases
    'moonshot-ai': { id: 'moonshot-ai', baseURL: 'https://api.moonshot.ai/v1' },
    'mistral-ai': { id: 'mistral-ai', baseURL: 'https://api.mistral.ai/v1' },
    mimo: { id: 'mimo', baseURL: 'https://api.xiaomimimo.com/v1' },
    'zai-coding-plan': { id: 'zai-coding-plan', baseURL: 'https://api.z.ai/api/coding/paas/v4' },
    'zai-paas': { id: 'zai-paas', baseURL: 'https://api.z.ai/api/paas/v4' },
    zhipuai: { id: 'zhipuai', baseURL: 'https://api.z.ai/api/coding/paas/v4' },
    nim: { id: 'nim', baseURL: 'https://integrate.api.nvidia.com/v1' },
    siliconcloud: { id: 'siliconcloud', baseURL: 'https://api.siliconflow.cn/v1' },
    'siliconflow-intl': { id: 'siliconflow-intl', baseURL: 'https://api.siliconflow.com/v1' },
    'siliconflow-cn': { id: 'siliconflow-cn', baseURL: 'https://api.siliconflow.cn/v1' },
    togetherai: { id: 'togetherai', baseURL: 'https://api.together.xyz/v1' },
    fireworksai: { id: 'fireworksai', baseURL: 'https://api.fireworks.ai/inference/v1' },
    'minimax-ai': { id: 'minimax-ai', baseURL: 'https://api.minimax.io/v1' },
    'arcee-ai': { id: 'arcee-ai', baseURL: 'https://api.arcee.ai/api/v1' },
    'meta-ai': { id: 'meta-ai', baseURL: 'https://api.meta.ai/v1' },
    'sakana-ai': { id: 'sakana-ai', baseURL: 'https://api.sakana.ai/v1' },
    'sarvam-ai': { id: 'sarvam-ai', baseURL: 'https://api.sarvam.ai/v1' },
    'stepfun-ai': { id: 'stepfun-ai', baseURL: 'https://api.stepfun.ai/v1' },
    solar: { id: 'solar', baseURL: 'https://api.upstage.ai/v1' },
    alibaba: { id: 'alibaba', baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
    qwen: { id: 'qwen', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
}

export function getDynamicEndpoint(id: string): DynamicEndpoint | undefined {
    return DYNAMIC_ENDPOINTS[id.toLowerCase().trim()]
}

/**
 * The fixed headers of an endpoint, plus a new random id in its session header when it has one
 * (OpenCode Go refuses chat requests that have no x-opencode-session). Call it once per client.
 */
export function dynamicEndpointHeaders(
    endpoint: DynamicEndpoint
): Record<string, string> | undefined {
    if (!endpoint.sessionHeader) return endpoint.defaultHeaders
    return { ...endpoint.defaultHeaders, [endpoint.sessionHeader]: crypto.randomUUID() }
}

export function createDynamicSubprovider(
    id: string,
    apiKey?: string,
    options?: { baseURL?: string; headers?: Record<string, string> }
): LLMProvider {
    const endpoint = getDynamicEndpoint(id)
    const effectiveBaseURL = options?.baseURL || endpoint?.baseURL || 'https://api.openai.com/v1'
    const effectiveKey = apiKey || (endpoint?.envVar ? process.env[endpoint.envVar] : undefined)
    const p = openaiProvider(effectiveBaseURL, effectiveKey, options?.headers)
    return {
        ...p,
        id,
    }
}

export function createDynamicSubproviderClass(id: string) {
    return class extends OpenAIProvider {
        public override id = id
        constructor(apiKey?: string, baseURL?: string) {
            const endpoint = getDynamicEndpoint(id)
            const effectiveBaseURL = baseURL || endpoint?.baseURL
            const effectiveKey =
                apiKey || (endpoint?.envVar ? process.env[endpoint.envVar] : undefined)
            super(effectiveBaseURL, effectiveKey)
        }
    }
}

export const AbacusProvider = createDynamicSubproviderClass('abacus')
export const Ai21Provider = createDynamicSubproviderClass('ai21')
export const ArceeProvider = createDynamicSubproviderClass('arcee')
export const CerebrasProvider = createDynamicSubproviderClass('cerebras')
export const CohereProvider = createDynamicSubproviderClass('cohere')
export const DashScopeProvider = createDynamicSubproviderClass('dashscope')
export const DeepinfraProvider = createDynamicSubproviderClass('deepinfra')
export const DeepSeekProvider = createDynamicSubproviderClass('deepseek')
export const FireworksProvider = createDynamicSubproviderClass('fireworks')
export const GroqProvider = createDynamicSubproviderClass('groq')
export const HuggingFaceProvider = createDynamicSubproviderClass('huggingface')
export const HyperbolicProvider = createDynamicSubproviderClass('hyperbolic')
export const InceptionProvider = createDynamicSubproviderClass('inception')
export const KimiCodePlanCnProvider = createDynamicSubproviderClass('kimi-code-plan-cn')
export const KimiCodePlanGlobalProvider = createDynamicSubproviderClass('kimi-code-plan-global')
export const KimiCodePlanProvider = createDynamicSubproviderClass('kimi-code-plan')
export const MetaProvider = createDynamicSubproviderClass('meta')
export const MiniMaxProvider = createDynamicSubproviderClass('minimax')
export const MistralProvider = createDynamicSubproviderClass('mistral')
export const MoonshotProvider = createDynamicSubproviderClass('moonshot')
export const MorphProvider = createDynamicSubproviderClass('morph')
export const NebiusProvider = createDynamicSubproviderClass('nebius')
export const NovitaAiProvider = createDynamicSubproviderClass('novita-ai')
export const NvidiaProvider = createDynamicSubproviderClass('nvidia')
export const PerplexityAgentProvider = createDynamicSubproviderClass('perplexity-agent')
export const PerplexityProvider = createDynamicSubproviderClass('perplexity')
export const SakanaProvider = createDynamicSubproviderClass('sakana')
export const SambaNovaProvider = createDynamicSubproviderClass('sambanova')
export const SarvamProvider = createDynamicSubproviderClass('sarvam')
export const SiliconFlowProvider = createDynamicSubproviderClass('siliconflow')
export const StepFunProvider = createDynamicSubproviderClass('stepfun')
export const TencentTokenhubProvider = createDynamicSubproviderClass('tencent-tokenhub')
export const TogetherProvider = createDynamicSubproviderClass('together')
export const UpstageProvider = createDynamicSubproviderClass('upstage')
export const VolcengineProvider = createDynamicSubproviderClass('volcengine')
export const WaferAiProvider = createDynamicSubproviderClass('wafer.ai')
/** watsonx needs an IAM token exchange and a project id, so it is not a plain openai subprovider */
export const WatsonxProvider = class {
    constructor(apiKey?: string, baseURL?: string) {
        return watsonxProvider(apiKey, baseURL) as any
    }
} as unknown as new (apiKey?: string, baseURL?: string) => LLMProvider
export const XAIProvider = createDynamicSubproviderClass('xai')
export const XiaomiProvider = createDynamicSubproviderClass('xiaomi')
export const ZAIProvider = createDynamicSubproviderClass('zai')
export const ZhipuAIProvider = ZAIProvider
export const AlibabaCodingPlanProvider = createDynamicSubproviderClass('alibaba-coding-plan')
export const BasetenProvider = createDynamicSubproviderClass('baseten')
export const LMStudioProvider = createDynamicSubproviderClass('lmstudio')
export const OllamaCloudProvider = createDynamicSubproviderClass('ollama-cloud')
export const OpenCodeProvider = createDynamicSubproviderClass('opencode')
export const VercelProvider = createDynamicSubproviderClass('vercel')

export const BedrockProvider = class {
    constructor(apiKey?: string, region?: string) {
        return bedrockProvider(apiKey, region) as any
    }
} as unknown as new (apiKey?: string, region?: string) => LLMProvider

export const AzureProvider = class {
    constructor(apiKey?: string) {
        return azureProvider(apiKey) as any
    }
} as unknown as new (apiKey?: string) => LLMProvider

export const CloudflareProvider = class {
    constructor(apiKey?: string) {
        return cloudflareProvider(apiKey) as any
    }
} as unknown as new (apiKey?: string) => LLMProvider

export const VertexProvider = class {
    constructor(apiKey?: string) {
        return vertexProvider(apiKey) as any
    }
} as unknown as new (apiKey?: string) => LLMProvider
