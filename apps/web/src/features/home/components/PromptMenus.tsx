import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import React from 'react'

import type { SlashCommand } from '@/features/home/slash/commands'
import type { GithubRepo } from '@/features/profile/api/profile'
import type { BackendSession } from '@/features/sessions/api/session'

import { Switch } from '@/features/connections/components/ConnectionsUi'
import { usePromptBoxConnections } from '@/features/home/api/promptBoxConnections'
import {
    saveSessionSwitches,
    selectMcpsOff,
    selectPluginsOff,
    usePromptConfig,
} from '@/features/home/promptConfig'
import { SECRETS_MENTION_KEY, secretsAPI, uniqueSecretNames } from '@/features/profile/api/secrets'
import { repoKey, useConnectedRepos } from '@/features/profile/hooks/useConnectedRepos'
import { useGithubConnection } from '@/features/profile/hooks/useGithubConnection'
import { sessionAPI } from '@/features/sessions/api/session'
import { menuRowClass } from '@/features/sessions/components/SessionMenu'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { cn } from '@/shared/lib/utils'

// rows shown inside the prompt box menus: the lists beside the + menu. the same rows go
// in the desktop menu and in the phone bottom sheet.

// the rows of the ⋯ menus (T4): 13px regular, the same #2A2A2A hover
const rowClass =
    'flex items-center justify-between gap-3 rounded-md pl-2.5 pr-3.5 py-[5px] text-[13px] text-[#EDEDEF] min-w-0'
const pickRowClass = cn(menuRowClass, 'justify-between gap-3 min-w-0')
const quietRowClass = cn(
    menuRowClass,
    'justify-between gap-3 text-[#8F8E8D] hover:text-[#D6D5D4] focus-visible:text-[#D6D5D4]'
)
const emptyClass = 'px-2.5 py-[5px] text-[13px] text-[#8E8D8C]'
const hintClass = 'shrink-0 text-[12px] text-[#8F8E8D]'

// lists longer than this get a search box
const SEARCH_FROM = 7
const LIST_LIMIT = 10

/** the "Soon" tag, the same as on Super Crew in the sidebar */
export const SoonTag: React.FC = () => (
    <span className="text-[10px] font-medium text-[#8F8E8D] border border-[#383735] rounded-full px-1.5 leading-4 shrink-0">
        Soon
    </span>
)

export const ListSearch: React.FC<{
    value: string
    onChange: (value: string) => void
    label: string
}> = ({ value, onChange, label }) => (
    <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        className="mx-1 mt-1 mb-1 px-2.5 py-1.5 rounded-lg bg-[#141414] border border-[#2A2928] text-[12px] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none focus:border-[#3A3938]"
    />
)

/** your repositories. a pick attaches the repo to the prompt */
export const RepoSideList: React.FC<{ onPick: (repo: GithubRepo) => void }> = ({ onPick }) => {
    const github = useGithubConnection(true)
    const [query, setQuery] = React.useState('')
    const { repos, isLoading } = useConnectedRepos({
        enabled: true,
        isGithubConnected: github.isConnected,
    })

    if (!github.isReady || isLoading) {
        return <div className={emptyClass}>Loading…</div>
    }
    if (!github.isConnected) {
        return (
            <div className="px-3 py-2 text-[12.5px] text-[#8F8E8D] leading-relaxed">
                <a
                    href={github.connectUrl}
                    className="text-[#87B2F4] hover:text-[#A4C8FF] hover:underline underline-offset-2 transition-colors font-medium"
                >
                    Connect GitHub
                </a>{' '}
                to see repositories
            </div>
        )
    }

    const needle = query.trim().toLowerCase()
    const owner = (repo: GithubRepo) => repo.owner?.login ?? repo.fullName?.split('/')[0] ?? ''
    const shown = repos
        .filter(
            (repo) =>
                !needle ||
                repo.name.toLowerCase().includes(needle) ||
                owner(repo).toLowerCase().includes(needle)
        )
        .slice(0, LIST_LIMIT)

    return (
        <>
            {repos.length >= SEARCH_FROM && (
                <ListSearch value={query} onChange={setQuery} label="Search repositories" />
            )}
            {shown.length === 0 ? (
                <div className={emptyClass}>
                    {needle ? 'No repositories match' : 'No repositories'}
                </div>
            ) : (
                shown.map((repo) => (
                    <button
                        key={repoKey(repo)}
                        type="button"
                        onClick={() => onPick(repo)}
                        className={pickRowClass}
                    >
                        <span className="truncate">{repo.name}</span>
                        <span className={cn(hintClass, 'truncate max-w-[45%]')}>{owner(repo)}</span>
                    </button>
                ))
            )}
            {/* Q3: a repo left out of the GitHub App install is added there */}
            <a href={github.connectUrl} className={quietRowClass}>
                Add a repository on GitHub
            </a>
        </>
    )
}

/** your sessions. a pick mentions the session in the prompt; the open session is left out */
export const SessionSideList: React.FC<{
    onPick: (session: BackendSession) => void
    excludeId?: string
}> = ({ onPick, excludeId }) => {
    const [query, setQuery] = React.useState('')
    const { data, isLoading } = useQuery({
        queryKey: ['sessions', 'mention'],
        queryFn: () => sessionAPI.getSessions({ limit: 30 }),
    })

    if (isLoading) return <div className={emptyClass}>Loading…</div>

    const sessions = (data?.sessions || []).filter((session) => session.id !== excludeId)
    const needle = query.trim().toLowerCase()
    const shown = sessions
        .filter(
            (session) =>
                !needle || (session.title || 'Untitled session').toLowerCase().includes(needle)
        )
        .slice(0, LIST_LIMIT)

    return (
        <>
            {sessions.length >= SEARCH_FROM && (
                <ListSearch value={query} onChange={setQuery} label="Search sessions" />
            )}
            {shown.length === 0 ? (
                <div className={emptyClass}>{needle ? 'No sessions match' : 'No sessions'}</div>
            ) : (
                shown.map((session) => (
                    <button
                        key={session.id}
                        type="button"
                        onClick={() => onPick(session)}
                        className={pickRowClass}
                    >
                        <span className="truncate">{session.title || 'Untitled session'}</span>
                        <span className={hintClass}>{formatRelativeTime(session.updatedAt)}</span>
                    </button>
                ))
            )}
        </>
    )
}

/** your stored secrets. a pick mentions the secret in the prompt */
export const SecretSideList: React.FC<{ onPick: (secret: { name: string }) => void }> = ({
    onPick,
}) => {
    const { data, isLoading } = useQuery({
        queryKey: SECRETS_MENTION_KEY,
        queryFn: secretsAPI.getSecrets,
    })

    if (isLoading) return <div className={emptyClass}>Loading…</div>
    const secrets = uniqueSecretNames(data?.secrets || [])
    if (secrets.length === 0) return <div className={emptyClass}>No secrets</div>

    return (
        <>
            {secrets.slice(0, LIST_LIMIT).map((secret) => (
                <button
                    key={secret.id}
                    type="button"
                    onClick={() => onPick(secret)}
                    className={pickRowClass}
                >
                    <span className="truncate">{secret.name}</span>
                </button>
            ))}
        </>
    )
}

/** the commands of this prompt box, the same rows as the slash menu. a pick runs the command */
export const CommandSideList: React.FC<{
    commands: readonly SlashCommand[]
    onPick: (command: SlashCommand) => void
}> = ({ commands, onPick }) => (
    <>
        {commands.map((command) => (
            <button
                key={command.name}
                type="button"
                onClick={() => onPick(command)}
                className={pickRowClass}
            >
                <span className="shrink-0 whitespace-nowrap">/{command.name}</span>
                <span className="flex items-center gap-1.5 min-w-0 text-[12px] text-[#8F8E8D]">
                    <span className="truncate">{command.description}</span>
                    {(command.kind === 'navigate' || command.kind === 'external') && (
                        <ArrowUpRight className="w-[13px] h-[13px] shrink-0" />
                    )}
                </span>
            </button>
        ))}
    </>
)

/** skills that are turned on. a pick adds the skill to the prompt as a chip */
export const SkillSideList: React.FC<{
    onPick: (name: string) => void
    onManage: () => void
    sessionId?: string
}> = ({ onPick, onManage, sessionId }) => {
    const connections = usePromptBoxConnections()
    const pluginsOff = usePromptConfig(selectPluginsOff(sessionId))
    const isLoading = connections.isLoading
    // a skill of a plugin switched off for this session is not in the run (SK1-a)
    const skills = connections.skills.filter(
        (skill) => !(skill.plugin && pluginsOff.includes(skill.plugin))
    )

    if (isLoading) return <div className={emptyClass}>Loading…</div>
    if (skills.length === 0) {
        return (
            <>
                <div className={emptyClass}>No skills yet</div>
                <button type="button" onClick={onManage} className={quietRowClass}>
                    <span>Add a skill</span>
                    <ArrowUpRight className="w-[13px] h-[13px] shrink-0" />
                </button>
            </>
        )
    }

    return (
        <>
            {skills.map((skill) => (
                <button
                    key={skill.name}
                    type="button"
                    onClick={() => onPick(skill.name)}
                    className={pickRowClass}
                >
                    <span className="truncate">{skill.name}</span>
                </button>
            ))}
        </>
    )
}

/**
 * installed plugins, each with a switch that turns it off for this session only. In an
 * open session (sessionId) the switch holds from the next message
 */
export const PluginSessionList: React.FC<{ onBrowse: () => void; sessionId?: string }> = ({
    onBrowse,
    sessionId,
}) => {
    const { plugins, isLoading } = usePromptBoxConnections()
    const pluginsOff = usePromptConfig(selectPluginsOff(sessionId))
    const setPluginOff = usePromptConfig((s) => s.setPluginOff)

    if (isLoading) return <div className={emptyClass}>Loading…</div>
    if (plugins.length === 0) {
        return (
            <>
                <div className={emptyClass}>No plugins installed</div>
                <button type="button" onClick={onBrowse} className={quietRowClass}>
                    <span>Browse plugins</span>
                    <ArrowUpRight className="w-[13px] h-[13px] shrink-0" />
                </button>
            </>
        )
    }

    return (
        <>
            {plugins.map((plugin) => (
                <div key={plugin.name} className={rowClass}>
                    <span className="truncate">{plugin.name}</span>
                    <Switch
                        size="sm"
                        label={`Use ${plugin.name} in this session`}
                        checked={!pluginsOff.includes(plugin.name)}
                        onChange={(checked) => {
                            setPluginOff(plugin.name, !checked, sessionId)
                            // an open session saves it at once (P2-a)
                            if (sessionId) void saveSessionSwitches(sessionId)
                        }}
                    />
                </div>
            ))}
        </>
    )
}

/** MCP servers, each with a switch that turns it off for this session only (see above) */
export const McpSessionList: React.FC<{ onManage: () => void; sessionId?: string }> = ({
    onManage,
    sessionId,
}) => {
    const connections = usePromptBoxConnections()
    const pluginsOff = usePromptConfig(selectPluginsOff(sessionId))
    const mcpsOff = usePromptConfig(selectMcpsOff(sessionId))
    const setMcpOff = usePromptConfig((s) => s.setMcpOff)
    const isLoading = connections.isLoading
    // a server of a plugin switched off for this session does not run (M1-A)
    const mcps = connections.mcps.filter((mcp) => !(mcp.plugin && pluginsOff.includes(mcp.plugin)))

    if (isLoading) return <div className={emptyClass}>Loading…</div>
    if (mcps.length === 0) {
        return (
            <>
                <div className={emptyClass}>No MCPs yet</div>
                <button type="button" onClick={onManage} className={quietRowClass}>
                    <span>Add MCP server</span>
                    <ArrowUpRight className="w-[13px] h-[13px] shrink-0" />
                </button>
            </>
        )
    }

    return (
        <>
            {mcps.map((mcp) => (
                <div key={`${mcp.plugin ?? ''}:${mcp.name}`} className={rowClass}>
                    <span className="flex flex-col min-w-0">
                        <span className="flex items-baseline gap-1.5 min-w-0">
                            <span className="truncate">{mcp.name}</span>
                            {mcp.plugin && (
                                <span className="shrink-0 text-[12px] text-[#8F8E8D]">
                                    {mcp.plugin}
                                </span>
                            )}
                        </span>
                        {mcp.status === 'error' && mcp.lastError && (
                            <span className="text-[12px] text-[#8F8E8D] truncate">
                                {mcp.lastError}
                            </span>
                        )}
                    </span>
                    <Switch
                        size="sm"
                        label={`Use ${mcp.name} in this session`}
                        checked={!mcpsOff.includes(mcp.name)}
                        onChange={(checked) => {
                            setMcpOff(mcp.name, !checked, sessionId)
                            if (sessionId) void saveSessionSwitches(sessionId)
                        }}
                    />
                </div>
            ))}
        </>
    )
}
