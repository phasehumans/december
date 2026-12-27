// The providers that take your own key, for the pricing section of the landing page.
//
// The list is the provider menu of the CLI (packages/tui). December Cloud offers the same
// providers: apps/cli/test/unit/byok-parity.unit.test.ts fails when the two lists drift apart.
// The order: the best known first, then A to Z. A new provider in
// the product comes on the page with no edit here.
//
// Logos: @lobehub/icons-static-svg 1.107.0 (MIT license, https://github.com/lobehub/lobe-icons).
// That package has no mark for Abacus, Sarvam AI and Thinking Machines: these three come from
// the site icon of each provider (11 Dec 2026).
// Each logo is in its brand colours, not in black and white (decided 12 Dec 2026). A mark with a
// colour file in the package keeps the fills and gradients of that file. A mark with no colour file
// takes one brand colour (`fill`): OpenAI and Anthropic have the colours of the hero strip. A mark
// that is black in the brand (xAI, Moonshot, Z.ai, AI21, Inception, Wafer, Sarvam, Thinking
// Machines) has no fill and takes the dark text colour of the tile. OpenRouter does too: its lime
// #C8FF00 is hard to see on a white tile (decided 12 Dec 2026).
// packages/shared/src/provider-logos.json keeps the path data and the colours of each mark (the
// API keys page of the web app draws them too). A provider with no logo there shows its first
// letter in the tile, and a test fails until it has a mark. Each mark belongs to its owner.
import { PROVIDER_LOGOS, type ProviderLogo } from '../../../../packages/shared/src/provider-logos'
import { PROVIDER_MENU_ITEMS } from '../../../../packages/tui/src/constants/providers'

/** shown first in the provider list, in this order. The rest follow A to Z. */
export const POPULAR_PROVIDER_IDS = [
    'anthropic',
    'openai',
    'google',
    'openrouter',
    'xai',
    'deepseek',
]

/** popular providers first, in POPULAR_PROVIDER_IDS order, then the rest by name */
const sortProviders = <T extends { id: string; name: string }>(providers: T[]): T[] => {
    const rank = (id: string) => {
        const index = POPULAR_PROVIDER_IDS.indexOf(id)
        return index === -1 ? POPULAR_PROVIDER_IDS.length : index
    }
    return [...providers].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
}

export type {
    ProviderLogo,
    ProviderLogoGradient,
    ProviderLogoPath,
} from '../../../../packages/shared/src/provider-logos'

export interface ByokProvider {
    id: string
    name: string
    logo: ProviderLogo | null
}

export const byokProviders: ByokProvider[] = sortProviders(
    PROVIDER_MENU_ITEMS.map((item) => ({ id: item.value, name: item.label }))
).map((provider) => ({ ...provider, logo: PROVIDER_LOGOS[provider.id] ?? null }))

/**
 * The providers on the landing page (hero strip and pricing tiles): one per logo. Plans and
 * regions of one company (Moonshot AI China, Zhipu AI Coding Plan, ...) have the same mark, so
 * only the first of them in the list shows there (asked for on 22 Dec 2026). The docs keep
 * the full list.
 */
const logoKey = (logo: ProviderLogo) => JSON.stringify(logo.paths.map((path) => path.d))

export const landingProviders: ByokProvider[] = byokProviders.filter((provider, index) => {
    if (!provider.logo) return true
    const key = logoKey(provider.logo)
    return !byokProviders
        .slice(0, index)
        .some((earlier) => earlier.logo && logoKey(earlier.logo) === key)
})
