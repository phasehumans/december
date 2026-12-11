// The providers that take your own key, for the pricing section of the landing page.
//
// The list is the provider menu of the CLI (packages/tui). December Cloud offers the same
// providers: apps/cli/test/unit/byok-parity.unit.test.ts fails when the two lists drift apart.
// The order is the order of the web app: the best known first, then A to Z. A new provider in
// the product comes on the page with no edit here.
//
// Logos: @lobehub/icons-static-svg 1.107.0 (MIT license, https://github.com/lobehub/lobe-icons).
// That package has no mark for Abacus, Sarvam AI and Thinking Machines: these three come from
// the site icon of each provider (11 Dec 2026), drawn in one colour like the others.
// data/provider-logos.json keeps only the path data of each mark, on a 24 x 24 box. A provider
// with no logo there shows its first letter in the tile, and a test fails until it has a mark.
// Each mark belongs to its owner.
import { PROVIDER_MENU_ITEMS } from '../../../../packages/tui/src/constants/providers'
import { sortProviders } from '../../../web/src/features/onboarding/providerKeys'
import providerLogos from '../data/provider-logos.json'

export interface ProviderLogoPath {
    d: string
    opacity?: number
}

export interface ByokProvider {
    id: string
    name: string
    logo: ProviderLogoPath[] | null
}

const logos: Record<string, ProviderLogoPath[]> = providerLogos

export const byokProviders: ByokProvider[] = sortProviders(
    PROVIDER_MENU_ITEMS.map((item) => ({ id: item.value, name: item.label }))
).map((provider) => ({ ...provider, logo: logos[provider.id] ?? null }))
