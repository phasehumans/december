// The logos of the providers that take your own key, on a 24 x 24 box. The landing page
// (apps/docs) and the API keys page of the web app draw them.
//
// Logos: @lobehub/icons-static-svg 1.107.0 (MIT license, https://github.com/lobehub/lobe-icons).
// That package has no mark for Abacus, Sarvam AI and Thinking Machines: these three come from
// the site icon of each provider (11 Dec 2026). Each mark belongs to its owner.
//
// provider-logos.json keeps the path data and the colours of each mark. The id of a gradient
// starts with "provider-logo-" and the provider id, because all the marks can share one page.
import providerLogos from './provider-logos.json'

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
    /** the colour of the paths that have no fill. None: the colour of the text around it */
    fill?: string
    paths: ProviderLogoPath[]
    gradients?: ProviderLogoGradient[]
}

/** the logo of each provider, by provider id */
export const PROVIDER_LOGOS = providerLogos as Record<string, ProviderLogo>
