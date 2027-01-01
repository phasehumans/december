import { ChevronDown, Eye, EyeOff, Plus, Power, Store } from 'lucide-react'
import React from 'react'

import { connectionErrorMessage, useMcps } from '../hooks/useConnectionsData'
import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { usePlugins } from '../hooks/usePlugins'
import { usePluginSecrets } from '../hooks/usePluginSecrets'
import { logoForPlugin, logoForUrl, type LogoKey } from '../lib/brandLogos'
import { CONNECTIONS_BASE_PATH } from '../lib/paths'

import {
    AddMenuButton,
    BackLink,
    ChoiceGroup,
    ConfirmModal,
    DetailHeader,
    EmptyRow,
    FactsBox,
    fieldLabelClass,
    FormError,
    inputClass,
    ListBox,
    ListRow,
    ListRows,
    ListSkeleton,
    LogoTile,
    matchesQuery,
    ModalActions,
    MoreMenu,
    Pill,
    SearchInput,
    SecondaryButton,
    Switch,
    type PillTone,
} from './ConnectionsUi'
import { ImportSetupModal } from './ImportSetupModal'
import { FlatGrid, FlatRow } from './Marketplace'

import type { ApiPlugin } from '../api/plugins'
import type { ConnectionsMcp, McpAuth, McpTransport } from '../types'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import {
    listEmptyClass,
    outlineButtonClass,
    sectionGapClass,
    sectionSpaceClass,
    toolbarOutlineButtonClass,
} from '@/features/profile/components/settingsStyles'
import { CloseButton } from '@/shared/components/ui/CloseButton'
import { Modal } from '@/shared/components/ui/Modal'
import { useRememberedCount } from '@/shared/lib/rememberedCount'
import { cn } from '@/shared/lib/utils'

// the same rule as the server: an imported server can have capitals and underscores
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/
const URL_MAX = 500

const statusPill = (mcp: ConnectionsMcp): { tone: PillTone; label: string } => {
    if (!mcp.enabled) return { tone: 'muted', label: 'Off' }
    if (mcp.status === 'error') return { tone: 'err', label: 'Error' }
    // the status comes from a session: a server that no session used has none
    if (mcp.status === 'unknown') return { tone: 'muted', label: 'Not used yet' }
    return { tone: 'ok', label: 'Connected' }
}

/** an mcp server that comes with an installed plugin. it opens the page of its plugin */
type PluginServerRow = {
    key: string
    name: string
    pluginName: string
    /** the brand name of the plugin ("GitHub") */
    pluginTitle: string
    enabled: boolean
    logo?: LogoKey
    /** the secrets its plugin needs */
    env: string[]
}

const pluginServerRows = (plugins: ApiPlugin[]): PluginServerRow[] =>
    plugins.flatMap((plugin) =>
        plugin.mcpServers.map((server) => ({
            key: `${plugin.name}/${server.name}`,
            name: server.name,
            pluginName: plugin.name,
            pluginTitle: plugin.title,
            enabled: plugin.enabled,
            env: plugin.env,
            logo:
                logoForPlugin(plugin) ??
                (server.transport === 'stdio' ? undefined : logoForUrl(server.target)),
        }))
    )

export const McpsTab: React.FC<{ itemId?: string }> = ({ itemId }) => {
    const { addParam, closeAdd } = useConnectionsNav()
    const [isImportOpen, setIsImportOpen] = React.useState(false)
    return (
        <>
            {itemId ? (
                <McpPage itemId={itemId} />
            ) : (
                <McpsList onImport={() => setIsImportOpen(true)} />
            )}
            <McpFormModal
                isOpen={addParam !== null && !itemId}
                onClose={closeAdd}
                onImport={() => {
                    closeAdd()
                    setIsImportOpen(true)
                }}
            />
            <ImportSetupModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} />
        </>
    )
}

const McpsList: React.FC<{ onImport: () => void }> = ({ onImport }) => {
    const { toItem, openAdd, navigate } = useConnectionsNav()
    const { mcps, isLoading, loadFailed, retry, setMcpEnabled, checkMcp, removeMcp } = useMcps()
    const { ready: secretsReady, missingFor } = usePluginSecrets()
    // the servers a Retry waits for; each row keeps its own
    const [checking, setChecking] = React.useState<Set<string>>(new Set())
    const runCheck = (name: string) => {
        setActionError(null)
        setChecking((current) => new Set(current).add(name))
        checkMcp(name)
            .catch((error) =>
                setActionError(connectionErrorMessage(error, 'Could not check the MCP'))
            )
            .finally(() =>
                setChecking((current) => {
                    const next = new Set(current)
                    next.delete(name)
                    return next
                })
            )
    }
    const { plugins } = usePlugins()
    const [query, setQuery] = React.useState('')
    const [removing, setRemoving] = React.useState<string | null>(null)
    const [actionError, setActionError] = React.useState<string | null>(null)

    const fromPlugins = pluginServerRows(plugins)
    const filtered = mcps.filter((mcp) => matchesQuery(query, mcp.name, mcp.url))
    const filteredFromPlugins = fromPlugins.filter((row) =>
        matchesQuery(query, row.name, row.pluginName, row.pluginTitle)
    )
    const hasAny = mcps.length > 0 || fromPlugins.length > 0
    const expectedMcps = useRememberedCount(
        'mcps',
        isLoading || loadFailed ? undefined : mcps.length + fromPlugins.length,
        0
    )
    // desktop only. beside the search box it is as tall as the box; in the empty list it is
    // the small button, the same as the one next to it
    const importButton = (inToolbar: boolean) => (
        <button
            type="button"
            onClick={onImport}
            className={`${inToolbar ? toolbarOutlineButtonClass : outlineButtonClass} hidden md:block`}
        >
            Import
        </button>
    )

    const addMenu = (
        <AddMenuButton
            label="Add MCP"
            trailing={<ChevronDown className="w-3.5 h-3.5" />}
            items={[
                {
                    label: 'From marketplace',
                    icon: Store,
                    onClick: () => navigate(`${CONNECTIONS_BASE_PATH}/plugins#marketplace`),
                },
                { label: 'Custom MCP', icon: Plus, onClick: () => openAdd() },
            ]}
        />
    )

    const yourRows = filtered.map((mcp) => {
        const off = !mcp.enabled
        const isChecking = checking.has(mcp.name)
        const failed = !off && mcp.status === 'error'
        // G1-A: the line is the status, red only when the server did not connect
        const toolCount = `${mcp.tools.length} ${mcp.tools.length === 1 ? 'tool' : 'tools'}`
        const line = off ? (
            'Off'
        ) : isChecking ? (
            'Checking…'
        ) : failed ? (
            // the whole error is the hover text and the first row of its page
            <span title={mcp.lastError}>Not connected</span>
        ) : mcp.status === 'unknown' ? (
            'Not used yet'
        ) : (
            `Connected · ${toolCount}`
        )
        return (
            <FlatRow
                key={mcp.name}
                label={`Open ${mcp.name}`}
                logo={<LogoTile logo={logoForUrl(mcp.url)} name={mcp.name} large />}
                title={mcp.name}
                line={line}
                tone={off ? 'off' : failed && !isChecking ? 'error' : 'dim'}
                dimmed={off}
                onOpen={() => toItem('mcps', mcp.name)}
                always={failed}
                trailing={
                    <>
                        {failed && (
                            <SecondaryButton
                                small
                                onClick={() => runCheck(mcp.name)}
                                disabled={isChecking}
                            >
                                Try again
                            </SecondaryButton>
                        )}
                        <MoreMenu
                            label={`${mcp.name} options`}
                            items={[
                                {
                                    label: off ? 'Turn on' : 'Turn off',
                                    icon: Power,
                                    onClick: () => {
                                        setActionError(null)
                                        setMcpEnabled(mcp.name, off).catch((error) =>
                                            setActionError(
                                                connectionErrorMessage(
                                                    error,
                                                    'Could not update the MCP'
                                                )
                                            )
                                        )
                                    },
                                },
                                {
                                    label: 'Delete MCP',
                                    danger: true,
                                    onClick: () => setRemoving(mcp.name),
                                },
                            ]}
                        />
                    </>
                }
            />
        )
    })

    const pluginRows = filteredFromPlugins.map((row) => {
        const missing = row.enabled ? missingFor(row.env) : []
        const status = !row.enabled
            ? 'Off'
            : !secretsReady
              ? ''
              : missing.length === 0
                ? 'Ready'
                : missing.length === 1
                  ? 'Needs a secret'
                  : 'Needs secrets'
        return (
            <FlatRow
                key={row.key}
                label={`Open ${row.pluginTitle}`}
                logo={<LogoTile logo={row.logo} name={row.name} large />}
                title={row.name}
                line={[status, `from ${row.pluginTitle}`].filter(Boolean).join(' · ')}
                tone={!row.enabled ? 'off' : missing.length > 0 ? 'warn' : 'dim'}
                dimmed={!row.enabled}
                onOpen={() => toItem('plugins', row.pluginName)}
            />
        )
    })

    const noResults = filtered.length === 0 && filteredFromPlugins.length === 0
    const searching = query.trim().length > 0

    return (
        <div className="flex flex-col gap-4">
            {(isLoading ? expectedMcps > 0 : hasAny) && (
                <div className="flex items-center gap-2">
                    <SearchInput value={query} onChange={setQuery} placeholder="Search MCPs" />
                    <span className="hidden md:block flex-1" />
                    {importButton(true)}
                    {addMenu}
                </div>
            )}
            <FormError>{actionError}</FormError>
            {isLoading || loadFailed || !hasAny || noResults ? (
                <ListBox>
                    {isLoading ? (
                        <ListSkeleton />
                    ) : loadFailed ? (
                        // E7: the one look of a page that did not load
                        <EmptyRow
                            art="loadError"
                            page
                            action={
                                <SecondaryButton onClick={() => retry()}>Try again</SecondaryButton>
                            }
                        >
                            Could not load MCPs
                        </EmptyRow>
                    ) : !hasAny ? (
                        <EmptyRow
                            art="mcps"
                            page
                            action={
                                <div className="flex items-center gap-2">
                                    <SecondaryButton onClick={() => openAdd()}>
                                        Add MCP
                                    </SecondaryButton>
                                    {importButton(false)}
                                </div>
                            }
                        >
                            No MCPs yet
                        </EmptyRow>
                    ) : (
                        <EmptyRow art="noResults" page>
                            No MCPs match
                        </EmptyRow>
                    )}
                </ListBox>
            ) : (
                // L3: 28px between sections, 16px only under the toolbar
                <div className={cn('flex flex-col', sectionGapClass)}>
                    {/* MC1-A: the servers you added, then the ones plugins bring */}
                    {(mcps.length > 0 && !searching) || filtered.length > 0 ? (
                        <section className="flex flex-col" aria-label="Your MCPs">
                            <SettingsSectionHeading
                                title="Your MCPs"
                                description="Servers you added."
                            />
                            {filtered.length > 0 ? (
                                <FlatGrid oneColumn>{yourRows}</FlatGrid>
                            ) : (
                                <ListBox>
                                    <EmptyRow>No MCPs yet</EmptyRow>
                                </ListBox>
                            )}
                        </section>
                    ) : null}
                    {filteredFromPlugins.length > 0 && (
                        <section className="flex flex-col" aria-label="From plugins">
                            <SettingsSectionHeading
                                title="From plugins"
                                description="Turn them on or off on the plugin."
                            />
                            <FlatGrid oneColumn>{pluginRows}</FlatGrid>
                        </section>
                    )}
                </div>
            )}
            <ConfirmModal
                isOpen={removing !== null}
                title={`Delete ${removing ?? ''}`}
                confirmLabel="Delete"
                errorFallback="Could not delete the MCP"
                onClose={() => setRemoving(null)}
                // the dialog waits for the server and shows a refusal inside (E8)
                onConfirm={() => (removing ? removeMcp(removing) : undefined)}
            />
        </div>
    )
}

const McpPage: React.FC<{ itemId: string }> = ({ itemId }) => {
    const { toTab, toItem } = useConnectionsNav()
    const { mcps, isLoading, loadFailed, setMcpEnabled, setMcpToolEnabled, removeMcp } = useMcps()
    const [isEditing, setIsEditing] = React.useState(false)
    const [isRemoving, setIsRemoving] = React.useState(false)
    const [toolQuery, setToolQuery] = React.useState('')
    const [actionError, setActionError] = React.useState<string | null>(null)

    const mcp = mcps.find((m) => m.name === itemId)
    if (!mcp) {
        return (
            <div className="flex flex-col">
                <BackLink label="MCPs" onClick={() => toTab('mcps')} />
                <ListBox className="mt-4">
                    {isLoading ? (
                        <ListSkeleton />
                    ) : (
                        <EmptyRow>{loadFailed ? 'Could not load MCPs' : 'MCP not found'}</EmptyRow>
                    )}
                </ListBox>
            </div>
        )
    }

    /** runs a change. a change the server refuses shows under the heading */
    const run = async (change: () => Promise<void>, fallback: string) => {
        setActionError(null)
        try {
            await change()
        } catch (error) {
            setActionError(connectionErrorMessage(error, fallback))
        }
    }

    const pill = statusPill(mcp)
    const tools = mcp.tools.filter((t) => matchesQuery(toolQuery, t.name))

    const authLabel =
        mcp.auth === 'header' ? `Header: ${mcp.headers.map((h) => h.key).join(', ')}` : 'None'

    return (
        <div className="flex flex-col">
            <BackLink label="MCPs" onClick={() => toTab('mcps')} />
            <DetailHeader
                title={mcp.name}
                logo={<LogoTile logo={logoForUrl(mcp.url)} name={mcp.name} large />}
            >
                <Pill tone={pill.tone}>{pill.label}</Pill>
                <Switch
                    checked={mcp.enabled}
                    label="Turn this MCP on or off"
                    onChange={(on) =>
                        run(() => setMcpEnabled(mcp.name, on), 'Could not update the MCP')
                    }
                />
                <span className="flex-1" />
                <SecondaryButton onClick={() => setIsEditing(true)}>Edit</SecondaryButton>
                <MoreMenu
                    label="MCP options"
                    items={[
                        {
                            label: 'Delete MCP',
                            danger: true,
                            onClick: () => setIsRemoving(true),
                        },
                    ]}
                />
            </DetailHeader>

            {actionError && (
                <div className="-mt-2 mb-4">
                    <FormError>{actionError}</FormError>
                </div>
            )}

            <div className={sectionSpaceClass}>
                <FactsBox
                    rows={[
                        // the error of the last session is the first row (CN9)
                        ...(mcp.status === 'error' && mcp.lastError
                            ? [
                                  {
                                      label: 'Last session',
                                      value: (
                                          <span className="text-[#F87171]">{mcp.lastError}</span>
                                      ),
                                  },
                              ]
                            : []),
                        {
                            label: 'Server URL',
                            value: <span className="font-mono text-[12.5px]">{mcp.url}</span>,
                        },
                        { label: 'Transport', value: mcp.transport.toUpperCase() },
                        { label: 'Auth', value: authLabel },
                    ]}
                />
            </div>

            {/* M3: a section heading like the Plugins detail page */}
            <SettingsSectionHeading
                title="Tools"
                action={
                    mcp.tools.length > 0 ? (
                        <SearchInput
                            value={toolQuery}
                            onChange={setToolQuery}
                            placeholder="Search tools"
                        />
                    ) : undefined
                }
            />
            <ListBox>
                {/* one short row, not a tall empty box (CN9) */}
                {mcp.tools.length === 0 ? (
                    <div className={listEmptyClass}>
                        {mcp.status === 'unknown'
                            ? 'No session has used this MCP yet'
                            : 'No tools yet'}
                    </div>
                ) : tools.length === 0 ? (
                    <div className={listEmptyClass}>No tools match</div>
                ) : (
                    <ListRows>
                        {tools.map((tool) => (
                            <ListRow key={tool.name}>
                                <span
                                    className={cn(
                                        'flex-1 min-w-0 truncate font-mono text-[12.5px]',
                                        tool.enabled ? 'text-[#D6D5C9]' : 'text-[#7B7A79]'
                                    )}
                                >
                                    {tool.name}
                                </span>
                                <Switch
                                    checked={tool.enabled}
                                    label={`Allow ${tool.name}`}
                                    onChange={(on) =>
                                        run(
                                            () => setMcpToolEnabled(mcp.name, tool.name, on),
                                            'Could not update the tool'
                                        )
                                    }
                                />
                            </ListRow>
                        ))}
                    </ListRows>
                )}
            </ListBox>

            <McpFormModal isOpen={isEditing} existing={mcp} onClose={() => setIsEditing(false)} />
            <ConfirmModal
                isOpen={isRemoving}
                title={`Delete ${mcp.name}`}
                confirmLabel="Delete"
                errorFallback="Could not delete the MCP"
                onClose={() => setIsRemoving(false)}
                // the dialog waits for the server and shows a refusal inside (E8)
                onConfirm={async () => {
                    await removeMcp(mcp.name)
                    toTab('mcps')
                }}
            />
        </div>
    )
}

const McpFormModal: React.FC<{
    isOpen: boolean
    existing?: ConnectionsMcp
    onClose: () => void
    /** a new server only: the dialog offers to import from a repository (U1-A, phones) */
    onImport?: () => void
}> = ({ isOpen, existing, onClose, onImport }) => {
    if (!isOpen) return null
    return <McpForm existing={existing} onClose={onClose} onImport={onImport} />
}

const McpForm: React.FC<{
    existing?: ConnectionsMcp
    onClose: () => void
    onImport?: () => void
}> = ({ existing, onClose, onImport }) => {
    const { toItem } = useConnectionsNav()
    const { mcps, saveMcp } = useMcps()

    const [name, setName] = React.useState(existing?.name ?? '')
    const [url, setUrl] = React.useState(existing?.url ?? '')
    const [transport, setTransport] = React.useState<McpTransport>(existing?.transport ?? 'http')
    const [auth, setAuth] = React.useState<McpAuth>(existing?.auth ?? 'none')
    const [headers, setHeaders] = React.useState(
        existing?.headers.length ? existing.headers : [{ key: 'Authorization', value: '' }]
    )
    const [shownHeaders, setShownHeaders] = React.useState<Record<number, boolean>>({})
    const [touched, setTouched] = React.useState(false)
    const [isSaving, setIsSaving] = React.useState(false)
    const [saveError, setSaveError] = React.useState<string | null>(null)

    const nameError = !name
        ? touched
            ? 'Add a name'
            : null
        : !NAME_PATTERN.test(name)
          ? 'Use letters, numbers, dashes and underscores'
          : mcps.some((m) => m.name === name && m.name !== existing?.name)
            ? 'You already have an MCP with this name'
            : null
    const urlError = !url
        ? touched
            ? 'Add the server URL'
            : null
        : !/^https:\/\/\S+$/.test(url)
          ? 'Enter a full URL starting with https://'
          : url.length > URL_MAX
            ? `A URL is at most ${URL_MAX} characters`
            : null

    // the api never returns a header value. a header sent empty keeps its saved value,
    // so only a header that is not saved yet needs one
    const savedHeaderKeys = existing?.auth === 'header' ? existing.headers.map((h) => h.key) : []
    const namedHeaders = headers
        .map((h) => ({ key: h.key.trim(), value: h.value }))
        .filter((h) => h.key)
    const headersReady =
        auth !== 'header' ||
        (namedHeaders.length > 0 &&
            namedHeaders.every((h) => h.value || savedHeaderKeys.includes(h.key)))
    const headerError = touched && !headersReady ? 'Add the header name and value' : null
    const isValid = Boolean(name && url && !nameError && !urlError && headersReady)

    const handleSubmit = async () => {
        setTouched(true)
        if (!isValid || isSaving) return
        const draft: ConnectionsMcp = {
            name,
            url,
            transport,
            auth,
            headers: auth === 'header' ? namedHeaders : [],
            enabled: existing?.enabled ?? true,
            // a session sets the status and the tools. the server keeps what it has
            status: existing?.status ?? 'unknown',
            tools: existing?.tools ?? [],
        }
        setSaveError(null)
        setIsSaving(true)
        try {
            const saved = await saveMcp(draft, existing?.name)
            if (!existing) {
                // going to the new MCP's page drops ?add, which closes this modal
                toItem('mcps', saved.name)
                return
            }
            onClose()
            if (existing.name !== saved.name) toItem('mcps', saved.name, { replace: true })
        } catch (error) {
            setSaveError(connectionErrorMessage(error, 'Could not save the MCP'))
        } finally {
            setIsSaving(false)
        }
    }

    return (
        <Modal
            isOpen
            onClose={onClose}
            title={existing ? `Edit ${existing.name}` : 'Add MCP'}
            description="Cloud sessions connect to it on every run."
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[420px]"
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    handleSubmit()
                }}
                className="flex flex-col gap-4"
            >
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="mcp-name" className={fieldLabelClass}>
                        Name
                    </label>
                    <input
                        id="mcp-name"
                        autoFocus
                        value={name}
                        placeholder="e.g. neon"
                        onChange={(e) => setName(e.target.value)}
                        className={inputClass}
                    />
                    <FormError>{nameError}</FormError>
                </div>
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="mcp-url" className={fieldLabelClass}>
                        Server URL
                    </label>
                    <input
                        id="mcp-url"
                        value={url}
                        placeholder="https://mcp.example.com/mcp"
                        onChange={(e) => setUrl(e.target.value.trim())}
                        className={cn(inputClass, 'font-mono')}
                    />
                    <FormError>{urlError}</FormError>
                </div>
                <div className="flex flex-col gap-1.5">
                    <span className={fieldLabelClass}>Transport</span>
                    <ChoiceGroup
                        label="Transport"
                        value={transport}
                        onChange={setTransport}
                        options={[
                            { value: 'http', label: 'HTTP' },
                            { value: 'sse', label: 'SSE' },
                        ]}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <span className={fieldLabelClass}>Auth</span>
                    <ChoiceGroup
                        label="Auth"
                        value={auth}
                        onChange={setAuth}
                        options={[
                            { value: 'none', label: 'None' },
                            { value: 'header', label: 'Header' },
                        ]}
                    />
                </div>
                {auth === 'header' && (
                    <div className="flex flex-col gap-2">
                        {headers.map((header, index) => (
                            <div key={index} className="flex items-center gap-2">
                                <input
                                    aria-label="Header name"
                                    value={header.key}
                                    placeholder="Authorization"
                                    onChange={(e) =>
                                        setHeaders((list) =>
                                            list.map((h, i) =>
                                                i === index ? { ...h, key: e.target.value } : h
                                            )
                                        )
                                    }
                                    className={cn(inputClass, 'font-mono flex-1 min-w-0')}
                                />
                                <div className="relative flex-1 min-w-0">
                                    <input
                                        aria-label="Header value"
                                        type={shownHeaders[index] ? 'text' : 'password'}
                                        value={header.value}
                                        placeholder={
                                            savedHeaderKeys.includes(header.key.trim())
                                                ? 'Saved value'
                                                : 'Bearer …'
                                        }
                                        onChange={(e) =>
                                            setHeaders((list) =>
                                                list.map((h, i) =>
                                                    i === index
                                                        ? { ...h, value: e.target.value }
                                                        : h
                                                )
                                            )
                                        }
                                        className={cn(inputClass, 'font-mono pr-10')}
                                    />
                                    <button
                                        type="button"
                                        aria-label={
                                            shownHeaders[index] ? 'Hide value' : 'Show value'
                                        }
                                        onClick={() =>
                                            setShownHeaders((s) => ({ ...s, [index]: !s[index] }))
                                        }
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7B7A79] hover:text-[#D6D5C9] transition-colors cursor-pointer"
                                    >
                                        {shownHeaders[index] ? (
                                            <EyeOff className="w-4 h-4" />
                                        ) : (
                                            <Eye className="w-4 h-4" />
                                        )}
                                    </button>
                                </div>
                                {headers.length > 1 && (
                                    <CloseButton
                                        label="Remove header"
                                        onClick={() =>
                                            setHeaders((list) => list.filter((_, i) => i !== index))
                                        }
                                    />
                                )}
                            </div>
                        ))}
                        <button
                            type="button"
                            onClick={() => setHeaders((list) => [...list, { key: '', value: '' }])}
                            className="self-start flex items-center gap-1 text-[12px] text-[#87B2F4] hover:underline cursor-pointer"
                        >
                            <Plus className="w-3 h-3" />
                            Add header
                        </button>
                        <FormError>{headerError}</FormError>
                    </div>
                )}

                <FormError>{saveError}</FormError>

                <ModalActions
                    onCancel={onClose}
                    isPending={isSaving}
                    submitLabel={existing ? 'Save' : 'Add MCP'}
                    leading={
                        !existing && onImport ? (
                            <button
                                type="button"
                                onClick={onImport}
                                className="text-[12.5px] font-medium text-[#87B2F4] hover:underline cursor-pointer"
                            >
                                Import from a repository
                            </button>
                        ) : undefined
                    }
                />
            </form>
        </Modal>
    )
}
