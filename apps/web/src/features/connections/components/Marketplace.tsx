import { checkSecretValue } from '@december/shared/secrets'
import React from 'react'

import { secretStateLabel, secretStateOf } from '../hooks/usePluginSecrets'
import { logoForCatalogName } from '../lib/brandLogos'

import {
    EmptyRow,
    FormError,
    ListBox,
    LogoTile,
    ModalActions,
    PrimaryButton,
    SecondaryButton,
    Spinner,
    fieldLabelClass,
    inputClass,
} from './ConnectionsUi'

import type { ApiMarketplacePlugin } from '../api/plugins'
import type { SecretSummary } from '@/features/profile/api/secrets'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { listEmptyClass } from '@/features/profile/components/settingsStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

// the marketplace of the Plugins tab (review HGBwnW5mucPUui2mjTvhir): flat rows in two
// columns like Devin's (L1-A), every entry on the page (L2-A), A to Z by brand name (C2, C3),
// Install on hover only (P3-A), search only (P1-B), a details dialog that says where each
// server runs (D1-A), and an install dialog that asks for the keys (K1-A)

export const RUNS_COMMANDS = 'Plugins can run commands in your sessions.'

/** the public skills repository, where the plugins of the marketplace are */
export const CATALOG_URL = 'https://github.com/trydecember/skills'

/** the link beside the Marketplace heading */
export const CatalogLink: React.FC = () => (
    <a
        href={CATALOG_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[13px] text-[#87B2F4] hover:underline whitespace-nowrap"
    >
        Open on GitHub ↗
    </a>
)

/** the colour of the line under a row's name */
export type RowTone = 'dim' | 'warn' | 'off' | 'error'

const toneClass: Record<RowTone, string> = {
    dim: 'text-[#9A9998]',
    warn: 'text-[#E5B567]',
    off: 'text-[#7B7A79]',
    error: 'text-[#F87171]',
}

/**
 * one flat row: a 36px logo tile, the name and one short line (L1-A, I1-A, G1-A). the row
 * opens its item; `trailing` shows on hover or keyboard focus on desktop, and stays while a
 * menu of it is open. phones have no hover: `trailing` shows there only when `always`
 */
export const FlatRow: React.FC<{
    logo: React.ReactNode
    title: string
    line?: React.ReactNode
    tone?: RowTone
    label: string
    onOpen: () => void
    trailing?: React.ReactNode
    /** trailing on every width, also when not hovered (a running install, a Retry) */
    always?: boolean
    dimmed?: boolean
}> = ({ logo, title, line, tone = 'dim', label, onOpen, trailing, always, dimmed }) => (
    <div
        role="button"
        tabIndex={0}
        aria-label={label}
        onClick={onOpen}
        onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpen()
            }
        }}
        className="group flex items-center gap-3 -mx-2.5 px-2.5 py-2 rounded-[10px] cursor-pointer outline-none transition-colors hover:bg-[#1D1D1D] active:bg-[#1D1D1D] focus-visible:bg-[#1D1D1D] min-w-0"
    >
        <span className={cn('shrink-0', dimmed && 'opacity-50')}>{logo}</span>
        <span className="flex-1 min-w-0 flex flex-col">
            <span
                className={cn(
                    'truncate text-[13.5px] font-medium',
                    dimmed ? 'text-[#9A9998]' : 'text-[#EDEDED]'
                )}
            >
                {title}
            </span>
            {line && <span className={cn('truncate text-[12.5px]', toneClass[tone])}>{line}</span>}
        </span>
        {trailing && (
            <span
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className={cn(
                    'shrink-0 items-center gap-3',
                    always
                        ? 'flex'
                        : 'hidden md:flex md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:[&:has([aria-expanded=true])]:opacity-100'
                )}
            >
                {trailing}
            </span>
        )}
    </div>
)

/**
 * the two columns of flat rows. one column on phones and on tablets (under 1024 wide), where
 * a half row is too narrow for its line of text
 */
export const FlatGrid: React.FC<{ children: React.ReactNode; oneColumn?: boolean }> = ({
    children,
    oneColumn,
}) => (
    <div className={cn('grid grid-cols-1 gap-y-0.5', !oneColumn && 'lg:grid-cols-2 lg:gap-x-6')}>
        {children}
    </div>
)

/** what a search matches: the names, the line, the category (P1-B) and the skills */
export const matchesEntry = (query: string, entry: ApiMarketplacePlugin) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [
        entry.title,
        entry.name,
        entry.description,
        entry.category,
        ...entry.skills.map((skill) => skill.name),
    ].some((value) => value.toLowerCase().includes(q))
}

/** A to Z by the name people see (C3-A) */
export const byTitle = (a: { title: string }, b: { title: string }) =>
    a.title.localeCompare(b.title, 'en', { sensitivity: 'base' })

export const MarketplaceSection: React.FC<{
    /** what is not installed yet, already matched to the search */
    entries: ApiMarketplacePlugin[]
    query: string
    /** the whole catalog is empty (not only installed) */
    catalogEmpty: boolean
    busy: string | null
    onOpen: (entry: ApiMarketplacePlugin) => void
    onInstall: (entry: ApiMarketplacePlugin) => void
}> = ({ entries, query, catalogEmpty, busy, onOpen, onInstall }) => {
    const searching = query.trim().length > 0
    const sorted = [...entries].sort(byTitle)

    return (
        <section id="marketplace" className="flex flex-col scroll-mt-4" aria-label="Marketplace">
            <SettingsSectionHeading
                title="Marketplace"
                description="Picked by December."
                action={<CatalogLink />}
            />
            {sorted.length === 0 ? (
                <ListBox>
                    {searching ? (
                        // A17: an empty search is a drawing and a title with no box
                        <EmptyRow art="noResults">No plugins match</EmptyRow>
                    ) : (
                        <div className={listEmptyClass}>
                            {catalogEmpty ? 'The marketplace is empty' : 'Nothing left to install'}
                        </div>
                    )}
                </ListBox>
            ) : (
                <FlatGrid>
                    {sorted.map((entry) => (
                        <FlatRow
                            key={entry.name}
                            label={`${entry.title} details`}
                            logo={
                                <LogoTile
                                    logo={logoForCatalogName(entry.name)}
                                    name={entry.title}
                                    large
                                />
                            }
                            title={entry.title}
                            line={entry.description}
                            onOpen={() => onOpen(entry)}
                            always={busy === entry.name}
                            trailing={
                                <SecondaryButton
                                    small
                                    disabled={busy !== null}
                                    onClick={() => onInstall(entry)}
                                >
                                    {busy === entry.name ? (
                                        <>
                                            <Spinner />
                                            Installing…
                                        </>
                                    ) : (
                                        'Install'
                                    )}
                                </SecondaryButton>
                            }
                        />
                    ))}
                </FlatGrid>
            )}
        </section>
    )
}

/** a box of name rows with a value on the right: what a plugin adds, its secrets */
export const NameRows: React.FC<{
    rows: { key: string; name: string; right: React.ReactNode }[]
    /** names of servers and secrets are code; the Details labels are words */
    plain?: boolean
}> = ({ rows, plain }) => (
    <div className="rounded-xl border border-[#2A2A2A] bg-[#1F1F1F] flex flex-col divide-y divide-[#2A2A2A] max-h-[264px] overflow-y-auto">
        {rows.map((row) => (
            <div
                key={row.key}
                className="flex items-center gap-3 px-3.5 py-2.5 text-[12.5px] min-w-0"
            >
                {/* a short word label keeps its width and a long value is cut (A14); a code
                    name keeps at least 40% of the row */}
                <span
                    className={cn(
                        'text-[#D6D5C9]',
                        plain ? 'shrink-0' : 'flex-1 min-w-[40%] truncate font-mono text-[12px]'
                    )}
                >
                    {row.name}
                </span>
                <span
                    className={cn(
                        'flex items-center justify-end gap-2.5 text-[#7B7A79] min-w-0',
                        plain && 'flex-1'
                    )}
                >
                    {row.right}
                </span>
            </div>
        ))}
    </div>
)

const SubHeading: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <p className="text-[13px] font-medium text-[#D6D5C9] mb-1.5">{children}</p>
)

/** "Hosted · mcp.linear.app" or "Runs npx on the computer" (D1-A) */
export const serverWhere = (server: ApiMarketplacePlugin['servers'][number]) =>
    server.kind === 'hosted' ? `Hosted · ${server.target}` : `Runs ${server.target}`

/** what an entry adds: its MCP servers and where each one runs, then its skills and who
 * wrote the ones that are not ours */
const contentsRows = (entry: ApiMarketplacePlugin) => [
    ...entry.servers.map((server) => ({
        key: `mcp-${server.name}`,
        name: server.name,
        right: <span className="truncate">{serverWhere(server)}</span>,
    })),
    ...entry.skills.map((skill) => ({
        key: `skill-${skill.name}`,
        name: skill.name,
        right: <span className="truncate">{skill.from ? `Skill · ${skill.from}` : 'Skill'}</span>,
    })),
]

const secretRows = (
    entry: ApiMarketplacePlugin,
    secrets: SecretSummary[],
    onAddSecret?: (name: string) => void
) =>
    entry.secrets.map((secret) => {
        const state = secretStateOf(secret.name, secrets)
        const missing = state.kind === 'missing'
        return {
            key: `env-${secret.name}`,
            name: secret.name,
            right: (
                <>
                    <span className={cn(missing && !secret.optional && 'text-[#E5B567]')}>
                        {missing && secret.optional ? 'Optional' : secretStateLabel(state)}
                    </span>
                    {missing && onAddSecret && (
                        <button
                            type="button"
                            onClick={() => onAddSecret(secret.name)}
                            className="text-[#87B2F4] hover:underline cursor-pointer"
                        >
                            Add
                        </button>
                    )}
                </>
            ),
        }
    })

/** "docs.sentry.io/product/sentry-mcp" */
const shortLink = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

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
            title={shown?.title ?? ''}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[460px]"
            sheetOnPhone
        >
            {shown && (
                <div className="flex flex-col gap-4">
                    <div className="flex items-start gap-3">
                        <LogoTile logo={logoForCatalogName(shown.name)} name={shown.title} large />
                        <p className="text-[13px] leading-[19px] text-[#9A9998]">
                            {shown.description}
                        </p>
                    </div>
                    <PrimaryButton
                        onClick={() => {
                            if (busy === null) onInstall(shown)
                        }}
                    >
                        {busy === shown.name ? 'Installing…' : 'Install'}
                    </PrimaryButton>
                    {shown.servers.length + shown.skills.length > 0 && (
                        <div>
                            <SubHeading>What it adds</SubHeading>
                            <NameRows rows={contentsRows(shown)} />
                        </div>
                    )}
                    {shown.secrets.length > 0 && (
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
                                ...(shown.docs
                                    ? [
                                          {
                                              key: 'docs',
                                              name: 'Docs',
                                              right: (
                                                  <a
                                                      href={shown.docs}
                                                      target="_blank"
                                                      rel="noopener noreferrer"
                                                      className="truncate text-[#87B2F4] hover:underline"
                                                  >
                                                      {shortLink(shown.docs)} ↗
                                                  </a>
                                              ),
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    </div>
                </div>
            )}
        </Modal>
    )
}

/**
 * K1-A: the install dialog lists the servers and asks for each secret that is not set yet.
 * Install saves the values to Secrets under their names (all repositories), then installs
 */
export const InstallPluginModal: React.FC<{
    entry: ApiMarketplacePlugin | null
    /** the names it needs to start that have no secret yet */
    missing: string[]
    onClose: () => void
    /** saves the values (name to value), then installs; throws with a message to show */
    onSubmit: (entry: ApiMarketplacePlugin, values: Record<string, string>) => Promise<void>
}> = ({ entry, missing, onClose, onSubmit }) => {
    const last = React.useRef(entry)
    if (entry) last.current = entry
    const shown = entry ?? last.current
    const [values, setValues] = React.useState<Record<string, string>>({})
    const [error, setError] = React.useState<string | null>(null)
    const [isPending, setIsPending] = React.useState(false)

    // a new entry starts with empty fields
    const shownName = shown?.name
    React.useEffect(() => {
        setValues({})
        setError(null)
    }, [shownName])

    const fields = (shown?.secrets ?? []).filter((secret) => missing.includes(secret.name))
    const filled = fields.every((field) => (values[field.name] ?? '').trim().length > 0)

    const submit = async () => {
        if (!shown || isPending) return
        for (const field of fields) {
            const problem = checkSecretValue(values[field.name] ?? '')
            if (problem) {
                setError(`${field.name}: ${problem}`)
                return
            }
        }
        setError(null)
        setIsPending(true)
        try {
            const out: Record<string, string> = {}
            for (const field of fields) out[field.name] = (values[field.name] ?? '').trim()
            await onSubmit(shown, out)
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not install the plugin')
        } finally {
            setIsPending(false)
        }
    }

    return (
        <Modal
            isOpen={entry !== null}
            onClose={onClose}
            title={`Install ${shown?.title ?? ''}`}
            description={RUNS_COMMANDS}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[440px]"
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    void submit()
                }}
                className="flex flex-col gap-4"
            >
                {shown && shown.servers.length + shown.skills.length > 0 && (
                    <NameRows rows={contentsRows(shown)} />
                )}
                {fields.map((field, index) => (
                    <div key={field.name} className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                            <label
                                htmlFor={`plugin-secret-${field.name}`}
                                className={cn(fieldLabelClass, 'font-mono text-[12px]')}
                            >
                                {field.name}
                            </label>
                            {index === 0 && shown?.keyUrl && (
                                <a
                                    href={shown.keyUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[12.5px] text-[#87B2F4] hover:underline whitespace-nowrap"
                                >
                                    Get a key ↗
                                </a>
                            )}
                        </div>
                        <input
                            id={`plugin-secret-${field.name}`}
                            type={field.setting ? 'text' : 'password'}
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            spellCheck={false}
                            autoFocus={index === 0}
                            placeholder={field.label}
                            value={values[field.name] ?? ''}
                            onChange={(e) =>
                                setValues((old) => ({ ...old, [field.name]: e.target.value }))
                            }
                            className={cn(inputClass, 'font-mono')}
                        />
                    </div>
                ))}
                {fields.length > 0 && (
                    <p className="-mt-2 text-[12.5px] text-[#9A9998]">
                        Saved to Secrets under {fields.length === 1 ? 'this name' : 'these names'}.
                    </p>
                )}
                <FormError>{error}</FormError>
                <ModalActions
                    onCancel={onClose}
                    submitLabel={shown?.needsSignIn ? 'Install and sign in' : 'Install'}
                    submitDisabled={!filled}
                    isPending={isPending}
                />
            </form>
        </Modal>
    )
}
