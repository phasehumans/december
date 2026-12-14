import React from 'react'

import { secretStateLabel, secretStateOf, needsSecretsLabel } from '../hooks/usePluginSecrets'
import { logoForCatalogName } from '../lib/brandLogos'

import {
    ListBox,
    LogoTile,
    ModalActions,
    PrimaryButton,
    SecondaryButton,
    Spinner,
} from './ConnectionsUi'

import type { ApiMarketplacePlugin } from '../api/plugins'
import type { SecretSummary } from '@/features/profile/api/secrets'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { listEmptyClass } from '@/features/profile/components/settingsStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the marketplace of the Plugins tab in the Devin style (review 6kGvm2hmo9Br5hFBCNhAxa):
// cards in two columns (MK1), category chips on desktop (MK2), what a plugin needs on the
// card (MK3), a details dialog or a phone sheet (MK4), the install dialog with its
// contents and secrets (MK5)

export const RUNS_COMMANDS = 'Plugins can run commands in your sessions.'

/** cards before "Show all": 6 on a phone; desktop shows the whole list up to 16 (MK6) */
const FIRST = { phone: 6, desktop: 16 }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "Microsoft · 1 MCP" */
const factsLine = (entry: ApiMarketplacePlugin) =>
    [
        entry.author,
        entry.mcpServers.length > 0 ? plural(entry.mcpServers.length, 'MCP', 'MCPs') : '',
    ]
        .filter(Boolean)
        .join(' · ')

/** the categories with something left to install, in the order of the catalog */
const categoriesOf = (entries: ApiMarketplacePlugin[]) => [
    ...new Set(entries.map((entry) => entry.category).filter(Boolean)),
]

const chipClass = (on: boolean) =>
    cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[12.5px] whitespace-nowrap transition-colors cursor-pointer',
        on
            ? 'bg-[#282828] border-[#383736] text-[#D6D5C9]'
            : 'border-[#2A2A2A] text-[#9A9998] hover:text-[#D6D5C9]'
    )

export const MarketplaceSection: React.FC<{
    /** what is not installed yet */
    entries: ApiMarketplacePlugin[]
    query: string
    /** the whole catalog is empty (not only installed) */
    catalogEmpty: boolean
    busy: string | null
    missingFor: (env: string[]) => string[]
    onOpen: (entry: ApiMarketplacePlugin) => void
    onInstall: (entry: ApiMarketplacePlugin) => void
}> = ({ entries, query, catalogEmpty, busy, missingFor, onOpen, onInstall }) => {
    const isPhone = useIsPhone()
    const [category, setCategory] = React.useState<string | null>(null)
    const [showAll, setShowAll] = React.useState(false)

    const categories = categoriesOf(entries)
    // a category that has nothing left (its last plugin was installed) falls back to All
    const picked = !isPhone && category && categories.includes(category) ? category : null
    const searching = query.trim().length > 0
    const list = entries.filter((entry) => !picked || entry.category === picked)
    const first = isPhone ? FIRST.phone : FIRST.desktop
    // a search or a category shows every match
    const isCut = !showAll && !searching && !picked && list.length > first
    const shown = isCut ? list.slice(0, first) : list

    let body: React.ReactNode
    if (list.length === 0) {
        body = (
            <ListBox>
                <div className={listEmptyClass}>
                    {searching
                        ? 'No plugins match'
                        : catalogEmpty
                          ? 'The marketplace is empty'
                          : 'Nothing left to install'}
                </div>
            </ListBox>
        )
    } else {
        body = (
            <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-2.5">
                    {shown.map((entry) => (
                        <MarketplaceCard
                            key={entry.name}
                            entry={entry}
                            missing={missingFor(entry.env)}
                            busy={busy}
                            onOpen={() => onOpen(entry)}
                            onInstall={() => onInstall(entry)}
                        />
                    ))}
                </div>
                {isCut && (
                    <button
                        type="button"
                        onClick={() => setShowAll(true)}
                        className="mt-2 w-full rounded-xl border border-[#2A2A2A] bg-[#1F1F1F] px-3.5 py-3 text-center text-[13px] text-[#9A9998] hover:text-[#D6D5C9] hover:bg-[#242424] transition-colors cursor-pointer"
                    >
                        Show all {list.length}
                    </button>
                )}
            </>
        )
    }

    return (
        <section id="marketplace" className="flex flex-col scroll-mt-4" aria-label="Marketplace">
            <SettingsSectionHeading title="Marketplace" description="Picked by December." />
            {/* MK2-A: desktop only, and only when there is more than one category */}
            {!isPhone && !searching && categories.length > 1 && (
                <div
                    className="flex flex-wrap gap-1.5 mb-2.5"
                    role="radiogroup"
                    aria-label="Category"
                >
                    <button
                        type="button"
                        role="radio"
                        aria-checked={picked === null}
                        onClick={() => setCategory(null)}
                        className={chipClass(picked === null)}
                    >
                        All<span className="text-[#7B7A79]">{entries.length}</span>
                    </button>
                    {categories.map((name) => (
                        <button
                            key={name}
                            type="button"
                            role="radio"
                            aria-checked={picked === name}
                            onClick={() => setCategory(name)}
                            className={chipClass(picked === name)}
                        >
                            {name}
                            <span className="text-[#7B7A79]">
                                {entries.filter((entry) => entry.category === name).length}
                            </span>
                        </button>
                    ))}
                </div>
            )}
            {body}
        </section>
    )
}

const InstallButton: React.FC<{ name: string; busy: string | null; onClick: () => void }> = ({
    name,
    busy,
    onClick,
}) => (
    <SecondaryButton
        small
        disabled={busy !== null}
        onClick={() => {
            onClick()
        }}
    >
        {busy === name ? (
            <>
                <Spinner />
                Installing
            </>
        ) : (
            'Install'
        )}
    </SecondaryButton>
)

const MarketplaceCard: React.FC<{
    entry: ApiMarketplacePlugin
    missing: string[]
    busy: string | null
    onOpen: () => void
    onInstall: () => void
}> = ({ entry, missing, busy, onOpen, onInstall }) => (
    <div
        role="button"
        tabIndex={0}
        aria-label={`${entry.name} details`}
        onClick={onOpen}
        onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpen()
            }
        }}
        className="flex flex-col gap-2 rounded-xl border border-[#2A2A2A] bg-[#1F1F1F] px-3.5 py-3 text-[13px] cursor-pointer outline-none transition-colors hover:bg-[#242424] focus-visible:bg-[#242424] min-w-0"
    >
        <div className="flex items-center gap-2.5 min-w-0">
            <LogoTile logo={logoForCatalogName(entry.name)} name={entry.name} />
            <span className="flex-1 min-w-0 flex flex-col">
                <span className="truncate font-medium text-[#D6D5C9]">{entry.name}</span>
                {entry.category && (
                    <span className="hidden md:block text-[12px] text-[#7B7A79] truncate">
                        {entry.category}
                    </span>
                )}
            </span>
        </div>
        <p className="text-[12.5px] leading-[18px] text-[#9A9998] line-clamp-1 md:line-clamp-2 md:min-h-[36px]">
            {entry.description}
        </p>
        <div className="mt-auto flex items-center gap-2 min-w-0">
            <span className="flex-1 min-w-0 flex flex-col text-[12px]">
                <span className="truncate text-[#7B7A79]">{factsLine(entry)}</span>
                {/* R5: the secret it needs on its own line, never cut */}
                {missing.length > 0 && (
                    <span className="text-[#E5B567] break-words">{needsSecretsLabel(missing)}</span>
                )}
            </span>
            <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <InstallButton name={entry.name} busy={busy} onClick={onInstall} />
            </span>
        </div>
    </div>
)

/** a box of name rows with a value on the right: what a plugin adds, its secrets */
const NameRows: React.FC<{
    rows: { key: string; name: string; right: React.ReactNode }[]
    /** names of servers and secrets are code; the Details labels are words */
    plain?: boolean
}> = ({ rows, plain }) => (
    <div className="rounded-xl border border-[#2A2A2A] bg-[#1F1F1F] flex flex-col divide-y divide-[#2A2A2A]">
        {rows.map((row) => (
            <div
                key={row.key}
                className="flex items-center gap-3 px-3.5 py-2.5 text-[12.5px] min-w-0"
            >
                <span
                    className={cn(
                        'flex-1 min-w-0 truncate text-[#D6D5C9]',
                        !plain && 'font-mono text-[12px]'
                    )}
                >
                    {row.name}
                </span>
                <span className="shrink-0 flex items-center gap-2.5 text-[#7B7A79]">
                    {row.right}
                </span>
            </div>
        ))}
    </div>
)

const SubHeading: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <p className="text-[13px] font-medium text-[#D6D5C9] mb-1.5">{children}</p>
)

/** what an entry adds: its MCP servers */
const contentsRows = (entry: ApiMarketplacePlugin) =>
    entry.mcpServers.map((server) => ({ key: `mcp-${server}`, name: server, right: 'MCP server' }))

const secretRows = (
    entry: ApiMarketplacePlugin,
    secrets: SecretSummary[],
    onAddSecret?: (name: string) => void
) =>
    entry.env.map((name) => {
        const state = secretStateOf(name, secrets)
        return {
            key: `env-${name}`,
            name,
            right: (
                <>
                    <span className={cn(state.kind === 'missing' && 'text-[#E5B567]')}>
                        {secretStateLabel(state)}
                    </span>
                    {state.kind === 'missing' && onAddSecret && (
                        <button
                            type="button"
                            onClick={() => onAddSecret(name)}
                            className="text-[#87B2F4] hover:underline cursor-pointer"
                        >
                            Add
                        </button>
                    )}
                </>
            ),
        }
    })

/** MK4-A: a dialog on desktop, a bottom sheet on phones. nothing is installed from here
 * without the install dialog */
export const PluginDetailsModal: React.FC<{
    entry: ApiMarketplacePlugin | null
    secrets: SecretSummary[]
    busy: string | null
    onClose: () => void
    onInstall: (entry: ApiMarketplacePlugin) => void
    onAddSecret: (name: string) => void
}> = ({ entry, secrets, busy, onClose, onInstall, onAddSecret }) => {
    // the dialog keeps the last entry while it closes
    const last = React.useRef(entry)
    if (entry) last.current = entry
    const shown = entry ?? last.current
    return (
        <Modal
            isOpen={entry !== null}
            onClose={onClose}
            title={shown?.name ?? ''}
            description={shown ? [shown.author, shown.version].filter(Boolean).join(' · ') : ''}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[460px]"
            sheetOnPhone
        >
            {shown && (
                <div className="flex flex-col gap-4">
                    <div className="flex items-start gap-3">
                        <LogoTile logo={logoForCatalogName(shown.name)} name={shown.name} large />
                        <p className="text-[13px] leading-[19px] text-[#9A9998]">
                            {shown.description}
                        </p>
                    </div>
                    <PrimaryButton
                        onClick={() => {
                            if (busy === null) onInstall(shown)
                        }}
                    >
                        {busy === shown.name ? 'Installing' : 'Install'}
                    </PrimaryButton>
                    {shown.mcpServers.length > 0 && (
                        <div>
                            <SubHeading>What it adds</SubHeading>
                            <NameRows rows={contentsRows(shown)} />
                        </div>
                    )}
                    {shown.env.length > 0 && (
                        <div>
                            <SubHeading>Needs secrets</SubHeading>
                            <NameRows rows={secretRows(shown, secrets, onAddSecret)} />
                        </div>
                    )}
                    <div>
                        <SubHeading>Details</SubHeading>
                        <NameRows
                            plain
                            rows={[
                                ...(shown.category
                                    ? [{ key: 'category', name: 'Category', right: shown.category }]
                                    : []),
                                { key: 'author', name: 'Author', right: shown.author || '-' },
                                { key: 'version', name: 'Version', right: shown.version || '-' },
                            ]}
                        />
                    </div>
                </div>
            )}
        </Modal>
    )
}

/** MK5-A: the install dialog lists what the plugin adds and the secrets it needs */
export const InstallPluginModal: React.FC<{
    entry: ApiMarketplacePlugin | null
    secrets: SecretSummary[]
    missing: string[]
    onClose: () => void
    onConfirm: (entry: ApiMarketplacePlugin) => void
}> = ({ entry, secrets, missing, onClose, onConfirm }) => {
    const last = React.useRef(entry)
    if (entry) last.current = entry
    const shown = entry ?? last.current
    const rows = shown ? [...contentsRows(shown), ...secretRows(shown, secrets)] : []
    return (
        <Modal
            isOpen={entry !== null}
            onClose={onClose}
            title={`Install ${shown?.name ?? ''}?`}
            description={RUNS_COMMANDS}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[420px]"
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    if (shown) onConfirm(shown)
                }}
                className="flex flex-col gap-4"
            >
                {rows.length > 0 && <NameRows rows={rows} />}
                {missing.length > 0 && (
                    <p className="-mt-1 text-[12.5px] text-[#9A9998]">
                        Add {missing.length === 1 ? 'it' : 'them'} on the Secrets page before a
                        session uses {shown?.name}.
                    </p>
                )}
                <ModalActions
                    onCancel={onClose}
                    submitLabel={missing.length > 0 ? 'Install, add secrets next' : 'Install'}
                />
            </form>
        </Modal>
    )
}
