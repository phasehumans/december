import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, FolderGit2, Power, RefreshCw, Upload } from 'lucide-react'
import React from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useConnectionsNav } from '../hooks/useConnectionsNav'
import { usePlugins } from '../hooks/usePlugins'
import { usePluginSecrets, secretStateLabel, secretStateOf } from '../hooks/usePluginSecrets'
import { logoForPlugin, logoForUrl, shortUrl } from '../lib/brandLogos'

import {
    AddMenuButton,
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
    SearchInput,
    SecondaryButton,
    Spinner,
    Switch,
    fieldLabelClass,
    inputClass,
    matchesQuery,
    useFlashText,
} from './ConnectionsUi'
import {
    CatalogLink,
    FlatGrid,
    FlatRow,
    InstallPluginModal,
    MarketplaceSection,
    PluginDetailsModal,
    RUNS_COMMANDS,
    byTitle,
    matchesEntry,
    type RowTone,
} from './Marketplace'
import { PluginSecretModal } from './PluginSecretModal'
import { UploadPluginModal } from './UploadPluginModal'

import type { ApiMarketplacePlugin, ApiPlugin, ApiPluginSignIn } from '../api/plugins'

import { SECRETS_KEY, secretsAPI } from '@/features/profile/api/secrets'
import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { sectionGapClass } from '@/features/profile/components/settingsStyles'
import { SettingsLoadErrorRow } from '@/features/profile/components/SettingsUi'
import { Modal } from '@/shared/components/ui/Modal'
import { apiErrorMessage } from '@/shared/lib/apiErrorMessage'
import { formatSize } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'

// plugins in the cli's format (plugin.json, skills/, mcp.json), from the built-in
// marketplace, a public github repository or a .zip. cloud sessions get their files, skills and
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

export const PluginsTab: React.FC<{ itemId?: string }> = ({ itemId }) => {
    const { addParam, closeAdd } = useConnectionsNav()
    return (
        <>
            {itemId ? <PluginPage itemId={itemId} /> : <PluginsList />}
            {!itemId && addParam === 'upload' && <UploadPluginModal onClose={closeAdd} />}
            {!itemId && addParam !== null && addParam !== 'upload' && (
                <AddPluginModal onClose={closeAdd} />
            )}
        </>
    )
}

/**
 * true when the tool gives nothing until the user signs in to it (again). a server from before
 * the sign-in sends no `signIn` at all, and the web can be live before the server is
 */
const needsSignIn = (plugin: ApiPlugin) =>
    Boolean(plugin.signIn) && plugin.signIn?.state !== 'signed_in'

const SIGN_IN_FAILED = 'Could not sign in. Try again.'

/** the message of a sign-in that came back with an error. it goes away with a reload */
const useSignInError = (): string | null => {
    const [searchParams, setSearchParams] = useSearchParams()
    const failed = searchParams.get('signin') === 'error'
    const [error, setError] = React.useState<string | null>(failed ? SIGN_IN_FAILED : null)
    React.useEffect(() => {
        if (!failed) return
        setError(SIGN_IN_FAILED)
        setSearchParams(
            (prev) => {
                const next = new URLSearchParams(prev)
                next.delete('signin')
                return next
            },
            { replace: true }
        )
    }, [failed, setSearchParams])
    return error
}

/**
 * I1-A: the line under an installed plugin is its status. Off is grey; a missing sign-in or
 * secret and an update are amber, the update last since the plugin starts without it
 */
const statusOf = (plugin: ApiPlugin, missing: string[]): { line: string; tone: RowTone } => {
    if (!plugin.enabled) return { line: 'Off', tone: 'off' }
    if (needsSignIn(plugin)) return { line: 'Needs a sign-in', tone: 'warn' }
    if (missing.length > 0) {
        return { line: missing.length === 1 ? 'Needs a secret' : 'Needs secrets', tone: 'warn' }
    }
    if (plugin.updateAvailable) return { line: 'Update ready', tone: 'warn' }
    return { line: 'On', tone: 'dim' }
}

/** the amber words of a server whose plugin misses a secret */
const needsWords = (missing: string[]) =>
    missing.length === 1 ? 'Needs a secret' : 'Needs secrets'

const PluginsList: React.FC = () => {
    const { toItem, openAdd } = useConnectionsNav()
    const location = useLocation()
    const queryClient = useQueryClient()
    const {
        plugins,
        isLoading,
        loadFailed,
        retry,
        retryMarketplace,
        marketplaces,
        marketplaceLoading,
        marketplaceFailed,
        install,
        setEnabled,
        uninstall,
        update,
        signIn,
    } = usePlugins({ withMarketplace: true })
    const { secrets, ready: secretsReady, missingFor } = usePluginSecrets()
    const [query, setQuery] = React.useState('')
    const [uninstalling, setUninstalling] = React.useState<ApiPlugin | null>(null)
    const [details, setDetails] = React.useState<ApiMarketplacePlugin | null>(null)
    const [installing, setInstalling] = React.useState<ApiMarketplacePlugin | null>(null)
    const [addingSecret, setAddingSecret] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState<string | null>(null)
    const [justInstalled, setJustInstalled] = React.useState<string | null>(null)
    // E9: what an update did, on the row of the plugin for 2 seconds
    const [updated, flashUpdated] = useFlashText<{ name: string; text: string }>()
    const [actionError, setActionError] = React.useState<string | null>(useSignInError())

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

    const filtered = plugins
        .filter((plugin) =>
            matchesQuery(query, plugin.title, plugin.name, plugin.description, plugin.source)
        )
        .sort(byTitle)
    const isInstalled = (entry: ApiMarketplacePlugin) =>
        entry.installed || plugins.some((plugin) => plugin.name === entry.name)
    // an installed plugin is in Installed only, not again in Marketplace (CN4)
    const allEntries = marketplaces.flatMap((market) => market.plugins)
    const notInstalled = allEntries.filter((entry) => !isInstalled(entry))
    const catalog = notInstalled.filter((entry) => matchesEntry(query, entry))
    // MK7-A: the search covers both lists, so it counts both
    const searchCount = plugins.length + notInstalled.length

    // MC3-A: "From marketplace" on the MCPs tab opens this tab at the marketplace
    React.useEffect(() => {
        if (location.hash !== '#marketplace' || marketplaceLoading) return
        document.getElementById('marketplace')?.scrollIntoView({ block: 'start' })
    }, [location.hash, marketplaceLoading])

    /**
     * K1-A: the keys typed in the install dialog are saved to Secrets first (all or none),
     * then the plugin is installed. an error keeps the dialog open with the message
     */
    const installWithSecrets = async (
        entry: ApiMarketplacePlugin,
        values: Record<string, string>
    ) => {
        const rows = Object.entries(values).map(([name, value]) => ({ name, value }))
        if (rows.length > 0) {
            try {
                await secretsAPI.createSecrets({ secrets: rows })
            } catch (error) {
                throw new Error(apiErrorMessage(error, 'Could not save the secrets'), {
                    cause: error,
                })
            } finally {
                await queryClient.invalidateQueries({ queryKey: SECRETS_KEY })
            }
        }
        setBusy(entry.name)
        setActionError(null)
        try {
            await install(entry.name)
        } catch (error) {
            throw new Error(apiErrorMessage(error, 'Could not install the plugin'), {
                cause: error,
            })
        } finally {
            setBusy(null)
        }
        setInstalling(null)
        setDetails(null)
        setJustInstalled(entry.name)
        // the plugin is installed also when the sign-in page does not open: its row asks again
        if (entry.needsSignIn) {
            await run(entry.name, () => signIn(entry.name), 'Could not open the sign-in page')
        }
    }

    const pluginMenu = (plugin: ApiPlugin) => [
        {
            label: plugin.enabled ? 'Turn off' : 'Turn on',
            icon: Power,
            hidden: busy === plugin.name,
            onClick: () =>
                void run(
                    plugin.name,
                    () => setEnabled(plugin.name, !plugin.enabled),
                    'Could not update the plugin'
                ),
        },
        {
            label: 'Update',
            icon: RefreshCw,
            // an uploaded plugin has no source to read again
            hidden: busy === plugin.name || plugin.sourceKind === 'upload',
            onClick: () =>
                void run(
                    plugin.name,
                    async () => {
                        const { changed } = await update(plugin.name)
                        flashUpdated({
                            name: plugin.name,
                            text: changed ? 'Updated' : 'Up to date',
                        })
                    },
                    'Could not update the plugin'
                ),
        },
        {
            label: 'Uninstall',
            danger: true,
            onClick: () => setUninstalling(plugin),
        },
    ]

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
                <AddMenuButton
                    label="Add plugin"
                    trailing={<ChevronDown className="w-3.5 h-3.5" />}
                    items={[
                        {
                            label: 'From a repository',
                            icon: FolderGit2,
                            onClick: () => openAdd('repo'),
                        },
                        { label: 'Upload .zip', icon: Upload, onClick: () => openAdd('upload') },
                    ]}
                />
            </div>
            <FormError>{actionError}</FormError>

            {/* L3: 28px between sections, 16px only under the toolbar */}
            <div className={cn('flex flex-col', sectionGapClass)}>
                {/* G3: no empty box. the installed list shows once there is a plugin. A17: a
                    search that matches no installed plugin shows no Installed list: the
                    Marketplace list under it has the rows, or the "No plugins match" drawing */}
                {(isLoading || loadFailed || filtered.length > 0) && (
                    <section className="flex flex-col" aria-label="Installed">
                        <SettingsSectionHeading title="Installed" />
                        {isLoading ? (
                            <ListBox>
                                <ListSkeleton />
                            </ListBox>
                        ) : loadFailed ? (
                            // E7: a part of a page: one grey row with Try again
                            <ListBox>
                                <SettingsLoadErrorRow
                                    text="Could not load plugins"
                                    onRetry={() => void retry()}
                                />
                            </ListBox>
                        ) : (
                            <FlatGrid>
                                {filtered.map((plugin) => {
                                    const missing = plugin.enabled ? missingFor(plugin.env) : []
                                    const status = statusOf(plugin, missing)
                                    const done =
                                        plugin.name === justInstalled &&
                                        missing.length === 0 &&
                                        !needsSignIn(plugin)
                                    return (
                                        <FlatRow
                                            key={plugin.name}
                                            label={`Open ${plugin.title}`}
                                            logo={
                                                <LogoTile
                                                    logo={logoForPlugin(plugin)}
                                                    name={plugin.title}
                                                    large
                                                />
                                            }
                                            title={plugin.title}
                                            line={done ? 'Installed' : status.line}
                                            tone={status.tone}
                                            dimmed={!plugin.enabled}
                                            onOpen={() => toItem('plugins', plugin.name)}
                                            always={
                                                busy === plugin.name ||
                                                updated?.name === plugin.name
                                            }
                                            trailing={
                                                busy === plugin.name ? (
                                                    <Spinner />
                                                ) : updated?.name === plugin.name ? (
                                                    <DoneHint>{updated.text}</DoneHint>
                                                ) : (
                                                    <MoreMenu
                                                        label={`${plugin.title} options`}
                                                        items={pluginMenu(plugin)}
                                                    />
                                                )
                                            }
                                        />
                                    )
                                })}
                            </FlatGrid>
                        )}
                    </section>
                )}

                {marketplaceLoading || marketplaceFailed ? (
                    <section className="flex flex-col" aria-label="Marketplace">
                        <SettingsSectionHeading
                            title="Marketplace"
                            description="Picked by December."
                            action={<CatalogLink />}
                        />
                        <ListBox>
                            {marketplaceLoading ? (
                                <ListSkeleton />
                            ) : (
                                <SettingsLoadErrorRow
                                    text="Could not load the marketplace"
                                    onRetry={() => void retryMarketplace()}
                                />
                            )}
                        </ListBox>
                    </section>
                ) : (
                    <MarketplaceSection
                        entries={catalog}
                        query={query}
                        catalogEmpty={allEntries.length === 0}
                        busy={busy}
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
                // before the list of secrets is in, every key it needs gets a field
                missing={
                    installing ? (secretsReady ? missingFor(installing.env) : installing.env) : []
                }
                onClose={() => setInstalling(null)}
                onSubmit={installWithSecrets}
            />
            <PluginSecretModal name={addingSecret} onClose={() => setAddingSecret(null)} />
            <ConfirmModal
                isOpen={uninstalling !== null}
                title={`Uninstall ${uninstalling?.title ?? ''}`}
                body={
                    uninstalling && describeContents(uninstalling)
                        ? `Its ${describeContents(uninstalling)} are removed too.`
                        : undefined
                }
                confirmLabel="Uninstall"
                errorFallback="Could not uninstall the plugin"
                onClose={() => setUninstalling(null)}
                // the dialog waits for the server and shows a refusal inside (E8)
                onConfirm={() => (uninstalling ? uninstall(uninstalling.name) : undefined)}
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

type PageAction = 'update' | 'switch' | 'sign-in'

/** "Signed in as asha@example.com", or "Signed in" when the tool gave no name */
const signInLabel = ({ state, account }: ApiPluginSignIn) => {
    if (state === 'ended') return 'Sign-in ended'
    if (state === 'signed_out') return 'Not signed in'
    return account ? `Signed in as ${account}` : 'Signed in'
}

const PluginPage: React.FC<{ itemId: string }> = ({ itemId }) => {
    const { toTab } = useConnectionsNav()
    const { plugins, isLoading, loadFailed, setEnabled, update, uninstall, signIn, signOut } =
        usePlugins()
    const { secrets, ready: secretsReady, missingFor } = usePluginSecrets()
    const [isUninstalling, setIsUninstalling] = React.useState(false)
    const [addingSecret, setAddingSecret] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState<PageAction | null>(null)
    // E9: "Updated" or "Up to date" shows for 2 seconds
    const [notice, flashNotice] = useFlashText<string>()
    const [error, setError] = React.useState<string | null>(useSignInError())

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

    const act = async (kind: PageAction, change: () => Promise<void>, fallback: string) => {
        setError(null)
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
    const serverNeeds = needsSignIn(plugin)
        ? 'Needs a sign-in'
        : missing.length > 0
          ? needsWords(missing)
          : null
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
                title={plugin.title}
                logo={<LogoTile logo={logo} name={plugin.title} large />}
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
                {plugin.sourceKind !== 'upload' && (
                    <SecondaryButton
                        disabled={busy !== null}
                        onClick={() =>
                            void act(
                                'update',
                                async () => {
                                    const { changed } = await update(plugin.name)
                                    flashNotice(changed ? 'Updated' : 'Up to date')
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
                )}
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
                                                serverNeeds ? 'text-[#E5B567]' : 'text-[#7B7A79]'
                                            )}
                                        >
                                            {serverNeeds ?? 'Ready'}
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

            {plugin.signIn && (
                <section className="flex flex-col mb-7" aria-label="Sign-in">
                    <SettingsSectionHeading title="Sign-in" />
                    <ListBox>
                        <ListRows>
                            <ItemRow name={signInLabel(plugin.signIn)}>
                                <SecondaryButton
                                    small
                                    disabled={busy !== null}
                                    onClick={() =>
                                        void (needsSignIn(plugin)
                                            ? act(
                                                  'sign-in',
                                                  () => signIn(plugin.name),
                                                  'Could not open the sign-in page'
                                              )
                                            : act(
                                                  'sign-in',
                                                  () => signOut(plugin.name),
                                                  'Could not sign out'
                                              ))
                                    }
                                >
                                    {busy === 'sign-in' && <Spinner />}
                                    {needsSignIn(plugin) ? 'Sign in' : 'Sign out'}
                                </SecondaryButton>
                            </ItemRow>
                        </ListRows>
                    </ListBox>
                </section>
            )}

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
                title={`Uninstall ${plugin.title}`}
                body={
                    describeContents(plugin)
                        ? `Its ${describeContents(plugin)} are removed too.`
                        : undefined
                }
                confirmLabel="Uninstall"
                errorFallback="Could not uninstall the plugin"
                onClose={() => setIsUninstalling(false)}
                // the dialog waits for the server and shows a refusal inside (E8)
                onConfirm={async () => {
                    await uninstall(plugin.name)
                    toTab('plugins')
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
