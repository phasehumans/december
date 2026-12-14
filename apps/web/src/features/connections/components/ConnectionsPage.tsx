import React from 'react'
import { Navigate, useLocation } from 'react-router-dom'

import { useMcps } from '../hooks/useConnectionsData'
import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { usePlugins } from '../hooks/usePlugins'
import { usePluginSecrets } from '../hooks/usePluginSecrets'
import { CONNECTIONS_BASE_PATH } from '../lib/paths'
import {
    CONNECTIONS_TAB_LABELS,
    CONNECTIONS_TABS,
    SECTION_TAB,
    type ConnectionsSection,
    type ConnectionsTab,
} from '../types'

import { ChoiceGroup } from './ConnectionsUi'
import { McpsTab } from './McpsTab'
import { MemoryTab } from './MemoryTab'
import { PluginsTab } from './PluginsTab'
import { RuleEditor } from './RulesTab'
import { SkillsTab } from './SkillsTab'

import { useAppStore } from '@/app/store'
import { MobileBackButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import {
    pageSubtitleClass,
    pageTitleClass,
    sectionSpaceClass,
} from '@/features/profile/components/settingsStyles'
import { cn } from '@/shared/lib/utils'

/** the accounts (GitHub, GitLab) are on the Repositories page (U7-A) */
const REPOSITORIES_PATH = '/settings/repositories'
const DEFAULT_TAB: ConnectionsTab = CONNECTIONS_TABS[0]

/** PG1-A: the grey line under the heading follows the tab, like Devin's Customize tabs */
const TAB_SUBTITLES: Record<ConnectionsTab, string> = {
    plugins: 'Bundles of skills and MCPs for your sessions.',
    skills: 'Instructions a session loads when it needs them.',
    mcps: 'Servers that give your sessions more tools.',
    memory: 'Rules every session follows, and what December remembers.',
}

/**
 * PG2-A: how many things on a tab need you. MCPs: servers that are on and did not connect.
 * Plugins: plugins that are on and miss a secret their MCP servers read
 */
const useAttentionCounts = (): Partial<Record<ConnectionsTab, number>> => {
    const { mcps } = useMcps()
    const { plugins } = usePlugins()
    const { missingFor } = usePluginSecrets()
    return {
        mcps: mcps.filter((mcp) => mcp.enabled && mcp.status === 'error').length,
        plugins: plugins.filter((plugin) => plugin.enabled && missingFor(plugin.env).length > 0)
            .length,
    }
}

const AttentionCount: React.FC<{ count: number; tab: string }> = ({ count, tab }) => (
    <span
        aria-label={`${count} in ${tab} ${count === 1 ? 'needs' : 'need'} attention`}
        className="ml-1.5 inline-block min-w-[15px] px-1 rounded-full border border-[#383735] text-[#E5B567] text-[10.5px] leading-[13px] text-center align-[1px]"
    >
        {count}
    </span>
)

const isSection = (value: string | undefined): value is ConnectionsSection =>
    Boolean(value && (value === 'rules' || (CONNECTIONS_TABS as readonly string[]).includes(value)))

/** old urls of this page. each one moves to its place under settings */
const redirectFor = (pathname: string, search: string): string | null => {
    if (
        pathname.startsWith('/settings/integrations') ||
        pathname.startsWith('/integrations') ||
        pathname.startsWith('/connectors')
    ) {
        return REPOSITORIES_PATH
    }
    // the page was at /connections for a short time
    if (pathname === '/connections' || pathname.startsWith('/connections/')) {
        return `${CONNECTIONS_BASE_PATH}${pathname.slice('/connections'.length)}${search}`
    }
    // another settings page (the page stays mounted for a moment after a redirect)
    if (pathname !== CONNECTIONS_BASE_PATH && !pathname.startsWith(`${CONNECTIONS_BASE_PATH}/`)) {
        return null
    }
    const [section, itemId] = pathname
        .slice(CONNECTIONS_BASE_PATH.length)
        .split('/')
        .filter(Boolean)
    // tabs that were removed: apps moved to Repositories, hooks are gone (H-A)
    if (section === 'apps') return REPOSITORIES_PATH
    if (section === 'hooks') return `${CONNECTIONS_BASE_PATH}/${DEFAULT_TAB}`
    // rules are a section of the Memory tab; a rule keeps its own page
    if (section === 'rules' && !itemId) return `${CONNECTIONS_BASE_PATH}/memory${search}`
    if (section === 'memory' && itemId) return `${CONNECTIONS_BASE_PATH}/memory`
    if (!isSection(section)) return `${CONNECTIONS_BASE_PATH}/${DEFAULT_TAB}`
    return null
}

export const ConnectionsPage: React.FC = () => {
    const location = useLocation()
    const { toTab } = useConnectionsNav()
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    const attention = useAttentionCounts()

    const redirect = redirectFor(location.pathname, location.search)
    if (redirect) {
        return <Navigate to={redirect} replace />
    }

    const parts = location.pathname.slice(CONNECTIONS_BASE_PATH.length).split('/').filter(Boolean)
    const section = parts[0]
    if (!isSection(section)) return null
    const itemId = parts[1] ? decodeURIComponent(parts[1]) : undefined
    const tab = SECTION_TAB[section]
    const isDetail = Boolean(itemId)

    const renderSection = () => {
        switch (section) {
            case 'plugins':
                return <PluginsTab itemId={itemId} />
            case 'skills':
                return <SkillsTab itemId={itemId} />
            case 'mcps':
                return <McpsTab itemId={itemId} />
            case 'memory':
                return <MemoryTab />
            case 'rules':
                return itemId ? <RuleEditor itemId={itemId} /> : null
            default:
                return null
        }
    }

    return (
        <div className="relative h-full w-full flex-1 overflow-y-auto bg-background font-sans no-scrollbar">
            {/* phones: only the back button. each tab has its add button in the page (U2-A) */}
            <MobileTopBar
                left={
                    isDetail ? (
                        <MobileBackButton
                            label={CONNECTIONS_TAB_LABELS[tab]}
                            onClick={() => toTab(tab)}
                        />
                    ) : (
                        <MobileBackButton
                            label="Back"
                            onClick={() => openMobileSheet('settings')}
                        />
                    )
                }
            />

            <div className="relative z-10 mx-auto max-w-[900px] px-4 sm:px-6 pb-8 pt-4 md:px-6 md:py-16 lg:px-16 flex flex-col">
                {!isDetail && (
                    <>
                        <div className={cn('flex flex-col min-w-0', sectionSpaceClass)}>
                            <h1 className={pageTitleClass}>Connections</h1>
                            <p className={pageSubtitleClass}>{TAB_SUBTITLES[tab]}</p>
                        </div>
                        <div className="mb-4">
                            <ChoiceGroup
                                label="Connections sections"
                                fill
                                options={CONNECTIONS_TABS.map((value) => ({
                                    value,
                                    label: attention[value] ? (
                                        <>
                                            {CONNECTIONS_TAB_LABELS[value]}
                                            <AttentionCount
                                                count={attention[value] ?? 0}
                                                tab={CONNECTIONS_TAB_LABELS[value]}
                                            />
                                        </>
                                    ) : (
                                        CONNECTIONS_TAB_LABELS[value]
                                    ),
                                }))}
                                value={tab}
                                onChange={toTab}
                            />
                        </div>
                    </>
                )}
                {renderSection()}
            </div>
        </div>
    )
}
