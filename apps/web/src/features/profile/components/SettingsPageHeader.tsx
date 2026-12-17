import React from 'react'

import {
    pageSubtitleClass,
    pageTitleClass,
    sectionDescriptionClass,
    sectionSpaceClass,
    sectionTitleClass,
} from './settingsStyles'

import { cn } from '@/shared/lib/utils'

/**
 * The heading of a settings subpage: the page name and one grey line under it, in the
 * page itself on desktop and on phones, like the Sessions page.
 */
export const SettingsPageHeader: React.FC<{
    title: string
    subtitle: React.ReactNode
}> = ({ title, subtitle }) => (
    <div className={cn('flex flex-col', sectionSpaceClass)}>
        <h1 className={pageTitleClass}>{title}</h1>
        <p className={pageSubtitleClass}>{subtitle}</p>
    </div>
)

/**
 * The heading of one section inside a settings page: smaller than the page heading, with
 * one grey line under it and an optional action on the right. `count` is the number of rows,
 * in grey beside the title.
 */
export const SettingsSectionHeading: React.FC<{
    title: string
    count?: number
    description?: React.ReactNode
    action?: React.ReactNode
}> = ({ title, count, description, action }) => (
    <div className="flex items-end justify-between gap-3 mb-2.5">
        <div className="flex flex-col gap-0.5 min-w-0">
            {count === undefined ? (
                <h2 className={sectionTitleClass}>{title}</h2>
            ) : (
                <div className="flex items-baseline gap-2">
                    <h2 className={sectionTitleClass}>{title}</h2>
                    <span
                        className="text-[13px] tabular-nums text-[#7B7A79]"
                        data-testid="section-count"
                    >
                        {count}
                    </span>
                </div>
            )}
            {description && <p className={sectionDescriptionClass}>{description}</p>}
        </div>
        {action}
    </div>
)
