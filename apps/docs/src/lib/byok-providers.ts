// The providers that take your own key, for the pricing section of the landing page.
//
// The list is the provider menu of the CLI (packages/tui). December Cloud offers the same
// providers: apps/cli/test/unit/byok-parity.unit.test.ts fails when the two lists drift apart.
// The order is the order of the web app: the best known first, then A to Z. A new provider in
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
// data/provider-logos.json keeps the path data and the colours of each mark, on a 24 x 24 box. The
// id of a gradient starts with "provider-logo-" and the provider id, because all the marks share
// one page. A provider with no logo there shows its first letter in the tile, and a test fails
// until it has a mark. Each mark belongs to its owner.
import { PROVIDER_MENU_ITEMS } from '../../../../packages/tui/src/constants/providers'
import { sortProviders } from '../../../web/src/features/onboarding/providerKeys'
import providerLogos from '../data/provider-logos.json'

export interface ProviderLogoPath {
    d: string
    /** a colour ("#RRGGBB") or a gradient of the logo ("url(#provider-logo-...)"). None: the fill of the logo */
    fill?: string
    opacity?: number
    /** the fill rule of the path when it is not "evenodd" */
    rule?: 'nonzero'
}

export interface ProviderLogoGradient {
    id: string
    kind: 'linear' | 'radial'
    /** x1, x2, y1, y2, gradientUnits (or cx, cy, r, fx, fy) as the source SVG gives them */
    attrs: Record<string, string>
    stops: { offset?: string; color: string; opacity?: number }[]
}

export interface ProviderLogo {
    /** the colour of the paths that have no fill. None: the dark text colour of the tile */
    fill?: string
    paths: ProviderLogoPath[]
    gradients?: ProviderLogoGradient[]
}

export interface ByokProvider {
    id: string
    name: string
    logo: ProviderLogo | null
}

const logos = providerLogos as Record<string, ProviderLogo>

export const byokProviders: ByokProvider[] = sortProviders(
    PROVIDER_MENU_ITEMS.map((item) => ({ id: item.value, name: item.label }))
).map((provider) => ({ ...provider, logo: logos[provider.id] ?? null }))
