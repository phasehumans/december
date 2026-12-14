import { PROVIDER_LOGOS, type ProviderLogoPath } from '@december/shared/provider-logos'
import React, { useId } from 'react'

import { cn } from '@/shared/lib/utils'

interface ProviderLogoProps {
    /** the provider id, as the server gives it (openai, anthropic, ...) */
    provider: string
    /** the name of the provider: its first letter shows when there is no logo */
    name: string
    /** true: in the brand colours. false: one colour, the colour of the text around it */
    color?: boolean
    className?: string
}

/** how bright a "#RRGGBB" colour is, 0 to 1. A gradient or no colour counts as full */
const brightnessOf = (fill: string | undefined) => {
    const match = fill?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
    if (!match) return 1
    const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255)
    return 0.299 * r + 0.587 * g + 0.114 * b
}

/**
 * the grey of each path in the mask of a one-colour logo: the brightest part is white, a dark
 * part is dimmer but never gone (35%). None for a mark of one colour: it needs no mask
 */
const monoLevels = (logoFill: string | undefined, paths: ProviderLogoPath[]) => {
    const values = paths.map((path) => brightnessOf(path.fill ?? logoFill))
    const brightest = Math.max(...values) || 1
    if (values.every((value) => value === values[0])) return null
    return values.map((value) => {
        const level = Math.round((0.35 + 0.65 * (value / brightest)) * 255)
        return `rgb(${level}, ${level}, ${level})`
    })
}

/**
 * The logo of a provider that takes your own key, on a 24 x 24 box (the same marks as the
 * landing page). A gradient id must be unique on the page, so each copy adds its own suffix.
 */
export const ProviderLogo: React.FC<ProviderLogoProps> = (props) => {
    const { provider, name, color = true, className } = props
    const suffix = useId().replace(/:/g, '')
    const logo = PROVIDER_LOGOS[provider]

    if (!logo) {
        return (
            <span
                aria-hidden="true"
                className={cn(
                    'inline-flex items-center justify-center rounded-[4px] bg-white/10 text-[10px] font-medium uppercase leading-none',
                    className
                )}
            >
                {name.charAt(0)}
            </span>
        )
    }

    const fillOf = (fill: string | undefined) =>
        fill?.replace(/^url\(#([^)]+)\)$/, (_, id: string) => `url(#${id}-${suffix})`)

    // one colour (the text around it). A logo of more than one colour goes through a mask that
    // keeps its parts apart: each part is as bright in the mask as it is in the brand colours, so
    // the eyes of Hugging Face stay darker than its face. A mark of one colour needs no mask (an
    // id per row also makes the list slow in the tests' DOM)
    const levels = color ? null : monoLevels(logo.fill, logo.paths)
    if (levels) {
        return (
            <svg
                className={cn('shrink-0', className)}
                viewBox="0 0 24 24"
                fillRule="evenodd"
                aria-hidden="true"
            >
                <defs>
                    <mask
                        id={`provider-logo-mask-${suffix}`}
                        maskUnits="userSpaceOnUse"
                        x="0"
                        y="0"
                        width="24"
                        height="24"
                    >
                        {logo.paths.map((path, index) => (
                            <path
                                key={index}
                                d={path.d}
                                fill={levels[index]}
                                fillOpacity={path.opacity}
                                fillRule={path.rule}
                            />
                        ))}
                    </mask>
                </defs>
                <rect
                    width="24"
                    height="24"
                    fill="currentColor"
                    mask={`url(#provider-logo-mask-${suffix})`}
                />
            </svg>
        )
    }

    return (
        <svg
            className={cn('shrink-0', className)}
            viewBox="0 0 24 24"
            fill={color ? (fillOf(logo.fill) ?? 'currentColor') : 'currentColor'}
            fillRule="evenodd"
            aria-hidden="true"
        >
            {color && logo.gradients && (
                <defs>
                    {logo.gradients.map((gradient) => {
                        const stops = gradient.stops.map((stop, index) => (
                            <stop
                                key={index}
                                offset={stop.offset}
                                stopColor={stop.color}
                                stopOpacity={stop.opacity}
                            />
                        ))
                        return gradient.kind === 'linear' ? (
                            <linearGradient
                                key={gradient.id}
                                id={`${gradient.id}-${suffix}`}
                                {...gradient.attrs}
                            >
                                {stops}
                            </linearGradient>
                        ) : (
                            <radialGradient
                                key={gradient.id}
                                id={`${gradient.id}-${suffix}`}
                                {...gradient.attrs}
                            >
                                {stops}
                            </radialGradient>
                        )
                    })}
                </defs>
            )}
            {logo.paths.map((path, index) => (
                <path
                    key={index}
                    d={path.d}
                    fill={color ? fillOf(path.fill) : undefined}
                    fillOpacity={path.opacity}
                    fillRule={path.rule}
                />
            ))}
        </svg>
    )
}
