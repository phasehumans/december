import { anthropicProvider } from '@december/providers'
import { resolveWalletModel, walletModelRefusal, WALLET_PROVIDER } from '@december/shared'

import { env } from '../../env'
import { AppError } from '../../shared/appError'

import type { ServerProviderResolution } from './cli.types'

/**
 * The model client of a call December pays for: search, smart search, /commands and the
 * cli signed in with December. December credits run Claude only, on December's Anthropic
 * key. No model, `auto` and `december-auto` take the default wallet model. A model of
 * another provider is refused: those run only on the user's own key.
 */
export function resolveServerProvider(modelInput?: string): ServerProviderResolution {
    const model = resolveWalletModel(modelInput)
    if (!model) {
        throw new AppError(walletModelRefusal(String(modelInput)), 400)
    }
    const apiKey = env.ANTHROPIC_API_KEY || (env.NODE_ENV === 'test' ? 'test-anthropic-key' : '')
    if (!apiKey) {
        throw new AppError('December credits are not available right now. Try again later.', 503)
    }
    return {
        provider: anthropicProvider(undefined, apiKey),
        providerName: WALLET_PROVIDER,
        model,
    }
}

export const cliDispatcher = {
    resolveServerProvider,
}
