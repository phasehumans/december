import { ArrowUpRight, RefreshCw } from 'lucide-react'
import React from 'react'
import { useLocation } from 'react-router-dom'

import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { usePlugins } from '../hooks/usePlugins'
import {
    usePluginSecrets,
    needsSecretsLabel,
    secretStateLabel,
    secretStateOf,
} from '../hooks/usePluginSecrets'
import { logoForPlugin, logoForUrl, shortUrl } from '../lib/brandLogos'

import {
    BackLink,
    ConfirmModal,
    DetailHeader,
    DoneHint,
    EmptyRow,
    FactsBox,
    FormError,
    ListBox,
    ListRow,
    ListRows,
    ListSkeleton,
    LogoTile,
    ModalActions,
    MoreMenu,
    Pill,
    PrimaryButton,
    SearchInput,
    SecondaryButton,
    Spinner,
    Switch,
    fieldLabelClass,
    inputClass,
    matchesQuery,
} from './ConnectionsUi'
import {
    InstallPluginModal,
    MarketplaceSection,
    PluginDetailsModal,
    RUNS_COMMANDS,
} from './Marketplace'
import { PluginSecretModal } from './PluginSecretModal'

import type { ApiMarketplacePlugin, ApiPlugin } from '../api/plugins'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { listEmptyClass, sectionGapClass } from '@/features/profile/components/settingsStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { apiErrorMessage } from '@/shared/lib/apiErrorMessage'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// plugins in the cli's format (plugin.json, skills/, mcp.json), from the built-in
// marketplace or a public github repository. cloud sessions get their files, skills and
// mcp servers in the sandbox

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "2 skills, 1 MCP" */
export const describeContents = (plugin: Pick<ApiPlugin, 'skills' | 'mcpServers'>) =>
    [
        plugin.skills.length > 0 ? plural(plugin.skills.length, 'skill', 'skills') : '',
        plugin.mcpServers.length > 0 ? plural(plugin.mcpServers.length, 'MCP', 'MCPs') : '',
    ]
        .filter(Boolean)
        .join(', ')

const formatSize = (bytes: number) =>
    bytes < 1024
        ? `${bytes} B`
        : bytes < 1024 * 1024
          ? `${Math.round(bytes / 1024)} KB`
          : `${(bytes / 1024 / 1024).toFixed(1)} MB`

export const PluginsTab: React.FC<{ itemId?: string }> = ({ itemId }) => {
    const { addParam, closeAdd } = useConnectionsNav()
    return (
        <>
            {itemId ? <PluginPage itemId={itemId} /> : <PluginsList />}
            {!itemId && addParam !== null && <AddPluginModal onClose={closeAdd} />}
        </>
    )
}

/** "Drive a real browser... · 1 MCP": the grey line of an installed plugin (G1) */
const pluginLine = (plugin: ApiPlugin) =>
    [plugin.description || plugin.source, describeContents(plugin)].filter(Boolean).join(' · ')

/** the amber words of a row whose plugin misses a secret (IN2) */
const needsWords = (missing: string[]) =>
    missing.length === 1 ? 'Needs a secret' : 'Needs secrets'

const PluginsList: React.FC = () => {
    const { toItem, openAdd } = useConnectionsNav()
    const location = useLocation()
    const isPhone = useIsPhone()
    const {
        plugins,
        isLoading,
        loadFailed,
        marketplaces,
        marketplaceLoading,
        marketplaceFailed,
        install,
        setEnabled,
        uninstall,
        update,
    } = usePlugins({ withMarketplace: true })
    const { secrets, missingFor } = usePluginSecrets()
    const [query, setQuery] = React.useState('')
    const [uninstalling, setUninstalling] = React.useState<ApiPlugin | null>(null)
    const [details, setDetails] = React.useState<ApiMarketplacePlugin | null>(null)
    const [installing, setInstalling] = React.useState<ApiMarketplacePlugin | null>(null)
    const [addingSecret, setAddingSecret] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState<string | null>(null)
    const [justInstalled, setJustInstalled] = React.useState<string | null>(null)
    const [actionError, setActionError] = React.useState<string | null>(null)

    /** runs a change from a row; a change the server refuses shows above the list */
    const run = async (name: string, change: () => Promise<unknown>, fallback: string) => {
        setActionError(null)
        setBusy(name)
        try {
            await change()
            return true
        } catch (error) {
            setActionError(apiErrorMessage(error, fallback))
            return false
        } finally {
            setBusy(null)
        }
    }

    const filtered = plugins.filter((plugin) =>
        matchesQuery(query, plugin.name, plugin.description, plugin.source)
    )
    const isInstalled = (entry: ApiMarketplacePlugin) =>
        entry.installed || plugins.some((plugin) => plugin.name === entry.name)
    // an installed plugin is in Installed only, not again in Marketplace (CN4)
    const allEntries = marketplaces.flatMap((market) => market.plugins)
    const notInstalled = allEntries.filter((entry) => !isInstalled(entry))
    const catalog = notInstalled.filter((entry) =>
        matchesQuery(query, entry.name, entry.description, entry.category)
    )
    // MK7-A: the search covers both lists, so it counts both
    const searchCount = plugins.length + notInstalled.length

    // MC3-A: "From marketplace" on the MCPs tab opens this tab at the marketplace
    React.useEffect(() => {
        if (location.hash !== '#marketplace' || marketplaceLoading) return
        document.getElementById('marketplace')?.scrollIntoView({ block: 'start' })
    }, [location.hash, marketplaceLoading])

    const confirmInstall = (entry: ApiMarketplacePlugin) => {
        const missing = missingFor(entry.env)
        setInstalling(null)
        setDetails(null)
        void run(entry.name, () => install(entry.name), 'Could not install the plugin').then(
            (ok) => {
                if (!ok) return
                setJustInstalled(entry.name)
                // MK5-A: "Install, add secrets next" asks for the first missing secret
                if (missing.length > 0) setAddingSecret(missing[0])
            }
        )
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
                <SearchInput
                    value={query}
                    onChange={setQuery}
                    placeholder={
                        searchCount > 0 ? `Search ${searchCount} plugins` : 'Search plugins'
                    }
                />
                <span className="hidden md:block flex-1" />
                <PrimaryButton onClick={() => openAdd('repo')}>Add plugin</PrimaryButton>
            </div>
            <FormError>{actionError}</FormError>

            {/* L3: 28px between sections, 16px only under the toolbar */}
            <div className={cn('flex flex-col', sectionGapClass)}>
                {/* G3: no empty box. the installed list shows once there is a plugin */}
                {(isLoading || loadFailed || plugins.length > 0) && (
                    <section className="flex flex-col" aria-label="Installed">
                        <SettingsSectionHeading title="Installed" />
                        <ListBox>
                            {isLoading ? (
                                <ListSkeleton />
                            ) : loadFailed ? (
                                <EmptyRow>Could not load plugins</EmptyRow>
                            ) : filtered.length === 0 ? (
                                <div className={listEmptyClass}>No plugins match</div>
                            ) : (
                                <ListRows>
                                    {filtered.map((plugin) => {
                                        const missing = plugin.enabled ? missingFor(plugin.env) : []
                                        return (
                                            <ListRow
                                                key={plugin.name}
                                                onClick={() => toItem('plugins', plugin.name)}
                                            >
                                                <span
                                                    className={cn(!plugin.enabled && 'opacity-50')}
                                                >
                                                    <LogoTile
                                                        logo={logoForPlugin(plugin)}
                                                        name={plugin.name}
                                                    />
                                                </span>
                                                <span className="flex-1 min-w-0 flex flex-col">
                                                    <span
                                                        className={cn(
                                                            'truncate',
                                                            plugin.enabled
                                                                ? 'text-[#D6D5C9]'
                                                                : 'text-[#7B7A79]'
                                                        )}
                                                    >
                                                        {plugin.name}
                                                    </span>
                                                    {/* IN2-A: on a phone the line names the secret */}
                                                    {isPhone && missing.length > 0 ? (
                                                        <span className="text-[12px] text-[#E5B567] truncate">
                                                            {needsSecretsLabel(missing)}
                                                        </span>
                                                    ) : (
                                                        <span className="text-[12px] text-[#7B7A79] truncate">
                                                            {pluginLine(plugin)}
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="flex items-center justify-end gap-2 shrink-0">
                                                    {plugin.name === justInstalled &&
                                                        missing.length === 0 && (
                                                            <DoneHint>Installed</DoneHint>
                                                        )}
                                                    {!isPhone && missing.length > 0 && (
                                                        <>
                                                            <span
                                                                className="text-[12.5px] text-[#E5B567]"
                                                                title={missing.join(', ')}
                                                            >
                                                                {needsWords(missing)}
                                                            </span>
                                                            <SecondaryButton
                                                                small
                                                                onClick={() =>
                                                                    setAddingSecret(missing[0])
                                                                }
                                                            >
                                                                Add secret
                                                            </SecondaryButton>
                                                        </>
                                                    )}
                                                    {plugin.updateAvailable && (
                                                        <Pill tone="warn">Update</Pill>
                                                    )}
                                                    <Switch
                                                        checked={plugin.enabled}
                                                        label={`Turn ${plugin.name} on or off`}
                                                        onChange={(on) =>
                                                            void run(
                                                                plugin.name,
                                                                () => setEnabled(plugin.name, on),
                                                                'Could not update the plugin'
                                                            )
                                                        }
                                                    />
                                                    <MoreMenu
                                                        label={`${plugin.name} options`}
                                                        items={[
                                                            {
                                                                label: 'Open',
                                                                icon: ArrowUpRight,
                                                                onClick: () =>
                                                                    toItem('plugins', plugin.name),
                                                            },
                                                            {
                                                                label: 'Update',
                                                                icon: RefreshCw,
                                                                hidden: busy === plugin.name,
                                                                onClick: () =>
                                                                    void run(
                                                                        plugin.name,
                                                                        () => update(plugin.name),
                                                                        'Could not update the plugin'
                                                                    ),
                                                            },
                                                            {
                                                                label: 'Uninstall',
                                                                danger: true,
                                                                onClick: () =>
                                                                    setUninstalling(plugin),
                                                            },
                                                        ]}
                                                    />
                                                </span>
                                            </ListRow>
                                        )
                                    })}
                                </ListRows>
                            )}
                        </ListBox>
                    </section>
                )}

                {marketplaceLoading || marketplaceFailed ? (
                    <section className="flex flex-col" aria-label="Marketplace">
                        <SettingsSectionHeading
                            title="Marketplace"
                            description="Picked by December."
                        />
                        <ListBox>
                            {marketplaceLoading ? (
                                <ListSkeleton />
                            ) : (
                                <EmptyRow>Could not load the marketplace</EmptyRow>
                            )}
                        </ListBox>
                    </section>
                ) : (
                    <MarketplaceSection
                        entries={catalog}
                        query={query}
                        catalogEmpty={allEntries.length === 0}
                        busy={busy}
                        missingFor={missingFor}
                        onOpen={setDetails}
                        onInstall={setInstalling}
                    />
                )}
            </div>

            <PluginDetailsModal
                entry={details}
                secrets={secrets}
                busy={busy}
                onClose={() => setDetails(null)}
                onInstall={(entry) => {
                    setDetails(null)
                    setInstalling(entry)
                }}
                onAddSecret={setAddingSecret}
            />
            <InstallPluginModal
                entry={installing}
                secrets={secrets}
                missing={installing ? missingFor(installing.env) : []}
                onClose={() => setInstalling(null)}
                onConfirm={confirmInstall}
            />
            <PluginSecretModal name={addingSecret} onClose={() => setAddingSecret(null)} />
            <ConfirmModal
                isOpen={uninstalling !== null}
                title={`Uninstall ${uninstalling?.name ?? ''}?`}
                body={
                    uninstalling && describeContents(uninstalling)
                        ? `Its ${describeContents(uninstalling)} are removed too.`
                        : undefined
                }
                confirmLabel="Uninstall"
                onClose={() => setUninstalling(null)}
                onConfirm={() => {
                    const plugin = uninstalling
                    setUninstalling(null)
                    if (plugin) {
                        void run(
                            plugin.name,
                            () => uninstall(plugin.name),
                            'Could not uninstall the plugin'
                        )
                    }
                }}
            />
        </div>
    )
}

/** one row of "What it adds" and "Secrets" on a plugin page (IN3) */
const ItemRow: React.FC<{
    logo?: React.ReactNode
    name: string
    mono?: boolean
    note?: string
    children?: React.ReactNode
}> = ({ logo, name, mono, note, children }) => (
    <ListRow>
        {logo}
        <span className="flex-1 min-w-0 flex flex-col">
            <span className={cn('truncate text-[#D6D5C9]', mono && 'font-mono text-[12.5px]')}>
                {name}
            </span>
            {note && <span className="text-[12px] text-[#7B7A79] truncate">{note}</span>}
        </span>
        {children && <span className="flex items-center gap-2.5 shrink-0">{children}</span>}
    </ListRow>
)

/** "MCP server · npx", "MCP server · mcp.linear.app" */
const serverNote = (server: ApiPlugin['mcpServers'][number]) => {
    if (server.transport === 'stdio') {
        const command = server.target.trim().split(/\s+/)[0]
        return command ? `MCP server · ${command}` : 'MCP server'
    }
    return `MCP server · ${shortUrl(server.target)}`
}

const PluginPage: React.FC<{ itemId: string }> = ({ itemId }) => {
    const { toTab } = useConnectionsNav()
    const { plugins, isLoading, loadFailed, setEnabled, update, uninstall } = usePlugins()
    const { secrets, ready: secretsReady, missingFor } = usePluginSecrets()
    const [isUninstalling, setIsUninstalling] = React.useState(false)
    const [addingSecret, setAddingSecret] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState<'update' | 'uninstall' | 'switch' | null>(null)
    const [notice, setNotice] = React.useState<string | null>(null)
    const [error, setError] = React.useState<string | null>(null)

    const back = <BackLink label="Plugins" onClick={() => toTab('plugins')} />
    const plugin = plugins.find((row) => row.name === itemId)
    if (isLoading || loadFailed || !plugin) {
        return (
            <div className="flex flex-col">
                {back}
                <ListBox className="mt-4">
                    {isLoading ? (
                        <ListSkeleton />
                    ) : (
                        <EmptyRow>
                            {loadFailed ? 'Could not load plugins' : 'Plugin not found'}
                        </EmptyRow>
                    )}
                </ListBox>
            </div>
        )
    }

    const act = async (
        kind: 'update' | 'uninstall' | 'switch',
        change: () => Promise<void>,
        fallback: string
    ) => {
        setError(null)
        setNotice(null)
        setBusy(kind)
        try {
            await change()
        } catch (failure) {
            setError(apiErrorMessage(failure, fallback))
        } finally {
            setBusy(null)
        }
    }

    const missing = missingFor(plugin.env)
    const logo = logoForPlugin(plugin)
    const facts = [
        {
            label: 'Source',
            value: <span className="font-mono text-[12.5px]">{plugin.source}</span>,
        },
        {
            label: 'Version',
            value: (
                <span className="font-mono text-[12.5px]">
                    {[plugin.version, plugin.commitSha?.slice(0, 7)].filter(Boolean).join(' · ') ||
                        '-'}
                </span>
            ),
        },
        {
            label: 'Files',
            value: `${plural(plugin.fileCount, 'file', 'files')} · ${formatSize(plugin.sizeBytes)}`,
        },
    ]
    const hasContents = plugin.skills.length > 0 || plugin.mcpServers.length > 0

    return (
        <div className="flex flex-col">
            {back}
            <DetailHeader
                title={plugin.name}
                logo={<LogoTile logo={logo} name={plugin.name} large />}
            >
                <Switch
                    checked={plugin.enabled}
                    disabled={busy === 'switch'}
                    label="Turn this plugin on or off"
                    onChange={(on) =>
                        void act(
                            'switch',
                            () => setEnabled(plugin.name, on),
                            'Could not update the plugin'
                        )
                    }
                />
                <span className="flex-1" />
                <SecondaryButton
                    disabled={busy !== null}
                    onClick={() =>
                        void act(
                            'update',
                            async () => {
                                const { changed } = await update(plugin.name)
                                setNotice(changed ? 'Updated' : 'Up to date')
                            },
                            'Could not update the plugin'
                        )
                    }
                >
                    {busy === 'update' ? (
                        <>
                            <Spinner />
                            Updating
                        </>
                    ) : plugin.updateAvailable ? (
                        'Update available'
                    ) : (
                        'Update'
                    )}
                </SecondaryButton>
                <MoreMenu
                    label="Plugin options"
                    items={[
                        {
                            label: 'Uninstall',
                            danger: true,
                            onClick: () => setIsUninstalling(true),
                        },
                    ]}
                />
            </DetailHeader>
            {plugin.description && (
                <p className="-mt-3 mb-4 text-[13px] text-[#9A9998]">{plugin.description}</p>
            )}
            <div className="flex items-center gap-2 mb-3 min-h-0 empty:hidden">
                {notice && <DoneHint>{notice}</DoneHint>}
                <FormError>{error}</FormError>
            </div>

            {/* IN3-A: what the plugin adds first, then its secrets, then the facts */}
            <section className="flex flex-col mb-7" aria-label="What it adds">
                <SettingsSectionHeading
                    title="What it adds"
                    description="Skills and MCPs your sessions get from it."
                />
                <ListBox>
                    {!hasContents ? (
                        <EmptyRow>No skills or MCPs</EmptyRow>
                    ) : (
                        <ListRows>
                            {plugin.mcpServers.map((server) => (
                                <ItemRow
                                    key={`mcp-${server.name}`}
                                    logo={
                                        <LogoTile
                                            logo={
                                                logo ??
                                                (server.transport === 'stdio'
                                                    ? undefined
                                                    : logoForUrl(server.target))
                                            }
                                            name={server.name}
                                        />
                                    }
                                    name={server.name}
                                    note={serverNote(server)}
                                >
                                    {plugin.enabled && secretsReady && (
                                        <span
                                            className={cn(
                                                'text-[12.5px]',
                                                missing.length > 0
                                                    ? 'text-[#E5B567]'
                                                    : 'text-[#7B7A79]'
                                            )}
                                        >
                                            {missing.length > 0 ? needsWords(missing) : 'Ready'}
                                        </span>
                                    )}
                                </ItemRow>
                            ))}
                            {plugin.skills.map((skill) => (
                                <ItemRow
                                    key={`skill-${skill.name}`}
                                    name={skill.name}
                                    note={
                                        skill.description ? `Skill · ${skill.description}` : 'Skill'
                                    }
                                />
                            ))}
                        </ListRows>
                    )}
                </ListBox>
            </section>

            {plugin.env.length > 0 && (
                <section className="flex flex-col mb-7" aria-label="Secrets">
                    <SettingsSectionHeading
                        title="Secrets"
                        description="Read from your Secrets page by name."
                    />
                    <ListBox>
                        <ListRows>
                            {plugin.env.map((name) => {
                                const state = secretStateOf(name, secrets)
                                return (
                                    <ItemRow key={name} name={name} mono>
                                        {secretsReady && (
                                            <span
                                                className={cn(
                                                    'text-[12.5px]',
                                                    state.kind === 'missing'
                                                        ? 'text-[#E5B567]'
                                                        : 'text-[#7B7A79]'
                                                )}
                                            >
                                                {secretStateLabel(state)}
                                            </span>
                                        )}
                                        {secretsReady && state.kind === 'missing' && (
                                            <SecondaryButton
                                                small
                                                onClick={() => setAddingSecret(name)}
                                            >
                                                Add secret
                                            </SecondaryButton>
                                        )}
                                    </ItemRow>
                                )
                            })}
                        </ListRows>
                    </ListBox>
                </section>
            )}

            <section className="flex flex-col" aria-label="Details">
                <SettingsSectionHeading title="Details" />
                <FactsBox rows={facts} />
            </section>

            <PluginSecretModal name={addingSecret} onClose={() => setAddingSecret(null)} />
            <ConfirmModal
                isOpen={isUninstalling}
                title={`Uninstall ${plugin.name}?`}
                body={
                    describeContents(plugin)
                        ? `Its ${describeContents(plugin)} are removed too.`
                        : undefined
                }
                confirmLabel="Uninstall"
                onClose={() => setIsUninstalling(false)}
                onConfirm={() => {
                    setIsUninstalling(false)
                    void act(
                        'uninstall',
                        async () => {
                            await uninstall(plugin.name)
                            toTab('plugins')
                        },
                        'Could not uninstall the plugin'
                    )
                }}
            />
        </div>
    )
}

/** owner/repo, a github.com link or a marketplace name, like `december plugin install` */
const AddPluginModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const { toItem } = useConnectionsNav()
    const { install } = usePlugins()
    const [source, setSource] = React.useState('')
    const [error, setError] = React.useState<string | null>(null)
    const [isPending, setIsPending] = React.useState(false)

    const handleSubmit = async () => {
        const value = source.trim()
        if (!value || isPending) return
        setError(null)
        setIsPending(true)
        try {
            const plugin = await install(value)
            onClose()
            toItem('plugins', plugin.name)
        } catch (failure) {
            setError(apiErrorMessage(failure, 'Could not install the plugin'))
        } finally {
            setIsPending(false)
        }
    }

    return (
        <Modal
            isOpen
            onClose={onClose}
            title="Add plugin"
            description={RUNS_COMMANDS}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    void handleSubmit()
                }}
                className="flex flex-col gap-4"
            >
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="plugin-source" className={fieldLabelClass}>
                        GitHub repository or plugin name
                    </label>
                    <input
                        id="plugin-source"
                        autoFocus
                        value={source}
                        maxLength={300}
                        placeholder="owner/repo"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        onChange={(e) => setSource(e.target.value)}
                        className={cn(inputClass, 'font-mono')}
                    />
                </div>
                <FormError>{error}</FormError>
                <ModalActions
                    onCancel={onClose}
                    submitLabel="Install"
                    submitDisabled={!source.trim()}
                    isPending={isPending}
                />
            </form>
        </Modal>
    )
}
