import { checkSecretValue } from '@december/shared/secrets'
import React from 'react'

import { logoForCatalogName } from '../lib/brandLogos'

import {
    EmptyRow,
    FormError,
    ListBox,
    LogoTile,
    ModalActions,
    SecondaryButton,
    Spinner,
    fieldLabelClass,
    inputClass,
} from './ConnectionsUi'

import type { ApiCatalogSecret, ApiMarketplacePlugin } from '../api/plugins'

import { SettingsSectionHeading } from '@/features/profile/components/SettingsPageHeader'
import { listEmptyClass } from '@/features/profile/components/settingsStyles'
import { SkeletonWords } from '@/features/profile/components/SettingsUi'
import { LinkArrow } from '@/shared/components/ui/LinkArrow'
import { Modal } from '@/shared/components/ui/Modal'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the marketplace of the Plugins tab (review HGBwnW5mucPUui2mjTvhir): flat rows in two
// columns like Devin's (L1-A), every entry on the page (L2-A), A to Z by brand name (C2, C3),
// Install on hover only (P3-A), search only (P1-B), and one dialog that says where each server
// runs, asks for the keys and installs (C1-A of DyMYAPk2WcK7raNLzsjUMH)

export const RUNS_COMMANDS = 'Plugins can run commands in your sessions.'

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

/** grey flat rows while a list loads, each as tall as a real one */
export const FlatGridSkeleton: React.FC<{ count: number }> = ({ count }) => (
    <FlatGrid>
        {Array.from({ length: count }, (_, i) => (
            <div key={i} className="flex items-center gap-3 py-2 min-w-0">
                <Skeleton className="w-9 h-9 rounded-[10px] shrink-0" />
                <span className="flex flex-col min-w-0">
                    <span className="truncate text-[13.5px] font-medium">
                        <SkeletonWords>Plugin name</SkeletonWords>
                    </span>
                    <span className="truncate text-[12.5px]">
                        <SkeletonWords>What the plugin does</SkeletonWords>
                    </span>
                </span>
            </div>
        ))}
    </FlatGrid>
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
}> = ({ entries, query, catalogEmpty, busy, onOpen }) => {
    const searching = query.trim().length > 0
    const sorted = [...entries].sort(byTitle)

    return (
        <section id="marketplace" className="flex flex-col scroll-mt-4" aria-label="Marketplace">
            <SettingsSectionHeading title="Marketplace" description="Picked by December." />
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
                                    onClick={() => onOpen(entry)}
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

/** a box of name rows with a value on the right: what a plugin adds */
export const NameRows: React.FC<{
    rows: { key: string; name: string; right: React.ReactNode }[]
}> = ({ rows }) => (
    <div className="rounded-xl border border-[#2A2A2A] bg-[#1F1F1F] flex flex-col divide-y divide-[#2A2A2A] max-h-[264px] overflow-y-auto">
        {rows.map((row) => (
            <div
                key={row.key}
                className="flex items-center gap-3 px-3.5 py-2.5 text-[12.5px] min-w-0"
            >
                {/* a long value is cut; the name keeps at least 40% of the row */}
                <span className="flex-1 min-w-[40%] truncate font-mono text-[12px] text-[#D6D5C9]">
                    {row.name}
                </span>
                <span className="flex items-center justify-end gap-2.5 text-[#7B7A79] min-w-0">
                    {row.right}
                </span>
            </div>
        ))}
    </div>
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

/** one value the plugin reads. a key is asked for by its words ("Ref API key"); a setting by
 * its variable name, with its words as the hint ("AWS region, e.g. us-east-1") */
const SecretField: React.FC<{
    secret: ApiCatalogSecret
    value: string
    onChange: (value: string) => void
    autoFocus?: boolean
    trailing?: React.ReactNode
}> = ({ secret, value, onChange, autoFocus, trailing }) => (
    <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
            <label
                htmlFor={`plugin-secret-${secret.name}`}
                className={cn(fieldLabelClass, secret.setting && 'font-mono text-[12px]')}
            >
                {secret.setting ? secret.name : secret.label}
            </label>
            {trailing}
        </div>
        <input
            id={`plugin-secret-${secret.name}`}
            type={secret.setting ? 'text' : 'password'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={autoFocus}
            placeholder={secret.setting ? secret.label : secret.name}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={cn(inputClass, 'font-mono')}
        />
    </div>
)

/**
 * C1-A: the one window of a marketplace plugin, a dialog on desktop and a bottom sheet on
 * phones: what it adds, a field for each secret that is not set yet, and Install. Install
 * saves the values to Secrets under their names (all repositories), then installs
 */
export const PluginModal: React.FC<{
    entry: ApiMarketplacePlugin | null
    /** the names it needs to start that have no secret yet */
    missing: string[]
    /** the names it can also use that have no secret yet */
    missingOptional: string[]
    onClose: () => void
    /** saves the values (name to value), then installs; throws with a message to show */
    onSubmit: (entry: ApiMarketplacePlugin, values: Record<string, string>) => Promise<void>
}> = ({ entry, missing, missingOptional, onClose, onSubmit }) => {
    const isPhone = useIsPhone()
    // the dialog keeps the last entry while it closes
    const last = React.useRef(entry)
    if (entry) last.current = entry
    const shown = entry ?? last.current
    const [values, setValues] = React.useState<Record<string, string>>({})
    const [showOptional, setShowOptional] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    const [isPending, setIsPending] = React.useState(false)

    // a new entry starts with empty fields
    const shownName = shown?.name
    React.useEffect(() => {
        setValues({})
        setShowOptional(false)
        setError(null)
    }, [shownName])

    const secrets = shown?.secrets ?? []
    const required = secrets.filter((secret) => missing.includes(secret.name))
    const optional = secrets.filter((secret) => missingOptional.includes(secret.name))
    const fields = showOptional ? [...required, ...optional] : required
    const valueOf = (secret: ApiCatalogSecret) => (values[secret.name] ?? '').trim()
    const isFilled = required.every((secret) => valueOf(secret).length > 0)
    // "Get a key" sits on the first field that is a key
    const keyIndex = Math.max(
        0,
        fields.findIndex((secret) => !secret.setting)
    )

    const submit = async () => {
        if (!shown || isPending || !isFilled) return
        // an optional field left empty is not saved
        const filled = fields.filter((secret) => valueOf(secret).length > 0)
        for (const secret of filled) {
            const problem = checkSecretValue(values[secret.name] ?? '')
            if (problem) {
                setError(`${secret.setting ? secret.name : secret.label}: ${problem}`)
                return
            }
        }
        setError(null)
        setIsPending(true)
        try {
            await onSubmit(
                shown,
                Object.fromEntries(filled.map((secret) => [secret.name, valueOf(secret)]))
            )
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
            title={shown?.title ?? ''}
            description={shown?.description}
            icon={
                shown && <LogoTile logo={logoForCatalogName(shown.name)} name={shown.title} large />
            }
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[440px]"
            sheetOnPhone
        >
            {shown && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        void submit()
                    }}
                    className="flex flex-col gap-4"
                >
                    {shown.servers.length + shown.skills.length > 0 && (
                        <NameRows rows={contentsRows(shown)} />
                    )}
                    {fields.length > 0 && (
                        <div
                            className={cn(
                                'flex flex-col gap-4',
                                // the centered dialog does not scroll: a long form does
                                fields.length > 3 &&
                                    'md:max-h-[45vh] md:overflow-y-auto md:no-scrollbar'
                            )}
                        >
                            {fields.map((secret, index) => (
                                <SecretField
                                    key={secret.name}
                                    secret={secret}
                                    value={values[secret.name] ?? ''}
                                    onChange={(value) =>
                                        setValues((old) => ({ ...old, [secret.name]: value }))
                                    }
                                    // on a phone the keyboard would cover what the plugin adds
                                    autoFocus={index === 0 && !isPhone}
                                    trailing={
                                        index === keyIndex && shown.keyUrl ? (
                                            <a
                                                href={shown.keyUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 text-[12.5px] text-[#87B2F4] hover:underline whitespace-nowrap"
                                            >
                                                Get a key
                                                <LinkArrow />
                                            </a>
                                        ) : optional.includes(secret) ? (
                                            <span className="text-[12.5px] text-[#7B7A79]">
                                                Optional
                                            </span>
                                        ) : undefined
                                    }
                                />
                            ))}
                        </div>
                    )}
                    {optional.length > 0 && !showOptional && (
                        <button
                            type="button"
                            onClick={() => setShowOptional(true)}
                            className="self-start text-[12.5px] font-medium text-[#87B2F4] hover:underline cursor-pointer"
                        >
                            Show optional fields
                        </button>
                    )}
                    <p className="text-[12.5px] text-[#8F8E8D]">{RUNS_COMMANDS}</p>
                    <FormError>{error}</FormError>
                    <ModalActions
                        onCancel={onClose}
                        submitLabel={shown.needsSignIn ? 'Install and sign in' : 'Install'}
                        submitDisabled={!isFilled}
                        isPending={isPending}
                        leading={
                            shown.docs ? (
                                <a
                                    href={shown.docs}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#87B2F4] hover:underline"
                                >
                                    Docs
                                    <LinkArrow />
                                </a>
                            ) : undefined
                        }
                    />
                </form>
            )}
        </Modal>
    )
}
